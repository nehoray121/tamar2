const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { PassThrough } = require('node:stream');
const { createHash } = require('node:crypto');
const { createDiagnostics } = require('../scripts/dev-tamar-diagnostics.cjs');

const projectRoot = path.resolve(__dirname, '..');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-launcher-diagnostic-test-'));
const write = (root, relative, text) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const waitUntil = async (condition, timeout = 10000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { const value = condition(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 25)); }
    throw new Error('Isolated fixture condition timed out');
};
const freePort = async () => {
    const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening'); const port = server.address().port;
    await new Promise(resolve => server.close(resolve)); return port;
};
const startFixture = async (t, mode, options = {}) => {
    const root = scratch();
    for (const file of ['dev-tamar.cjs', 'dev-tamar-diagnostics.cjs', 'dev-tamar-runtime-identity.cjs']) write(root, `scripts/${file}`, fs.readFileSync(path.join(projectRoot, 'scripts', file)));
    write(root, 'tamar-server/node_modules/dotenv/index.js', 'exports.config = () => ({});');
    write(root, 'tamar-server/node_modules/fixture-dependency/package.json', JSON.stringify({ name: 'fixture-dependency', version: '1.2.3', main: 'index.js' }));
    write(root, 'tamar-server/node_modules/fixture-dependency/index.js', 'module.exports = 42;');
    const service = `const fs = require('node:fs'); const path = require('node:path'); const { createServer } = require('node:http');
const role = process.argv[1].includes('local-auth') ? 'localAuth' : process.argv[1].includes('vite.js') ? 'frontend' : 'backend';
setTimeout(() => process.exit(97), 10000).unref(); // Fixture-only orphan bound.
if (role === 'backend') require('fixture-dependency');
if (role === 'localAuth' && ['early-failure','early-clean'].includes(process.env.FIXTURE_MODE)) { console.error('fixture startup failure password=fixture-password'); process.exit(process.env.FIXTURE_MODE === 'early-clean' ? 0 : 23); }
const port = Number(role === 'localAuth' ? process.env.TAMAR_DEV_LOCAL_AUTH_PORT : role === 'backend' ? process.env.TAMAR_DEV_BACKEND_PORT : process.env.TAMAR_DEV_FRONTEND_PORT);
const server = createServer((request,response) => {
    if (process.env.FIXTURE_MODE === 'late-ready' && role === 'localAuth') {
        fs.writeFileSync(path.join(process.env.FIXTURE_ROOT, 'health-requested'), '');
        const timer = setInterval(() => { if (fs.existsSync(path.join(process.env.FIXTURE_ROOT, 'release-health'))) { clearInterval(timer); response.end('ready'); } }, 10);
        response.once('close', () => clearInterval(timer));
        return;
    }
    if (process.env.FIXTURE_MODE === 'startup-delay') response.statusCode = 503;
    response.end('ready');
});
server.listen(port, '127.0.0.1', () => console.log('fixture listener ready'));
process.once('message', message => { if (message.type === 'system:local-shutdown') setTimeout(() => server.close(() => process.exit(0)), ['startup-delay','late-ready'].includes(process.env.FIXTURE_MODE) ? 500 : 0); });
setInterval(() => { if (role === 'backend' && fs.existsSync(path.join(process.env.FIXTURE_ROOT, 'fail-backend'))) { console.error('fixture backend crash'); process.exit(29); } }, 25).unref();`;
    write(root, 'tamar-server/fixture.cjs', service);
    write(root, 'tamar-server/scripts/local-auth/server.js', "require('../../fixture.cjs');");
    write(root, 'tamar-server/src/server.js', "require('../fixture.cjs');");
    if (mode !== 'missing-vite') write(root, 'tamar-front/node_modules/vite/bin/vite.js', "require('../../../../tamar-server/fixture.cjs');");
    // Windows does not deliver POSIX SIGTERM to JS. This fixture emits the event
    // into the actual registered supervisor handler; child exits stay real.
    write(root, 'signal-preload.cjs', `const fs = require('node:fs'); const path = require('node:path'); const timer = setInterval(() => { if (fs.existsSync(path.join(process.env.FIXTURE_ROOT, 'signal-supervisor'))) { clearInterval(timer); process.emit('SIGTERM'); } },25); timer.unref();
if (process.env.FIXTURE_MODE === 'spawn-error') { const cp = require('node:child_process'); const spawn = cp.spawn; cp.spawn = (command,args,options) => spawn(path.join(process.env.FIXTURE_ROOT, 'missing-executable.exe'),args,options); }`);
    const ports = [await freePort(), await freePort(), options.frontendPort ?? await freePort()];
    assert.equal(new Set(ports).size, 3);
    if (options.manifestBytes !== undefined) write(root, 'local/Tamar/Runtime/runtime.json', options.manifestBytes);
    const child = spawn(process.execPath, ['--require', path.join(root, 'signal-preload.cjs'), path.join(root, 'scripts/dev-tamar.cjs')], {
        cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NODE_OPTIONS: '', LOCALAPPDATA: path.join(root, 'local'), TEMP: path.join(root, 'temp'), TMP: path.join(root, 'temp'), FIXTURE_ROOT: root, FIXTURE_MODE: mode, MONGODB_DATABASE: 'tamar_management', MONGODB_URI: 'mongodb://fixture.invalid/never-connect', TAMAR_DEV_LOCAL_AUTH_PORT: String(ports[0]), TAMAR_DEV_BACKEND_PORT: String(ports[1]), TAMAR_DEV_FRONTEND_PORT: String(ports[2]) }
    });
    let output = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
    const closed = once(child, 'close');
    const runtime = path.join(root, 'local/Tamar/Runtime');
    const records = () => {
        if (!fs.existsSync(runtime)) return [];
        const log = fs.readdirSync(runtime).find(name => name.endsWith('.jsonl'));
        return log ? fs.readFileSync(path.join(runtime, log), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
    };
    t.after(async () => {
        if (child.exitCode === null && !child.signalCode) { write(root, 'signal-supervisor', ''); await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 5000))]); }
        if (child.exitCode === null && !child.signalCode) {
            // Never act on historical child PIDs. The fixture children have an
            // independent ten-second watchdog if supervisor cleanup itself fails.
            child.kill(); await closed;
        }
        fs.rmSync(root, { recursive: true, force: true });
    });
    return { root, child, closed, records, output: () => output, ready: () => waitUntil(() => records().find(event => event.event === 'dev-tamar.ready')) };
};

test('early child failure is identified and final stderr is preserved before group readiness', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'early-failure');
    const [code] = await fixture.closed;
    assert.equal(code, 1);
    const events = fixture.records();
    const shutdown = events.find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.equal(shutdown.firstFailure.service, 'localAuth');
    assert.equal(shutdown.firstFailure.code, 23);
    assert.equal(shutdown.firstFailure.signal, null);
    assert.ok(events.some(event => event.text?.includes('fixture startup failure')));
    assert.ok(!events.some(event => event.event === 'dev-tamar.ready'));
    assert.ok(!JSON.stringify(events).includes('fixture-password'));
    assert.ok(!fixture.output().includes('fixture-password'));
});

test('failed duplicate startup preserves the exact foreign ready manifest and starts no children', { timeout: 15000 }, async t => {
    const occupied = net.createServer();
    occupied.listen(0, '127.0.0.1'); await once(occupied, 'listening');
    t.after(() => new Promise(resolve => occupied.close(resolve)));
    const foreign = Buffer.from('{ "supervisorPid": 31337, "status": "ready", "diagnosticLog": "foreign-instance.jsonl", "marker": "preserve exact bytes" }\n');
    const fixture = await startFixture(t, 'ready', { frontendPort: occupied.address().port, manifestBytes: foreign });
    assert.equal((await fixture.closed)[0], 1);
    const events = fixture.records();
    assert.equal(events.filter(event => event.event === 'dev-tamar.child-starting').length, 0);
    assert.match(events.find(event => event.event === 'dev-tamar.shutdown-completed').firstFailure.error.message, /already in use/);
    assert.deepEqual(fs.readFileSync(path.join(fixture.root, 'local/Tamar/Runtime/runtime.json')), foreign);
    assert.equal(events.find(event => event.event === 'dev-tamar.manifest-update-skipped').reason, 'ready-manifest-not-published');
});

const foreignManifest = () => Buffer.from('{ "supervisorPid": 31337, "status": "ready", "diagnosticLog": "foreign-instance.jsonl" }\n');
const manifestPath = fixture => path.join(fixture.root, 'local/Tamar/Runtime/runtime.json');

test('early child failure preserves a pre-existing ready manifest while keeping its private failure', { timeout: 15000 }, async t => {
    const original = foreignManifest();
    const fixture = await startFixture(t, 'early-failure', { manifestBytes: original });
    assert.equal((await fixture.closed)[0], 1);
    assert.deepEqual(fs.readFileSync(manifestPath(fixture)), original);
    const shutdown = fixture.records().find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.equal(shutdown.firstFailure.service, 'localAuth');
    assert.equal(shutdown.firstFailure.code, 23);
});

test('intentional early signal preserves a pre-existing ready manifest', { timeout: 15000 }, async t => {
    const original = foreignManifest();
    const fixture = await startFixture(t, 'startup-delay', { manifestBytes: original });
    await waitUntil(() => fixture.records().some(event => event.service === 'localAuth' && event.text?.includes('fixture listener ready')));
    write(fixture.root, 'signal-supervisor', '');
    assert.equal((await fixture.closed)[0], 0);
    assert.deepEqual(fs.readFileSync(manifestPath(fixture)), original);
    assert.equal(fixture.records().find(event => event.event === 'dev-tamar.shutdown-completed').firstFailure, null);
});

test('an owned ready instance publishes its own stopped manifest on normal shutdown', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'ready'); await fixture.ready();
    const ready = JSON.parse(fs.readFileSync(manifestPath(fixture), 'utf8'));
    assert.equal(ready.supervisorPid, fixture.child.pid);
    assert.equal(ready.status, 'ready');
    write(fixture.root, 'signal-supervisor', '');
    assert.equal((await fixture.closed)[0], 0);
    const stopped = JSON.parse(fs.readFileSync(manifestPath(fixture), 'utf8'));
    assert.equal(stopped.supervisorPid, fixture.child.pid);
    assert.equal(stopped.diagnosticLog, ready.diagnosticLog);
    assert.equal(stopped.status, 'stopped');
    assert.deepEqual(stopped.reason, { type: 'signal', signal: 'SIGTERM' });
    assert.equal(stopped.firstFailure, null);
    assert.ok(!fixture.records().some(event => event.event === 'dev-tamar.manifest-update-skipped'));
});

for (const state of ['foreign-owner', 'same-pid-different-instance', 'missing', 'malformed']) {
    test('owned shutdown preserves a ' + state + ' manifest after readiness', { timeout: 15000 }, async t => {
        const fixture = await startFixture(t, 'ready'); await fixture.ready();
        let replacement;
        if (state === 'missing') fs.unlinkSync(manifestPath(fixture));
        else {
            replacement = state === 'malformed' ? Buffer.from('{not-json confidential-marker') : Buffer.from(JSON.stringify({ supervisorPid: state === 'same-pid-different-instance' ? fixture.child.pid : 31337, status: 'ready', diagnosticLog: 'foreign-instance.jsonl' }));
            fs.writeFileSync(manifestPath(fixture), replacement);
        }
        write(fixture.root, 'signal-supervisor', '');
        assert.equal((await fixture.closed)[0], 0);
        if (state === 'missing') assert.equal(fs.existsSync(manifestPath(fixture)), false);
        else assert.deepEqual(fs.readFileSync(manifestPath(fixture)), replacement);
        const events = fixture.records();
        const expected = state === 'missing' ? 'manifest-missing' : state === 'malformed' ? 'manifest-unreadable' : 'manifest-owner-changed';
        assert.equal(events.find(event => event.event === 'dev-tamar.manifest-update-skipped').reason, expected);
        assert.equal(events.filter(event => event.event === 'dev-tamar.child-exit').length, 3);
        assert.ok(!JSON.stringify(events).includes('confidential-marker'));
    });
}

test('late successful readiness response cannot launch more children after shutdown starts', { timeout: 15000 }, async t => {
    const original = foreignManifest();
    const fixture = await startFixture(t, 'late-ready', { manifestBytes: original });
    await waitUntil(() => fs.existsSync(path.join(fixture.root, 'health-requested')));
    write(fixture.root, 'signal-supervisor', '');
    await waitUntil(() => fixture.records().some(event => event.event === 'dev-tamar.shutdown-started'));
    write(fixture.root, 'release-health', '');
    assert.equal((await fixture.closed)[0], 0);
    const events = fixture.records();
    assert.deepEqual(events.filter(event => event.event === 'dev-tamar.child-starting').map(event => event.service), ['localAuth']);
    assert.ok(!events.some(event => event.event === 'dev-tamar.ready' || event.event === 'dev-tamar.failed'));
    assert.equal(events.find(event => event.event === 'dev-tamar.shutdown-completed').firstFailure, null);
    assert.deepEqual(fs.readFileSync(manifestPath(fixture)), original);
});

test('post-readiness failure preserves first child and stops only fixture siblings', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'ready'); await fixture.ready();
    write(fixture.root, 'fail-backend', '');
    assert.equal((await fixture.closed)[0], 1);
    const events = fixture.records();
    const shutdown = events.find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.equal(shutdown.firstFailure.service, 'backend');
    assert.equal(shutdown.firstFailure.code, 29);
    assert.equal(events.filter(event => event.event === 'dev-tamar.child-exit').length, 3);
    assert.ok(events.some(event => event.event === 'dev-tamar.child-exit' && event.service === 'frontend' && (event.signal !== null || event.code !== 0)));
});

test('unexpected early clean child exit still fails the supervisor with its exact code', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'early-clean');
    assert.equal((await fixture.closed)[0], 1);
    const shutdown = fixture.records().find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.equal(shutdown.firstFailure.service, 'localAuth');
    assert.equal(shutdown.firstFailure.code, 0);
});

test('failed child spawn retains ENOENT and service identity without waiting for readiness', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'spawn-error');
    assert.equal((await fixture.closed)[0], 1);
    const shutdown = fixture.records().find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.equal(shutdown.firstFailure.type, 'child-error');
    assert.equal(shutdown.firstFailure.service, 'localAuth');
    assert.equal(shutdown.firstFailure.error.code, 'ENOENT');
});

test('startup configuration failure records the error and gracefully drains started children', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'missing-vite');
    assert.equal((await fixture.closed)[0], 1);
    const events = fixture.records();
    const shutdown = events.find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.equal(shutdown.firstFailure.type, 'startup-error');
    assert.match(shutdown.firstFailure.error.message, /Vite is not installed/);
    assert.equal(events.filter(event => event.event === 'dev-tamar.child-exit' && event.code === 0).length, 2);
});

test('registered supervisor SIGTERM handler records its signal without inventing child failure', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'ready'); await fixture.ready();
    write(fixture.root, 'signal-supervisor', '');
    assert.equal((await fixture.closed)[0], 0);
    const shutdown = fixture.records().find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.deepEqual(shutdown.reason, { type: 'signal', signal: 'SIGTERM' });
    assert.equal(shutdown.firstFailure, null);
});

test('intentional signal during readiness polling never creates a spurious first failure', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'startup-delay');
    await waitUntil(() => fixture.records().some(event => event.service === 'localAuth' && event.text?.includes('fixture listener ready')));
    write(fixture.root, 'signal-supervisor', '');
    assert.equal((await fixture.closed)[0], 0);
    const events = fixture.records();
    const shutdown = events.find(event => event.event === 'dev-tamar.shutdown-completed');
    assert.deepEqual(shutdown.reason, { type: 'signal', signal: 'SIGTERM' });
    assert.equal(shutdown.firstFailure, null);
    assert.ok(!events.some(event => event.event === 'dev-tamar.failed' || event.event === 'dev-tamar.ready'));
});

test('owned stop file and compiled source identity are captured without consuming shutdown IPC', { timeout: 15000 }, async t => {
    const fixture = await startFixture(t, 'ready'); await fixture.ready();
    const proof = await waitUntil(() => fixture.records().find(event => event.event === 'dev-tamar.runtime-identity'));
    const loaded = proof.identity.sourceModules.find(item => item.file === 'src/server.js');
    assert.equal(loaded.sha256, createHash('sha256').update("require('../fixture.cjs');").digest('hex'));
    write(fixture.root, 'tamar-server/src/server.js', 'throw new Error("changed after load");');
    assert.notEqual(loaded.sha256, createHash('sha256').update(fs.readFileSync(path.join(fixture.root, 'tamar-server/src/server.js'))).digest('hex'));
    assert.ok(proof.identity.dependencies.some(item => item.name === 'fixture-dependency' && item.version === '1.2.3'));
    write(fixture.root, `local/Tamar/Runtime/stop-${fixture.child.pid}`, '');
    assert.equal((await fixture.closed)[0], 0);
    const events = fixture.records();
    assert.equal(events.find(event => event.event === 'dev-tamar.shutdown-completed').reason.type, 'stop-file');
    assert.ok(events.some(event => event.event === 'dev-tamar.child-exit' && event.service === 'backend' && event.code === 0 && !event.signal));
});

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
