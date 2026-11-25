const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { PassThrough } = require('node:stream');
const { createDiagnostics } = require('../scripts/dev-tamar-diagnostics.cjs');

const projectRoot = path.resolve(__dirname, '..');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-launcher-diagnostic-test-'));
for (const args of [[], ['--initialize'], ['--seed-only'], ['--seed-only', '--reset', '--confirm-reset=tamar_dev']]) {
    test('retired local launcher refuses ' + (args.join(' ') || 'startup') + ' without touching local state', t => {
        const root = scratch();
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const result = spawnSync(process.execPath, [path.join(projectRoot, 'scripts/dev-tamar.cjs'), ...args], {
            cwd: root, env: { ...process.env, LOCALAPPDATA: root, TEMP: root, TMP: root }, encoding: 'utf8', timeout: 3000
        });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /dev:tamar launcher is retired/);
        assert.match(result.stderr, /npm run dev separately inside tamar-server and tamar-front/);
        assert.deepEqual(fs.readdirSync(root), []);
    });
}

test('stream chunk boundaries, nested secrets, private keys and oversized lines are redacted', async t => {
    const root = scratch(); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const diagnostics = createDiagnostics(root);
    diagnostics.addSecrets({ IDENTITY_SIGNING_KEY: 'exact-secret-value' });
    diagnostics.record('fixture.direct-error', { error: diagnostics.error(new Error('mongodb://user:uri-password@localhost/db exact-secret-value')) });
    const stream = new PassThrough(); const displayed = [];
    diagnostics.capture(stream, { service: 'fixture', processId: 12, channel: 'stderr' }, { write: value => displayed.push(value) });
    stream.write('exact-secret-'); stream.write('value\n');
    stream.write(JSON.stringify({ event: 'failure', nested: { sessionToken: 'opaque-credential', personalNumber: '0123456' } }) + '\n');
    stream.write('-----BEGIN PRIVATE KEY-----\nprivate-material\n-----END PRIVATE KEY-----\n');
    stream.write('x'.repeat(70000)); stream.end('oversize-secret\nAuthorization: Bearer eyJexample.token.signature\n');
    await once(stream, 'end');
    const saved = fs.readFileSync(diagnostics.file, 'utf8') + displayed.join('');
    for (const secret of ['exact-secret-value', 'opaque-credential', '0123456', 'private-material', 'oversize-secret', 'eyJexample.token.signature', 'uri-password']) assert.ok(!saved.includes(secret), secret);
    assert.ok(saved.includes('OVERSIZED_LOG_LINE_SUPPRESSED'));
});
