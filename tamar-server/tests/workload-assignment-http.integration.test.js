const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const createApp = require('../src/app.js');
const { ROLES, SCOPE_TYPES } = require('../src/domain/access/constants.js');
const createServiceContainer = require('../src/services/createServiceContainer.js');
const { clearTestCollections, connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createTestConfig, createVerifier, initializeAuthKeys, signToken } = require('./helpers/authFixture.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
let config;
let services;
let server;
let baseUrl;
let counter = 0;
const requestJson = async (path, { token, method = 'GET', body, headers = {} } = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...headers
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { response, body: await response.json() };
};
const createFixture = async (role = ROLES.ROOM_MANAGER, suffix = String(++counter)) => {
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: `http-system-${suffix}`, name: 'System' });
    const environment = await management.createEnvironment({ systemId: system._id, key: `http-env-${suffix}`, name: 'Environment' });
    const subEnvironment = await management.createSubEnvironment({
        systemId: system._id, environmentId: environment._id, key: `http-sub-${suffix}`, name: 'SubEnvironment'
    });
    const room = await management.createRoom({
        systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id,
        key: `http-room-${suffix}`, name: 'Room'
    });
    const subject = `ticket-http-${suffix}`;
    const personalNumber = `8${String(counter).padStart(6, '0')}`;
    const canonicalNumber = services.auth.personalNumberService.normalize(personalNumber);
    const user = await services.userRepository.create({
        externalIdentity: { provider: config.auth.providerKey, subject },
        personalNumber: canonicalNumber,
        displayName: `HTTP User ${suffix}`,
        isActive: true
    });
    const roomRole = [ROLES.ROOM_USER, ROLES.ROOM_MANAGER].includes(role);
    await services.membershipRepository.create({
        userId: user._id, role,
        scopeType: roomRole ? SCOPE_TYPES.ROOM : (role === ROLES.SYSTEM_ADMIN ? SCOPE_TYPES.SUB_ENVIRONMENT : SCOPE_TYPES.SYSTEM),
        scopeId: roomRole ? room._id : (role === ROLES.SYSTEM_ADMIN ? subEnvironment._id : system._id),
        systemId: system._id,
        environmentId: role === ROLES.SUPER_ADMIN ? undefined : environment._id,
        subEnvironmentId: role === ROLES.SUPER_ADMIN ? undefined : subEnvironment._id,
        roomId: roomRole ? room._id : undefined,
        isActive: true, assignedBy: user._id
    });
    const token = await signToken({ subject, personalNumber, displayName: `HTTP User ${suffix}` });
    return { system, environment, subEnvironment, room, user, token };
};
const createBody = (fixture, overrides = {}) => ({
    roomId: String(fixture.room._id),
    subject: 'HTTP core ticket',
    description: 'Created through the authenticated HTTP route',
    priority: 'MEDIUM',
    fieldValues: { channel: 'http' },
    ...overrides
});

before(async () => {
    await initializeAuthKeys();
    await connectTestDatabase();
    config = createTestConfig();
    services = createServiceContainer({ config, logger });
    services.auth.accessTokenVerifier = createVerifier(config.auth);
    server = createApp({ config, logger, services }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(clearTestCollections);
after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await dropAndDisconnectTestDatabase();
});

const crypto=require('node:crypto');
const Ticket=require('../src/modules/tickets/models/Ticket.js');
const Assignment=require('../src/modules/tickets/models/TicketAssignment.js');
const History=require('../src/modules/tickets/models/TicketHistory.js');
const User=require('../src/models/User.js');
const Membership=require('../src/models/OrganizationMembership.js');
const Setting=require('../src/models/OrganizationSetting.js');
const {createDefaultRoomSettings}=require('../src/services/settings/defaultRoomSettings.js');
const {roomWorkload}=require('../src/services/analytics/RoomWorkloadService.js');
const person=async(f,role='ROOM_USER',active=true)=>{
    const id=++counter,subject='recommend-person-'+id,number='7'+String(id).padStart(6,'0'),canonicalNumber = services.auth.personalNumberService.normalize(number);
    const user=await services.userRepository.create({externalIdentity:{provider:config.auth.providerKey,subject},personalNumber: canonicalNumber,displayName:'Agent '+id,isActive:active});
    const membership=await services.membershipRepository.create({userId:user._id,role,scopeType:'ROOM',scopeId:f.room._id,systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,roomId:f.room._id,isActive:true,assignedBy:f.user._id});
    return {user,membership,token:await signToken({subject,personalNumber:number,displayName:user.displayName})};
};
const enable=async(f,general={})=>{
    const value=createDefaultRoomSettings(f.room._id);value.general={...value.general,automaticAssignmentEnabled:true,userAssignmentEnabled:true,...general};
    await Setting.findOneAndUpdate({scopeType:'ROOM',scopeId:f.room._id,namespace:'room-settings'},{$set:{value,systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,roomId:f.room._id,updatedBy:f.user._id},$inc:{version:1}},{upsert:true,returnDocument:'after'});
};
const recommend=async(f,token=f.token)=>requestJson('/api/tickets/assignment-recommendation',{token,method:'POST',body:{roomId:String(f.room._id)}});
const post=async(f,extra={},token=f.token)=>requestJson('/api/tickets',{token,method:'POST',body:createBody(f,{clientRequestId:crypto.randomUUID(),...extra})});
const load=async(f,user,count)=>{const tickets=[];for(let i=0;i<count;i++){const t=await services.tickets.ticketService.create(f.user._id,createBody(f));const assigned=await services.tickets.assignmentService.replace(f.user._id,t.id,t.version,[String(user._id)]);tickets.push(assigned);}return tickets;};
const counts=f=>roomWorkload(f.room,services.scopeResolver);

test('R14 read-only preview chooses loads 0/2/4 and excludes target-room managers and inactive users',async()=>{
    const f=await createFixture(),zero=await person(f),two=await person(f),four=await person(f);await person(f,'ROOM_MANAGER');await person(f,'ROOM_USER',false);await enable(f);await load(f,two.user,2);await load(f,four.user,4);
    const before=[await Ticket.countDocuments(),await Assignment.countDocuments(),await History.countDocuments()];
    const r=await recommend(f);assert.equal(r.response.status,200);assert.equal(r.body.data.candidate.userId,String(zero.user._id));assert.equal(r.body.data.candidate.total,0);assert.deepEqual([await Ticket.countDocuments(),await Assignment.countDocuments(),await History.countDocuments()],before);
});
test('R14 inherited manager plus Room User excluded; manager elsewhere remains eligible here; deterministic ties',async()=>{
    const f=await createFixture(),other=await createFixture(),inherited=await person(f),elsewhere=await person(f),tie=await person(f);await enable(f);
    await services.membershipRepository.create({userId:inherited.user._id,role:'ENVIRONMENT_ADMIN',scopeType:'ENVIRONMENT',scopeId:f.environment._id,systemId:f.system._id,environmentId:f.environment._id,isActive:true,assignedBy:f.user._id});
    await services.membershipRepository.create({userId:elsewhere.user._id,role:'ROOM_MANAGER',scopeType:'ROOM',scopeId:other.room._id,systemId:other.system._id,environmentId:other.environment._id,subEnvironmentId:other.subEnvironment._id,roomId:other.room._id,isActive:true,assignedBy:other.user._id});
    const expected=[elsewhere.user,tie.user].map(x=>String(x._id)).sort()[0];const r=await recommend(f);assert.equal(r.response.status,200);assert.equal(r.body.data.candidate.userId,expected);assert.equal((await recommend(f,inherited.token)).response.status,200);
});
test('R14 settings and creator matrix; ordinary creation stays unassigned; forged inputs denied',async()=>{
    const f=await createFixture(),u=await person(f),other=await createFixture();
    for(const general of [{automaticAssignmentEnabled:false},{userAssignmentEnabled:false},{automaticAssignmentEnabled:true,userAssignmentEnabled:true}]){await enable(f,general);const r=await recommend(f);assert.equal(r.response.status,general.automaticAssignmentEnabled===false||general.userAssignmentEnabled===false?409:200);}
    assert.equal((await recommend(f,u.token)).response.status,403);assert.equal((await recommend(f,other.token)).response.status,403);
    const ordinary=await post(f,{},u.token);assert.equal(ordinary.response.status,201);assert.deepEqual(ordinary.body.data.activeAssigneeIds,[]);
    assert.equal((await post(f,{managerConfirmed:true,assigneeId:String(u.user._id)})).response.status,400);
    const signed=(await recommend(f)).body.data.confirmationToken;
    assert.equal((await post(f,{assignmentConfirmation:signed},u.token)).response.status,409);
    assert.equal((await post(f,{assignmentConfirmation:signed+'tampered'})).response.status,409);
});
test('R14 confirmed create is atomic and idempotent after response loss; decline has no assignment',async()=>{
    const f=await createFixture(),u=await person(f);await enable(f);const rec=(await recommend(f)).body.data,body={clientRequestId:crypto.randomUUID(),assignmentConfirmation:rec.confirmationToken};
    const first=await post(f,body),retry=await post(f,body);assert.equal(first.response.status,201);assert.equal(retry.response.status,201);assert.equal(first.body.data.id,retry.body.data.id);assert.deepEqual(first.body.data.activeAssigneeIds,[String(u.user._id)]);assert.equal(first.body.data.creator.id,String(f.user._id));
    assert.equal(await Ticket.countDocuments({_id:first.body.data.id}),1);assert.equal(await Assignment.countDocuments({ticketId:first.body.data.id,isActive:true}),1);assert.equal(await History.countDocuments({ticketId:first.body.data.id,eventType:require('../src/modules/tickets/domain/constants.js').TICKET_HISTORY_EVENTS.ASSIGNEES_UPDATED}),1);
    const decline=await post(f);assert.equal(decline.response.status,201);assert.deepEqual(decline.body.data.activeAssigneeIds,[]);
    const mismatch=await post(f,{...body,subject:'Different retry content'});assert.equal(mismatch.response.status,409);
});
test('R14 simultaneous confirmations serialize per room and reject changed load without substitution',async()=>{
    const f=await createFixture(),u=await person(f),v=await person(f),secondManager=await person(f,'ROOM_MANAGER');await enable(f);
    const first=(await recommend(f)).body.data,second=(await recommend(f,secondManager.token)).body.data;
    assert.equal(first.candidate.userId,second.candidate.userId);
    const results=await Promise.all([post(f,{assignmentConfirmation:first.confirmationToken}),post(f,{assignmentConfirmation:second.confirmationToken},secondManager.token)]);
    assert.deepEqual(results.map(r=>r.response.status).sort(),[201,409]);assert.equal(await Ticket.countDocuments({currentRoomId:f.room._id}),1);assert.equal(await Assignment.countDocuments({roomId:f.room._id,isActive:true}),1);
    const next=(await recommend(f)).body.data;assert.notEqual(next.candidate.userId,first.candidate.userId);
});
test('R14 simultaneous retries commit exactly one ticket, history pair and assignment',async()=>{
    const f=await createFixture();await person(f);await enable(f);const rec=(await recommend(f)).body.data,body={clientRequestId:crypto.randomUUID(),assignmentConfirmation:rec.confirmationToken};
    const [a,b]=await Promise.all([post(f,body),post(f,body)]);assert.equal(a.response.status,201);assert.equal(b.response.status,201);assert.equal(a.body.data.id,b.body.data.id);assert.equal(await Ticket.countDocuments(),1);assert.equal(await Assignment.countDocuments(),1);assert.equal(await History.countDocuments(),2);
});
for(const change of ['deactivate','promote','membership','settings','load','manager','room'])test('R14 stale recommendation rejects '+change,async()=>{
    const f=await createFixture(),u=await person(f);await person(f);await enable(f);const rec=(await recommend(f)).body.data,body={assignmentConfirmation:rec.confirmationToken};
    if(change==='deactivate')await User.updateOne({_id:u.user._id},{$set:{isActive:false}});
    if(change==='promote')await services.membershipRepository.create({userId:u.user._id,role:'ROOM_MANAGER',scopeType:'ROOM',scopeId:f.room._id,systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,roomId:f.room._id,isActive:true,assignedBy:f.user._id});
    if(change==='membership')await Membership.updateOne({_id:u.membership._id},{$set:{isActive:false}});
    if(change==='settings')await enable(f,{automaticAssignmentEnabled:false});
    if(change==='load')await load(f,u.user,1);
    if(change==='manager')await Membership.updateMany({userId:f.user._id},{$set:{isActive:false}});
    if(change==='room')body.roomId=String((await createFixture()).room._id);
    const count=await Ticket.countDocuments(),r=await post(f,body);assert.ok([403,409].includes(r.response.status),JSON.stringify(r.body));assert.equal(await Ticket.countDocuments(),count);
});
test('R14 assignment write failure rolls back ticket, reservation consumption, history and assignment',async()=>{
    const f=await createFixture();await person(f);await enable(f);const rec=(await recommend(f)).body.data,reservation=await services.tickets.ticketService.reserveNumber(f.user._id,String(f.room._id)),original=services.tickets.assignmentService.assignmentRepository.createMany;
    services.tickets.assignmentService.assignmentRepository.createMany=async()=>{throw Error('Synthetic transactional failure');};
    try{const result=await post(f,{reservationId:reservation.id,assignmentConfirmation:rec.confirmationToken});assert.equal(result.response.status,500);assert.equal(await Ticket.countDocuments(),0);assert.equal(await Assignment.countDocuments(),0);assert.equal(await History.countDocuments(),0);}finally{services.tickets.assignmentService.assignmentRepository.createMany=original;}
    assert.equal((await post(f,{reservationId:reservation.id,assignmentConfirmation:rec.confirmationToken})).response.status,201);
});
test('R14 no candidate allows unassigned creation and all-busy candidates still rank by minimum',async()=>{
    const f=await createFixture();await enable(f);assert.equal((await recommend(f)).body.data.candidate,null);assert.deepEqual((await post(f)).body.data.activeAssigneeIds,[]);const a=await person(f),b=await person(f);await load(f,a.user,7);await load(f,b.user,8);const rec=(await recommend(f)).body.data;assert.equal(rec.candidate.userId,String(a.user._id));assert.equal(rec.candidate.total,7);
});
test('R13 authoritative workload follows close/reopen and unassignment; independent of page and date/SLA filters',async()=>{
    const threshold=Number(require('node:fs').readFileSync(require('node:path').join(__dirname,'../../src/features/dashboard/constants/dashboard.constants.js'),'utf8').match(/WORKLOAD_BUSY_OPEN_TICKETS_THRESHOLD\s*=\s*(\d+)/)[1]);
    const f=await createFixture(),u=await person(f);await enable(f);const tickets=await load(f,u.user,threshold+1),id=String(u.user._id);assert.equal((await counts(f)).find(r=>r.userId===id).total,threshold+1);
    const closed=await services.tickets.ticketService.close(f.user._id,tickets[0].id,tickets[0].version,'Synthetic closure');assert.equal((await counts(f))[0].total,threshold);const reopened=await services.tickets.ticketService.reopen(f.user._id,closed.id,closed.version);assert.equal((await counts(f))[0].total,threshold+1);await services.tickets.assignmentService.replace(f.user._id,reopened.id,reopened.version,[]);assert.equal((await counts(f))[0].total,threshold);
    const existing=await Ticket.findById(tickets[1].id).lean();delete existing._id;delete existing.__v;const batch=Array.from({length:260},(_,i)=>({...existing,ticketNumber:'FIXTURE-'+i,sequenceNumber:10000+i,activeAssigneeIds:[u.user._id,u.user._id]}));await Ticket.insertMany(batch);const full=await counts(f);assert.equal(full[0].total,threshold+260);
    const res=await requestJson('/api/dashboard?roomId='+f.room._id+'&dateFrom=2099-01-01&dateTo=2099-01-02&slaStatus=none',{token:f.token});assert.equal(res.response.status,200);assert.equal(res.body.data.workload.find(r=>r.userId===id).total,threshold+260);
});
