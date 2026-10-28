"""Create a new immutable, sanitized evidence archive after a frozen full run.

Usage: python scripts/package-system-revalidation.py --run-id RUN_ID
The archive is evidence-only; reproduction requires the complete recorded checkout.
"""
import argparse
import difflib
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
AREA = ROOT / 'artifacts/system-e2e-revalidation'
JWT = re.compile(r'eyJ[\w-]+\.[\w-]+\.[\w-]+')
PRIVATE_KEY = re.compile(r'-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----')
SENSITIVE_NAMES = r'accessToken|refreshToken|idToken|previewToken|confirmationToken|assignmentConfirmation|authorization|cookie|cookies|sessionToken|privateKey|personalNumberHash|subjectHash|lookupHash|identityHash|externalIdentity|clientSecret|password|secret'
SENSITIVE = re.compile(r'^(?:' + SENSITIVE_NAMES + r')$', re.I)
ANSI = re.compile(r'\x1b\[[0-9;]*m')
ALLOWED = {'.json', '.jsonl', '.md', '.txt', '.log', '.png', '.patch', '.cjs', '.js', '.jsx', '.css', '.py', '.csv'}
EXCLUDED_PARTS = {'private', 'node_modules', '.git', 'tamar-front/dist', '__pycache__'}
DOCUMENTATION_SUFFIXES = {'.md', '.txt', '.json', '.jsonl', '.csv'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def scrub_text(value):
    value = ANSI.sub('', value)
    value = JWT.sub('[REDACTED_TOKEN]', value)
    value = PRIVATE_KEY.sub('[REDACTED_PRIVATE_KEY]', value)
    value = re.sub(r'Bearer\s+[^\s"\']+', 'Bearer [REDACTED]', value, flags=re.I)
    # Runtime logs must not export raw identity hashes or credential values.
    value = re.sub(r'(?i)(["\']?(?:' + SENSITIVE_NAMES + r')["\']?\s*[:=]\s*)["\'][^"\'\r\n]+["\']', r'\1"[REDACTED]"', value)
    value = re.sub(r'(?im)^(\s*(?:Cookie|Set-Cookie|Authorization)\s*:\s*).+$', r'\1[REDACTED]', value)
    return value


def scrub_json(value):
    if isinstance(value, dict):
        return {key: '[REDACTED]' if SENSITIVE.fullmatch(key) else scrub_json(item) for key, item in value.items()}
    if isinstance(value, list):
        return [scrub_json(item) for item in value]
    return scrub_text(value) if isinstance(value, str) else value


def encoded(file):
    if file.suffix.lower() == '.png':
        return file.read_bytes()
    # Preserve source newlines and the actual exported CSV's tested UTF-8 BOM.
    raw = file.read_bytes().decode('utf-8')
    if file.suffix == '.json':
        raw = json.dumps(scrub_json(json.loads(raw.lstrip('\ufeff'))), ensure_ascii=False, indent=2) + '\n'
    elif file.suffix == '.jsonl':
        raw = '\n'.join(json.dumps(scrub_json(json.loads(line.lstrip('\ufeff'))), ensure_ascii=False) for line in raw.splitlines() if line.strip()) + '\n'
    else:
        raw = scrub_text(raw)
    if JWT.search(raw) or PRIVATE_KEY.search(raw):
        raise ValueError(f'Credential scan failed: {file}')
    return raw.encode('utf-8')


def read_json(file):
    return json.loads(file.read_text(encoding='utf-8-sig'))


def verify_candidate(manifest, label, run_id):
    # JS hashes JSON.stringify over the stored insertion-ordered hash map.
    # Preserve that order here; re-sorting using Python's comparator differs.
    hashes = manifest.get('hashes')
    if manifest.get('runId') != run_id or not isinstance(hashes, dict) or not hashes:
        raise ValueError(f'{label}: missing hash map or run ownership mismatch')
    if any(not isinstance(name, str) or Path(name).is_absolute() or '..' in Path(name).parts
           or not isinstance(digest, str) or not re.fullmatch(r'[a-f0-9]{64}', digest)
           for name, digest in hashes.items()):
        raise ValueError(f'{label}: invalid source path or SHA256')
    actual = sha(json.dumps(hashes, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    if actual != manifest.get('aggregate'):
        raise ValueError(f'{label}: aggregate does not match its ordered hash map')


def selection_signature(selection, label):
    tests = selection.get('tests')
    if not isinstance(tests, list) or not tests or selection.get('count') != len(tests):
        raise ValueError(f'{label}: selection count mismatch or empty selection')
    if selection.get('filters') != {'grep': '/.*/', 'grepInvert': None}:
        raise ValueError(f'{label}: full unfiltered browser selection required')
    keys = ('scenarioId', 'source', 'title')
    if any(any(not isinstance(item.get(key), str) or not item[key] for key in keys) for item in tests):
        raise ValueError(f'{label}: incomplete selected test identity')
    return sorted(tuple(item[key] for key in keys) for item in tests)


def documentation_snapshot(root, run, baseline, frozen_hashes):
    # Reports are finalized after execution and are intentionally outside A/B.
    required = 'docs/system-e2e-remediation.md'
    if not (root / required).is_file():
        raise ValueError(f'Missing required documentation: {required}')
    names = {name for name in baseline['hashes']
             if name.startswith('docs/') and Path(name).suffix.lower() in DOCUMENTATION_SUFFIXES}
    names.update(file.relative_to(root).as_posix() for file in (root / 'docs').rglob('*')
                 if file.is_file() and file.suffix.lower() in DOCUMENTATION_SUFFIXES
                 and not any(part in EXCLUDED_PARTS for part in file.relative_to(root).parts))
    records = {}
    for name in sorted(names):
        if name in frozen_hashes:
            raise ValueError(f'Documentation unexpectedly included in frozen source candidate: {name}')
        file = root / name
        data = file.read_bytes() if file.is_file() else None
        digest = sha(data) if data is not None else None
        original_digest = baseline['hashes'].get(name)
        if digest == original_digest:
            continue
        original = run / 'private/baseline' / name
        if original_digest is not None:
            if not original.is_file() or sha(original.read_bytes()) != original_digest:
                raise ValueError(f'Documentation baseline snapshot mismatch: {name}')
        elif original.exists():
            raise ValueError(f'Undeclared documentation baseline snapshot: {name}')
        records[name] = {'baselineSha256': original_digest, 'sha256': digest,
                         'size': len(data) if data is not None else None,
                         'change': 'deleted' if data is None else 'added' if original_digest is None else 'modified'}
    return records


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--run-id', required=True)
    args = parser.parse_args()
    run = AREA / args.run_id
    if run.resolve().parent != AREA.resolve():
        raise ValueError('Invalid run ID')
    baseline = read_json(run / 'BASELINE.json')
    primary = read_json(run / 'CANDIDATE.json')
    verify_candidate(primary, 'Primary candidate A', args.run_id)
    primary_after = read_json(run / 'CANDIDATE-AFTER.json')
    verify_candidate(primary_after, 'Primary post-run candidate', args.run_id)
    if primary_after['aggregate'] != primary['aggregate'] or primary_after['hashes'] != primary['hashes']:
        raise ValueError('Primary source changed during execution')
    primary_selection = selection_signature(read_json(run / 'SELECTED-TESTS.json'), 'Primary planned selection')
    if selection_signature(read_json(run / 'EXECUTED-SELECTION.json'), 'Primary executed selection') != primary_selection:
        raise ValueError('Primary selected/executed browser identities differ')
    candidate = primary
    revision = None
    result = read_json(run / 'RUN-RESULT.json')
    if result.get('runId') != args.run_id:
        raise ValueError('Primary result run ownership mismatch')
    if (run / 'FINAL-TOOLING-CANDIDATE.json').exists():
        candidate = read_json(run / 'FINAL-TOOLING-CANDIDATE.json')
        verify_candidate(candidate, 'Supplemental tooling candidate B', args.run_id)
        revision = read_json(run / 'TEST-REVISION-1.json')
        allowed = {'e2e/system-e2e-remediation/supervision.cjs', 'e2e/system-e2e-remediation/supervision.test.cjs',
                   'e2e/system-e2e-remediation/reporter.cjs', 'scripts/package-system-revalidation.py'}
        actual_changes = sorted(name for name in set(primary['hashes']) | set(candidate['hashes'])
                                if primary['hashes'].get(name) != candidate['hashes'].get(name))
        if not actual_changes or not set(actual_changes) <= allowed:
            raise ValueError('Supplemental revision changes exceed the approved infrastructure-only scope')
        if (revision.get('primaryCandidateAggregate') != primary['aggregate']
                or revision.get('finalToolingAggregate') != candidate['aggregate']
                or sorted(revision.get('changedFiles', [])) != actual_changes):
            raise ValueError('Supplemental revision provenance mismatch')
        validation = read_json(run / 'test-revision-1/VALIDATION.json')
        validation_stages = validation.get('stages', [])
        required_stages = {'harness-revision', 'enumerate-revision'}
        if (validation.get('status') != 'PASS' or not isinstance(validation_stages, list)
                or len(validation_stages) != len(required_stages)
                or {stage.get('label') for stage in validation_stages} != required_stages
                or any(stage.get('status') != 'PASS' or type(stage.get('code')) is not int or stage['code'] != 0
                       for stage in validation_stages)
                or validation.get('browserSelectionMatchesPrimary') is not True):
            raise ValueError('Supplemental infrastructure validation or full enumeration is incomplete')
        supplemental_selection = selection_signature(read_json(run / 'test-revision-1/enumeration/SELECTED-TESTS.json'),
                                                     'Supplemental browser enumeration')
        if supplemental_selection != primary_selection:
            raise ValueError('Supplemental actual browser selection differs from primary A')
        for name in actual_changes:
            original = run / 'test-revision-1/before' / name
            if not original.is_file() or sha(original.read_bytes()) != primary['hashes'][name]:
                raise ValueError(f'Original executed infrastructure bytes not preserved: {name}')
    for name, expected in candidate['hashes'].items():
        if sha((ROOT / name).read_bytes()) != expected:
            raise ValueError(f'Frozen file changed: {name}')
    if result.get('candidateUnchanged') is not True:
        raise ValueError('Final candidate was not unchanged')
    for required in ['REPORT.md', 'FINDINGS.md', 'COVERAGE.json', 'RESULTS.json', 'CLOSURE.json', 'RUN-PLAN.json', 'review/independent-review.md']:
        if not (run / required).is_file():
            raise ValueError(f'Missing required evidence: {required}')

    changed = sorted(name for name, digest in candidate['hashes'].items() if baseline['hashes'].get(name) != digest)
    production = [name for name in changed if (name.startswith('tamar-front/src/') or name.startswith('tamar-server/src/')) and '/__tests__/' not in name]
    tests = [name for name in changed if name not in production and not name.endswith('.md') and ('test' in name or name.startswith('e2e/'))]
    supporting = sorted(set(changed) - set(production) - set(tests))
    documentation_hashes = documentation_snapshot(ROOT, run, baseline, candidate['hashes'])
    documentation = sorted(documentation_hashes)
    changed_files = sorted(set(changed) | set(documentation))
    content = {}
    redacted_files = []

    def add(name, data):
        if name.startswith('/') or '..' in Path(name).parts or name in content:
            raise ValueError(f'Unsafe or duplicate member: {name}')
        content[name] = data

    def add_file(name, file):
        sanitized = encoded(file)
        if sanitized != file.read_bytes() and file.suffix.lower() not in {'.json', '.jsonl'}:
            redacted_files.append(name)
        add(name, sanitized)

    for kind, files in [('production', production), ('tests', tests), ('supporting', supporting), ('documentation', documentation)]:
        pieces = []
        for name in files:
            original = run / 'private/baseline' / name
            before = original.read_text(encoding='utf-8-sig').splitlines(keepends=True) if original.exists() else []
            current = ROOT / name
            after = current.read_text(encoding='utf-8-sig').splitlines(keepends=True) if current.exists() else []
            pieces.extend(difflib.unified_diff(before, after, fromfile='a/' + name if original.exists() else '/dev/null',
                                             tofile='b/' + name if current.exists() else '/dev/null'))
        patch = scrub_text(''.join(pieces)).encode('utf-8')
        (run / 'diffs').mkdir(exist_ok=True)
        (run / 'diffs' / f'{kind}-versus-starting-working-tree.patch').write_bytes(patch)

    scope = {'baseline': baseline['runId'], 'candidate': candidate['aggregate'], 'primaryFullExecutionCandidate': primary['aggregate'],
             'supplementalToolingRevision': revision, 'production': production, 'tests': tests, 'supporting': supporting,
             'changedFiles': changed_files, 'documentation': documentation, 'documentationHashes': documentation_hashes,
             'documentationScope': {'outsideCandidateFreeze': True, 'directory': 'docs/',
                                    'suffixes': sorted(DOCUMENTATION_SUFFIXES),
                                    'meaning': 'Post-verification documentation compared with the starting dirty-tree baseline; these original-byte hashes are separate from both A and B candidate aggregates.'},
             'comparison': 'Complete starting dirty working tree, including untracked work; not HEAD', 'packageType': 'EVIDENCE_ONLY',
             'reproduction': 'Requires the complete checkout at recorded candidate hashes and installed dependencies/tools; archive is not a standalone application.'}
    (run / 'SOURCE-SCOPE.json').write_text(json.dumps(scope, indent=2) + '\n', encoding='utf-8')
    source_files = set(changed)
    source_files.update(name for name in documentation if documentation_hashes[name]['change'] != 'deleted')
    source_files.update(p.relative_to(ROOT).as_posix() for p in (ROOT / 'e2e/system-e2e-remediation').glob('*')
                        if p.is_file() and p.suffix in {'.cjs', '.md'} and p.name not in {'baseline.cjs', 'candidate.cjs', 'setup-harness.cjs', 'extend-runtime.cjs', 'adapt-accepted.cjs', 'adapt-extra.cjs'})
    source_files.update(['docs/system-e2e-remediation.md', 'scripts/package-system-revalidation.py'])
    for name in sorted(source_files):
        if name in documentation_hashes and sha((ROOT / name).read_bytes()) != documentation_hashes[name]['sha256']:
            raise ValueError(f'Documentation changed during packaging: {name}')
        add_file('workspace/' + name, ROOT / name)
    for file in sorted(run.rglob('*')):
        rel = file.relative_to(run)
        if not file.is_file() or any(part in EXCLUDED_PARTS for part in rel.parts) or file.suffix.lower() not in ALLOWED:
            continue
        if file.name in {'MANIFEST.json', 'SHA256SUMS.txt', 'ARCHIVE-VERIFICATION.json', 'SECRET-SCAN.json'}:
            continue
        add_file('evidence/' + rel.as_posix(), file)
    scan = {'status': 'PASS', 'scannedTextMembers': sum(not name.endswith('.png') for name in content),
            'excluded': ['private runtime/seed/session state', 'credentials/tokens/cookies/identity hashes/private keys', 'raw databases', 'dependencies', 'font files', 'unrelated historical artifacts'],
            'checks': ['JSON sensitive-key redaction', 'JWT/private-key patterns', 'Bearer credentials', 'text identity-hash and credential assignment redaction'],
            'textMembersChangedBySanitization': redacted_files,
            'scope': 'Archive allowlist and content scan; sanitized evidence may differ from local raw evidence. Candidate hashes refer to original frozen source bytes; SOURCE-SCOPE documentation hashes separately identify original post-verification document bytes.'}
    add('SECRET-SCAN.json', json.dumps(scan, indent=2).encode('utf-8'))
    add('README.md', ('# Tamar system revalidation evidence\n\nEvidence-only package. See evidence/REPORT.md, evidence/FINDINGS.md and evidence/COVERAGE.json.\n'
                      'CANDIDATE.json identifies the complete primary execution. Any FINAL-TOOLING-CANDIDATE.json is a separately validated infrastructure-only revision; production and browser scenario bytes remain identical, and no full browser replay on that revision is implied.\n'
                      'Post-verification documentation is outside both source freezes; evidence/SOURCE-SCOPE.json records its separate original-byte hashes and documentation baseline diff.\n'
                      'This archive does not certify unexecuted variants. Reproduce from the complete recorded working tree using workspace/e2e/system-e2e-remediation/README.md.\n').encode('utf-8'))
    manifest = {'algorithm': 'SHA256', 'entries': [{'path': name, 'size': len(data), 'sha256': sha(data)} for name, data in sorted(content.items())],
                'selfExclusion': 'MANIFEST.json only; ZIP hash is external.'}
    add('MANIFEST.json', json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8'))
    archive = run / f'tamar-category-layout-system-e2e-{args.run_id}.zip'
    with ZipFile(archive, mode='x', compression=ZIP_DEFLATED, compresslevel=6) as zipped:
        for name, data in sorted(content.items()):
            zipped.writestr(name, data)
    with ZipFile(archive) as zipped:
        actual_manifest = json.loads(zipped.read('MANIFEST.json'))
        if set(zipped.namelist()) != {entry['path'] for entry in actual_manifest['entries']} | {'MANIFEST.json'}:
            raise ValueError('Archive membership mismatch')
        for entry in actual_manifest['entries']:
            data = zipped.read(entry['path'])
            if len(data) != entry['size'] or sha(data) != entry['sha256']:
                raise ValueError(f'Archive entry mismatch: {entry["path"]}')
        if zipped.testzip() is not None:
            raise ValueError('ZIP CRC failed')
    verification = {'archive': archive.name, 'size': archive.stat().st_size, 'sha256': sha(archive.read_bytes()), 'verifiedArchivedEntries': len(manifest['entries']),
                    'manifestVerifiedAgainstArchivedBytes': True, 'candidateAggregate': candidate['aggregate'], 'primaryFullExecutionCandidate': primary['aggregate'],
                    'supplementalInfrastructureRevision': revision is not None, 'packageType': 'EVIDENCE_ONLY', 'secretScan': 'PASS'}
    for name, obj in [('MANIFEST.json', manifest), ('SECRET-SCAN.json', scan), ('ARCHIVE-VERIFICATION.json', verification)]:
        (run / name).write_text(json.dumps(obj, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (run / 'SHA256SUMS.txt').write_text(f'{verification["sha256"]}  {archive.name}\n', encoding='utf-8')
    print(json.dumps(verification, indent=2))


if __name__ == '__main__':
    main()
