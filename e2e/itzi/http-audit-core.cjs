'use strict';
const assert=require('node:assert/strict'), crypto=require('node:crypto');
const {Intake,Directory,Link}=require('../../tamar-server/src/modules/itzi/models.js');
const Ticket=require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const prefix='/api/integrations/itzi/v2';
module.exports=async ctx=>{
  const {runtime,fixture,runId}=ctx,{id}=fixture;
  const f=await fixture.createFixture(runtime,{foreign:true});
  const staff={token:f.users.manager.token}, personToken=await fixture.person('core-person-'+runId);
  let payload,receipt,approved,ticket;
  const getDetail=async intakeId=>{const r=await ctx.request(runtime,'/api/itzi/intake-requests/'+intakeId,staff);assert.equal(r.status,200);return r.data;};
  const post=body=>ctx.request(runtime,prefix+'/intake-requests',{credential:f.credential,personToken,method:'POST',body,headers:{'Idempotency-Key':body.externalRequestId}});
  const approve=(row,extra={})=>ctx.request(runtime,'/api/itzi/intake-requests/'+row.id+'/approve',{...staff,method:'POST',body:{expectedVersion:row.version,routingVersion:row.routingVersion,...extra}});
  await ctx.step('CORE01 limited client, explicit destination and before-ingest baseline',async()=>{
    const registered=await ctx.request(runtime,'/api/itzi/clients',{token:f.users.super.token,method:'POST',body:{name:runId+' core client',environmentIds:[id(f.environment)],scopes:['intake:write','intake:read','inquiries:self']}});
    ctx.check('register dedicated limited client status',registered.status,201);f.credential=registered.data.credential;f.client=registered.data.client;
    ctx.check('one authorized environment',f.client.environmentIds.map(String),[id(f.environment)]);
    const configured=await ctx.request(runtime,fixture.configPath(f),{token:f.users.super.token,method:'PUT',body:fixture.configInput(f)});
    ctx.check('explicit destination status',configured.status,200);ctx.check('configured full roomId',configured.data.roomId,id(f.rooms[0]));
    ctx.evidence('core-fixture',{runId,systemId:id(f.system),environmentId:id(f.environment),subEnvironmentId:id(f.subEnvironment),roomId:id(f.rooms[0]),clientId:f.client.id,scopes:f.client.scopes,managerId:f.users.manager.id});
  });
  await ctx.step('CORE02 valid HIGH source intake creates one PENDING and no ordinary Ticket',async()=>{
    const before=await ctx.counts(f);
    payload=fixture.body(f,{subject:runId+' end-to-end',description:'Synthetic audit: no real person or machine.',requester:{claimedPersonalNumber:'000012345',displayName:runId+' synthetic requester',phone:'0000000000'},device:{hostname:'SYNTHETIC-PC',os:'Synthetic OS',appVersion:'TEST-2'},diagnostics:[{code:'TEST_NETWORK',result:'warning',summary:'Synthetic diagnostic original'}]});
    const response=await post(payload);ctx.check('HTTP201',response.status,201);receipt=response.body;
    ctx.check('PENDING',receipt.status,'PENDING');ctx.check('RESOLVED',receipt.routeStatus,'RESOLVED');ctx.check('no linked ticket',receipt.linkedInquiryId,null);
    const stored=await Intake.findById(receipt.intakeRequestId).lean(), after=await ctx.counts(f);
    ctx.check('immutable original payload equals sent JSON',stored.rawPayload,payload);
    ctx.check('effective priority LOW, source HIGH',[stored.effectivePriority,stored.rawPayload.priority],['LOW','HIGH']);
    ctx.check('explicit saved room',String(stored.roomId),id(f.rooms[0]));
    ctx.check('one intake + directory; no Ticket, number, email or SLA created',after,{...before,intakes:before.intakes+1,directory:before.directory+1});
    ctx.check('leading zeros remain string',stored.rawPayload.requester.claimedPersonalNumber,'000012345');
    ctx.evidence('full-example-pending',{request:{method:'POST',path:prefix+'/intake-requests',headers:{'Content-Type':'application/json','Idempotency-Key':payload.externalRequestId},body:payload},response:{status:response.status,body:response.body},stored});
  });
  await ctx.step('CORE03 receipt by id and external UUID, exact replay200, changed body409',async()=>{
    const before=await ctx.counts(f);
    for(const suffix of [receipt.intakeRequestId,'by-external/'+payload.externalRequestId]){
      const r=await ctx.request(runtime,prefix+'/intake-requests/'+suffix,{credential:f.credential});ctx.check('read existing receipt200',r.status,200);ctx.check('same persisted receipt',r.body,receipt);
    }
    const same=await post(payload);ctx.check('same request200',same.status,200);ctx.check('same receipt',same.body,receipt);
    const changed=await post({...payload,description:'changed original body'});ctx.check('conflict409',changed.status,409);ctx.check('conflict code',changed.body.error.code,'IDEMPOTENCY_CONFLICT');
    ctx.check('no writes on read/replay/conflict',await ctx.counts(f),before);
  });
  await ctx.step('CORE04 authorized approval maps original field IDs, creator, number and public /me',async()=>{
    const row=await getDetail(receipt.intakeRequestId), before=await ctx.counts(f), response=await approve(row);ctx.check('approval200',response.status,200);approved=response.data;
    ticket=await Ticket.findById(approved.linkedInquiryId).lean();const stored=await Intake.findById(row.id).lean();
    ctx.check('one ordinary Ticket and Link',[(await ctx.counts(f)).tickets-before.tickets,(await ctx.counts(f)).links-before.links],[1,1]);
    ctx.check('APPROVED persisted',stored.status,'APPROVED');ctx.check('createdBy is actual approver',String(ticket.createdBy),f.users.manager.id);
    ctx.check('effective priority LOW',ticket.priority,'LOW');assert.match(ticket.ticketNumber,/^ITZI\d+-\d{8}$/);assert.notEqual(ticket.ticketNumber,payload.externalRequestId);
    ctx.check('ticket source requester separate from createdBy',ticket.fieldValues.customerId,'000012345');
    const values=stored.managedBindings;
    ctx.check('hostname mapped',ticket.fieldValues[values['itzi.device.hostname']],payload.device.hostname);
    ctx.check('OS mapped',ticket.fieldValues[values['itzi.device.os']],payload.device.os);
    ctx.check('app version mapped',ticket.fieldValues[values['itzi.device.appVersion']],payload.device.appVersion);
    ctx.check('summary mapped from diagnostic code/result',ticket.fieldValues[values['itzi.diagnostics.summary']],'1 בדיקות; פירוט מלא בנתוני המקור\nTEST_NETWORK: warning');
    ctx.check('original diagnostic summary intact',stored.rawPayload.diagnostics,payload.diagnostics);
    ctx.check('intake number link equals regular generated number',stored.linkedInquiryNumber,ticket.ticketNumber);
    const reread=await ctx.request(runtime,prefix+'/intake-requests/'+row.id,{credential:f.credential});ctx.check('persisted receipt reread200',reread.status,200);ctx.check('receipt ticket link',reread.body.linkedInquiryId,String(ticket._id));
    const me=await ctx.request(runtime,prefix+'/me/inquiries/'+id(ticket),{credential:f.credential,personToken});ctx.check('/me actual read200',me.status,200);ctx.check('/me number',me.body.ticketNumber,ticket.ticketNumber);ctx.check('/me priority',me.body.priority,'LOW');
    ctx.evidence('full-example-approval',{approval:{path:'/api/itzi/intake-requests/'+row.id+'/approve',request:{expectedVersion:row.version,routingVersion:row.routingVersion},response:{status:response.status,body:response.body}},ticketNumber:ticket.ticketNumber,ticket,receipt:reread.body,me:{path:prefix+'/me/inquiries/'+id(ticket),status:me.status,body:me.body}});
  });
  await ctx.step('CORE05 replay after approval and authorized priority edit does not overwrite Ticket',async()=>{
    const before=await ctx.counts(f);let r=await post(payload);ctx.check('approved replay200',r.status,200);ctx.check('same linked number',r.body.linkedInquiryNumber,ticket.ticketNumber);
    const update=await ctx.request(runtime,'/api/tickets/'+id(ticket),{...staff,method:'PATCH',headers:{'If-Match':String(ticket.version)},body:{priority:'HIGH'}});ctx.check('authorized priority update200',update.status,200);
    r=await post(payload);ctx.check('replay after edit200',r.status,200);ctx.check('same link',r.body.linkedInquiryId,id(ticket));
    const repeatedApproval=await approve({id:approved.id,version:1,routingVersion:approved.routingVersion});ctx.check('idempotent second approval200',repeatedApproval.status,200);
    ctx.check('manual HIGH retained in Mongo',(await Ticket.findById(ticket._id).lean()).priority,'HIGH');
    ctx.check('record counts stable',await ctx.counts(f),before);
  });
  await ctx.step('CORE06 two concurrent identical HTTP ingests persist exactly one intake and directory',async()=>{
    const before=await ctx.counts(f), body=fixture.body(f,{subject:runId+' concurrent ingest'});
    const r=await Promise.all([post(body),post(body)]);ctx.check('one201 one200',r.map(x=>x.status).sort(),[200,201]);ctx.check('same intake id',r[0].body.intakeRequestId,r[1].body.intakeRequestId);
    ctx.check('exactly one persisted intake',await Intake.countDocuments({integrationClientId:f.client.id,externalRequestId:body.externalRequestId}),1);
    ctx.check('exactly one persisted directory',await Directory.countDocuments({integrationClientId:f.client.id,externalRequestId:body.externalRequestId}),1);
    ctx.check('no extra ticket',await ctx.counts(f),{...before,intakes:before.intakes+1,directory:before.directory+1});
    ctx.evidence('concurrent-intake',{externalRequestId:body.externalRequestId,responses:r.map(x=>({status:x.status,body:x.body}))});
    receipt.concurrentId=r[0].body.intakeRequestId;
  });
  await ctx.step('CORE07 two concurrent authorized approvals persist exactly one Ticket and Link',async()=>{
    const row=await getDetail(receipt.concurrentId), before=await ctx.counts(f), r=await Promise.all([approve(row),approve(row)]);
    assert.ok(r.every(x=>[200,409].includes(x.status)));assert.ok(r.some(x=>x.status===200));
    const stored=await Intake.findById(row.id).lean();ctx.check('APPROVED stored',stored.status,'APPROVED');
    const after=await ctx.counts(f);ctx.check('one Ticket',after.tickets-before.tickets,1);ctx.check('one Link',after.links-before.links,1);
    ctx.check('unique persistent origin link',await Link.countDocuments({intakeRequestId:row.id}),1);ctx.check('linked Ticket exists',await Ticket.countDocuments({_id:stored.linkedInquiryId}),1);
    ctx.evidence('concurrent-approval',{responses:r.map(x=>({status:x.status,body:x.body})),stored,counts:{before,after}});
  });
  await ctx.step('CORE08 separate rejection creates no Ticket and remains final on reread/replay',async()=>{
    const body=fixture.body(f,{subject:runId+' reject'}), receipt=(await post(body)).body,row=await getDetail(receipt.intakeRequestId),before=await ctx.counts(f);
    const r=await ctx.request(runtime,'/api/itzi/intake-requests/'+row.id+'/reject',{...staff,method:'POST',body:{expectedVersion:row.version,routingVersion:row.routingVersion,reason:runId+' synthetic rejection'}});ctx.check('rejection200',r.status,200);
    const stored=await Intake.findById(row.id).lean();ctx.check('REJECTED',stored.status,'REJECTED');ctx.check('no link',stored.linkedInquiryId,null);ctx.check('no partial Ticket',await ctx.counts(f),before);
    const reread=await post(body);ctx.check('rejected replay200',reread.status,200);ctx.check('rejected replay final',reread.body.status,'REJECTED');
  });
  const invalid=[
    ['schemaVersion unsupported',b=>b.schemaVersion=3,422,'UNSUPPORTED_SCHEMA_VERSION'],
    ...['externalRequestId','schemaVersion','ou','subject','description','priority'].map(key=>['missing required '+key,b=>delete b[key],key==='externalRequestId'?400:422,key==='externalRequestId'?'INVALID_IDEMPOTENCY_KEY':key==='schemaVersion'?'UNSUPPORTED_SCHEMA_VERSION':key==='ou'?'ITZI_OU_REQUIRED':key==='priority'?'FIELD_SET_2_REQUIRED':'INVALID_ITZI_FIELD']),
    ['personal number must remain a string',b=>b.requester.claimedPersonalNumber=12345,422,'INVALID_ITZI_FIELD'],
    ['subject over200 UTF16 units',b=>b.subject='x'.repeat(201),422,'INVALID_ITZI_FIELD'],
    ['description over10000',b=>b.description='x'.repeat(10001),422,'INVALID_ITZI_FIELD'],
    ['hostname over255',b=>b.device.hostname='x'.repeat(256),422,'INVALID_ITZI_FIELD'],
    ['OS over100',b=>b.device.os='x'.repeat(101),422,'INVALID_ITZI_FIELD'],
    ['version over50',b=>b.device.appVersion='x'.repeat(51),422,'INVALID_ITZI_FIELD'],
    ['too many diagnostics',b=>b.diagnostics=Array.from({length:51},()=>({code:'test',result:'passed'})),422,'INVALID_ITZI_FIELD'],
    ['diagnostic result enum',b=>b.diagnostics[0].result='success',422,'INVALID_ITZI_FIELD'],
    ['diagnostic summary over2000',b=>b.diagnostics[0].summary='x'.repeat(2001),422,'INVALID_ITZI_FIELD'],
    ['invalid calendar date',b=>b.reportedAt='2026-02-30T08:00:00Z',422,'INVALID_ITZI_FIELD'],
    ['unsupported source priority',b=>b.priority='CRITICAL',422,'INVALID_ITZI_FIELD'],
    ['unknown field',b=>b.internalPermission=true,400,'UNKNOWN_ITZI_FIELD']
  ];
  for(const [name,mutate,status,code] of invalid)await ctx.step('INVALID '+name,async()=>{
    const before=await ctx.counts(f), b=fixture.body(f,{subject:runId+' invalid '+name});mutate(b);
    const r=await post(b);ctx.check('expected HTTP '+status,r.status,status);ctx.check('exact error code',r.body.error.code,code);ctx.check('no unwanted writes',await ctx.counts(f),before);
  });
  for(const [name,options,status,code] of [
    ['malformed JSON',{rawBody:'{"schemaVersion":2,'},400,'VALIDATION_ERROR'],
    ['oversized JSON body',{rawBody:JSON.stringify({padding:'x'.repeat(262145)})},413,'PAYLOAD_TOO_LARGE'],
    ['non JSON content type',{rawBody:'test',headers:{'Content-Type':'text/plain'}},400,'ITZI_JSON_REQUIRED'],
    ['compressed body rejected',{rawBody:'not-a-compressed-body',headers:{'Content-Encoding':'gzip'}},400,'UNSUPPORTED_BODY_ENCODING']
  ])await ctx.step('INVALID '+name,async()=>{const before=await ctx.counts(f),r=await ctx.request(runtime,prefix+'/intake-requests',{credential:f.credential,method:'POST',...options});ctx.check('expected status',r.status,status);ctx.check('expected error code',r.body.error.code,code);ctx.check('no writes',await ctx.counts(f),before);});
  await ctx.step('INVALID missing/mismatched Idempotency-Key and unknown record ids',async()=>{
    const before=await ctx.counts(f),b=fixture.body(f);
    for(const headers of [{},{'Idempotency-Key':crypto.randomUUID()}]){const r=await ctx.request(runtime,prefix+'/intake-requests',{credential:f.credential,method:'POST',body:b,headers});ctx.check('bad idempotency400',r.status,400);}
    for(const url of [prefix+'/intake-requests/000000000000000000000001',prefix+'/intake-requests/by-external/'+crypto.randomUUID(),prefix+'/me/inquiries/000000000000000000000001','/api/itzi/intake-requests/000000000000000000000001']){
      const r=await ctx.request(runtime,url,url.startsWith('/api/itzi/')?staff:{credential:f.credential,personToken});ctx.check('missing record404',r.status,404);
    }
    ctx.check('no writes',await ctx.counts(f),before);
  });
  await ctx.step('CORE09 optional requester/device/diagnostics may be completed later',async()=>{
    const b=fixture.body(f,{subject:runId+' optional inputs'});delete b.requester;delete b.device;delete b.diagnostics;
    const before=await ctx.counts(f),r=await post(b);ctx.check('valid incomplete pending201',r.status,201);
    const stored=await Intake.findById(r.body.intakeRequestId).lean();ctx.check('still PENDING',stored.status,'PENDING');ctx.check('no Ticket created',(await ctx.counts(f)).tickets,before.tickets);
    ctx.check('source contains no invented device',Object.hasOwn(stored.rawPayload,'device'),false);ctx.check('source contains no invented requester',Object.hasOwn(stored.rawPayload,'requester'),false);
    ctx.evidence('optional-versus-required',{technicalRequired:['schemaVersion','externalRequestId','ou','subject','description','priority'],optionalAtIngest:['environmentName','requester','device','diagnostics','reportedAt'],response:r.body,stored});
  });
  await ctx.step('CORE10 injected failure after Ticket insertion rolls back entire approval and retry succeeds',async()=>{
    const b=fixture.body(f,{subject:runId+' atomic rollback'}),created=await post(b);ctx.check('prepared intake201',created.status,201);
    const row=await getDetail(created.body.intakeRequestId),before=await ctx.counts(f),original=await Intake.findById(row.id).lean();
    const management=require('../../tamar-server/src/infrastructure/database/modelFactory.js').connectionFor('management');
    const numberState=()=>management.collection('runtime').find({recordKind:{$in:['TICKET_SEQUENCE','NUMBER_RESERVATION']}}).sort({_id:1}).toArray();
    const originalNumbers=await numberState();
    runtime.services.itziService.afterTicketCreated=async()=>{throw Error('Synthetic owned-test failure after Ticket creation');};
    try{const failure=await approve(row);ctx.check('injected failure500',failure.status,500);ctx.check('safe error code',failure.body.error.code,'INTERNAL_ERROR');}
    finally{delete runtime.services.itziService.afterTicketCreated;}
    ctx.check('Ticket/link/number/email/SLA counts fully rolled back',await ctx.counts(f),before);ctx.check('intake has no partial mutation',await Intake.findById(row.id).lean(),original);
    ctx.check('number sequence values and reservations rolled back',await numberState(),originalNumbers);
    const retry=await approve(row);ctx.check('retry200',retry.status,200);ctx.check('retry creates one Ticket',(await ctx.counts(f)).tickets-before.tickets,1);
  });
  await ctx.step('CORE11 rate-limit429 includes Retry-After and no writes',async()=>{
    const before=await ctx.counts(f),previous=runtime.services.itziService.config;
    runtime.services.itziService.config={...previous,rateLimitPerMinute:1};runtime.services.itziService.rateCounters.delete(f.client.id);
    try{
      const url=prefix+'/intake-requests/'+receipt.intakeRequestId;
      const first=await ctx.request(runtime,url,{credential:f.credential});ctx.check('first allowed200',first.status,200);
      const limited=await ctx.request(runtime,url,{credential:f.credential});ctx.check('second429',limited.status,429);ctx.check('rate code',limited.body.error.code,'ITZI_RATE_LIMITED');ctx.check('Retry-After seconds',limited.headers.get('retry-after'),'60');ctx.check('no writes',await ctx.counts(f),before);
    }finally{runtime.services.itziService.config=previous;runtime.services.itziService.rateCounters.delete(f.client.id);}
  });
  await ctx.step('CORE12 enabled test server can be disabled without writes and restored locally',async()=>{
    const before=await ctx.counts(f),previous=runtime.services.itziService.config;
    runtime.services.itziService.config={...previous,enabled:false};
    try{const r=await post(fixture.body(f));ctx.check('disabled503',r.status,503);ctx.check('disabled code',r.body.error.code,'ITZI_DISABLED');ctx.check('disabled no writes',await ctx.counts(f),before);}finally{runtime.services.itziService.config=previous;}
  });
};
