'use strict';
// CLI transport and published-contract tests only. Real authorization/domain
// behavior is exercised separately by the owned replica integration suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const generated = require('../scripts/write-itzi-openapi.js');
const checkedIn = require('../../docs/itzi-openapi.json');
const { validateResponse } = require('../../e2e/itzi/http-audit-contract.cjs');
const root = path.resolve(__dirname, '../..');
const base = '/api/integrations/itzi/v2';
const inquiryId = '123456789012345678901234';
const clientId = '234567890123456789012345';
const dto = (overrides = {}) => ({ id: inquiryId, ticketNumber: 'SYNTHETIC-00000001', subject: 'Public title', description: 'Public summary', status: 'OPEN', priority: 'LOW',
    createdAt: '2026-10-27T08:00:00Z', updatedAt: '2026-10-27T08:00:00Z', source: 'MANUAL', version: 7, closedAt: null, canClose: true, ...overrides });

test('Operations OpenAPI is reproducible and documents close proof, exact input and version fence', () => {
    assert.deepEqual(checkedIn, generated, 'Regenerate docs/itzi-openapi.json after generator changes');
    const close = generated.paths[base + '/me/inquiries/{inquiryId}/close'].post;
    assert.deepEqual(close.security, [{ IntegrationCredential: [], PersonAccessToken: [] }]);
    assert.deepEqual(close.requestBody.content['application/json'].schema, { $ref: '#/components/schemas/SelfCloseInput' });
    const input = generated.components.schemas.SelfCloseInput;
    assert.equal(input.additionalProperties, false); assert.deepEqual(input.required, ['expectedVersion', 'closureSummary']);
    assert.deepEqual(input.properties.expectedVersion, { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER - 1 });
    assert.equal(input.properties.closureSummary.type, 'string');
    assert.equal(input.properties.closureSummary['x-normalized-min-utf16-length'], 3);
    assert.equal(input.properties.closureSummary['x-normalized-max-utf16-length'], 5000);
    assert.match(input.properties.closureSummary.description, /NFKC/);
    assert.equal(close.parameters.some(p => p.in === 'header' && p.name.toLowerCase() === 'idempotency-key'), false);
    assert.match(close.description, /inquiries:self:close/); assert.match(close.description, /saved close version/);
    assert.match(close.description, /old retry after reopen\/another edit/);
    for (const status of [200, 400, 401, 403, 404, 409, 429, 503]) assert(close.responses[status]);
});

test('Operations PublicInquiry schema strictly allows only the new safe fields in detail/list/close', () => {
    assert.deepEqual(Object.keys(generated.components.schemas.PublicInquiry.properties).sort(), Object.keys(dto()).sort());
    for (const name of ['version', 'closedAt', 'canClose']) assert(generated.components.schemas.PublicInquiry.required.includes(name));
    const closePath = `${base}/me/inquiries/${inquiryId}/close`;
    const closed = dto({ status: 'CLOSED', version: 8, closedAt: '2026-10-27T09:00:00Z', canClose: false });
    for (const [method, route, value] of [['GET', `${base}/me/inquiries/${inquiryId}`, dto()], ['POST', closePath, closed]]) {
        assert.deepEqual(validateResponse(method, route, 200, value, generated), []);
        for (const secret of ['closureSummary', 'fieldValues', 'identityBinding', 'rawPayload', 'lastSelfClose', 'audit']) {
            assert(validateResponse(method, route, 200, { ...value, [secret]: 'never public' }, generated).some(error => error.keyword === 'additionalProperties'));
        }
        const missing = { ...value }; delete missing.canClose;
        assert(validateResponse(method, route, 200, missing, generated).some(error => error.keyword === 'required'));
    }
    const list = { items: [dto()], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false } };
    assert.deepEqual(validateResponse('GET', `${base}/me/inquiries`, 200, list, generated), []);
});

test('Operations scope update documents explicit replacement while existing manual binding still requires proven identity', () => {
    const path = '/api/itzi/clients/{clientId}/scopes';
    const update = generated.paths[path].put;
    assert.deepEqual(update.security, [{ TamarAccessToken: [] }]);
    const input = update.requestBody.content['application/json'].schema;
    assert.equal(input.additionalProperties, false); assert.deepEqual(input.required, ['expectedVersion', 'scopes']);
    assert(input.properties.scopes.items.enum.includes('inquiries:self:close'));
    assert.match(update.description, /every environment/); assert.match(update.description, /entire scopes array/); assert.match(update.description, /requires inquiries:self/);
    assert.deepEqual(validateResponse('PUT', `/api/itzi/clients/${clientId}/scopes`, 200, { success: true, data: { client: {
        id: clientId, name: 'Synthetic', active: true, scopes: ['inquiries:self', 'inquiries:self:close'], environmentIds: [], version: 2
    } } }, generated), []);
    const binding = generated.paths['/api/itzi/clients/{clientId}/manual-inquiries/{inquiryId}/binding'].put;
    assert.deepEqual(binding.security, [{ TamarAccessToken: [], PersonAccessToken: [] }]);
    assert.match(binding.description, /No automatic history backfill/);
});

async function transport(t, response) {
    const requests = [];
    const server = http.createServer(async (req, res) => {
        let raw = ''; for await (const chunk of req) raw += chunk;
        requests.push({ path: req.url, method: req.method, headers: req.headers, raw, body: raw ? JSON.parse(raw) : undefined });
        const reply = response?.(requests.at(-1), requests.length) || { status: 200, body: dto() };
        res.writeHead(reply.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(reply.body));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const tempRoot = path.resolve(os.tmpdir()), directory = fs.mkdtempSync(path.join(tempRoot, 'tamar-operations-cli-'));
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        const resolved = path.resolve(directory);
        assert(resolved.startsWith(tempRoot + path.sep) && path.basename(resolved).startsWith('tamar-operations-cli-'));
        fs.rmSync(resolved, { recursive: true, force: true });
    });
    return {
        requests, url: `http://127.0.0.1:${server.address().port}`,
        file(name, value, raw = false) { const target = path.join(directory, name); fs.writeFileSync(target, raw ? value : JSON.stringify(value)); return target; }
    };
}
const run = (script, args, env) => execFile(process.execPath, [path.join(root, 'tamar-server/scripts', script), ...args], { env: { ...process.env, ...env }, windowsHide: true, timeout: 15000 });
const fakeEnv = url => ({ ITZI_TEST_BASE_URL: url, ITZI_TEST_CREDENTIAL: 'synthetic-local-client', ITZI_TEST_USER_TOKEN: 'synthetic-local-person' });

test('fake Operations CLI reads detail and sends/replays the exact saved close body without an idempotency header', async t => {
    const server = await transport(t, req => ({ status: 200, body: req.method === 'POST' ? dto({ status: 'CLOSED', version: 8, canClose: false, closedAt: '2026-10-27T09:00:00Z' }) : dto() }));
    const raw = '{\n  "expectedVersion": 7,\n  "closureSummary": "  Ａ resolved issue  "\n}\n';
    const file = server.file('close-input.json', raw, true);
    const detail = await run('fake-itzi-client.js', ['inquiry', inquiryId], fakeEnv(server.url));
    assert.match(detail.stdout, /^200\n/); assert.equal(server.requests[0].path, `${base}/me/inquiries/${inquiryId}`); assert.equal(server.requests[0].method, 'GET');
    for (let attempt = 0; attempt < 2; attempt++) {
        const result = await run('fake-itzi-client.js', ['close', inquiryId, file], fakeEnv(server.url));
        assert.match(result.stdout, /^200\n/);
        const request = server.requests.at(-1);
        assert.equal(request.path, `${base}/me/inquiries/${inquiryId}/close`); assert.equal(request.method, 'POST'); assert.equal(request.raw, raw);
        assert.equal(request.headers.authorization, 'Bearer synthetic-local-client'); assert.equal(request.headers['x-itzi-user-token'], 'synthetic-local-person');
        assert.equal(request.headers['idempotency-key'], undefined); assert.deepEqual(request.body, { expectedVersion: 7, closureSummary: '  Ａ resolved issue  ' });
    }
    assert.equal(fs.readFileSync(file, 'utf8'), raw, 'The CLI never rewrites a saved retry command');
});

test('fake Operations CLI preserves conflict status and refuses nonlocal servers before sending', async t => {
    const server = await transport(t, () => ({ status: 409, body: { success: false, error: { code: 'VERSION_CONFLICT', message: 'Synthetic stale command' } } }));
    const file = server.file('close.json', { expectedVersion: 7, closureSummary: 'Resolved' });
    await assert.rejects(run('fake-itzi-client.js', ['close', inquiryId, file], fakeEnv(server.url)), error => { assert.equal(error.code, 1); assert.match(error.stdout, /^409\n/); assert.match(error.stdout, /VERSION_CONFLICT/); return true; });
    await assert.rejects(run('fake-itzi-client.js', ['close', inquiryId, file], fakeEnv('https://example.invalid')), error => { assert.match(error.stderr, /restricted to a local isolated test server/); return true; });
    assert.equal(server.requests.length, 1);
});

test('adding close leaves the existing intake UUID header and read commands unchanged', async t => {
    const server = await transport(t, () => ({ status: 200, body: { syntheticTransport: true } }));
    const externalRequestId = '12345678-1234-4234-8234-123456789abc';
    const file = server.file('intake.json', { externalRequestId, schemaVersion: 2, ou: '0001', subject: 'Synthetic', description: 'Synthetic description', priority: 'HIGH' });
    await run('fake-itzi-client.js', ['submit', file], fakeEnv(server.url));
    assert.equal(server.requests[0].path, `${base}/intake-requests`); assert.equal(server.requests[0].headers['idempotency-key'], externalRequestId);
    for (const [action, input, expected] of [['receipt', inquiryId, `/intake-requests/${inquiryId}`], ['recover', externalRequestId, `/intake-requests/by-external/${externalRequestId}`], ['inquiries', null, '/me/inquiries?page=1&limit=25'], ['pending', null, '/me/intake-requests?page=1&limit=25']]) {
        await run('fake-itzi-client.js', [action, ...(input ? [input] : [])], fakeEnv(server.url));
        assert.equal(server.requests.at(-1).method, 'GET'); assert.equal(server.requests.at(-1).path, base + expected); assert.equal(server.requests.at(-1).headers['idempotency-key'], undefined);
    }
});

test('admin scopes CLI uses PUT and transmits the complete scope set without rotation or person headers', async t => {
    const scopes = ['intake:write', 'intake:read', 'inquiries:self', 'inquiries:self:close'];
    const server = await transport(t, () => ({ status: 200, body: { success: true, data: { client: { id: clientId, scopes, version: 4 } } } }));
    const file = server.file('scopes.json', { clientId, expectedVersion: 3, scopes });
    const result = await run('itzi-client-admin.js', ['scopes', file], { TAMAR_ITZI_ADMIN_URL: server.url, TAMAR_ITZI_ADMIN_TOKEN: 'synthetic-local-administrator' });
    const request = server.requests[0];
    assert.equal(request.path, `/api/itzi/clients/${clientId}/scopes`); assert.equal(request.method, 'PUT');
    assert.deepEqual(request.body, { expectedVersion: 3, scopes }); assert.equal(request.headers.authorization, 'Bearer synthetic-local-administrator');
    assert.equal(request.headers['x-itzi-user-token'], undefined); assert.equal(request.headers['idempotency-key'], undefined);
    assert.deepEqual(JSON.parse(result.stdout), { client: { id: clientId, scopes, version: 4 } });
});
