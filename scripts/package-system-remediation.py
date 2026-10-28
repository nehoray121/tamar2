"""Package scoped remediation sources/evidence and verify hashes from ZIP bytes.

Usage: python scripts/package-system-remediation.py --final-run RUN_ID
Run from the complete checkout. Requires only the Python standard library.
"""
import argparse
import difflib
import hashlib
import json
import re
import shutil
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
AREA = ROOT / 'artifacts/system-e2e-remediation'
BASE = AREA / '20260927T103537005Z-44453fdf'
SENSITIVE_KEYS = re.compile(r'^(?:accessToken|refreshToken|previewToken|confirmationToken|assignmentConfirmation|authorization|cookie|cookies|sessionToken|privateKey|personalNumberHash|subjectHash|lookupHash|identityHash|externalIdentity)$', re.I)
JWT = re.compile(r'eyJ[\w-]+\.[\w-]+\.[\w-]+')
ANSI = re.compile(r'\x1b\[[0-9;]*m')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def scrub_text(value):
    value = ANSI.sub('', value)
    value = JWT.sub('[REDACTED_TOKEN]', value)
    value = re.sub(r'Bearer\s+[^\s"\']+', 'Bearer [REDACTED]', value, flags=re.I)
    return re.sub(r'-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----', '[REDACTED_PRIVATE_KEY]', value)


def scrub_json(value):
    if isinstance(value, dict):
        return {key: '[REDACTED]' if SENSITIVE_KEYS.match(key) else scrub_json(item) for key, item in value.items()}
    if isinstance(value, list):
        return [scrub_json(item) for item in value]
    return scrub_text(value) if isinstance(value, str) else value


def evidence_bytes(file):
    if file.suffix.lower() == '.png':
        return file.read_bytes()
    raw = file.read_text(encoding='utf-8-sig')
    if file.suffix == '.json':
        raw = json.dumps(scrub_json(json.loads(raw)), ensure_ascii=False, indent=2) + '\n'
    elif file.suffix == '.jsonl':
        raw = '\n'.join(json.dumps(scrub_json(json.loads(line)), ensure_ascii=False) for line in raw.splitlines() if line.strip()) + '\n'
    else:
        raw = scrub_text(raw)
    if JWT.search(raw) or '-----BEGIN PRIVATE KEY-----' in raw:
        raise ValueError(f'Unredacted credential in {file}')
    return raw.encode('utf-8')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--final-run', required=True)
    args = parser.parse_args()
    final = AREA / args.final_run
    if final.resolve().parent != AREA.resolve():
        raise ValueError('Invalid run path')
    result = json.loads((final / 'RUN-RESULT.json').read_text())
    candidate = json.loads((final / 'CANDIDATE.json').read_text())
    if result['candidateUnchanged'] is not True:
        raise ValueError('Final candidate changed during execution')
    for name, expected in candidate['hashes'].items():
        if sha((ROOT / name).read_bytes()) != expected:
            raise ValueError(f'Candidate changed since run: {name}')
    baseline = json.loads((BASE / 'BASELINE.json').read_text())
    content = {}

    def add(name, data):
        if name.startswith('/') or '..' in Path(name).parts or name in content:
            raise ValueError(f'Unsafe/duplicate archive entry: {name}')
        content[name] = data

    production, tests, supporting = [], [], []
    excluded = {'active-run.json', 'before-run.json', 'setup-harness.cjs', 'extend-runtime.cjs', 'adapt-accepted.cjs', 'adapt-extra.cjs'}
    for folder in ['tamar-front/src', 'tamar-server/src', 'tamar-server/tests', 'tests', 'e2e/system-e2e-remediation']:
        for file in sorted((ROOT / folder).rglob('*')):
            if not file.is_file() or file.name in excluded:
                continue
            rel = file.relative_to(ROOT).as_posix()
            if sha(file.read_bytes()) == baseline['sourceHashes'].get(rel):
                continue
            is_test = '__tests__' in file.parts or folder in ['tamar-server/tests', 'tests', 'e2e/system-e2e-remediation']
            (tests if is_test else production).append(rel)
    for rel in ['e2e/system-e2e/form-chain.spec.cjs', 'e2e/system-e2e/utility-bulk.spec.cjs']:
        if sha((ROOT / rel).read_bytes()) != baseline['sourceHashes'].get(rel):
            tests.append(rel)
    supporting = ['docs/system-e2e-remediation.md', 'scripts/package-system-remediation.py']
    for rel in production + tests + supporting:
        add('workspace/' + rel, (ROOT / rel).read_bytes())
    for category, files in [('production', production), ('tests', tests)]:
        pieces = []
        for rel in sorted(files):
            old = BASE / 'private/baseline' / rel
            before = old.read_text(encoding='utf-8-sig').splitlines(keepends=True) if old.exists() else []
            after = (ROOT / rel).read_text(encoding='utf-8-sig').splitlines(keepends=True)
            pieces.extend(difflib.unified_diff(before, after, fromfile='a/' + rel if old.exists() else '/dev/null', tofile='b/' + rel))
        add(f'diffs/{category}-versus-starting-working-tree.patch', ''.join(pieces).encode('utf-8'))
    add('SOURCE-SCOPE.json', json.dumps({'baseline': baseline['runId'], 'finalRun': args.final_run,
        'production': production, 'tests': tests, 'supporting': supporting,
        'diffBase': 'Recorded dirty working tree, including accepted untracked files; not HEAD'}, ensure_ascii=False, indent=2).encode('utf-8'))
    # Every prior attempt remains separate, including failures. Private storage,
    # DB files, build output, credentials and dependency trees are never traversed.
    for run in sorted(AREA.iterdir()):
        if not run.is_dir() or not re.match(r'^\d{8}T', run.name):
            continue
        for file in sorted(run.rglob('*')):
            rel = file.relative_to(run)
            if not file.is_file() or any(part in {'private', 'node_modules'} for part in rel.parts):
                continue
            if file.suffix.lower() not in {'.json', '.jsonl', '.md', '.txt', '.log', '.png', '.cjs'}:
                continue
            # Named candidate patches are superseded by canonical scoped diffs.
            add('evidence/' + run.name + '/' + rel.as_posix(), evidence_bytes(file))
    add('README.md', (ROOT / 'docs/system-e2e-remediation.md').read_bytes())
    manifest = {'algorithm': 'SHA256', 'entries': [{'path': name, 'size': len(data), 'sha256': sha(data)} for name, data in sorted(content.items())],
        'selfExclusion': 'MANIFEST.json is the index; its own bytes are excluded. Every other archive entry is verified below.'}
    add('MANIFEST.json', json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8'))
    archive = final / 'private/tamar-system-e2e-remediation-acceptance.zip'
    with ZipFile(archive, mode='x', compression=ZIP_DEFLATED, compresslevel=6) as zipped:
        for name, data in sorted(content.items()):
            zipped.writestr(name, data)
    with ZipFile(archive) as zipped:
        written = json.loads(zipped.read('MANIFEST.json'))
        if set(zipped.namelist()) != {entry['path'] for entry in written['entries']} | {'MANIFEST.json'}:
            raise ValueError('Manifest archive membership mismatch')
        for entry in written['entries']:
            actual = zipped.read(entry['path'])
            if len(actual) != entry['size'] or sha(actual) != entry['sha256']:
                raise ValueError(f'Archived bytes mismatch: {entry["path"]}')
        if zipped.testzip() is not None:
            raise ValueError('ZIP CRC verification failed')
    destination = AREA / archive.name
    if destination.exists():
        previous_hash = sha(destination.read_bytes())
        previous = AREA / f'tamar-system-e2e-remediation-prior-{previous_hash}.zip'
        if not previous.exists():
            shutil.copyfile(destination, previous)
        if sha(previous.read_bytes()) != previous_hash:
            raise ValueError('Prior archive preservation failed')
    archive.replace(destination)
    archive = destination
    verification = {'archive': str(archive), 'size': archive.stat().st_size, 'sha256': sha(archive.read_bytes()),
        'verifiedArchivedEntries': len(manifest['entries']), 'manifestVerifiedAgainstArchivedBytes': True,
        'finalRun': args.final_run, 'candidateAggregate': candidate['aggregate'], 'runResults': result['results']}
    (AREA / 'ARCHIVE-VERIFICATION.json').write_text(json.dumps(verification, indent=2) + '\n', encoding='utf-8')
    (AREA / 'SHA256SUMS.txt').write_text(f'{verification["sha256"]}  {archive.name}\n', encoding='utf-8')
    (AREA / 'MANIFEST.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(verification, indent=2))


if __name__ == '__main__':
    main()
