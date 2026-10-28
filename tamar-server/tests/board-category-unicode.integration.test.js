const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const mongoose = require('mongoose');
const Category = require('../src/modules/tickets/boards/models/TicketBoardCategory.js');
const Repository = require('../src/modules/tickets/boards/repositories/TicketBoardCategoryRepository.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');

const repository = new Repository();
before(connectTestDatabase);
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);

async function fixture() {
    const id = () => new mongoose.Types.ObjectId();
    const services = createServiceContainer({ logger: { info() {}, warn() {}, error() {}, debug() {} } });
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: 'UNICODE', name: 'Unicode category fixture' });
    const environment = await management.createEnvironment({ systemId: system._id, key: 'unicode-env', name: 'Unicode' });
    const subEnvironment = await management.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: 'unicode-sub', name: 'Unicode' });
    const room = await management.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id, key: 'unicode-room', name: 'Unicode' });
    const scope = { systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id, roomId: room._id, boardType: 'OPEN', createdBy: id(), updatedBy: id() };
    const original = ('VIS 420 dark 1790852948656 ' + 'א'.repeat(100)).slice(0, 100);
    const duplicate = original.slice(0, 95) + ' חדש';
    const source = await repository.create({ ...scope, name: original });
    await repository.create({ ...scope, name: duplicate });
    return { source, original, duplicate, scope };
}

test('long Unicode duplicate rename preserves conflict code, complete text and version', async () => {
    const { source, duplicate } = await fixture();
    const before = await repository.findById(source._id);
    await assert.rejects(repository.updateActive(source._id, source.roomId, 'OPEN', 1, {
        name: duplicate, normalizedName: duplicate.toLowerCase()
    }), error => error.code === 'BOARD_CATEGORY_DUPLICATE' && error.statusCode === 409);
    assert.deepEqual(await repository.findById(source._id), before);
    const unique = 'קטגוריה תקינה לאחר כישלון ' + 'ב'.repeat(65);
    const saved = await repository.updateActive(source._id, source.roomId, 'OPEN', 1, { name: unique, normalizedName: unique });
    assert.equal(saved.name, unique);
    assert.equal(saved.version, 2);
    assert.equal((await repository.findById(source._id)).name, unique);
    assert.equal(await repository.updateActive(source._id, source.roomId, 'OPEN', 1, { name: 'stale' }), null);
});

test('concurrent long Unicode category renames retain unique and optimistic concurrency guarantees', async () => {
    const { source, scope } = await fixture();
    const second = await repository.create({ ...scope, name: 'second source' });
    const target = 'קטגוריה משותפת ' + 'ג'.repeat(82);
    const results = await Promise.allSettled([source, second].map(row => repository.updateActive(row._id, row.roomId, 'OPEN', 1, { name: target, normalizedName: target })));
    assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(results.find(row => row.status === 'rejected').reason.code, 'BOARD_CATEGORY_DUPLICATE');
    assert.equal(await Category.countDocuments({ roomId: scope.roomId, normalizedName: target }), 1);
    const rows = await Category.find({ _id: { $in: [source._id, second._id] } }).lean();
    assert.deepEqual(rows.map(row => row.version).sort(), [1, 2]);
});
