'use strict';
const test = require('./helpers/activeItziContract.cjs').forFile(__filename).test;
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { OperationsProfessionalClient, SupportReportClient } = require('../../e2e/itzi/operations-professional-client.cjs');
const document = require('../scripts/write-itzi-openapi.js');
const checkedIn = require('../../docs/itzi-openapi.json');
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-professional-client-'));
const cleanup = directory => {
    const resolved = fs.realpathSync(directory);
    assert.equal(path.dirname(resolved).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase());
    assert(path.basename(resolved).startsWith('tamar-professional-client-'));
    fs.rmSync(resolved, { recursive: true, force: true });
};
const input = directory => ({ baseUrl: 'http://127.0.0.1:53123', credential: 'synthetic-test-credential', personToken: 'synthetic-person-token', type: 'inquiry', id: '123456789012345678901234', stateFile: path.join(directory, 'state.json') });
const response = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return value; } });
const dto = (command, state = 'VIEWING') => ({ sessionId: command.sessionId || '11111111-1111-4111-8111-111111111111', sequence: command.sequence, state, status: 'ACTIVE', expiresAt: new Date(Date.now() + 60000).toISOString(), serverTime: new Date().toISOString(), heartbeatSeconds: 15 });

test('professional discovery lists without a target or state file and rejects targeted work before I/O or pending-state mutation', async () => {
    const calls = [], client = new OperationsProfessionalClient({ baseUrl: 'http://127.0.0.1:53123', credential: 'synthetic-credential', personToken: 'synthetic-person',
        fetchImpl: async (url, init) => { calls.push({ url, init }); return response({ items: [], pagination: { totalItems: 0 } }); } });
    assert.equal((await client.inquiries({ status: 'OPEN', limit: 2 })).pagination.totalItems, 0);
    assert.equal(calls[0].url, 'http://127.0.0.1:53123/api/integrations/itzi/v2/professional/inquiries?status=OPEN&limit=2');
    assert.equal(client.type, null); assert.equal(client.id, null); assert.equal(client.stateFile, null);
    const before = JSON.stringify(client.data);
    for (const action of [() => client.detail(), () => client.reportMetadata(), () => client.open(), () => client.presence('heartbeat'),
        () => client.retryPresence(), () => client.prepareReport('ISSUE_REPORT', 'must-not-be-read.html', { expectedVersion: 0 }),
        () => client.report('ISSUE_REPORT', 'must-not-be-read.html', { expectedVersion: 0 }),
        () => client.replaceReport('ISSUE_REPORT', 'must-not-be-read.html', { expectedVersion: 1 }), () => client.retryReport('missing')]) {
        await assert.rejects(action(), { code: 'PROFESSIONAL_TARGET_REQUIRED' });
    }
    for (const action of [() => client.inquiry(), () => client.closeInquiry({ expectedVersion: 1, closureSummary: 'Synthetic summary' }), () => client.retryClose()]) {
        await assert.rejects(action(), { code: 'PROFESSIONAL_INQUIRY_TARGET_REQUIRED' });
    }
    assert.throws(() => client.startHeartbeats(), { code: 'PROFESSIONAL_TARGET_REQUIRED' });
    assert.equal(JSON.stringify(client.data), before); assert.equal(calls.length, 1);
    assert.throws(() => new OperationsProfessionalClient({ baseUrl: client.baseUrl, credential: 'synthetic', personToken: 'synthetic', type: 'inquiry' }), { code: 'INVALID_TARGET' });
    assert.throws(() => new SupportReportClient({ baseUrl: client.baseUrl, credential: 'synthetic' }), { code: 'INVALID_TARGET' });
});

test('discovery cannot load a targeted retry file and choosing another inquiry never retargets the frozen close command', async () => {
    const directory = temporary();
    try {
        const targeted = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async () => { throw Error('Response lost'); } });
        const command = { expectedVersion: 4, closureSummary: 'Synthetic target-specific command' };
        await assert.rejects(targeted.closeInquiry(command), { code: 'RESULT_UNKNOWN_RETRY_FROZEN_COMMAND' });
        const bytes = fs.readFileSync(input(directory).stateFile);
        const { type, id, ...discoveryOptions } = input(directory);
        assert.throws(() => new OperationsProfessionalClient(discoveryOptions), { code: 'STATE_FILE_TARGET_MISMATCH' });
        assert.throws(() => new OperationsProfessionalClient({ ...input(directory), id: '234567890123456789012345' }), { code: 'STATE_FILE_TARGET_MISMATCH' });
        const discoveryFile = path.join(directory, 'discovery.json');
        const discovery = new OperationsProfessionalClient({ ...discoveryOptions, stateFile: discoveryFile, fetchImpl: async () => response({ items: [{ id }], pagination: { totalItems: 1 } }) });
        assert.equal((await discovery.inquiries()).items[0].id, id); assert.equal(fs.existsSync(discoveryFile), false);
        assert.deepEqual(fs.readFileSync(input(directory).stateFile), bytes);
        let sent;
        const resumed = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => { sent = { url, body: init.body }; return response({ id, status: 'CLOSED', version: 5 }); } });
        await resumed.retryClose(); assert.deepEqual(JSON.parse(sent.body), command); assert(sent.url.endsWith('/' + id + '/close'));
        // Explicit discovery-state persistence is still isolated from target state.
        discovery.save();
        assert.throws(() => new OperationsProfessionalClient({ ...input(directory), stateFile: discoveryFile }), { code: 'STATE_FILE_TARGET_MISMATCH' });
    } finally { cleanup(directory); }
});

test('professional CLI inquiries sends a real targetless HTTP list request without target or state environment variables', async () => {
    const http = require('node:http'), { spawn } = require('node:child_process');
    const requests = [], server = http.createServer((request, reply) => {
        requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, person: request.headers['x-itzi-user-token'] });
        reply.writeHead(200, { 'Content-Type': 'application/json' }); reply.end(JSON.stringify({ items: [], pagination: { totalItems: 0 } }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        const env = { ...process.env, TAMAR_OPERATIONS_URL: 'http://127.0.0.1:' + server.address().port, ITZI_CREDENTIAL: 'synthetic-cli-credential', ITZI_PROFESSIONAL_TOKEN: 'synthetic-cli-person' };
        delete env.ITZI_TARGET_TYPE; delete env.ITZI_TARGET_ID; delete env.ITZI_CLIENT_STATE_FILE;
        const result = await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [path.resolve(__dirname, '../../e2e/itzi/operations-professional-client.cjs'), 'inquiries', '{"status":"OPEN","limit":2}'], { env, windowsHide: true, timeout: 10000 });
            let stdout = '', stderr = ''; child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
            child.once('error', reject); child.once('close', code => resolve({ code, stdout, stderr }));
        });
        assert.equal(result.code, 0, result.stderr); assert.equal(JSON.parse(result.stdout).pagination.totalItems, 0);
        assert.deepEqual(requests, [{ method: 'GET', url: '/api/integrations/itzi/v2/professional/inquiries?status=OPEN&limit=2', authorization: 'Bearer synthetic-cli-credential', person: 'synthetic-cli-person' }]);
        assert(!result.stdout.includes('synthetic-cli-credential')); assert(!result.stdout.includes('synthetic-cli-person')); assert.equal(result.stderr, '');
    } finally { await new Promise(resolve => server.close(resolve)); }
});

test('professional inquiry client preserves the entire close command across restart and never updates version after conflict', async () => {
    const directory = temporary(), requests = [];
    try {
        const command = { expectedVersion: 7, closureSummary: 'Synthetic closure summary', treatmentReport: { id: '123456789012345678901234', version: 2 } };
        const initial = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => { requests.push({ url, body: init.body }); throw Error('Response lost'); } });
        await assert.rejects(initial.closeInquiry(command), error => error.code === 'RESULT_UNKNOWN_RETRY_FROZEN_COMMAND');
        const resumed = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => { requests.push({ url, body: init.body }); return response({ error: { code: 'VERSION_CONFLICT' } }, 409); } });
        await assert.rejects(resumed.retryClose(), error => error.code === 'VERSION_CONFLICT');
        assert.equal(requests[0].body, requests[1].body); assert.deepEqual(JSON.parse(requests[1].body), command);
        assert.match(requests[1].url, /professional\/inquiries\/[^/]+\/close$/);
        await assert.rejects(resumed.closeInquiry({ ...command, expectedVersion: 8 }), error => error.code === 'RESOLVE_PENDING_COMMAND_FIRST');
        const saved = fs.readFileSync(input(directory).stateFile, 'utf8');
        assert(!saved.includes('synthetic-test-credential')); assert(!saved.includes('synthetic-person-token'));
        resumed.fetchImpl = async (url, init) => { requests.push({ url, body: init.body }); return response({ id: input(directory).id, status: 'CLOSED', version: 8 }); };
        assert.equal((await resumed.retryClose()).version, 8); assert.equal(requests.at(-1).body, requests[0].body);
    } finally { cleanup(directory); }
});

test('professional client preserves unknown-result open body across process restart, sequences explicitly and never retries 409 with new sequence', async () => {
    const directory = temporary(), requests = [];
    try {
        const initial = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => { requests.push({ url, body: init.body }); throw new Error('response lost'); } });
        await assert.rejects(initial.open(), error => error.code === 'RESULT_UNKNOWN_RETRY_FROZEN_COMMAND');
        const saved = fs.readFileSync(input(directory).stateFile, 'utf8');
        assert.equal(saved.includes('synthetic-test-credential'), false); assert.equal(saved.includes('synthetic-person-token'), false);
        const resumed = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => { requests.push({ url, body: init.body }); return response(dto(JSON.parse(init.body)), 201); } });
        await resumed.retryPresence();
        assert.equal(requests[0].body, requests[1].body); assert.equal(requests[0].url, requests[1].url);
        resumed.fetchImpl = async (url, init) => { requests.push({ url, body: init.body }); return response({ success: false, error: { code: 'ACTIVITY_SEQUENCE_CONFLICT' } }, 409); };
        await assert.rejects(resumed.presence('state', 'WORKING'), error => error.code === 'ACTIVITY_SEQUENCE_CONFLICT');
        const working = JSON.parse(requests.at(-1).body);
        assert.deepEqual(working, { sequence: 2, state: 'WORKING', workingReason: 'EXPLICIT_TREATMENT_MODE' });
        await assert.rejects(resumed.retryPresence(), error => error.status === 409);
        assert.equal(requests.at(-1).body, requests.at(-2).body);
        await assert.rejects(resumed.presence('heartbeat'), error => error.code === 'RESOLVE_PENDING_COMMAND_FIRST');
        assert.equal(resumed.data.session.sequence, 1);
    } finally { cleanup(directory); }
});

test('professional client retains operation ID, expected version, server treatment cycle and exact bytes across restart', async () => {
    const directory = temporary(), file = path.join(directory, 'synthetic.html'), requests = [];
    fs.writeFileSync(file, '<p>דו״ח סינתטי</p>');
    try {
        const client = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => { requests.push({ url, bytes: Buffer.from(init.body), headers: init.headers }); throw new Error('response lost'); } });
        await assert.rejects(client.report('TREATMENT_REPORT', file, { expectedVersion: 0, treatmentCycle: 4 }), error => error.code === 'RESULT_UNKNOWN_RETRY_FROZEN_COMMAND');
        const operationId = client.data.latestReportOperationByKind.TREATMENT_REPORT;
        const resumed = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => { requests.push({ url, bytes: Buffer.from(init.body), headers: init.headers }); return response({ operation: { id: operationId, reportId: '234567890123456789012345', version: 1 }, current: { id: '234567890123456789012345', kind: 'TREATMENT_REPORT', version: 1, treatmentCycle: 4 }, replayed: true, superseded: false }); } });
        await resumed.retryReport('TREATMENT_REPORT');
        assert.deepEqual(requests[0].bytes, requests[1].bytes); assert.equal(requests[0].headers['X-ITZI-Report-Id'], requests[1].headers['X-ITZI-Report-Id']);
        assert.equal(requests[1].headers['X-ITZI-Treatment-Cycle'], '4'); assert.equal(requests[1].headers['X-ITZI-Report-Version'], '0'); assert.equal(requests[1].headers['X-ITZI-Closure-Version'], undefined); assert.equal(requests[1].headers['Content-Type'], 'text/html; charset=utf-8');
        const saved = fs.readFileSync(input(directory).stateFile, 'utf8'); assert.equal(saved.includes('<p>'), false); assert.equal(saved.includes('synthetic-test-credential'), false);
        fs.writeFileSync(file, '<p>changed after receipt loss</p>');
        await assert.rejects(resumed.retryReport('TREATMENT_REPORT'), error => error.code === 'FROZEN_REPORT_CHANGED');
        assert.equal(requests.length, 2);
    } finally { cleanup(directory); }
});

test('explicit replacement uses new operation; retry A after B retains B current and never guesses version after 409', async () => {
    const directory = temporary(), a = path.join(directory, 'a.html'), b = path.join(directory, 'b.html'), calls = [];
    fs.writeFileSync(a, '<p>A</p>'); fs.writeFileSync(b, '<p>B</p>');
    const reportId = '234567890123456789012345'; let current, firstOperation;
    try {
        const client = new OperationsProfessionalClient({ ...input(directory), fetchImpl: async (url, init) => {
            calls.push({ url, headers: init.headers, body: Buffer.from(init.body).toString() });
            const operationId = init.headers['X-ITZI-Report-Id'], expected = Number(init.headers['X-ITZI-Report-Version']);
            if (operationId === firstOperation) return response({ operation: { id: operationId, reportId, version: 1 }, current, replayed: true, superseded: current.version !== 1 });
            if (expected !== (current?.version || 0)) return response({ error: { code: 'REPORT_VERSION_CONFLICT' } }, 409);
            current = { id: reportId, kind: 'ISSUE_REPORT', version: expected + 1 };
            if (!firstOperation) { firstOperation = operationId; throw Error('A committed but response lost'); }
            return response({ operation: { id: operationId, reportId, version: current.version }, current, replayed: false, superseded: false }, 201);
        } });
        await assert.rejects(client.report('ISSUE_REPORT', a, { expectedVersion: 0 }), { code: 'RESULT_UNKNOWN_RETRY_FROZEN_COMMAND' });
        const replacement = await client.replaceReport('ISSUE_REPORT', b, { expectedVersion: 1 }); assert.equal(replacement.current.version, 2);
        assert.notEqual(calls[0].headers['X-ITZI-Report-Id'], calls[1].headers['X-ITZI-Report-Id']);
        const replay = await client.retryReport(firstOperation); assert.equal(replay.operation.version, 1); assert.equal(replay.current.version, 2); assert.equal(replay.superseded, true);
        assert.equal(client.data.currentReports.ISSUE_REPORT.version, 2); assert.equal(calls[2].body, '<p>A</p>'); assert.equal(calls[2].headers['X-ITZI-Report-Version'], '0');
        await assert.rejects(client.replaceReport('ISSUE_REPORT', a, { expectedVersion: 1 }), { status: 409 });
        const staleOperation = client.data.latestReportOperationByKind.ISSUE_REPORT; await assert.rejects(client.retryReport(staleOperation), { status: 409 });
        assert.equal(calls.at(-1).headers['X-ITZI-Report-Id'], calls.at(-2).headers['X-ITZI-Report-Id']); assert.equal(calls.at(-1).headers['X-ITZI-Report-Version'], '1');
        assert.equal(calls.some(call => call.url.endsWith('/reports') && !call.body), false);
    } finally { cleanup(directory); }
});

test('Support report example sends only credential, reads owned metadata, and refuses professional operations', async () => {
    const directory = temporary(), file = path.join(directory, 'issue.html'), calls = []; fs.writeFileSync(file, '<p>Support</p>');
    try {
        const client = new SupportReportClient({ ...input(directory), fetchImpl: async (url, init) => { calls.push({ url, init }); return response({ items: [], currentCycle: 0 }); } });
        await client.reportMetadata(); assert.match(calls[0].url, /\/v2\/intake-requests\/[^/]+\/reports$/);
        await client.report('ISSUE_REPORT', file, { expectedVersion: 0 }); assert.match(calls[1].url, /\/intake-requests\/[^/]+\/reports\/ISSUE_REPORT$/);
        assert.equal(calls[1].init.headers['X-ITZI-User-Token'], undefined);
        await assert.rejects(client.open(), { code: 'SUPPORT_REPORT_CLIENT_HAS_NO_PRESENCE' });
        await assert.rejects(client.report('TREATMENT_REPORT', file, { expectedVersion: 0, treatmentCycle: 0 }), { code: 'SUPPORT_REPORT_CLIENT_ISSUE_ONLY' });
        assert.equal(calls.length, 2);
    } finally { cleanup(directory); }
});

test('professional contract is reproducible and keeps requester DTO free of names/reports while documenting raw binary upload and professional scope', () => {
    assert.deepEqual(document, checkedIn);
    assert(!Object.hasOwn(document.components.schemas.PublicInquiry.properties, 'reports'));
    assert(!Object.hasOwn(document.components.schemas.PublicInquiry.properties, 'professionals'));
    const path = '/api/integrations/itzi/v2/professional/inquiries/{id}/reports/{kind}';
    const operation = document.paths[path].post;
    assert.deepEqual(operation.security, [{ IntegrationCredential: [], ProfessionalAccessToken: [] }]);
    assert.deepEqual(Object.keys(operation.requestBody.content), ['text/html']);
    assert.equal(operation.requestBody.content['text/html'].schema['x-max-original-bytes-default'], 5242880);
    for (const status of [200, 201, 400, 401, 403, 404, 409, 413, 415, 422, 429, 503]) assert(operation.responses[status]);
    assert(document.components.schemas.ClientInput.properties.scopes.items.enum.includes('professional:reports'));
    assert.match(document.components.securitySchemes.ProfessionalAccessToken.description, /itzi:professional/);
});
