'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { createWindowsConnectionGate } = require('../src/modules/itzi/http/windowsConnection.js');
const { createWindowsProofReplay } = require('../src/modules/itzi/http/windowsProofReplay.js');

const clientId = 'a'.repeat(24);
const sid = 'S-1-5-21-111-222-333-1001';
const endpoint = '/api/integrations/itzi/v2/catalog';

// The worker listens only on the laboratory loopback and receives the public
// half of an ephemeral signing key. It uses the real request middleware.
if (process.argv[2] === '--worker') {
    const { createServer } = require('node:http');
    const trust = JSON.parse(process.argv[4]);
    const gate = createWindowsConnectionGate({
        config: { enabled: true, supportV22Enabled: true },
        authenticateWindowsConnection: async () => ({ client: {} })
    }, { readTrust: () => trust, nonceDirectory: process.argv[3] });
    const server = createServer((req, res) => {
        if (req.url === '/api/auth/me') { res.end('ordinary-route'); return; }
        req.originalUrl = req.url;
        gate(req, res, error => {
            res.statusCode = error?.statusCode || 200;
            res.end(JSON.stringify(error?.code || 'verified'));
        });
    });
    server.listen(0, '127.0.0.1', () => process.send(server.address().port));
    process.once('message', () => {
        server.close(() => process.exit(0));
        server.closeIdleConnections();
    });
} else {
    test('two Node processes sharing the directory consume one proof, including after process replacement', async t => {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tamar-itzi-replay-'));
        const processes = new Set();
        t.after(async () => {
            for (const worker of processes) {
                const closed = once(worker, 'exit');
                worker.kill();
                await closed;
            }
            await fs.rm(directory, { recursive: true, force: true });
        });
        const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
        const trust = JSON.stringify({ version: 1, clientId, publicKey: keys.publicKey.export({ format: 'jwk' }) });
        const start = async (store = directory) => {
            const worker = fork(__filename, ['--worker', store, trust], { windowsHide: true, execArgv: [] });
            processes.add(worker);
            worker.once('exit', () => processes.delete(worker));
            const [port] = await once(worker, 'message', { signal: AbortSignal.timeout(8000) });
            return { port, worker };
        };
        const request = async ({ port }, headers, route = endpoint) => {
            const r = await fetch('http://127.0.0.1:' + port + route, { headers, signal: AbortSignal.timeout(8000) });
            const response = await r.text();
            return [r.status, route === endpoint ? JSON.parse(response) : response];
        };
        const sign = (time = Date.now()) => {
            const nonce = crypto.randomBytes(16).toString('hex');
            const digest = crypto.createHash('sha256').update('').digest('hex');
            const canonical = ['ITZI-IIS-1', 'GET', endpoint, clientId, sid, time, nonce, digest, ''].join('\n');
            return { 'X-Tamar-IIS-Client': clientId, 'X-Tamar-IIS-Sid': sid, 'X-Tamar-IIS-Time': String(time),
                'X-Tamar-IIS-Nonce': nonce, 'X-Tamar-IIS-Signature': crypto.sign('RSA-SHA256', Buffer.from(canonical), keys.privateKey).toString('base64') };
        };
        const [first, second] = await Promise.all([start(), start()]);
        assert.deepEqual(await request(first, { 'X-IISNODE-AUTH_USER': 'synthetic', 'X-Forwarded-For': '127.0.0.1' }),
            [401, 'ITZI_WINDOWS_REQUIRED']);
        for (const authorization of ['NTLM YWJj', 'Negotiate YWJj']) {
            assert.deepEqual(await request(first, { Authorization: authorization, 'X-IISNODE-LOGON_USER': 'synthetic' }),
                [401, 'ITZI_WINDOWS_REQUIRED']);
            assert.deepEqual(await request(first, { ...sign(), Authorization: authorization }), [200, 'verified']);
        }
        assert.deepEqual(await request(first, { ...sign(), Authorization: 'Negotiate YWJj, NTLM YWJj' }),
            [401, 'ITZI_WINDOWS_REQUIRED']);
        assert.deepEqual(await request(first, { ...sign(), Authorization: '' }), [401, 'ITZI_WINDOWS_REQUIRED']);
        assert.deepEqual(await request(first, { ...sign(), 'X-ITZI-User-Token': '' }), [401, 'ITZI_WINDOWS_REQUIRED']);
        assert.deepEqual(await request(second, sign(Date.now() - 60000)), [401, 'ITZI_WINDOWS_PROOF_INVALID']);
        const headers = sign();
        const concurrent = (await Promise.all([request(first, headers), request(second, headers)])).sort((a, b) => a[0] - b[0]);
        assert.deepEqual(concurrent, [[200, 'verified'], [401, 'ITZI_WINDOWS_PROOF_REPLAY']]);
        await Promise.all([first.worker, second.worker].map(async worker => {
            const exited = once(worker, 'exit');
            worker.send('stop');
            assert.equal((await exited)[0], 0);
        }));
        const replacement = await start();
        assert.deepEqual(await request(replacement, headers), [401, 'ITZI_WINDOWS_PROOF_REPLAY']);
        assert.deepEqual(await request(replacement, sign()), [200, 'verified']);
        const broken = await start(path.join(directory, 'missing'));
        assert.deepEqual(await request(broken, sign()), [503, 'ITZI_WINDOWS_REPLAY_STORE_UNAVAILABLE']);
        assert.deepEqual(await request(broken, {}, '/api/auth/me'), [200, 'ordinary-route']);
    });

    test('Node transport refuses a remote socket even if forwarded identity headers name loopback', async () => {
        const gate = createWindowsConnectionGate({ config: { enabled: true }, authenticateWindowsConnection() { assert.fail(); } });
        const error = await new Promise(resolve => gate({
            socket: { remoteAddress: '192.0.2.15' }, headers: { 'x-forwarded-for': '127.0.0.1' }
        }, null, resolve));
        assert.equal(error.code, 'ITZI_WINDOWS_REQUIRED');
    });

    test('request logs omit integration identifiers on a rejected request and retain ordinary route paths', () => {
        const { EventEmitter } = require('node:events');
        const createLogger = require('../src/shared/middleware/requestLogger.js');
        const paths = [];
        const logger = createLogger({ info: (_event, fields) => paths.push(fields.path) });
        for (const path of ['/API/integrations/itzi/v2/technicians/A0012345/rooms', '/api/auth/me']) {
            const response = new EventEmitter();
            response.statusCode = 401;
            logger({ id: 'synthetic-request', method: 'GET', path }, response, () => {});
            response.emit('finish');
        }
        assert.deepEqual(paths, ['/api/integrations/itzi/v2', '/api/auth/me']);
    });

    test('a sweep removes only expired marker names and keeps proofs still in the replay window', async t => {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tamar-itzi-replay-sweep-'));
        t.after(() => fs.rm(directory, { recursive: true, force: true }));
        let now = Date.now();
        const expired = (now - 310000) + '-' + 'b'.repeat(64) + '.nonce';
        await fs.writeFile(path.join(directory, expired), '');
        await fs.writeFile(path.join(directory, 'unrelated.txt'), '');
        const reserve = createWindowsProofReplay(directory, () => now);
        const time = now + 20000;
        const nonce = 'c'.repeat(32);
        await reserve(clientId, nonce, time);
        assert.equal((await fs.readdir(directory)).length, 2);
        assert.equal((await fs.readdir(directory)).includes(expired), false);
        now += 31000;
        await assert.rejects(reserve(clientId, nonce, time), { code: 'ITZI_WINDOWS_PROOF_REPLAY' });
    });
}
