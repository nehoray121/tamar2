"""Package scoped, sanitized evidence; never reads runtime secrets or raw DB files."""
from pathlib import Path
import difflib
import hashlib
import json
import re
import sys
import zipfile
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
run_id = sys.argv[1] if len(sys.argv) > 1 else (ROOT / 'artifacts/user-management-delete-create/current-run.txt').read_text(encoding='utf-8-sig').strip()
if not re.fullmatch(r'\d{8}T\d{6}Z', run_id):
    raise SystemExit('Invalid run id')
run = ROOT / 'artifacts/user-management-delete-create' / run_id
baseline = run / 'private/baseline'
out = run / f'acceptance-{run_id}.zip'

scope = set()
for file in (ROOT / 'tamar-server/tests').glob('user-management-delete-create*'):
    if file.is_file():
        scope.add(file.relative_to(ROOT).as_posix())
for folder in ('tamar-front/src/features/users', 'tamar-front/src/pages/UserManagementPage', 'e2e/user-management-delete-create'):
    for file in (ROOT / folder).rglob('*'):
        if file.is_file() and file.suffix in {'.js', '.jsx', '.cjs', '.css', '.md'}:
            scope.add(file.relative_to(ROOT).as_posix())
scope.update('''
tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js
tamar-front/src/features/superAdmin/components/UsersPermissionsTab.jsx
tamar-server/src/modules/users/models/User.js
tamar-server/src/modules/accessRequests/models/AccessRequest.js
tamar-server/src/modules/users/models/DeletedUserIdentity.js
tamar-server/src/modules/users/models/UserLifecycleLock.js
tamar-server/src/modules/users/models/UserDeletionReceipt.js
tamar-server/src/shared/auth/PersonalNumberService.js
tamar-server/src/shared/auth/IdentityClaimsMapper.js
tamar-server/src/shared/auth/AuthenticatedIdentityService.js
tamar-server/src/shared/auth/DeletedIdentityRevocation.js
tamar-server/src/modules/users/repositories/UserRepository.js
tamar-server/src/modules/users/services/UserManagementService.js
tamar-server/src/modules/users/services/UserDeletionService.js
tamar-server/src/modules/users/services/UserLifecycleService.js
tamar-server/src/modules/users/services/LastAdministratorGuard.js
tamar-server/src/api/routes/users.routes.js
tamar-server/src/shared/auth/authorization/AuthorizationService.js
tamar-server/src/modules/memberships/services/MembershipService.js
tamar-server/src/modules/memberships/services/ProtectedRoleAssignmentService.js
tamar-server/src/modules/accessRequests/services/AccessRequestService.js
tamar-server/src/modules/tickets/services/TicketService.js
tamar-server/src/modules/tickets/services/TicketAssignmentService.js
tamar-server/src/modules/tickets/domain/assignmentConstants.js
tamar-server/src/infrastructure/database/requiredIndexes.js
tamar-server/src/infrastructure/bootstrap/createServiceContainer.js
tamar-server/scripts/local-auth/persistentSessions.js
tamar-server/scripts/local-auth/server.js
tamar-server/scripts/local-auth/sessionRevocation.js
scripts/verify-real-data-integration.cjs
scripts/package-user-management-delete-create.py
tests/user-management-frontend.test.js
e2e/system-e2e-remediation/supervision.cjs
docs/user-management-delete-create.md
'''.strip().splitlines())

overlap = {
    'tamar-server/src/modules/users/models/User.js', 'tamar-server/src/modules/accessRequests/models/AccessRequest.js',
    'tamar-server/src/shared/auth/PersonalNumberService.js', 'tamar-server/src/shared/auth/IdentityClaimsMapper.js',
    'tamar-server/src/shared/auth/AuthenticatedIdentityService.js', 'tamar-server/src/shared/auth/DeletedIdentityRevocation.js',
    'tamar-server/src/modules/users/models/DeletedUserIdentity.js', 'tamar-server/src/modules/users/repositories/UserRepository.js',
    'tamar-server/src/modules/users/services/UserManagementService.js', 'tamar-server/src/modules/users/services/UserDeletionService.js',
    'tamar-server/scripts/local-auth/sessionRevocation.js'
}

historical_source_paths = {
    "tamar-server/src/shared/auth/AuthenticatedIdentityService.js": "tamar-server/src/auth/AuthenticatedIdentityService.js",
    "tamar-server/src/shared/auth/DeletedIdentityRevocation.js": "tamar-server/src/auth/DeletedIdentityRevocation.js",
    "tamar-server/src/shared/auth/IdentityClaimsMapper.js": "tamar-server/src/auth/IdentityClaimsMapper.js",
    "tamar-server/src/shared/auth/PersonalNumberService.js": "tamar-server/src/auth/PersonalNumberService.js",
    "tamar-server/src/infrastructure/database/requiredIndexes.js": "tamar-server/src/config/requiredIndexes.js",
    "tamar-server/src/modules/accessRequests/models/AccessRequest.js": "tamar-server/src/models/AccessRequest.js",
    "tamar-server/src/modules/users/models/DeletedUserIdentity.js": "tamar-server/src/models/DeletedUserIdentity.js",
    "tamar-server/src/modules/users/models/User.js": "tamar-server/src/models/User.js",
    "tamar-server/src/modules/users/models/UserDeletionReceipt.js": "tamar-server/src/models/UserDeletionReceipt.js",
    "tamar-server/src/modules/users/models/UserLifecycleLock.js": "tamar-server/src/models/UserLifecycleLock.js",
    "tamar-server/src/modules/users/repositories/UserRepository.js": "tamar-server/src/repositories/UserRepository.js",
    "tamar-server/src/api/routes/users.routes.js": "tamar-server/src/routes/users.routes.js",
    "tamar-server/src/modules/accessRequests/services/AccessRequestService.js": "tamar-server/src/services/accessRequests/AccessRequestService.js",
    "tamar-server/src/shared/auth/authorization/AuthorizationService.js": "tamar-server/src/services/authorization/AuthorizationService.js",
    "tamar-server/src/infrastructure/bootstrap/createServiceContainer.js": "tamar-server/src/services/createServiceContainer.js",
    "tamar-server/src/modules/memberships/services/MembershipService.js": "tamar-server/src/services/memberships/MembershipService.js",
    "tamar-server/src/modules/memberships/services/ProtectedRoleAssignmentService.js": "tamar-server/src/services/memberships/ProtectedRoleAssignmentService.js",
    "tamar-server/src/modules/users/services/LastAdministratorGuard.js": "tamar-server/src/services/users/LastAdministratorGuard.js",
    "tamar-server/src/modules/users/services/UserDeletionService.js": "tamar-server/src/services/users/UserDeletionService.js",
    "tamar-server/src/modules/users/services/UserLifecycleService.js": "tamar-server/src/services/users/UserLifecycleService.js",
    "tamar-server/src/modules/users/services/UserManagementService.js": "tamar-server/src/services/users/UserManagementService.js"
}

def digest(data):
    return hashlib.sha256(data).hexdigest()

def decode(data):
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        return data.decode('utf-16')
    return data.decode('utf-8-sig', errors='replace')

def sanitize(data):
    text = decode(data)
    text = re.sub(r'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', '[REDACTED_TOKEN]', text)
    text = re.sub(r'(?i)Bearer\s+[A-Za-z0-9._~-]{32,}', 'Bearer [REDACTED_TOKEN]', text)
    text = re.sub(r'\b[a-fA-F0-9]{64}\b', '[REDACTED_DIGEST]', text)
    text = re.sub(r'(?i)(["\x27]?(?:sessionToken|accessToken|refreshToken|personalNumberLookupHash|personalNumberLast4|IDENTITY_LOOKUP_HMAC_KEY)["\x27]?\s*:\s*)["\x27][^"\x27]*["\x27]', r'\1"[REDACTED]"', text)
    text = re.sub(r'\b\d{7,10}\b', '[SYNTHETIC_IDENTIFIER]', text)
    return text.encode('utf-8')

entries = {}
source_manifest = []
observed_bytes = {}
for name in sorted(scope):
    file = ROOT / name
    if not file.is_file():
        continue
    data = file.read_bytes()
    observed_bytes[name] = digest(data)
    entries['source/' + name] = data
    historical_name = historical_source_paths.get(name, name)
    old = (baseline / historical_name).read_bytes() if (baseline / historical_name).is_file() else b''
    source_manifest.append({'path': name, 'size': len(data), 'sha256': digest(data),
                            'baselineSha256': digest(old) if old else None,
                            'provenance': 'OVERLAPPING_EXTERNAL_IDENTITY_EDITS_NOT_ACCEPTED' if name in overlap else 'SCOPED_WORKING_TREE_OBSERVATION'})
    if old != data:
        diff = ''.join(difflib.unified_diff(decode(old).splitlines(True), decode(data).splitlines(True),
                                          fromfile='baseline/' + historical_name, tofile='observed/' + name))
        entries['diffs/' + name + '.patch'] = diff.encode('utf-8')

for folder in ('logs', 'before', 'candidate'):
    for file in sorted((run / folder).rglob('*')):
        if not file.is_file() or 'private' in file.relative_to(run).parts:
            continue
        name = file.relative_to(run).as_posix()
        if name.endswith('baseline-source-manifest.json'):
            continue  # Replace whole-tree manifest with the scoped manifest below.
        if file.suffix.lower() in {'.png', '.jpg'}:
            entries['evidence/' + name] = file.read_bytes()
        elif file.suffix.lower() in {'.json', '.log', '.txt', '.md'}:
            entries['evidence/' + name] = sanitize(file.read_bytes())

drift = [name for name, hashed in observed_bytes.items() if digest((ROOT / name).read_bytes()) != hashed]
status = {'runId': run_id, 'recordedAt': datetime.now(timezone.utc).isoformat(),
          'acceptanceStatus': 'INCOMPLETE_EXTERNAL_IDENTITY_CONTRACT_CONFLICT',
          'singleFinalCandidateVerified': False, 'changedWhilePackaging': drift,
          'note': 'Sources and diffs describe observed work in progress. Overlapping external edits are not attributed to or accepted by this team. No rollback was performed.'}
entries['STATUS.json'] = json.dumps(status, ensure_ascii=False, indent=2).encode('utf-8')
entries['SOURCE-MANIFEST.json'] = json.dumps(source_manifest, ensure_ascii=False, indent=2).encode('utf-8')
entries['README.md'] = (
    '# User management evidence — incomplete acceptance\n\n'
    'This is not a release or a passing acceptance candidate. Read STATUS.json and the Hebrew report at '
    'source/docs/user-management-delete-create.md. Runtime source was changed concurrently by another task.\n\n'
    'Run instructions: source/e2e/user-management-delete-create/README.md. Start only a new owned isolated replica set. '
    'The ordinary application database must not be reset or used for these tests.\n\n'
    'MANIFEST.json lists the size and SHA256 of every other archive entry. SOURCE-MANIFEST.json records exact observed '
    'source bytes and baseline hashes. Sources are relevant excerpts from a working repository, not a standalone app. '
    'Secrets, sessions, raw databases, private directories and unrelated backup trees are excluded. Logs are sanitized.\n'
).encode('utf-8')

for name, data in entries.items():
    if name.startswith(('evidence/',)):
        if b'-----BEGIN PRIVATE KEY-----' in data or re.search(rb'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', data):
            raise SystemExit(f'Credential marker in {name}')
    if 'private' in Path(name).parts or Path(name).name.startswith('.env'):
        raise SystemExit(f'Forbidden entry {name}')

manifest = [{'path': name, 'size': len(data), 'sha256': digest(data)} for name, data in sorted(entries.items())]
entries['MANIFEST.json'] = json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8')
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for name, data in sorted(entries.items()):
        archive.writestr(name, data)
with zipfile.ZipFile(out) as archive:
    assert archive.testzip() is None
    verified = json.loads(archive.read('MANIFEST.json'))
    assert set(archive.namelist()) == {item['path'] for item in verified} | {'MANIFEST.json'}
    for item in verified:
        data = archive.read(item['path'])
        assert len(data) == item['size'] and digest(data) == item['sha256'], item['path']

verification = {'archive': out.name, 'size': out.stat().st_size, 'sha256': digest(out.read_bytes()),
                'entries': len(entries), 'verifiedPayloadEntries': len(manifest), 'allEntriesVerified': True,
                'verifiedAt': datetime.now(timezone.utc).isoformat(), 'acceptanceStatus': status['acceptanceStatus']}
(run / 'ZIP-VERIFICATION.json').write_text(json.dumps(verification, indent=2), encoding='utf-8')
(run / 'SOURCE-MANIFEST.json').write_text(json.dumps(source_manifest, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(verification))
