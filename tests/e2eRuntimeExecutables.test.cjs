'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { inspectNodeExecutable, prepareRuntimeExecutables } = require('../e2e/system-e2e-remediation/runtime-executables.cjs');
const root = path.resolve(__dirname, '..');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('unset/empty frontend override preserves the default runtime and explicit selection leaves Backend unchanged', () => {
    const seen = [], inspect = executable => { seen.push(executable); return { executable }; };
    const unset = prepareRuntimeExecutables({ frontendNode: '', inspect });
    assert.equal(unset.frontend, unset.backend);
    assert.deepEqual(seen, [process.execPath]);
    const supplied = path.join(path.parse(process.execPath).root, 'approved', 'frontend-node.exe');
    const selected = prepareRuntimeExecutables({ frontendNode: supplied, inspect });
    assert.equal(selected.backend.executable, process.execPath);
    assert.equal(selected.frontend.executable, supplied);
    assert.equal(selected.frontendOverride, true);
});

test('relative override rejects before inspection or fixture work', () => {
    let inspected = false;
    assert.throws(() => prepareRuntimeExecutables({ frontendNode: './node.exe', inspect() { inspected = true; } }), { code: 'ABSOLUTE_NODE_EXECUTABLE_REQUIRED' });
    assert.equal(inspected, false);
});

test('missing executable and directory are rejected without spawning', () => {
    const probe = () => { throw Error('Unexpected spawn'); };
    assert.throws(() => inspectNodeExecutable(path.join(os.tmpdir(), 'absent-' + crypto.randomUUID(), 'node.exe'), { probe }), { code: 'NODE_EXECUTABLE_UNREADABLE' });
    assert.throws(() => inspectNodeExecutable(os.tmpdir(), { probe }), { code: 'NODE_EXECUTABLE_NOT_FILE' });
});

test('current running Node proof includes actual version, canonical path and bytes without a new process', () => {
    const proof = inspectNodeExecutable(process.execPath, { probe() { throw Error('Self should not spawn'); } });
    assert.equal(proof.executable, process.execPath);
    assert.equal(proof.realpath, fs.realpathSync.native(process.execPath));
    assert.equal(proof.node, process.versions.node);
    assert.equal(proof.sha256, sha(fs.readFileSync(process.execPath)));
});

test('bounded external handshake validates exit, identity, path and immutable executable bytes', () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-node-identity-unit-'));
    const file = path.join(temporary, 'synthetic-not-executed.exe');
    fs.writeFileSync(file, 'synthetic bytes');
    const success = { status: 0, signal: null, stdout: JSON.stringify({ execPath: file, node: '24.21.0', release: 'node' }) };
    try {
        const proof = inspectNodeExecutable(file, { probe(executable, args, options) {
            assert.equal(executable, file); assert.equal(args[0], '--eval');
            assert.equal(options.timeout, 5000); assert.equal(options.maxBuffer, 8192); assert.equal(options.windowsHide, true);
            assert.equal(options.env.NODE_OPTIONS, ''); assert.equal(options.env.NODE_PATH, '');
            assert.equal(args[1].includes('process.versions.node'), true);
            return success;
        } });
        assert.equal(proof.node, '24.21.0');
        assert.throws(() => inspectNodeExecutable(file, { probe: () => ({ error: { code: 'ETIMEDOUT' }, status: null }) }), { code: 'NODE_IDENTITY_PROBE_FAILED' });
        assert.throws(() => inspectNodeExecutable(file, { probe: () => ({ status: 7, stdout: '' }) }), { code: 'NODE_IDENTITY_PROBE_FAILED' });
        assert.throws(() => inspectNodeExecutable(file, { probe: () => ({ status: 0, stdout: 'not JSON' }) }), { code: 'NODE_IDENTITY_PROBE_INVALID' });
        assert.throws(() => inspectNodeExecutable(file, { probe: () => ({ status: 0, stdout: JSON.stringify({ execPath: process.execPath, node: '24.21.0', release: 'node' }) }) }), { code: 'NODE_IDENTITY_PATH_MISMATCH' });
        assert.throws(() => inspectNodeExecutable(file, { probe() { fs.writeFileSync(file, 'changed'); return success; } }), { code: 'NODE_EXECUTABLE_CHANGED_DURING_PROBE' });
    } finally { fs.unlinkSync(file); fs.rmdirSync(temporary); }
});

for (const relative of ['e2e/system-users-acceptance/runtime.cjs', 'e2e/system-socket-qa/runtime.cjs']) {
    test(`${relative}: all initial/restart/preview bindings and owned spawn metadata preserve args/environment`, () => {
        const source = fs.readFileSync(path.join(root, relative), 'utf8');
        assert.equal([...source.matchAll(/start\('frontend', frontendExecutable,/g)].length, 2, 'Initial and restart frontend');
        assert.equal([...source.matchAll(/start\('preview', frontendExecutable,/g)].length, 1, 'Built preview');
        assert.doesNotMatch(source, /start\('(frontend|preview)', process\.execPath,/);
        for (const label of ['backend', 'auth', 'seed', 'extra-seed', 'sla-worker']) {
            assert.match(source, new RegExp("start\\('" + label + "', process\\.execPath,"));
        }
        assert.match(source, /start\(`sla-worker-restart-\$\{request\.id\}`, process\.execPath,/);
        assert.ok(source.indexOf('.prepareRuntimeExecutables()') < source.indexOf('const startupTimer'));
        assert.ok(source.indexOf('.prepareRuntimeExecutables()') < source.indexOf("start('mongo'"));
        const start = source.slice(source.indexOf('function start('), source.indexOf('async function waitHttp('));
        const ownership = source.slice(source.indexOf('function writeOwnership('), source.indexOf('async function processControl('));
        const calls = [], events = [], writes = [], children = [];
        const frontendExecutable = path.join(path.parse(process.execPath).root, 'approved', 'node24.exe');
        const runtimeExecutables = { backend: { executable: process.execPath, node: '20.11.1', sha256: 'backend-fixture' }, frontend: { executable: frontendExecutable, node: '24.21.0', sha256: 'frontend-fixture' } };
        const context = { path, process: { execPath: process.execPath, pid: 1 }, Date,
            appRoot: root, temporary: os.tmpdir(), audit: { output: os.tmpdir() }, runId: 'no-process-fixture', children, runtimeExecutables, frontendExecutable,
            fs: { createWriteStream() { return { write() {} }; }, writeFileSync(file, data) { writes.push({ file, value: JSON.parse(data) }); } },
            spawn(executable, args, options) { calls.push({ executable, args, options }); return { pid: 100 + calls.length, stdout: { pipe() {} }, stderr: { pipe() {} }, once() {}, exitCode: null, signalCode: null }; },
            record(event, detail) { events.push({ event, detail }); } };
        vm.runInNewContext(start + '\n' + ownership + '\nthis.launch = start;', context, { timeout: 1000 });
        const env = { SENTINEL: 'UNCHANGED' };
        const frontendStatements = source.split(/\r?\n/).filter(line => /start\('frontend',/.test(line));
        const previewIndex = source.indexOf("start('preview',");
        const previewEnd = source.indexOf('\n    });', previewIndex) + '\n    });'.length;
        const previewStatement = source.slice(previewIndex, previewEnd);
        const backendStatement = source.split(/\r?\n/).find(line => /start\('backend',.*\], env\);/.test(line));
        assert.ok(backendStatement);
        const invocationContext = { start: context.launch, frontendExecutable, root, appRoot: root, path,
            ports: { frontend: 38326, preview: 38327, backend: 38325 }, frontendEnv: env, env, process: { execPath: process.execPath } };
        // Execute the actual initial/restart/preview source statements, not a reimplementation.
        for (const statement of [...frontendStatements, previewStatement, backendStatement]) {
            vm.runInNewContext(statement, invocationContext, { timeout: 1000 });
            const call = calls.at(-1), entry = children.at(-1);
            const label = entry.label, executable = label === 'backend' ? process.execPath : frontendExecutable;
            const args = label === 'backend' ? ['tamar-server/src/server.js'] : [path.join(root, 'tamar-front/node_modules/vite/bin/vite.js'),
                ...(label === 'preview' ? ['preview'] : []), path.join(root, 'tamar-front'), '--host', '127.0.0.1', '--port', label === 'preview' ? '38327' : '38326', '--strictPort'];
            assert.equal(call.executable, executable); assert.deepEqual([...call.args], args); assert.equal(call.options.cwd, root);
            if (label === 'preview') assert.deepEqual({ ...call.options.env }, { ...env, NODE_ENV: 'production', VITE_API_PROXY_TARGET: 'http://127.0.0.1:38325', VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'false' });
            else assert.equal(call.options.env, env);
            assert.equal(call.options.windowsHide, true); assert.deepEqual([...call.options.stdio], ['ignore', 'pipe', 'pipe', 'ipc']);
            assert.equal(entry.nodeRuntime, label === 'backend' ? runtimeExecutables.backend : runtimeExecutables.frontend);
            assert.equal(events.at(-1).detail.executable, executable);
            assert.equal(writes.at(-1).value.processes.at(-1).nodeRuntime.sha256, entry.nodeRuntime.sha256);
        }
    });
}
