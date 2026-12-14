'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/windows-fixture.cjs');
const { validateResponse } = require('../../e2e/itzi/http-audit-contract.cjs');
const contract = require('../docs/itzi-openapi.json');
const { Client } = require('../src/modules/itzi/models.js');
const prefix = '/api/integrations/itzi/v2';
const sids = Object.fromEntries(['sender','ordinary','manager','environmentAdmin','other']
    .map((name,index) => [name,'S-1-5-21-111-222-333-'+(1001+index)]));
const keys = (value, names) => assert.deepEqual(Object.keys(value).sort(), names.split(' ').sort());
const assertNoIdentityEnvelope = value => {
    if (!value || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
        assert.doesNotMatch(key, /^(jwt|sid|objectguid|windowsSid|windowsOwnerKey|token|accessToken|identityBinding)$/i);
        assertNoIdentityEnvelope(entry);
    }
};
const expects = (result, status, shape, errorCode) => {
    assert.equal(result.status,status,JSON.stringify(result.body));
    keys(result.body,shape);
    if (errorCode) assert.equal(result.body.code,errorCode);
    assertNoIdentityEnvelope(result.body);
    return result.body;
};

test('Windows HTTP responses match OpenAPI across all eleven IT-Zi routes and representative failures', async () => {
    await db.connectTestDatabase();
    let runtime;
    try {
        runtime = await api.application();
        const service = runtime.services.itziService;
        Object.assign(service.config,{enabled:true,windowsOperations:true,windowsRequester:true,supportV22Enabled:false});
        const f = await api.createFixture(runtime);
        service.windowsDirectory = () => ['ordinary','manager','environmentAdmin'].map((name,index) => ({
            sid:sids[name],userId:f.users[name].id,personalNumber:f.users[name].personalNumber,
            technicianCode:'T'+index,catalog:name==='environmentAdmin'
        }));
        await Client.updateOne({_id:f.client.id},{$addToSet:{scopes:{$each:['catalog:read','professional:inquiries','professional:inquiries:close','inquiries:self:close']}}});
        assert.equal((await api.configure(runtime,f)).status,200);
        const request = async (route, actor, options={}) => {
            const response = await api.request(runtime,prefix+route,{sid:sids[actor],...options});
            const errors = validateResponse(options.method || 'GET',prefix+route,response.status,response.body,contract);
            assert.deepEqual(errors, []);
            return response;
        };
        const post = (route,actor,body,key) => request(route,actor,{method:'POST',body,
            ...(key ? {headers:{'Idempotency-Key':key}} : {})});
        const error = 'code message details';
        const receiptShape = 'intakeRequestId externalRequestId status routeStatus receivedAt linkedInquiryId linkedInquiryNumber';
        const stateShape = 'inquiryId inquiryNumber status version';
        const submit = async () => {
            const payload = api.body(f);
            const receipt = expects(await post('/intake-requests','sender',payload,payload.externalRequestId),201,receiptShape);
            assert.equal(receipt.status,'PENDING');
            assert.equal(receipt.routeStatus,'RESOLVED');
            assert.equal(receipt.linkedInquiryId,null);
            assert.equal(receipt.linkedInquiryNumber,null);
            const retry = expects(await post('/intake-requests','sender',payload,payload.externalRequestId),200,receiptShape);
            assert.deepEqual(retry,receipt);
            expects(await post('/intake-requests','sender',{...payload,subject:'Different subject'},payload.externalRequestId),
                409,error,'IDEMPOTENCY_CONFLICT');
            const path = '/intake-requests/'+receipt.intakeRequestId;
            assert.deepEqual(expects(await request(path,'sender'),200,receiptShape),receipt);
            expects(await request(path,'other'),404,error,'ITZI_INTAKE_NOT_FOUND');
            const externalPath = '/intake-requests/by-external/' + payload.externalRequestId;
            assert.deepEqual(expects(await request(externalPath,'sender'),200,receiptShape),receipt);
            expects(await request(externalPath,'other'),404,error,'ITZI_INTAKE_NOT_FOUND');
            const review = await api.detail(runtime,f,receipt);
            assert.equal(review.status,200);
            const approval = await api.approval(runtime,f,review.data);
            assert.equal(approval.status,200,JSON.stringify(approval.body));
            const final = expects(await request(path,'sender'),200,receiptShape);
            const support = expects(await request(path,'sender',{headers:{'User-Agent':'IT-Zi'}}),200,receiptShape);
            assert.equal(support.linkedInquiryId,final.linkedInquiryNumber);
            assert.equal(final.status,'APPROVED');
            assert.equal(final.intakeRequestId,receipt.intakeRequestId);
            for (const field of ['linkedInquiryId','linkedInquiryNumber']) assert.equal(typeof final[field],'string');
            return final;
        };
        const first = await submit(), second = await submit();
        const catalog = expects(await request('/catalog','environmentAdmin'),200,'environments rooms');
        keys(catalog.environments[0],'ou name');
        keys(catalog.rooms[0],'roomId name ou');
        const tech = f.users.ordinary.personalNumber;
        const rooms = expects(await request('/technicians/'+tech+'/rooms','ordinary'),200,'items nextPage');
        const room = rooms.items[0];
        keys(room,'roomId name role');
        assert.equal(room.role,'member');
        const list = expects(await request('/rooms/'+room.roomId+'/inquiries?status=open','ordinary'),200,'items nextPage');
        const inquiry = list.items.find(row=>row.inquiryId===first.linkedInquiryId);
        keys(inquiry,'inquiryId inquiryNumber subject description status priority createdAt slaDueAt requester externalRequestId device room assignee assigneeName assigneeCode assignees version');
        keys(inquiry.requester,'personalNumber displayName phone');
        keys(inquiry.device,'hostname');
        assert.equal(inquiry.inquiryNumber,first.linkedInquiryNumber);
        assert.equal(inquiry.status,'OPEN');
        const members = expects(await request('/rooms/'+room.roomId+'/members','manager'),200,'items nextPage');
        const member = members.items.find(row=>row.personalNumber===tech);
        keys(member,'displayName personalNumber assigneeCode role');
        expects(await request('/rooms/'+room.roomId+'/members','ordinary'),403,error,'NOT_ROOM_MANAGER');
        const claim='/inquiries/'+first.linkedInquiryId+'/claim';
        const claimBody={assigneePersonalNumber:tech};
        const claimed=expects(await post(claim,'ordinary',claimBody),200,stateShape);
        assert.deepEqual(expects(await post(claim,'ordinary',claimBody),200,stateShape),claimed);
        const assign='/inquiries/'+second.linkedInquiryId+'/assign';
        const assignment={assigneePersonalNumber:tech,assignedByPersonalNumber:f.users.manager.personalNumber};
        const assigned=expects(await post(assign,'manager',assignment),200,stateShape);
        assert.deepEqual(expects(await post(assign,'manager',assignment),200,stateShape),assigned);
        expects(await post(assign,'manager',{...assignment,assigneePersonalNumber:f.users.manager.personalNumber}),409,error,'ALREADY_ASSIGNED');
        const updateId=randomUUID();
        const work='/inquiries/'+second.linkedInquiryId+'/work-updates';
        const workBody={updateId,status:'resolved',treatmentText:'Wire contract audit'};
        const closed=expects(await post(work,'ordinary',workBody,updateId),200,stateShape);
        assert.equal(closed.status,'CLOSED');
        assert.deepEqual(expects(await post(work,'ordinary',workBody,updateId),200,stateShape),closed);
        expects(await post(work,'ordinary',{...workBody,treatmentText:'Other treatment'},updateId),409,error,'IDEMPOTENCY_CONFLICT');
        const owned=expects(await request('/me/inquiries','sender'),200,'items nextPage');
        const open=owned.items.find(row=>row.id===first.linkedInquiryId);
        assert.equal(open.status,'OPEN');
        const selfClose='/me/inquiries/'+open.id+'/close';
        const ownerInput={expectedVersion:open.version,closureSummary:'Resolved by customer'};
        expects(await post(selfClose,'other',ownerInput,randomUUID()),404,error,'ITZI_INQUIRY_NOT_FOUND');
        assert.equal(expects(await post(selfClose,'sender',ownerInput,randomUUID()),200,stateShape).status,'CLOSED');
        const challenge=await request('/intake-requests/'+first.intakeRequestId,'sender',{skipWindows:true});
        expects(challenge,401,error,'ITZI_WINDOWS_REQUIRED');
        assert.equal(challenge.headers.get('WWW-Authenticate'),'Negotiate');
        service.config.rateLimitPerMinute=1;
        const limited=await request('/intake-requests/'+first.intakeRequestId,'sender');
        expects(limited,429,error,'ITZI_RATE_LIMITED');
        assert.equal(limited.headers.get('Retry-After'),'60');
    } finally {
        if(runtime) await new Promise(resolve=>runtime.server.close(resolve));
        await db.dropAndDisconnectTestDatabase();
    }
});
