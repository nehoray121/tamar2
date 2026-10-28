'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const createServices = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { addMembership, createUser } = require('./helpers/phase7aFixture.js');
const { ROLES } = require('../src/shared/auth/policy/constants.js');
const { SlaPolicy } = require('../src/modules/sla/slaSchemas.js');
const core = require('../src/modules/sla/slaCore.js');
const actor = (user, work) => factory.withActorDatabaseContext(user._id, work);
const query = extra => ({ page: 1, limit: 10, search: '', categoryId: null, categoryMode: 'ALL', pinMode: 'ALL', sortBy: 'updatedAt', sortDirection: 'desc', ...extra });
let services; let serial = 0;
const logger = { info() {}, warn() {}, error() {}, debug() {} };
before(async () => { await connectTestDatabase(); services = createServices({ logger }); });
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);
async function fixture() {
    const m = services.organization.managementService; serial++;
    const system = await m.createSystem({ key: `MW${serial}`, name: 'Workflow system' });
    const foreign = await m.createSystem({ key: `MF${serial}`, name: 'Other system' });
    async function graph(system, key) {
        const environment = await m.createEnvironment({ systemId: system._id, key, name: key });
        const subEnvironment = await m.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: `${key}-sub`, name: key });
        const room = await m.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id, key: `${key}-room`, name: key });
        const user = await createUser(services, `Workflow ${key}`);
        const result = { system, environment, subEnvironment, room, user };
        await addMembership(services, user, ROLES.ROOM_MANAGER, result);
        return result;
    }
    const a = await graph(system, `a${serial}`); const b = await graph(system, `b${serial}`); const c = await graph(foreign, `c${serial}`);
    return { a, b, c };
}
async function createTicket(a, suffix = '') {
    return actor(a.user, () => services.tickets.ticketService.create(a.user._id, {
        roomId: String(a.room._id), subject: `Origin ticket ${suffix}`, description: 'Canonical workflow payload', priority: 'HIGH', fieldValues: require('./helpers/ticketCustomerFields.js')()
    }));
}

test('source-only and destination-only actors transfer canonical origin data, preserve SLA, board state and chat audiences', async () => {
    const { a, b, c } = await fixture();
    const assignee = await createUser(services, `Assigned room user ${serial}`);
    await addMembership(services, assignee, ROLES.ROOM_USER, a);
    assert.notEqual(String(assignee._id), String(a.user._id));
    const policy = core.normalizePolicy({ mode: 'select', fieldId: 'priority', options:
        ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(value => ({ value, duration: { value: ['HIGH', 'CRITICAL'].includes(value) ? 1 : 2, unit: 'days' } }))
    }, { fields: [] });
    await SlaPolicy.create({ _id: a.room._id, roomId: a.room._id, version: 1, policy });
    let ticket = await createTicket(a);
    const canonical = await factory.modelForEnvironment('Ticket', a.environment._id);
    assert.equal((await canonical.findById(ticket.id).lean()).sla.enabled, true);
    ticket = await actor(a.user, () => services.tickets.assignmentService.replace(a.user._id, ticket.id, ticket.version, [String(assignee._id)]));
    assert.deepEqual(ticket.activeAssigneeIds, [String(assignee._id)]);
    const tasks = await actor(assignee, () => services.tickets.ticketService.list(assignee._id, {
        view: 'MY_TASKS', page: 1, limit: 25, sortBy: 'updatedAt', sortDirection: 'desc'
    }));
    assert.ok(tasks.items.some(row => row.id === ticket.id), 'The assigned Room User sees the manager-created ticket in their real task query');
    const firstMessage = await actor(assignee, () => services.tickets.messageService.create(assignee._id, ticket.id, {
        content: 'Assigned user reply before transfer', clientMessageId: randomUUID()
    }));
    assert.equal(firstMessage.message.content, 'Assigned user reply before transfer');
    const targets = await actor(a.user, () => services.tickets.transferTargetService.list(a.user._id, ticket.id, { page: 1, limit: 25 }));
    assert.ok(targets.items.some(row => row.id === String(b.room._id)));
    assert.ok(!targets.items.some(row => row.id === String(c.room._id)));
    await assert.rejects(actor(a.user, () => services.tickets.transferService.initiate(a.user._id, ticket.id, ticket.version,
        { destinationRoomId: c.room._id, reason: 'Forbidden cross system' })), error => error.statusCode >= 400);
    const initiated = await actor(a.user, () => services.tickets.transferService.initiate(a.user._id, ticket.id, ticket.version,
        { destinationRoomId: b.room._id, reason: 'Same system specialist' }));
    const detail = await actor(b.user, () => services.tickets.transferQueryService.detail(b.user._id, initiated.transfer.id));
    assert.ok(detail);
    const accepted = await actor(b.user, () => services.tickets.transferService.accept(b.user._id, initiated.transfer.id, initiated.ticket.version));
    ticket = accepted.ticket;
    ticket = await actor(b.user, () => services.tickets.ticketService.update(b.user._id, ticket.id, ticket.version, { priority: 'MEDIUM' }));
    assert.equal((await canonical.findById(ticket.id).lean()).sla.enabled, true);
    ticket = await actor(b.user, () => services.tickets.ticketService.close(b.user._id, ticket.id, ticket.version, 'Completed in destination'));
    ticket = await actor(b.user, () => services.tickets.ticketService.reopen(b.user._id, ticket.id, ticket.version));
    assert.equal((await canonical.findById(ticket.id).lean()).sla.enabled, true);
    const messages = [];
    services.tickets.messageRealtimePublisher.setIo({ to: rooms => ({ emit: (event, payload) => messages.push({ rooms, event, payload }) }) });
    await actor(b.user, () => services.tickets.messageService.create(b.user._id, ticket.id, { content: 'Reply after transfer', clientMessageId: randomUUID() }));
    assert.equal(messages.length, 1);
    for (const graph of [a, b]) assert.ok(messages[0].rooms.includes(`environment:${graph.environment._id}`));
    assert.ok(!messages[0].rooms.includes(`environment:${c.environment._id}`));
    assert.equal(messages[0].payload.content, undefined);
    const category = await actor(b.user, () => services.tickets.boardCategoryService.create(b.user._id, b.room._id, 'OPEN', { name: 'Destination category', color: '#336699' }));
    await actor(b.user, () => services.tickets.boardItemStateService.mutate(b.user._id, b.room._id, 'OPEN', ticket.id, 0, { categoryId: category.id, isPinned: true }));
    const board = await actor(b.user, () => services.tickets.boardQueryService.list(b.user._id, b.room._id, 'OPEN', query({ pinMode: 'PINNED', categoryId: category.id })));
    assert.equal(board.pagination.totalItems, 1); assert.equal(board.items.length, 1);
    const sent = await actor(a.user, () => services.tickets.boardQueryService.list(a.user._id, a.room._id, 'EXTERNAL_SENT', query({ sortBy: 'initiatedAt' })));
    assert.equal(sent.pagination.totalItems, 1);
    const originDb = canonical.db.db; const destinationDb = (await factory.modelForEnvironment('Ticket', b.environment._id)).db.db;
    assert.equal(await originDb.collection('ticketMessages').countDocuments({ ticketId: new mongoose.Types.ObjectId(ticket.id) }), 2);
    assert.equal(await destinationDb.collection('tickets').countDocuments({ _id: new mongoose.Types.ObjectId(ticket.id) }), 0);
    assert.equal(await destinationDb.collection('events').countDocuments({ ticketId: new mongoose.Types.ObjectId(ticket.id) }), 0);
    const directory = await factory.getDirectoryCollection().findOne({ _id: new mongoose.Types.ObjectId(ticket.id) });
    assert.equal(String(directory.storageEnvironmentId), String(a.environment._id));
    assert.equal(String(directory.currentEnvironmentId), String(b.environment._id));
    await assert.rejects(actor(c.user, () => services.tickets.ticketService.get(c.user._id, ticket.id)), error => error.statusCode === 404);
});

test('paginated boards tolerate over 12 MiB of unrelated valid-shape room board history', async () => {
    const { a } = await fixture(); const ticket = await createTicket(a, 'large board');
    const stateModel = await factory.modelForEnvironment('TicketBoardItemState', a.environment._id);
    const now = new Date(); let bytes = 0;
    for (let offset = 0; offset < 40000; offset += 1000) {
        const rows = Array.from({ length: 1000 }, () => ({ _id: new mongoose.Types.ObjectId(), recordKind: 'ROOM_BOARD_ITEM', storageEnvironmentId: a.environment._id,
            systemId: a.system._id, environmentId: a.environment._id, subEnvironmentId: a.subEnvironment._id, roomId: a.room._id,
            boardType: 'OPEN', itemType: 'TICKET', ticketId: new mongoose.Types.ObjectId(), transferId: null,
            categoryId: null, categoryChangedAt: null, categoryChangedBy: null, isPinned: false, pinnedAt: null, pinnedBy: null,
            version: 1, createdAt: now, updatedAt: now }));
        bytes += rows.reduce((sum, row) => sum + mongoose.mongo.BSON.calculateObjectSize(row), 0);
        await stateModel.collection.insertMany(rows);
    }
    assert.ok(bytes > 12 * 1024 * 1024);
    const result = await actor(a.user, () => services.tickets.boardQueryService.list(a.user._id, a.room._id, 'OPEN', query()));
    assert.equal(result.pagination.totalItems, 1); assert.equal(result.items.length, 1);
    assert.equal(result.items[0].id || result.items[0].ticket?.id, ticket.id);
});

test('A to B to C across three Hebrew Environment databases retains one canonical ticket, messages and history',async()=>{
 const {a,b,c:foreign}=await fixture();
 const m=services.organization.managementService;
 const env=await m.createEnvironment({systemId:a.system._id,key:'chain-c',name:'סביבה ״ג״ / מרכזית'});
 const sub=await m.createSubEnvironment({systemId:a.system._id,environmentId:env._id,key:'chain-sub',name:'תת סביבה'});
 const room=await m.createRoom({systemId:a.system._id,environmentId:env._id,subEnvironmentId:sub._id,key:'chain-room',name:'חדר ג'});
 const user=await createUser(services,'Third Environment manager');
 const c={system:a.system,environment:env,subEnvironment:sub,room,user};await addMembership(services,user,ROLES.ROOM_MANAGER,c);
 let ticket=await createTicket(a,'chain');
 await actor(a.user,()=>services.tickets.messageService.create(a.user._id,ticket.id,{content:'הודעה קנונית',clientMessageId:randomUUID()}));
 for(const [from,to] of [[a,b],[b,c]]){
  const initiated=await actor(from.user,()=>services.tickets.transferService.initiate(from.user._id,ticket.id,ticket.version,{destinationRoomId:to.room._id,reason:'Chained cross Environment transfer'}));
  ticket=(await actor(to.user,()=>services.tickets.transferService.accept(to.user._id,initiated.transfer.id,initiated.ticket.version))).ticket;
  assert.equal(ticket.currentRoomId,String(to.room._id));assert.equal(ticket.activeTransferId,null);assert.deepEqual(ticket.activeAssigneeIds,[]);
 }
 const oid=new mongoose.Types.ObjectId(ticket.id),client=mongoose.connection.getClient();
 for(const [index,graph] of [a,b,c].entries()){
  const row=await factory.connectionFor('management').collection('organizationRegistry').findOne({_id:graph.environment._id});
  const db=client.db(row.databaseName);
  assert.equal(await db.collection('tickets').countDocuments({_id:oid}),index===0?1:0);
  assert.equal(await db.collection('ticketMessages').countDocuments({ticketId:oid}),index===0?1:0);
  if(index===0)assert.equal(await db.collection('events').countDocuments({ticketId:oid,recordKind:'TRANSFER',status:'ACCEPTED'}),2);
 }
 const directory=await factory.getDirectoryCollection().findOne({_id:oid});
 assert.equal(String(directory.storageEnvironmentId),String(a.environment._id));assert.equal(String(directory.currentEnvironmentId),String(c.environment._id));
 assert.equal(await factory.getDirectoryCollection().countDocuments({_id:oid}),1);
 await assert.rejects(actor(foreign.user,()=>services.tickets.ticketService.get(foreign.user._id,ticket.id)),e=>e.statusCode===404);
 await assert.rejects(actor(a.user,()=>services.tickets.ticketService.update(a.user._id,ticket.id,ticket.version,{subject:'Forbidden stale owner edit'})),e=>[403,404,409].includes(e.statusCode));
 const board=await actor(c.user,()=>services.tickets.boardQueryService.list(c.user._id,c.room._id,'OPEN',query({})));
 assert.equal(board.pagination.totalItems,1);
});

test('deep transfer page streams beyond the former 16 MiB per-origin facet envelope', async () => {
    const { a, b } = await fixture(); const ticket = await createTicket(a, 'deep transfer');
    const initiated = await actor(a.user, () => services.tickets.transferService.initiate(a.user._id, ticket.id, ticket.version,
        { destinationRoomId: b.room._id, reason: 'Large historical transfer list' }));
    await actor(b.user, () => services.tickets.transferService.accept(b.user._id, initiated.transfer.id, initiated.ticket.version));
    const tickets = await factory.modelForEnvironment('Ticket', a.environment._id);
    const transfers = await factory.modelForEnvironment('TicketTransfer', a.environment._id);
    const originalTicket = await tickets.findById(ticket.id).lean();
    const originalTransfer = await transfers.findById(initiated.transfer.id).lean();
    const originalDirectory = await factory.getDirectoryCollection().findOne({ _id: originalTicket._id });
    const payloads = []; const events = []; const directories = [];
    for (let index = 0; index < 950; index++) {
        const id = new mongoose.Types.ObjectId(); const eventId = new mongoose.Types.ObjectId(); const number = `synthetic-deep-${index}`;
        payloads.push({ ...originalTicket, _id: id, ticketNumber: number, sequenceNumber: index + 10, description: 'x'.repeat(20000) });
        events.push({ ...originalTransfer, _id: eventId, ticketId: id, ticketNumber: number });
        directories.push({ ...originalDirectory, _id: id, ticketNumber: number, sequenceNumber: index + 10 });
    }
    await tickets.collection.insertMany(payloads); await transfers.collection.insertMany(events);
    await factory.getDirectoryCollection().insertMany(directories);
    const result = await actor(a.user, () => services.tickets.transferQueryService.list(a.user._id, {
        direction: 'OUTGOING', page: 901, limit: 1, sortBy: 'initiatedAt', sortDirection: 'asc'
    }));
    assert.equal(result.pagination.totalItems, 951); assert.equal(result.items.length, 1);
    const aggregate = require('../src/infrastructure/database/distributedAggregate.js');
    const [global] = await aggregate({ models: [tickets], pipeline: [{ $match: { _id: { $in: payloads.map(row => row._id) } } },
        { $sort: { sequenceNumber: 1 } }, { $facet: { items: [{ $skip: 900 }, { $limit: 1 }],
            metrics: [{ $group: { _id: null, count: { $sum: 1 }, mean: { $avg: '$sequenceNumber' } } }] } }] });
    assert.equal(global.items[0].sequenceNumber, 910); assert.equal(global.metrics[0].count, 950); assert.equal(global.metrics[0].mean, 484.5);
});
