// Test-only IIS attestation generator. No Windows/IIS handshake is simulated.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const api = require('./fixture.cjs');
async function application(options = {}) {
    const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const windows = { keys, clientId: null };
    const nonceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-itzi-proof-test-'));
    let runtime;
    try {
        runtime = await api.application({ ...options, itziWindowsTrust: { nonceDirectory,
            readTrust: () => ({ version: 1, clientId: windows.clientId, publicKey: keys.publicKey.export({ format: 'jwk' }) }) } });
    } catch (error) {
        fs.rmSync(nonceDirectory, { recursive: true, force: true });
        throw error;
    }
    runtime.server.once('close', () => fs.rmSync(nonceDirectory, { recursive: true, force: true }));
    runtime.windows = windows;
    return runtime;
}
async function createFixture(runtime, options) {
    const fixture = await api.createFixture(runtime, options);
    runtime.windows.clientId = fixture.client.id;
    return fixture;
}
function proof(runtime, pathname, options = {}) {
    const method = options.method || 'GET';
    const rawBody = options.rawBody ?? (options.body === undefined ? '' : JSON.stringify(options.body));
    const client = options.connectionId || runtime.windows.clientId;
    const sid = options.sid || 'S-1-5-21-111-222-333-9999', time = String(options.time || Date.now()), nonce = options.nonce || crypto.randomBytes(16).toString('hex');
    const canonical = ['ITZI-IIS-1', method, pathname, client, sid, time, nonce, crypto.createHash('sha256').update(rawBody).digest('hex'), options.headers?.['Idempotency-Key'] || ''].join('\n');
    return { 'X-Tamar-IIS-Client': client, 'X-Tamar-IIS-Sid': sid, 'X-Tamar-IIS-Time': time, 'X-Tamar-IIS-Nonce': nonce,
        'X-Tamar-IIS-Signature': crypto.sign('RSA-SHA256', Buffer.from(canonical), runtime.windows.keys.privateKey).toString('base64') };
}
function request(runtime, pathname, options = {}) {
    if (!pathname.startsWith('/api/integrations/itzi/v2/')) return api.request(runtime, pathname, options);
    const rawBody = options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
    return api.request(runtime, pathname, { ...options, rawBody, headers: { ...(options.skipWindows ? {} : proof(runtime, pathname, options)), ...options.headers } });
}
function ingest(runtime, f, payload = api.body(f), options, legacyOptions) {
    // Keep old test call positions explicit; a supplied person token is still
    // sent and rejected, never silently promoted into a Windows identity.
    const overrides = legacyOptions || (options && typeof options === 'object' ? options : {});
    return request(runtime, '/api/integrations/itzi/v2/intake-requests', { method: 'POST', body: payload,
        ...(typeof options === 'string' ? { personToken: options } : {}), headers: { 'Idempotency-Key': payload.externalRequestId }, ...overrides });
}
module.exports = { ...api, application, createFixture, request, ingest, proof };
