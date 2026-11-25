'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { test, before, after, beforeEach } = require('node:test');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, body, request, ingest, configure, detail, approval } = require('../../e2e/itzi/windows-fixture.cjs');
const { Intake, Directory, Link } = require('../src/modules/itzi/models.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
let runtime;
before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => { await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });
async function loseCommittedResponse(action) {
    let forwarded = 0, upstreamStatus, upstreamBody;
    const relay = http.createServer((incoming, outgoing) => {
        forwarded++;
        const upstream = http.request(new URL(incoming.url, runtime.baseUrl), { method: incoming.method, headers: incoming.headers }, response => {
            upstreamStatus = response.statusCode; const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => { upstreamBody = JSON.parse(Buffer.concat(chunks)); outgoing.socket.destroy(); });
        });
        upstream.on('error', error => outgoing.destroy(error)); incoming.pipe(upstream);
    }).listen(0, '127.0.0.1');
    await new Promise(resolve => relay.once('listening', resolve));
    try {
        await assert.rejects(action({ ...runtime, baseUrl: `http://127.0.0.1:${relay.address().port}` }), /fetch failed|socket|network/i);
        assert.equal(forwarded, 1, 'The broken HTTP exchange forwarded one real request');
        return { status: upstreamStatus, body: upstreamBody };
    } finally { relay.closeAllConnections(); await new Promise(resolve => relay.close(resolve)); }
}
test('response loss after committed ingestion: external UUID recovery and retry return the same single persisted receipt', async () => {
    const f = await createFixture(runtime); const payload = body(f);
    const lost = await loseCommittedResponse(relay => ingest(relay, f, payload));
    assert.equal(lost.status, 201); assert.equal(await Intake.countDocuments({}), 1); assert.equal(await Directory.countDocuments({}), 1);
    const recovered = await request(runtime, '/api/integrations/itzi/v2/intake-requests/by-external/' + payload.externalRequestId, { credential: f.credential });
    assert.equal(recovered.status, 200); assert.equal(recovered.body.intakeRequestId, lost.body.intakeRequestId);
    const replay = await ingest(runtime, f, payload); assert.equal(replay.status, 200); assert.deepEqual(replay.body, recovered.body);
    assert.equal(await Intake.countDocuments({}), 1); assert.equal(await Ticket.countDocuments({}), 0);
});
test('response loss after committed approval: retry returns the same Ticket/number and one source link', async () => {
    const f = await createFixture(runtime); assert.equal((await configure(runtime, f)).status, 200);
    const receipt = await ingest(runtime, f); const current = await detail(runtime, f, receipt.body);
    const lost = await loseCommittedResponse(relay => approval(relay, f, current.data, {}, 'manager'));
    assert.equal(lost.status, 200); assert.equal(lost.body.data.status, 'APPROVED');
    assert.equal(await Ticket.countDocuments({}), 1); assert.equal(await Link.countDocuments({}), 1);
    const replay = await approval(runtime, f, current.data, {}, 'manager'); assert.equal(replay.status, 200);
    assert.equal(replay.data.linkedInquiryId, lost.body.data.linkedInquiryId);
    assert.equal(replay.data.linkedInquiryNumber, lost.body.data.linkedInquiryNumber);
    assert.equal(await Ticket.countDocuments({}), 1); assert.equal(await Link.countDocuments({}), 1);
});
