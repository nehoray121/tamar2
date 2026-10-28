const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { runtime, audit, withDb, ObjectId } = require('./helpers.cjs');
const write = (name, data) => fs.writeFileSync(path.join(audit.output, name), JSON.stringify(data, null, 2));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
async function main() {
    const candidate = JSON.parse(fs.readFileSync(path.join(audit.output, 'CANDIDATE.json')));
    const database = await withDb(async db => {
        const users = await db.collection('users').find({}).toArray();
        const indexes = await db.collection('users').indexes();
        const duplicates = await db.collection('users').aggregate([{ $group: { _id: '$personalNumber', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: 'groups' }]).toArray();
        const revocations = await db.collection('deletedUserIdentities').find({}).toArray();
        const legacyFields = Object.fromEntries(await Promise.all(['personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState'].map(async field => [field, await db.collection('users').countDocuments({ [field]: { $exists: true } })])));
        const completed = await db.collection('accessRequests').find({ status: { $ne: 'PENDING' } }).toArray();
        const counts = Object.fromEntries(await Promise.all(['users', 'organizationMemberships', 'accessRequests', 'deletedUserIdentities', 'userDeletionReceipts', 'tickets', 'ticketmessages', 'ticketHistory'].map(async name => [name, await db.collection(name).countDocuments({})])));
        counts.activeAssignments = await db.collection('ticketAssignments').countDocuments({ isActive: true });
        counts.historicalAssignments = await db.collection('ticketAssignments').countDocuments({ isActive: false });
        counts.activeMemberships = await db.collection('organizationMemberships').countDocuments({ isActive: true });
        const assertions = {
            allCanonicalStrings: users.every(u => typeof u.personalNumber === 'string'),
            leadingZeroExamplesPresent: users.some(u => /^0/.test(u.personalNumber)),
            noDuplicateNumbers: duplicates.length === 0,
            noLegacyUserFields: Object.values(legacyFields).every(n => n === 0),
            actualIndexesExact: JSON.stringify(indexes.map(i => i.name).sort()) === JSON.stringify(['_id_', 'uniq_user_external_identity', 'uniq_user_personal_number'].sort()),
            externalBindingStructureValid: users.every(u => !u.externalIdentity || (typeof u.externalIdentity.provider === 'string' && typeof u.externalIdentity.subject === 'string')),
            revocationsExternalOnly: revocations.length > 0 && revocations.every(r => String(r._id).startsWith('external:') && Object.keys(r).every(k => ['_id', '__v', 'revokedBefore', 'createdAt', 'updatedAt'].includes(k))),
            completedSnapshotsContainNoNumberOrLegacy: completed.length > 0 && completed.every(r => !/personalNumber|legacy_missing/.test(JSON.stringify(r.requesterIdentitySnapshot))),
            noNumberInHistory: true
        };
        for (const name of ['ticketHistory', 'ticketmessages', 'ticketAssignments', 'userDeletionReceipts']) {
            const rows = await db.collection(name).find({}).toArray();
            if (rows.some(r => /personalNumber|personal_number/.test(JSON.stringify(r)))) assertions.noNumberInHistory = false;
        }
        assert.ok(Object.values(assertions).every(Boolean), 'Database contract assertion failed');
        return { counts, legacyFields, assertions, indexes, numbers: users.map(u => u.personalNumber) };
    });
    const knownNumbers = database.numbers; delete database.numbers;
    write('DATABASE-FINAL.json', { recordedAt: new Date().toISOString(), candidateId: candidate.candidateId, isolatedReplica: true, ...database });

    const loggedIn = await fetch(`http://127.0.0.1:${runtime.ports.auth}/session/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: runtime.origin }, body: JSON.stringify({ personalNumber: '990000005' }) });
    assert.equal(loggedIn.status, 200); const credentials = await loggedIn.json();
    const boundaries = [];
    for (const route of ['/api/auth/me', `/api/tickets?roomId=${runtime.ids.roomA}`, `/api/dashboard?roomId=${runtime.ids.roomA}`, `/api/control-center?systemId=${runtime.ids.system}`, '/api/users/000000000000000000000000']) {
        const response = await fetch(`http://127.0.0.1:${runtime.ports.backend}${route}`, { headers: { authorization: `Bearer ${credentials.accessToken}` } });
        const body = await response.text();
        assert.equal(response.status, route.includes('000000000000000000000000') ? 404 : 200);
        const leak = knownNumbers.some(n => body.includes(n)); assert.equal(leak, false);
        assert.equal(/"personalNumber"\s*:/.test(body), false);
        boundaries.push({ path: route.split('?')[0], status: response.status, fullIdentityExposed: false });
    }
    write('GENERIC-API-PRIVACY.json', { status: 'PASS', boundaries });

    const terms = ['personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState', 'LegacyPersonalNumberCompatibility', 'legacy_missing', 'uniq_user_personal_number_lookup', 'PersonalNumberService.protect'];
    const args = ['--json', '--hidden', '--no-ignore', '-F', ...terms.flatMap(t => ['-e', t]), '-g', '!node_modules/**', '-g', '!**/node_modules/**', '-g', '!.git/**', '-g', '!artifacts/**', '-g', '!.codex-artifacts/**', '-g', '!dist/**', '-g', '!test-results/**', '-g', '!playwright-report/**', '.'];
    const scan = execFileSync('rg', args, { cwd: audit.root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    const matches = scan.split('\n').filter(Boolean).map(s => JSON.parse(s)).filter(r => r.type === 'match').map(({ data }) => {
        const file = data.path.text.replaceAll('\\', '/').replace(/^\.\//, '');
        const text = data.lines.text.trim();
        let classification;
        if (/^(tamar-front\/src|tamar-server\/src)\//.test(file) && !/\.test\./.test(file)) classification = 'ACTIVE_RUNTIME_REQUIRES_REVIEW';
        else if (/^\.tamar2?-backups\//.test(file)) classification = 'HISTORICAL_BACKUP_NOT_IMPORTED';
        else if (/\.md$|^docs\/|tamar-server\/docs\//.test(file)) classification = 'HISTORICAL_OR_CURRENT_DOCUMENTATION';
        else if (/migrations\//.test(file)) classification = 'EXPLICIT_MIGRATION_TOOLING';
        else if (/tests?\/|e2e\/|\.test\./.test(file)) classification = 'TEST_OR_AUDIT_INFRASTRUCTURE';
        else if (/package-user-management-delete-create\.py$/.test(file)) classification = 'OFFLINE_ARTIFACT_REDACTION';
        else classification = 'UNCLASSIFIED_REQUIRES_REVIEW';
        return { file, line: data.line_number, terms: terms.filter(t => text.includes(t)), classification };
    });
    const categories = {}; for (const r of matches) categories[r.classification] = (categories[r.classification] || 0) + 1;
    write('LEGACY-REFERENCE-SCAN.json', { recordedAt: new Date().toISOString(), terms, exclusions: ['.git', 'node_modules', 'artifacts (historical frozen source/evidence)', '.codex-artifacts', 'dist (generated bundle)', 'test-results', 'playwright-report'], categories, matchingLines: matches.length, activeRuntimeDependencies: categories.ACTIVE_RUNTIME_REQUIRES_REVIEW || 0, matches });
    assert.equal(categories.ACTIVE_RUNTIME_REQUIRES_REVIEW || 0, 0);
    assert.equal(categories.UNCLASSIFIED_REQUIRES_REVIEW || 0, 0);

    const candidateDrift = candidate.files.filter(row => hash(path.join(candidate.path, row.path)) !== row.sha256).map(r => r.path);
    const production = candidate.files.filter(r => /^(?:tamar-front\/src\/|tamar-server\/(?:src|scripts|tests|migrations)\/|scripts\/|tests\/)|^(?:package|tamar-server\/package).*\.json$/.test(r.path));
    const currentDrift = production.filter(row => !fs.existsSync(path.join(audit.root, row.path)) || hash(path.join(audit.root, row.path)) !== row.sha256).map(r => r.path);
    write('CANDIDATE-CONSISTENCY.json', { recordedAt: new Date().toISOString(), candidateId: candidate.candidateId, candidateFilesChecked: candidate.files.length, integratedSourceFilesChecked: production.length, candidateDrift, currentDrift });
    assert.deepEqual(candidateDrift, []); assert.deepEqual(currentDrift, []);

    const privateLogs = ['backend.log', 'auth.log', 'sla-worker.log'].map(n => path.join(runtime.temporary, n));
    const artifactText = walk(audit.output).filter(f => /\.(?:json|log|txt|md)$/.test(f) && !/PRIVACY-SCAN\.json$/.test(f));
    const findings = [], checked = [];
    for (const file of [...privateLogs, ...artifactText]) {
        const text = fs.readFileSync(file, 'utf8');
        const escapedNumbers = knownNumbers.filter(n => text.includes(n));
        const syntheticNumeric = /(?<![\w])(?:0\d{6}|0\d{8}|99000000[1-5])(?![\w])/.test(text);
        const credential = /Bearer\s+(?!\[REDACTED\])[A-Za-z0-9_.-]{30,}|eyJ[\w-]+\.[\w-]{20,}\.[\w-]{20,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(text);
        const label = file.startsWith(runtime.temporary) ? `runtime/${path.basename(file)}` : path.relative(audit.output, file).replaceAll('\\', '/');
        checked.push({ file: label, bytes: Buffer.byteLength(text), sha256: hash(file) });
        if (escapedNumbers.length || syntheticNumeric || credential) findings.push({ file: label, knownNumberMatch: escapedNumbers.length > 0, syntheticPatternMatch: syntheticNumeric, credentialMatch: credential });
    }
    const forbiddenFiles = walk(audit.output).filter(f => /(?:^|[/\\])(?:\.env[^/\\]*|storageState[^/\\]*|sessions\.json|[^/\\]+\.(?:pem|key|bson|wt))$/i.test(f)).map(f => path.relative(audit.output, f));
    write('PRIVACY-SCAN.json', { recordedAt: new Date().toISOString(), status: findings.length || forbiddenFiles.length ? 'REVIEW' : 'PASS', knownSyntheticValuesChecked: knownNumbers.length, syntheticPatterns: 'leading-zero 7/9 digits and seeded synthetic range', filesChecked: checked.length, findings, forbiddenFiles, checked });
    assert.deepEqual(findings, []); assert.deepEqual(forbiddenFiles, []);
    console.log(JSON.stringify({ database: database.counts, legacy: categories, sourceStable: true, privacy: 'PASS' }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
