'use strict';
// Independent review of shared routing/provisioning and identity transactions.
// No workflow service authored by this reviewer is used or approved here.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { before, after } = test;
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const { COLLECTIONS, environmentDatabaseName } = require('../src/infrastructure/database/topology.js');
const System = require('../src/modules/organization/models/System.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const Sub = require('../src/modules/organization/models/SubEnvironment.js');
const Room = require('../src/modules/organization/models/Room.js');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const { withUserLifecycleTransaction } = require('../src/modules/users/services/UserLifecycleService.js');
let fixture;
const oid = () => new mongoose.Types.ObjectId();

before(async () => {
    await connectTestDatabase(); await clearTestCollections();
    fixture = await factory.withDatabaseContext({ systemTask: 'TEST_FIXTURE' }, async () => {
        const system = await System.create({ key: 'qa-system', name: 'Independent QA System' });
        const secondSystem = await System.create({ key: 'qa-second', name: 'Independent QA Second' });
        const environments = [], rooms = [], users = [], tickets = [], memberships = [];
        for (let index = 0; index < 3; index++) {
            const parent = index === 2 ? secondSystem : system;
            const environment = await Environment.create({ systemId: parent._id, key: `env-${index}`, name: `QA Environment ${index}` });
            const sub = await Sub.create({ systemId: parent._id, environmentId: environment._id, key: 'sub', name: 'QA Sub' });
            const room = await Room.create({ systemId: parent._id, environmentId: environment._id, subEnvironmentId: sub._id, key: 'room', name: 'QA Room' });
            const user = await User.create({ personalNumber: `qa-leading-00${index}`, displayName: `QA User ${index}` });
            const membership = await Membership.create({ userId: user._id, role: 'ROOM_USER', scopeType: 'ROOM', scopeId: room._id,
                systemId: parent._id, environmentId: environment._id, subEnvironmentId: sub._id, roomId: room._id, isActive: true });
            const ticket = await Ticket.create({ systemId: parent._id, environmentId: environment._id, subEnvironmentId: sub._id,
                originalRoomId: room._id, currentRoomId: room._id, visibleRoomIds: [room._id], sequenceNumber: index + 1,
                ticketNumber: `QA-${index + 1}`, subject: 'Independent synthetic ticket', description: 'Synthetic payload', createdBy: user._id });
            environments.push(environment); rooms.push(room); users.push(user); tickets.push(ticket); memberships.push(membership);
        }
        return { system, secondSystem, environments, rooms, users, tickets, memberships };
    });
});
after(dropAndDisconnectTestDatabase);

test('fresh provisioning includes account learning progress and identities remain plaintext strings', async () => {
    assert.deepEqual(['users', 'management', 'environment'].map(scope => COLLECTIONS[scope].length), [5, 8, 16]);
    const progressIndexes = await factory.connectionFor('users').db.collection('learningProgress').indexes();
    const userLesson = progressIndexes.find(index => index.name === 'uniq_user_learning_lesson');
    assert.deepEqual(userLesson?.key, { userId: 1, lessonId: 1 });
    assert.equal(userLesson.unique, true);
    for (const scope of ['users', 'management']) {
        const collections = await factory.connectionFor(scope).db.listCollections({}, { nameOnly: true }).toArray();
        assert.deepEqual(collections.map(row => row.name).filter(name => !name.startsWith('system.')).sort(), [...COLLECTIONS[scope]].sort());
    }
    for (const environment of fixture.environments) {
        const collections = await mongoose.connection.useDb(environment.databaseName).db.listCollections({}, { nameOnly: true }).toArray();
        assert.deepEqual(collections.map(row => row.name).sort(), [...COLLECTIONS.environment].sort());
    }
    assert.equal((await User.findById(fixture.users[0]._id).select('+personalNumber').lean()).personalNumber, 'qa-leading-000');
});

test('string-ID mutation atomically updates directory while retaining immutable origin storage', async () => {
    const ticket = fixture.tickets[0], destination = fixture.rooms[1];
    await factory.withDatabaseContext({ systemTask: 'TEST_FIXTURE' }, () => Ticket.findOneAndUpdate({ _id: String(ticket._id), version: 1 }, {
        $set: { environmentId: destination.environmentId, subEnvironmentId: destination.subEnvironmentId,
            currentRoomId: destination._id, visibleRoomIds: [ticket.originalRoomId, destination._id] }, $inc: { version: 1 }
    }, { returnDocument: 'after', runValidators: true }).lean());
    const directory = await factory.getDirectoryCollection().findOne({ _id: ticket._id });
    assert.equal(directory.version, 2);
    assert.equal(String(directory.currentEnvironmentId), String(destination.environmentId));
    assert.equal(String(directory.storageEnvironmentId), String(fixture.environments[0]._id));
    assert.equal(Object.hasOwn(directory, 'description'), false);
});

test('raw facade bulk updates synchronize directory and transaction rollback restores both databases', async () => {
    const ticket = fixture.tickets[0];
    await factory.withDatabaseContext({ systemTask: 'TEST_FIXTURE' }, async () => {
        await Ticket.collection.bulkWrite([{ updateOne: { filter: { _id: String(ticket._id), version: 2 }, update: { $inc: { version: 1 } } } }]);
        assert.equal((await factory.getDirectoryCollection().findOne({ _id: ticket._id })).version, 3);
        const session = await mongoose.startSession();
        try {
            await assert.rejects(session.withTransaction(async () => {
                await Ticket.findOneAndUpdate({ _id: String(ticket._id), version: 3 }, { $inc: { version: 1 } }, { session });
                await User.updateOne({ _id: fixture.users[0]._id }, { $set: { displayName: 'Must roll back' } }, { session });
                throw new Error('INDEPENDENT_SYNTHETIC_ABORT');
            }), /INDEPENDENT_SYNTHETIC_ABORT/);
        } finally { await session.endSession(); }
        assert.equal((await Ticket.findById(ticket._id).lean()).version, 3);
        assert.equal((await factory.getDirectoryCollection().findOne({ _id: ticket._id })).version, 3);
        assert.equal((await User.findById(fixture.users[0]._id).lean()).displayName, 'QA User 0');
    });
});

test('concurrent immutable actor contexts cannot read unrelated System payloads and revocation refreshes on next request', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, index) => {
        const own = index % 2 === 0 ? 1 : 2, foreign = own === 1 ? 2 : 1;
        return factory.withActorDatabaseContext(fixture.users[own]._id, async () => {
            const ownTicket = await Ticket.findById(fixture.tickets[own]._id).lean();
            assert.equal(String(ownTicket._id), String(fixture.tickets[own]._id));
            assert.equal(await Ticket.findById(fixture.tickets[foreign]._id).lean(), null);
        });
    }));
    await Membership.updateOne({ _id: fixture.memberships[2]._id }, { $set: { isActive: false } });
    await factory.withActorDatabaseContext(fixture.users[2]._id, async () => {
        assert.equal(await Ticket.findById(fixture.tickets[2]._id).lean(), null);
    });
    await assert.rejects(factory.withDatabaseContext({}, () => Room.find({}).lean()), /Authenticated account/);
});

test('failed provisioning retries its reservation and cannot reactivate a READY inactive Environment', async () => {
    const id = oid(), database = mongoose.connection.useDb(environmentDatabaseName(id, 'Retry Reservation')).db;
    const payload = { _id: id, systemId: fixture.system._id, key: 'retry-reservation', name: 'Retry Reservation' };
    // Simulate an interrupted reservation followed by a DDL fault in its owned database.
    const fingerprint = require('node:crypto').createHash('sha256').update(JSON.stringify([String(payload.systemId),payload.key,payload.name,'',true,''])).digest('hex');
    await factory.definitions.get('Environment').createRaw([{...payload,databaseName:database.databaseName,connectionKey:'primary',schemaVersion:1,provisioningState:'PREPARING',provisioningFingerprint:fingerprint,isActive:false,requestedActive:true}]);
    await database.createCollection('independentFault');
    await assert.rejects(Environment.create(payload), error => error.code === 'TOPOLOGY_COLLECTION_CONFLICT');
    const failed = await Environment.findById(id).lean();
    assert.equal(failed.provisioningState, 'FAILED'); assert.equal(failed.isActive, false);
    await database.collection('independentFault').drop();
    const { _id, ...retryPayload } = payload;
    const ready = await Environment.create(retryPayload);
    assert.equal(String(ready._id), String(id)); assert.equal(ready.provisioningState, 'READY');
    await Environment.updateOne({ _id: id }, { $set: { isActive: false } });
    const replay = await Environment.create(payload);
    assert.equal(replay.isActive, false);
    assert.equal(await Environment.countDocuments({ systemId: fixture.system._id, key: payload.key }), 1);
});

test('lifecycle transaction retries use fresh routing context and commit central changes once', async () => {
    const contexts = []; let attempts = 0;
    await factory.withDatabaseContext({ systemTask: 'TEST_FIXTURE' }, () => withUserLifecycleTransaction(async session => {
        contexts.push(factory.getDatabaseContext()); attempts++;
        await User.updateOne({ _id: fixture.users[0]._id }, { $inc: { __v: 1 } }, { session });
        if (attempts === 1) throw new mongoose.mongo.MongoServerError({ message: 'Synthetic retry', code: 112, errorLabels: ['TransientTransactionError'] });
    }));
    assert.equal(attempts, 2); assert.notEqual(contexts[0], contexts[1]); assert.notEqual(contexts[0].cache, contexts[1].cache);
    assert.equal((await User.findById(fixture.users[0]._id).lean()).__v, 1);
});
