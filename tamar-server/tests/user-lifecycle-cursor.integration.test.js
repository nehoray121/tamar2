const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const mongoose = require('mongoose');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { withUserLifecycleTransaction } = require('../src/modules/users/services/UserLifecycleService.js');
const { createP1Fixture } = require('./helpers/p1Fixture.js');
const Room = require('../src/modules/organization/models/Room.js');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');

before(connectTestDatabase);
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);

test('account lifecycle transaction exhausts a multi-batch cursor and still rolls back atomically', async () => {
    const collection = mongoose.connection.db.collection('auditEvents');
    await collection.deleteMany({});
    await collection.insertMany(Array.from({ length: 5 }, (_, value) => ({ value })));
    const values = await withUserLifecycleTransaction(async session => (
        collection.find({}, { session, batchSize: 2 }).sort({ value: 1 }).toArray()
    ));
    assert.deepEqual(values.map(row => row.value), [0, 1, 2, 3, 4]);
    await assert.rejects(withUserLifecycleTransaction(async session => {
        await collection.find({}, { session, batchSize: 2 }).toArray();
        await collection.insertOne({ value: 99 }, { session });
        throw new Error('Intentional rollback after cursor read');
    }), /Intentional rollback/);
    assert.equal(await collection.countDocuments({ value: 99 }), 0);
});

test('real user creation works with more than 101 rooms and preserves membership atomicity', async () => {
    const f = await createP1Fixture();
    try {
        await Room.insertMany(Array.from({ length: 105 }, (_, index) => ({
            systemId: f.system._id, environmentId: f.environment._id, subEnvironmentId: f.sub._id,
            key: `large-hierarchy-${index}`, name: `Synthetic room ${index}`
        })));
        const response = await f.api(f.admin, '/api/users', 'POST', {
            personalNumber: '001234567', displayName: 'Synthetic large hierarchy user',
            role: 'ROOM_USER', scope: f.scope('ROOM_USER')
        });
        assert.equal(response.status, 201, JSON.stringify(response.body));
        const user = await User.findOne({ personalNumber: '001234567' }).lean();
        assert.equal(String(user._id), response.body.data.id);
        const memberships = await Membership.find({ userId: user._id, isActive: true }).lean();
        assert.equal(memberships.length, 1);
        assert.equal(String(memberships[0].scopeId), String(f.rooms[1]._id));
        const duplicate = await f.api(f.admin, '/api/users', 'POST', {
            personalNumber: '001234567', displayName: 'Must not duplicate',
            role: 'ROOM_USER', scope: f.scope('ROOM_USER')
        });
        assert.equal(duplicate.status, 409);
        assert.equal(await User.countDocuments({ personalNumber: '001234567' }), 1);
        assert.equal(await Membership.countDocuments({ userId: user._id }), 1);
    } finally { await f.close(); }
});
