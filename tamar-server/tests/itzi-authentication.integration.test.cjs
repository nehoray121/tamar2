'use strict';
const assert = require('node:assert/strict');
const { before, after, beforeEach, test } = require('node:test');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/windows-fixture.cjs');
const User = require('../src/modules/users/models/User.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const { Intake, Client } = require('../src/modules/itzi/models.js');
const prefix = '/api/integrations/itzi/v2', intakeUrl = prefix + '/intake-requests';
const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.data || r.body; };
let runtime;
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); });
beforeEach(db.clearTestCollections);
after(async () => { await new Promise(resolve => runtime.server.close(resolve)); await db.dropAndDisconnectTestDatabase(); });

test('Windows proof only: nonexistent requester returns 201 PENDING, identical retry returns 200, no account or application credential is created', async () => {
    const f = await api.createFixture(runtime); ok(await api.configure(runtime, f));
    assert.equal(f.credential, undefined); assert.equal(f.client.authenticationMode, 'WINDOWS_NEGOTIATE');
    await Environment.updateOne({ _id: f.environment._id }, { $set: { ou: '0000000001' } }); f.environment.ou='0000000001';
    const requester={claimedPersonalNumber:'0000000712',displayName:'פונה ITZ ללא חשבון בתמר',phone:'0501234567'};
    assert.equal(await User.countDocuments({personalNumber:requester.claimedPersonalNumber}),0);
    const users=await User.countDocuments({}), payload=api.body(f,{requester});
    const response=await api.ingest(runtime,f,payload), receipt=ok(response,201);
    assert.equal(receipt.status,'PENDING'); assert.equal(receipt.linkedInquiryId,null); assert.equal(await Ticket.countDocuments({}),0);
    const row=await Intake.findById(receipt.intakeRequestId).lean(); assert.deepEqual(row.rawPayload,payload);
    assert.equal(row.identityBinding??null,null); assert.equal(row.submittedBy??null,null);
    assert.equal(ok(await api.ingest(runtime,f,payload)).intakeRequestId,receipt.intakeRequestId); assert.equal(await Intake.countDocuments({}),1);
    const review=ok(await api.detail(runtime,f,receipt)); assert.deepEqual(review.rawPayload.requester,requester);
    const approved=ok(await api.approval(runtime,f,review)); const ticket=await Ticket.findById(approved.linkedInquiryId).lean();
    assert.equal(ticket.fieldValues.customerId,requester.claimedPersonalNumber); assert.equal(ticket.fieldValues.customerName,requester.displayName);
    assert.equal(ticket.fieldValues.phone,requester.phone); assert.equal(ticket.priority,'LOW'); assert.equal(await User.countDocuments({}),users);
});
test('Windows intake preserves requester validation and rejects malformed codes without user lookup', async () => {
    const f=await api.createFixture(runtime);
    for(const code of [12345,'12-34','א123','12345678901','']){
        const r=await api.ingest(runtime,f,api.body(f,{requester:{claimedPersonalNumber:code}})); assert.equal(r.status,422); assert.equal(r.body.code,'INVALID_ITZI_FIELD');
    }
    assert.equal(await Intake.countDocuments({}),0);
});
test('No authentication, old Bearer, normal Tamar JWT, direct Negotiate and forged Windows names are rejected', async () => {
    const f=await api.createFixture(runtime), payload=api.body(f,{requester:{claimedPersonalNumber:f.users.super.personalNumber}});
    for(const authorization of [undefined,'Bearer itzi_'+'x'.repeat(43),'Bearer '+f.users.super.token,'Negotiate ZmFrZQ==']){
        const r=await api.request(runtime,intakeUrl,{skipWindows:true,method:'POST',body:payload,headers:{'Idempotency-Key':payload.externalRequestId,...(authorization?{Authorization:authorization}:{}),'X-Windows-User':'DOMAIN\\admin','X-IISNODE-AUTH_USER':'DOMAIN\\admin'}});
        assert.equal(r.status,401); assert.equal(r.headers.get('www-authenticate'),'Negotiate');
    }
    // Even a valid bridge proof cannot introduce a second authentication route.
    assert.equal((await api.ingest(runtime,f,payload,{headers:{'Idempotency-Key':payload.externalRequestId,Authorization:'Bearer itzi_'+'x'.repeat(43)}})).status,401);
    assert.equal(await Intake.countDocuments({}),0);
});
test('Proof binds exact raw bytes, path, idempotency key, signer and time; duplicate proof is rejected', async () => {
    const f=await api.createFixture(runtime), body=api.body(f), options={method:'POST',body,headers:{'Idempotency-Key':body.externalRequestId}};
    const headers={...api.proof(runtime,intakeUrl,options),...options.headers};
    const raw=(opts={})=>api.request(runtime,intakeUrl,{...options,skipWindows:true,...opts,headers:{...headers,...opts.headers}});
    assert.equal((await raw({body:{...body,subject:'tampered'}})).status,401);
    assert.equal((await raw({headers:{'Idempotency-Key':'00000000-0000-4000-8000-000000000000'}})).status,401);
    assert.equal((await raw({headers:{'X-Tamar-IIS-Signature':'A'.repeat(342)+'=='}})).status,401);
    assert.equal((await api.request(runtime,intakeUrl,{...options,skipWindows:true,headers:{...api.proof(runtime,intakeUrl,{...options,time:Date.now()-60000}),...options.headers}})).status,401);
    ok(await raw(),201); const replay=await raw(); assert.equal(replay.status,401); assert.equal(replay.body.code,'ITZI_WINDOWS_PROOF_REPLAY');
    // A real HTTP retry obtains a NEW IIS proof, preserving the frozen body/ID.
    assert.equal(ok(await api.ingest(runtime,f,body)).status,'PENDING');
});
test('Connection OU scopes and receipt isolation remain independent of requester data', async () => {
    const f=await api.createFixture(runtime,{foreign:true});
    assert.equal((await api.ingest(runtime,f,api.body(f,{ou:f.graphs[2].environment.ou}))).status,403);
    const receipt=ok(await api.ingest(runtime,f),201); ok(await api.request(runtime,intakeUrl+'/'+receipt.intakeRequestId));
    const second=await runtime.services.itziService.registerClient(f.users.super.id,{name:'second Windows connection',environmentIds:[api.id(f.environment)],scopes:['intake:read','intake:write']});
    runtime.windows.clientId=second.client.id;
    assert.equal((await api.request(runtime,intakeUrl+'/'+receipt.intakeRequestId)).status,404);
});
test('Legacy credential hash/expiry has no authority; same persistent connection retains its replay namespace', async () => {
    const f=await api.createFixture(runtime), payload=api.body(f), receipt=ok(await api.ingest(runtime,f,payload),201);
    await Client.updateOne({_id:f.client.id},{$set:{credentialHash:'0'.repeat(64),expiresAt:new Date('2000-01-01')}});
    assert.equal(ok(await api.ingest(runtime,f,payload)).intakeRequestId,receipt.intakeRequestId);
    assert.equal((await api.ingest(runtime,f,{...payload,subject:'changed'})).status,409);
    await Client.updateOne({_id:f.client.id},{$set:{active:false}});
    assert.equal((await api.ingest(runtime,f,payload)).status,403); assert.equal(await Intake.countDocuments({}),1);
});
test('Missing routing remains PENDING NEEDS_CONFIGURATION; read permission and rate limit are enforced', async () => {
    const f=await api.createFixture(runtime), receipt=ok(await api.ingest(runtime,f),201);
    assert.equal(receipt.routeStatus,'NEEDS_CONFIGURATION');
    await Client.updateOne({_id:f.client.id},{$set:{scopes:['intake:write']}});
    assert.equal((await api.request(runtime,intakeUrl+'/'+receipt.intakeRequestId)).status,403);
    const previous=runtime.services.itziService.config.rateLimitPerMinute; runtime.services.itziService.config.rateLimitPerMinute=1;
    try { const r=await api.ingest(runtime,f); assert.equal(r.status,429); assert.equal(r.headers.get('retry-after'),'60'); }
    finally { runtime.services.itziService.config.rateLimitPerMinute=previous; }
});
test('Normal Tamar login and approval remain protected; external /me/professional have no Bearer fallback', async () => {
    const f=await api.createFixture(runtime); ok(await api.configure(runtime,f));
    ok(await api.request(runtime,'/api/auth/me',{token:f.users.super.token}));
    assert.equal((await api.request(runtime,'/api/auth/me',{headers:api.proof(runtime,'/api/auth/me')})).status,401);
    for(const route of ['/me/inquiries','/professional/rooms']) {
        assert.equal((await api.request(runtime,prefix+route)).status,404);
        assert.equal((await api.request(runtime,prefix+route,{headers:{Authorization:'Bearer itzi_'+'x'.repeat(43)}})).status,401);
    }
    const receipt=ok(await api.ingest(runtime,f),201), review=ok(await api.detail(runtime,f,receipt));
    assert.equal((await api.request(runtime,'/api/itzi/intake-requests/'+receipt.intakeRequestId+'/approve',{method:'POST',body:{expectedVersion:review.version,routingVersion:review.routingVersion},headers:api.proof(runtime,intakeUrl)})).status,401);
    ok(await api.approval(runtime,f,review));
});
test('Connection administration never issues or rotates application credentials', async () => {
    const f=await api.createFixture(runtime);
    const created=ok(await api.request(runtime,'/api/itzi/clients',{token:f.users.super.token,method:'POST',body:{name:'Windows policy',environmentIds:[api.id(f.environment)],scopes:['intake:read','intake:write']}}),201);
    assert.deepEqual(Object.keys(created),['client']); assert.equal(created.client.authenticationMode,'WINDOWS_NEGOTIATE');
    assert.equal((await api.request(runtime,'/api/itzi/clients/'+f.client.id+'/rotate',{token:f.users.super.token,method:'POST',body:{expectedVersion:f.client.version}})).status,410);
});
