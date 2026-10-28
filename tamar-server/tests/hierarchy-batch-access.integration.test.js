const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const mongoose = require('mongoose');
const System = require('../src/modules/organization/models/System.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const SubEnvironment = require('../src/modules/organization/models/SubEnvironment.js');
const Room = require('../src/modules/organization/models/Room.js');
const createOrganizationServices = require('../src/infrastructure/bootstrap/createOrganizationServices.js');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');

before(connectTestDatabase);
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);

async function fixture(count = 1, suffix = 'a') {
    const system = await System.create({ key: `system-${suffix}`, name: 'System' });
    const environment = await Environment.create({ systemId: system._id, key: `env-${suffix}`, name: 'Environment' });
    const subEnvironment = await SubEnvironment.create({ systemId: system._id, environmentId: environment._id, key: `sub-${suffix}`, name: 'SubEnvironment' });
    const rooms = await Room.insertMany(Array.from({ length: count }, (_, i) => ({
        systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id,
        key: `room-${suffix}-${i}`, name: `Room ${i}`
    })));
    return { system, environment, subEnvironment, rooms, adapter: createOrganizationServices().hierarchyAdapter };
}
const strings = ids => ids.map(String).sort();
const roomReaders = data => [
    options => data.adapter.findActiveRoomIdsBySystemIds([data.system._id], options),
    options => data.adapter.findActiveRoomIdsByEnvironmentIds([data.environment._id], options),
    options => data.adapter.findActiveRoomIdsBySubEnvironmentIds([data.subEnvironment._id], options)
];

test('137 sibling rooms require only one read per hierarchy level for every inherited scope', async () => {
    const data = await fixture(137);
    for (const read of roomReaders(data)) {
        const calls = [];
        mongoose.set('debug', (collection, method) => calls.push(`${collection}.${method}`));
        let ids;
        try { ids = await read(); } finally { mongoose.set('debug', false); }
        assert.deepEqual(strings(ids), strings(data.rooms.map(room => room._id)));
        assert.equal(calls.length, 4, 'Inherited room reads must not grow with sibling room count');
    }
});

test('inactive or archived room and each ancestor exclude inherited rooms without a stale cross-call cache', async () => {
    const data = await fixture();
    for (const [model, entity] of [[System, data.system], [Environment, data.environment], [SubEnvironment, data.subEnvironment], [Room, data.rooms[0]]]) {
        for (const change of [{ isActive: false }, { archivedAt: new Date() }]) {
            for (const read of roomReaders(data)) assert.equal((await read()).length, 1);
            await model.collection.updateOne({ _id: entity._id }, { $set: change });
            for (const read of roomReaders(data)) assert.deepEqual(await read(), []);
            await model.collection.updateOne({ _id: entity._id }, { $set: { isActive: true }, $unset: { archivedAt: '' } });
        }
    }
});

test('missing, malformed or inconsistent parent chains never grant a room', async () => {
    const data = await fixture();
    const other = await fixture(1, 'b');
    const missing = new mongoose.Types.ObjectId();
    for (const [model, entity, field, bad] of [
        [Room, data.rooms[0], 'subEnvironmentId', missing],
        [Room, data.rooms[0], 'subEnvironmentId', 'invalid'],
        [Room, data.rooms[0], 'subEnvironmentId', other.subEnvironment._id],
        [SubEnvironment, data.subEnvironment, 'environmentId', missing],
        [SubEnvironment, data.subEnvironment, 'systemId', other.system._id],
        [Environment, data.environment, 'systemId', missing],
        [Environment, data.environment, 'systemId', other.system._id]
    ]) {
        await model.collection.updateOne({ _id: entity._id }, { $set: { [field]: bad } });
        for (const read of roomReaders(data)) assert.deepEqual(await read(), []);
        await model.collection.updateOne({ _id: entity._id }, { $set: { [field]: entity[field] } });
    }
});

test('explicit lineage constraints remain enforced for inherited room resolution', async () => {
    const data = await fixture();
    for (const field of ['systemId', 'environmentId', 'subEnvironmentId']) {
        for (const read of roomReaders(data)) assert.deepEqual(await read({ [field]: new mongoose.Types.ObjectId() }), []);
    }
});

test('subenvironment expansion shares ancestor reads and revalidates parent lifecycle on the next call', async () => {
    const data = await fixture();
    await SubEnvironment.insertMany(Array.from({ length: 136 }, (_, i) => ({
        systemId: data.system._id, environmentId: data.environment._id, key: `extra-${i}`, name: 'Extra'
    })));
    const calls = [];
    mongoose.set('debug', (collection, method) => calls.push(`${collection}.${method}`));
    let ids;
    try { ids = await data.adapter.findActiveSubEnvironmentIdsByEnvironmentIds([data.environment._id]); }
    finally { mongoose.set('debug', false); }
    assert.equal(ids.length, 137);
    assert.equal(calls.length, 3, 'Inherited subenvironment reads must not grow with sibling count');
    await System.collection.updateOne({ _id: data.system._id }, { $set: { isActive: false } });
    assert.deepEqual(await data.adapter.findActiveSubEnvironmentIdsByEnvironmentIds([data.environment._id]), []);
});

test('all batched hierarchy reads retain the supplied transaction snapshot and abort changes', async () => {
    const data = await fixture(3);
    const session = await mongoose.startSession();
    try {
        session.startTransaction({ readConcern: { level: 'snapshot' } });
        await System.updateOne({ _id: data.system._id }, { $set: { isActive: false } }, { session });
        for (const read of roomReaders(data)) {
            assert.deepEqual(await read({ session }), []);
            assert.equal((await read()).length, 3);
        }
        assert.deepEqual(await data.adapter.findActiveSubEnvironmentIdsByEnvironmentIds([data.environment._id], { session }), []);
        await session.abortTransaction();
        for (const read of roomReaders(data)) assert.equal((await read()).length, 3);
    } finally { await session.endSession(); }
});
