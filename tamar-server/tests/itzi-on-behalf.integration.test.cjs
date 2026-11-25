'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const fs = require('node:fs'), path = require('node:path');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/fixture.cjs');
const { id } = api;
const factory = require('../src/infrastructure/database/modelFactory.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const History = require('../src/modules/tickets/models/TicketHistory.js');
const { SlaEvent } = require('../src/modules/sla/slaSchemas.js');
const { Intake, Link, Client } = require('../src/modules/itzi/models.js');
const { validateResponse } = require('../../e2e/itzi/http-audit-contract.cjs');
const openApi = JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../docs/itzi-openapi.json'),'utf8'));
const PUBLIC_KEYS = ['id','ticketNumber','subject','description','status','priority','createdAt','updatedAt','source','version','closedAt','canClose'].sort();
const prefix = '/api/integrations/itzi/v2';
const evidence = { kind: 'real HTTP and owned Mongo; synthetic signed identities', tests: [], requests: [], records: {}, responseSchemaChecks: 0, orgIdentityProviderTested: false, actualItziClientTested: false };
let runtime, activeCase;
const save = () => { if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'on-behalf-evidence.json'), JSON.stringify(evidence, null, 2)); };
const redact = value => Array.isArray(value) ? value.map(redact) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k,v]) => [k, /token|credential|password|secret|authorization/i.test(k) ? '[REDACTED]' : redact(v)])) : typeof value === 'string' ? value.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED JWT]') : value;
async function call(url, options = {}) {
    const response = await api.request(runtime, url, options);
    evidence.requests.push(redact({ test: activeCase, method: options.method || 'GET', path: url,
        headers: Object.fromEntries(Object.entries(options.headers || {}).filter(([name]) => /^(idempotency-key|if-match|content-type)$/i.test(name))),
        requestBody: options.body, status: response.status, responseBody: response.body }));
    if (url.startsWith('/api/itzi/') || url.startsWith('/api/integrations/itzi/')) {
        assert.deepEqual(validateResponse(options.method || 'GET',url,response.status,response.body,openApi),[],`Response contract: ${options.method || 'GET'} ${url} ${response.status}`);
        evidence.responseSchemaChecks += 1;
    }
    save(); return response;
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.data ?? r.body; };
const denied = (r, status, code) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (code) assert.equal((r.body.error || r.body).code, code); return r; };
function record(name, value) { evidence.records[name] = JSON.parse(JSON.stringify(value)); save(); }
function scenario(name, fn) { test(name, async () => { activeCase = name; const at = Date.now(); try { await fn(); evidence.tests.push({ name, status: 'PASS', elapsedMs: Date.now() - at }); } catch (e) { evidence.tests.push({ name, status: 'FAIL', message: e.stack, elapsedMs: Date.now() - at }); throw e; } finally { save(); } }); }
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); });
beforeEach(db.clearTestCollections);
after(async () => {
    await runtime?.services.itziOperations.activity.stop(); runtime?.services.itziOperations.realtimePublisher.stop();
    if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
    evidence.pass = evidence.tests.filter(t => t.status === 'PASS').length; evidence.fail = evidence.tests.length - evidence.pass; save();
    await db.dropAndDisconnectTestDatabase();
});
async function scopes(f, desired) {
    const r = await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: { expectedVersion: f.client.version, scopes: desired } });
    if (r.status === 200) f.client = r.data.client || r.data; return r;
}
async function fixture({ grant = true, foreign = false } = {}) {
    const f = await api.createFixture(runtime, { foreign });
    f.subjectA = 'on-behalf-submitter-' + f.sequence; f.subjectB = 'on-behalf-requester-' + f.sequence;
    const claims = { personalNumber: '0000123', extraClaims: { scope: 'itzi:self', name: 'אותו שם תצוגה' } };
    f.personA = await api.person(f.subjectA, claims); f.personB = await api.person(f.subjectB, claims);
    f.personC = await api.person('on-behalf-replacement-' + f.sequence, claims);
    if (grant) ok(await scopes(f, [...f.client.scopes, 'intake:on-behalf', 'inquiries:self:close']));
    f.route = ok(await call(api.configPath(f), { token: f.users.super.token, method: 'PUT', body: api.configInput(f) }));
    return f;
}
function input(f, overrides = {}) { return api.body(f, { subject: 'Synthetic on-behalf public issue', description: 'Useful short source description; reported by text is not proof.', requester: { claimedPersonalNumber: '0000123', displayName: 'אותו שם תצוגה', phone: '0501111111' },
    device: { hostname: 'AFFECTED-PC-B', os: 'Reported OS B', appVersion: 'Support 3.3.15' },
    diagnostics: [{ code: 'AFFECTED_NETWORK', result: 'failed', summary: 'Affected computer diagnostic, never sender diagnostic' }],
    submission: { mode: 'ON_BEHALF', deviceRelationship: 'OTHER_DEVICE', diagnosticsSource: 'AFFECTED_DEVICE', sendingDevice: { hostname: 'SENDING-PC-A', os: 'Sender OS A' } }, ...overrides }); }
const ingest = (f, body, personToken = f.personA) => call(prefix + '/intake-requests', { credential: f.credential, personToken, method: 'POST', body, headers: { 'Idempotency-Key': body.externalRequestId } });
const detail = (f, intakeId, actor = 'manager') => call(`/api/itzi/intake-requests/${intakeId}`, { token: f.users[actor].token });
const ownList = (f, personToken) => call(prefix + '/me/inquiries', { credential: f.credential, personToken });
const ownDetail = (f, ticketId, personToken) => call(prefix + '/me/inquiries/' + ticketId, { credential: f.credential, personToken });
const ownClose = (f, ticketId, body, personToken) => call(prefix + '/me/inquiries/' + ticketId + '/close', { credential: f.credential, personToken, method: 'POST', body });
const bind = (f, intakeId, body, personToken = f.personB, actor = 'super', revoke = false) => call(`/api/itzi/intake-requests/${intakeId}/requester-binding${revoke ? '/revoke' : ''}`, { token: f.users[actor].token, personToken: revoke ? undefined : personToken, method: revoke ? 'POST' : 'PUT', body });
async function approve(f, intakeId) {
    const review = ok(await detail(f, intakeId));
    return ok(await call(`/api/itzi/intake-requests/${intakeId}/approve`, { token: f.users.manager.token, method: 'POST', body: { expectedVersion: review.version, routingVersion: review.routingVersion } }));
}
async function prepare(f, { bound = false, approved = false, payload = input(f) } = {}) {
    const receipt = ok(await ingest(f, payload), 201), intakeId = receipt.intakeRequestId;
    if (bound) { const row = ok(await detail(f, intakeId)); ok(await bind(f, intakeId, { expectedVersion: row.version })); }
    const accepted = approved ? await approve(f, intakeId) : null;
    return { payload, receipt, intakeId, ticketId: accepted?.linkedInquiryId, intake: await Intake.findById(intakeId).lean() };
}
async function snapshot(ticketId) {
    const ticket = await Ticket.findById(ticketId).lean(), Notification = await factory.modelForEnvironment('CustomerNotification', ticket.storageEnvironmentId);
    return { ticket, link: await Link.findOne({ ticketId }).lean(), history: await History.find({ ticketId }).sort({ _id: 1 }).lean(),
        sla: await SlaEvent.find({ ticketId }).sort({ _id: 1 }).lean(), notifications: await Notification.find({ ticketId, recordKind: 'CUSTOMER_EMAIL' }).sort({ _id: 1 }).lean() };
}
function counts(s) { return { closedHistory: s.history.filter(x => x.eventType === 'TICKET_CLOSED').length, closedSla: s.sla.filter(x => x.kind === 'CLOSED').length, closedNotifications: s.notifications.filter(x => x.eventType === 'CLOSED').length }; }
function publicDto(dto) { assert.deepEqual(Object.keys(dto).sort(), PUBLIC_KEYS); for (const key of ['submittedBy','requestContext','identityKey','reports','professionals','rawPayload']) assert.equal(Object.hasOwn(dto,key), false); }
function sourceUnchanged(before, after) { for (const key of ['rawPayload','payloadFingerprint','submittedBy','managedBindings','identityBinding']) assert.deepEqual(after[key], before[key], key); }
async function sla(f) {
    const policy = { mode: 'select', fieldId: 'priority', options: ['LOW','MEDIUM','HIGH','CRITICAL'].map(value => ({ value, duration: { value: 2, unit: 'days' } })) };
    const preview = ok(await call(`/api/sla/rooms/${id(f.rooms[0])}/preview`, { token: f.users.super.token, method: 'POST', body: { policy } }));
    ok(await call(`/api/sla/rooms/${id(f.rooms[0])}`, { token: f.users.super.token, method: 'PUT', body: { policy, expectedVersion: preview.expectedVersion, settingsVersion: preview.settingsVersion, previewToken: preview.previewToken } }));
}

scenario('OB01 legacy SELF and explicit SELF retain identity semantics without auto-granting on-behalf scope', async () => {
    const f = await fixture({ grant: false }); assert.equal(f.client.scopes.includes('intake:on-behalf'), false);
    const ids = [];
    for (const explicit of [false,true]) {
        const payload = api.body(f, explicit ? { submission: { mode: 'SELF' } } : {});
        const receipt = ok(await ingest(f, payload), 201), before = await Intake.findById(receipt.intakeRequestId).lean();
        assert.equal(before.identityBinding.subject, f.subjectA); assert.ok(!before.requesterBinding);
        const accepted = await approve(f, receipt.intakeRequestId); ids.push(accepted.linkedInquiryId);
        publicDto(ok(await ownDetail(f, accepted.linkedInquiryId, f.personA)));
        denied(await ownDetail(f, accepted.linkedInquiryId, f.personB),404,'ITZI_INQUIRY_NOT_FOUND');
        ok(await ingest(f, payload)); sourceUnchanged(before, await Intake.findById(receipt.intakeRequestId).lean());
    }
    assert.deepEqual(ok(await ownList(f,f.personA)).items.map(x=>x.id).sort(), ids.sort());
    record('self-compatibility', { ids, scopes: f.client.scopes });
});

scenario('OB02 explicit on-behalf scope, signed submitter and configured trust fail closed before writes', async () => {
    const f = await fixture({ grant: false });
    denied(await ingest(f,input(f)),403,'ITZI_ON_BEHALF_FORBIDDEN');
    denied(await scopes(f,['intake:on-behalf']),400,'INVALID_ITZI_CLIENT');
    ok(await scopes(f,[...f.client.scopes,'intake:on-behalf']));
    denied(await ingest(f,input(f),null),401,'ITZI_USER_IDENTITY_REQUIRED');
    denied(await ingest(f,input(f),await api.person(f.subjectA,{ audience: 'wrong-audience' })),401,'INVALID_ITZI_USER_TOKEN');
    const identity = runtime.config.itzi.identity;
    try { runtime.config.itzi.identity = null; denied(await ingest(f,input(f)),503,'ITZI_IDENTITY_NOT_CONFIGURED'); } finally { runtime.config.itzi.identity = identity; }
    assert.equal(await Intake.countDocuments({}),0); assert.equal(await Ticket.countDocuments({}),0);
    const valid = await prepare(f); assert.equal(valid.intake.submittedBy.subject,f.subjectA); assert.ok(!valid.intake.identityBinding); assert.ok(!valid.intake.requesterBinding);
    record('authority-gates', { accepted: valid.receipt, source: valid.intake.rawPayload, submitter: valid.intake.submittedBy, nativeIntakeCount: await Intake.countDocuments({}) });
});

scenario('OB03 approving reported B never grants A or B ownership; scoped verified binding, reassignment and revoke control later access', async () => {
    const f = await fixture(), item = await prepare(f,{approved:true}), before = item.intake;
    for (const token of [f.personA,f.personB]) { assert.equal(ok(await ownList(f,token)).items.length,0); denied(await ownDetail(f,item.ticketId,token),404,'ITZI_INQUIRY_NOT_FOUND'); denied(await ownClose(f,item.ticketId,{ expectedVersion:1,closureSummary:'Not yet verified owner' },token),404,'ITZI_INQUIRY_NOT_FOUND'); }
    let review = ok(await detail(f,item.intakeId,'super')), ticket = await Ticket.findById(item.ticketId).lean();
    assert.equal(review.requestContext.requesterVerification.status,'UNVERIFIED'); assert.equal(review.requestContext.submittedBy.subject,f.subjectA);
    const command = { expectedVersion: review.version, expectedTicketVersion: ticket.version };
    denied(await bind(f,item.intakeId,command,f.personB,'manager'),403);
    denied(await bind(f,item.intakeId,command,null),401,'ITZI_USER_IDENTITY_REQUIRED');
    denied(await bind(f,item.intakeId,{...command,claimedPersonalNumber:'0000123'}),400,'UNKNOWN_ITZI_FIELD');
    let context = ok(await bind(f,item.intakeId,command));
    assert.equal(context.requesterVerification.identity.subject,f.subjectB); assert.equal(context.requesterVerification.status,'VERIFIED');
    publicDto(ok(await ownDetail(f,item.ticketId,f.personB))); denied(await ownDetail(f,item.ticketId,f.personA),404,'ITZI_INQUIRY_NOT_FOUND');
    denied(await bind(f,item.intakeId,command,f.personC),409,'ITZI_VERSION_CONFLICT');
    context = ok(await bind(f,item.intakeId,{expectedVersion:context.intakeVersion,expectedTicketVersion:context.ticketVersion},f.personC));
    denied(await ownDetail(f,item.ticketId,f.personB),404,'ITZI_INQUIRY_NOT_FOUND'); publicDto(ok(await ownDetail(f,item.ticketId,f.personC)));
    context = ok(await bind(f,item.intakeId,{expectedVersion:context.intakeVersion,expectedTicketVersion:context.ticketVersion},null,'super',true));
    assert.equal(context.requesterVerification.status,'REVOKED'); denied(await ownDetail(f,item.ticketId,f.personC),404,'ITZI_INQUIRY_NOT_FOUND');
    sourceUnchanged(before,await Intake.findById(item.intakeId).lean());
    const internal = ok(await call(`/api/itzi/inquiries/${item.ticketId}/request-context`,{token:f.users.manager.token}));
    assert.equal(internal.requesterVerification.status,'REVOKED'); assert.equal(internal.capabilities.canManageRequesterBinding,false);
    record('approval-does-not-verify', { before, context: internal, after: await snapshot(item.ticketId) });
});

scenario('OB04 verified B before approval becomes sole requester; B close uses shared lifecycle exactly once without any file', async () => {
    const f = await fixture(); await sla(f);
    const item = await prepare(f,{bound:true,approved:true}), before = await snapshot(item.ticketId);
    assert.equal(before.link.requesterBinding.subject,f.subjectB); assert.ok(!before.link.identityBinding);
    assert.equal(id(before.ticket.createdBy),f.users.manager.id); assert.equal(before.ticket.priority,'LOW');
    denied(await ownClose(f,item.ticketId,{expectedVersion:before.ticket.version,closureSummary:'Submitter is not requester'},f.personA),404,'ITZI_INQUIRY_NOT_FOUND');
    const command = { expectedVersion: before.ticket.version, closureSummary: 'Affected requester verified the resolution' };
    const dto = ok(await ownClose(f,item.ticketId,command,f.personB)); publicDto(dto); assert.equal(dto.status,'CLOSED');
    const after = await snapshot(item.ticketId); assert.deepEqual(counts(after),{closedHistory:1,closedSla:1,closedNotifications:1});
    assert.equal(after.ticket.closedByExternal.identityKey,after.link.requesterBinding.key); assert.equal(after.ticket.closedBy,null);
    assert.deepEqual(ok(await ownClose(f,item.ticketId,command,f.personB)),dto); assert.deepEqual(await snapshot(item.ticketId),after);
    sourceUnchanged(item.intake,await Intake.findById(item.intakeId).lean());
    record('bound-requester-close-exactly-once',{command,before,after,publicResponse:dto});
});

scenario('OB05 FrozenBody replay retains original submitter and current requester; identity, body or scope substitution cannot rebind', async () => {
    const f = await fixture(), item = await prepare(f,{bound:true,approved:true}), before = await Intake.findById(item.intakeId).lean(), ticketBefore = await snapshot(item.ticketId);
    const same = ok(await ingest(f,item.payload)); assert.equal(same.intakeRequestId,item.intakeId);
    denied(await ingest(f,item.payload,f.personB),404,'ITZI_INTAKE_NOT_FOUND');
    denied(await ingest(f,item.payload,null),401,'ITZI_USER_IDENTITY_REQUIRED');
    denied(await ingest(f,{...item.payload,requester:{...item.payload.requester,displayName:'Changed claimant'}}),409,'IDEMPOTENCY_CONFLICT');
    denied(await call(prefix+'/intake-requests/'+item.intakeId,{credential:f.credential,personToken:f.personB}),404,'ITZI_INTAKE_NOT_FOUND');
    ok(await call(prefix+'/intake-requests/'+item.intakeId,{credential:f.credential,personToken:f.personA}));
    ok(await scopes(f,f.client.scopes.filter(x=>x!=='intake:on-behalf'))); denied(await ingest(f,item.payload),403,'ITZI_ON_BEHALF_FORBIDDEN');
    assert.deepEqual(await Intake.findById(item.intakeId).lean(),before); assert.deepEqual(await snapshot(item.ticketId),ticketBefore);
    assert.equal(await Intake.countDocuments({}),1); record('frozen-body-identity',{payload:item.payload,replayed:same,nativeUnchanged:true});
});

scenario('OB06 affected/sending device provenance stays separate; omitted OS is not copied and diagnostic summary never comes from description', async () => {
    const f = await fixture();
    const setting = ok(await call(`/api/settings/rooms/${id(f.rooms[0])}`,{token:f.users.super.token})), fields = setting.value.fields.filter(x=>x.ownerIntegration==='ITZI');
    const sourceKeys = ['itzi.device.hostname','itzi.device.os','itzi.device.appVersion','itzi.diagnostics.summary'];
    assert.deepEqual(new Set(fields.map(x=>x.protectedSourceKey)),new Set(sourceKeys)); assert.equal(fields.length,4);
    const payload = input(f,{description:'Short useful description without diagnostic or file promise',device:{hostname:'AFFECTED-PC-B',appVersion:'Support 3.3.15'},diagnostics:[],submission:{mode:'ON_BEHALF',deviceRelationship:'OTHER_DEVICE',diagnosticsSource:'NOT_COLLECTED',sendingDevice:{hostname:'SENDING-PC-A',os:'Sender OS must not be inherited'}}});
    const item = await prepare(f,{approved:true,payload}), ticket = await Ticket.findById(item.ticketId).lean();
    const values = Object.fromEntries(fields.map(x=>[x.protectedSourceKey,ticket.fieldValues[x.id]]));
    assert.equal(values['itzi.device.hostname'],'AFFECTED-PC-B'); assert.equal(values['itzi.device.os'],''); assert.equal(values['itzi.device.appVersion'],'Support 3.3.15');
    assert.match(values['itzi.diagnostics.summary'],/^0 /); assert.equal(values['itzi.diagnostics.summary'].includes(payload.description),false);
    const samePayload = input(f,{device:{hostname:'ONE-PC',os:'One reported OS',appVersion:'Support 3.3.15'},submission:{mode:'ON_BEHALF',deviceRelationship:'SAME_DEVICE',diagnosticsSource:'AFFECTED_DEVICE',sendingDevice:{hostname:'ONE-PC',os:'One reported OS'}}});
    const same = await prepare(f,{approved:true,payload:samePayload}), second = await Ticket.findById(same.ticketId).lean(), diagnosticId = fields.find(x=>x.protectedSourceKey==='itzi.diagnostics.summary').id;
    assert.match(second.fieldValues[diagnosticId],/AFFECTED_NETWORK: failed/); assert.deepEqual(same.intake.rawPayload.diagnostics,samePayload.diagnostics);
    const unknown = input(f,{device:undefined,diagnostics:undefined,submission:{mode:'ON_BEHALF',deviceRelationship:'UNKNOWN',diagnosticsSource:'NOT_COLLECTED'}});
    const absent = await prepare(f,{approved:true,payload:unknown}), absentTicket = await Ticket.findById(absent.ticketId).lean();
    for (const key of sourceKeys.slice(0,3)) assert.equal(absentTicket.fieldValues[fields.find(x=>x.protectedSourceKey===key).id],'');
    for (const bad of [input(f,{submission:{mode:'ON_BEHALF'}}),input(f,{submission:{mode:'ON_BEHALF',deviceRelationship:'OTHER_DEVICE',diagnosticsSource:'NOT_COLLECTED'}}),input(f,{submission:{mode:'ON_BEHALF',deviceRelationship:'SAME_DEVICE',diagnosticsSource:'AFFECTED_DEVICE',sendingDevice:{hostname:'CONFLICT'}}})]) denied(await ingest(f,bad),422);
    const again = ok(await call(`/api/settings/rooms/${id(f.rooms[0])}`,{token:f.users.super.token})); assert.deepEqual(again.value.itziManagedFields.bindings,setting.value.itziManagedFields.bindings);
    record('actual-field-mapping',{environmentId:id(f.environment),roomId:id(f.rooms[0]),mapping:fields.map(x=>({jsonPath: {'itzi.device.hostname':'device.hostname','itzi.device.os':'device.os','itzi.device.appVersion':'device.appVersion','itzi.diagnostics.summary':'diagnostics[]'}[x.protectedSourceKey],sourceKey:x.protectedSourceKey,fieldId:x.id,label:x.name,value:ticket.fieldValues[x.id],clientAliasIsNotWire:true})),rawPayload:item.intake.rawPayload,sameDevicePayload:same.intake.rawPayload,unknownDevicePayload:absent.intake.rawPayload});
});

scenario('OB07 explicit OU and client environment grant route on-behalf requests; duplicate display names and descriptive environment text do not route', async () => {
    const f = await fixture({foreign:true}), other = {...f,...f.graphs[1]};
    ok(await call(api.configPath(other),{token:f.users.super.token,method:'PUT',body:api.configInput(other)}));
    const payload = input(f,{ou:other.environment.ou,environmentName:f.environment.name}), item = await prepare(f,{payload});
    assert.equal(id(item.intake.environmentId),id(other.environment)); assert.equal(id(item.intake.roomId),id(other.rooms[0]));
    denied(await ingest(f,input(f,{ou:f.graphs[2].environment.ou})),403,'ITZI_ENVIRONMENT_FORBIDDEN');
    denied(await ingest(f,input(f,{ou:'0000000000'})),404,'ITZI_OU_NOT_FOUND');
    const outsider = await api.createFixture(runtime);
    denied(await call(`/api/itzi/intake-requests/${item.intakeId}/requester-binding`,{token:outsider.users.super.token,personToken:f.personB,method:'PUT',body:{expectedVersion:item.intake.version}}),404);
    assert.ok(!item.intake.requesterBinding); record('ou-authority',{payload,actualEnvironmentId:id(item.intake.environmentId),actualRoomId:id(item.intake.roomId),claimedSameDisplayName:payload.requester.displayName});
});

scenario('OB08 concurrent verified requester close and binding revoke serialize; revoked identity never regains access by retry', async () => {
    const f = await fixture(); await sla(f); const item = await prepare(f,{bound:true,approved:true}), before = await snapshot(item.ticketId);
    const command = {expectedVersion:before.ticket.version,closureSummary:'Concurrent verified resolution'};
    const responses = await Promise.all([ownClose(f,item.ticketId,command,f.personB),bind(f,item.intakeId,{expectedVersion:item.intake.version,expectedTicketVersion:before.ticket.version},null,'super',true)]);
    assert.equal(responses.filter(r=>r.status===200).length,1); for(const r of responses.filter(r=>r.status!==200)) assert.ok([404,409].includes(r.status),JSON.stringify(r.body));
    let current = await snapshot(item.ticketId); const closed = responses[0].status===200;
    assert.deepEqual(counts(current),{closedHistory:Number(closed),closedSla:Number(closed),closedNotifications:Number(closed)});
    if(closed) { const row = await Intake.findById(item.intakeId).lean(); ok(await bind(f,item.intakeId,{expectedVersion:row.version,expectedTicketVersion:current.ticket.version},null,'super',true)); }
    current = await snapshot(item.ticketId); denied(await ownDetail(f,item.ticketId,f.personB),404,'ITZI_INQUIRY_NOT_FOUND'); denied(await ownClose(f,item.ticketId,command,f.personB),404,'ITZI_INQUIRY_NOT_FOUND');
    assert.deepEqual(await snapshot(item.ticketId),current); sourceUnchanged(item.intake,await Intake.findById(item.intakeId).lean());
    record('close-revoke-race',{responses:responses.map(r=>({status:r.status,body:r.body})),counts:counts(current),final:current});
});

scenario('OB09 professional A can list and close under explicit professional authority while requester B alone owns /me', async () => {
    const f = await fixture(); await sla(f); const item = await prepare(f,{bound:true,approved:true});
    const professional = await api.person(f.subjectA,{extraClaims:{scope:'itzi:professional',name:'Verified synthetic professional A',itzi_environment_ids:[id(f.environment)]}});
    const auth = {credential:f.credential,personToken:professional}, proPath = prefix+'/professional/inquiries';
    ok(await scopes(f,[...f.client.scopes,'professional:activity','professional:reports']));
    const before = await snapshot(item.ticketId), command = {expectedVersion:before.ticket.version,closureSummary:'Resolved by authorized Operations professional'};
    denied(await call(proPath+'/'+item.ticketId+'/close',{...auth,method:'POST',body:command}),403,'ITZI_SCOPE_FORBIDDEN');
    denied(await scopes(f,[...f.client.scopes,'professional:inquiries:close']),400,'INVALID_ITZI_CLIENT');
    ok(await scopes(f,[...f.client.scopes,'professional:inquiries','professional:inquiries:close']));
    const list = ok(await call(proPath+'?page=1&limit=1',auth)); assert.equal(list.pagination.totalItems,1); assert.equal(list.items[0].id,item.ticketId);
    const details = ok(await call(proPath+'/'+item.ticketId+'/details',auth)); assert.equal(details.canClose,true);
    denied(await ownDetail(f,item.ticketId,f.personA),404,'ITZI_INQUIRY_NOT_FOUND'); publicDto(ok(await ownDetail(f,item.ticketId,f.personB)));
    denied(await call(proPath+'/'+item.ticketId+'/close',{credential:f.credential,personToken:f.personB,method:'POST',body:command}),401,'INVALID_ITZI_USER_TOKEN');
    denied(await call(proPath+'/'+item.ticketId+'/close',{...auth,method:'POST',body:{expectedVersion:command.expectedVersion,closureSummary:'  '}}),400);
    const closed = ok(await call(proPath+'/'+item.ticketId+'/close',{...auth,method:'POST',body:command})); assert.equal(closed.status,'CLOSED');
    const after = await snapshot(item.ticketId); assert.deepEqual(counts(after),{closedHistory:1,closedSla:1,closedNotifications:1});
    assert.equal(after.ticket.closedByExternal.actorKind,'PROFESSIONAL'); assert.notEqual(after.ticket.closedByExternal.identityKey,after.link.requesterBinding.key);
    ok(await call(proPath+'/'+item.ticketId+'/close',{...auth,method:'POST',body:command})); assert.deepEqual(await snapshot(item.ticketId),after);
    const personal = ok(await ownDetail(f,item.ticketId,f.personB)); publicDto(personal); assert.equal(personal.status,'CLOSED');
    sourceUnchanged(item.intake,await Intake.findById(item.intakeId).lean());
    record('integrated-professional-requester-separation',{list,details,command,closed,personal,before,after});
});

scenario('OB10 shipped fake client submits and retries identical saved ON_BEHALF bytes through real HTTP without rebinding', async () => {
    const f = await fixture(), payload = input(f), output = process.env.TAMAR_ITZI_TEST_OUTPUT;
    assert.ok(output,'Use the owned isolated runner so the saved client body has an evidence directory');
    const file = path.join(output,'saved-on-behalf-request.json'), frozen = JSON.stringify(payload,null,2)+'\n'; fs.writeFileSync(file,frozen);
    const execFile = require('node:util').promisify(require('node:child_process').execFile);
    async function cli() {
        const result = await execFile(process.execPath,[path.resolve(__dirname,'../scripts/fake-itzi-client.js'),'submit',file],{
            cwd:path.resolve(__dirname,'../..'),windowsHide:true,timeout:30000,
            env:{...process.env,ITZI_TEST_BASE_URL:runtime.baseUrl,ITZI_TEST_CREDENTIAL:f.credential,ITZI_TEST_USER_TOKEN:f.personA}
        });
        const at = result.stdout.indexOf('\n'), response = {status:Number(result.stdout.slice(0,at).trim()),body:JSON.parse(result.stdout.slice(at+1))};
        assert.deepEqual(validateResponse('POST',prefix+'/intake-requests',response.status,response.body,openApi),[]); evidence.responseSchemaChecks += 1;
        assert.equal(result.stderr,''); evidence.requests.push({test:activeCase,transport:'shipped fake-itzi-client.js actual child process',method:'POST',path:prefix+'/intake-requests',headers:{'Idempotency-Key':payload.externalRequestId},requestBody:payload,status:response.status,responseBody:response.body}); save(); return response;
    }
    const first = ok(await cli(),201), before = await Intake.findById(first.intakeRequestId).lean(), second = ok(await cli());
    assert.equal(second.intakeRequestId,first.intakeRequestId); assert.equal(fs.readFileSync(file,'utf8'),frozen);
    assert.deepEqual(await Intake.findById(first.intakeRequestId).lean(),before); assert.equal(await Intake.countDocuments({}),1);
    assert.equal(before.submittedBy.subject,f.subjectA); assert.ok(!before.identityBinding); assert.ok(!before.requesterBinding);
    record('shipped-client-example',{command:'node tamar-server/scripts/fake-itzi-client.js submit <saved-on-behalf-request.json>',authentication:'isolated URL/credential/signed submitter token supplied only through child environment; values not recorded',savedBodyFile:path.basename(file),bodySha256:require('node:crypto').createHash('sha256').update(frozen).digest('hex'),first,second,sourceUnchanged:true});
});

scenario('OB11 approved on-behalf Intake and Ticket lists require both origin and current environment after actual transfer', async () => {
    const f = await fixture();
    const registration = ok(await call('/api/itzi/clients',{token:f.users.super.token,method:'POST',body:{name:'Synthetic origin-only on-behalf client',environmentIds:[id(f.environment)],scopes:f.client.scopes}}),201);
    f.client = registration.client; f.credential = registration.credential;
    const item = await prepare(f,{bound:true,approved:true}), before = await snapshot(item.ticketId);
    const personalIntakes = () => call(prefix+'/me/intake-requests?page=1&limit=1',{credential:f.credential,personToken:f.personB});
    assert.equal(ok(await personalIntakes()).pagination.totalItems,1);
    const moved = ok(await call(`/api/tickets/${item.ticketId}/transfers`,{token:f.users.super.token,method:'POST',headers:{'If-Match':String(before.ticket.version)},body:{destinationRoomId:id(f.graphs[1].rooms[0]),reason:'Synthetic current environment requester visibility boundary'}}),201);
    const afterTransfer = await snapshot(item.ticketId); assert.equal(id(afterTransfer.ticket.environmentId),id(f.graphs[1].environment)); assert.equal(id(afterTransfer.ticket.storageEnvironmentId),id(f.environment));
    const hiddenIntakes = ok(await personalIntakes()), hiddenTickets = ok(await ownList(f,f.personB));
    for(const list of [hiddenIntakes,hiddenTickets]) { assert.equal(list.pagination.totalItems,0); assert.deepEqual(list.items,[]); }
    denied(await ownDetail(f,item.ticketId,f.personB),404,'ITZI_INQUIRY_NOT_FOUND');
    // No public endpoint changes a client's environment grant. This explicit
    // owned fixture mutation tests the downstream authorization after an
    // operator grant; it is not evidence of an administrative HTTP grant API.
    const grant = await Client.updateOne({_id:f.client.id,version:f.client.version},{$set:{environmentIds:[f.environment._id,f.graphs[1].environment._id]},$inc:{version:1}});
    assert.equal(grant.modifiedCount,1);
    const restoredIntakes = ok(await personalIntakes()), restoredTickets = ok(await ownList(f,f.personB));
    assert.equal(restoredIntakes.pagination.totalItems,1); assert.equal(restoredTickets.pagination.totalItems,1); assert.equal(restoredTickets.items[0].id,item.ticketId);
    assert.deepEqual(await snapshot(item.ticketId),afterTransfer); sourceUnchanged(item.intake,await Intake.findById(item.intakeId).lean());
    record('current-environment-personal-intake-boundary',{moved,hiddenIntakes,hiddenTickets,restoredIntakes,restoredTickets,grantSetup:'Owned synthetic Client update: add current environment and increment client version; no HTTP grant endpoint claimed',businessUnchangedByReads:true});
});
