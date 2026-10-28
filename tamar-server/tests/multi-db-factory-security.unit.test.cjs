const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');

const factoryFile = path.resolve(__dirname, '../src/infrastructure/database/modelFactory.js');
const actualRequire = createRequire(factoryFile);
const topology = actualRequire('./topology.js');
const id = () => new mongoose.Types.ObjectId();
const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};

// Exercise the actual factory with in-memory I/O boundaries. These tests never
// connect to a MongoDB server or mutate the shared test/application databases.
function loadFactory(connection, overrides = {}) {
    const module = { exports: {} };
    const mongooseBoundary = Object.create(mongoose);
    Object.defineProperty(mongooseBoundary, 'connection', { value: connection });
    mongooseBoundary.startSession = overrides.startSession || (async () => ({
        async withTransaction(work) { await work(); }, async endSession() {}
    }));
    vm.runInNewContext(fs.readFileSync(factoryFile, 'utf8'), {
        module, exports: module.exports, process,
        require(name) {
            if (name === 'mongoose') return mongooseBoundary;
            if (name === './topology.js') return { ...topology, prepareDatabase: overrides.prepareDatabase || (async () => {}) };
            return actualRequire(name);
        }
    }, { filename: factoryFile });
    return module.exports;
}

function provisioningFixture({ pauseFirstPreparing = false, ready = false, interruptLateRetry = false } = {}) {
    const entered = deferred(), resume = deferred();
    const payload = { _id: id(), systemId: id(), key: 'review-environment', name: 'Review environment' };
    const fingerprint = createHash('sha256').update(JSON.stringify([
        String(payload.systemId), payload.key, payload.name, '', true, ''
    ])).digest('hex');
    let registry = { ...payload, databaseName: topology.environmentDatabaseName(payload._id), connectionKey: 'primary',
        schemaVersion: 1, provisioningState: ready ? 'READY' : 'PREPARING', provisioningFingerprint: fingerprint,
        requestedActive: true, isActive: ready };
    const runtime = { state: registry.provisioningState };
    let preparingWrites = 0;
    const audits = [];
    const runtimeCollection = {
        async updateOne(filter, update) {
            if (update.$set?.state === 'PREPARING' && ++preparingWrites === 1 && pauseFirstPreparing) {
                entered.resolve(); await resume.promise;
            }
            // Match the conditional guards used by production, including a
            // potential fix that refuses to regress an already READY record.
            if (filter.state?.$ne === runtime.state) return { modifiedCount: 0 };
            if (typeof filter.state === 'string' && filter.state !== runtime.state) return { modifiedCount: 0 };
            Object.assign(runtime, update.$set); return { modifiedCount: 1 };
        }
    };
    const connection = { readyState: 1, useDb(name) { return { name, db: { databaseName: name }, collection(collection) {
        if (collection === 'runtime') return runtimeCollection;
        if (collection === 'auditEvents') return { async insertOne(row) { audits.push(row); } };
        throw Error('Unexpected collection: ' + collection);
    } }; } };
    let preparationCalls = 0;
    const factory = loadFactory(connection, { async prepareDatabase() {
        if (++preparationCalls === 2 && interruptLateRetry) throw Object.assign(new Error('Synthetic late retry interruption'), { code: 'SYNTHETIC_INTERRUPTION' });
    } });
    const query = () => ({
        lean: async () => ({ ...registry }),
        session() { return this; },
        then(resolve, reject) { return Promise.resolve({ ...registry }).then(resolve, reject); }
    });
    function Environment(value) { this.toObject = () => ({ ...value }); }
    Environment.findById = query;
    Environment.findOne = query;
    Environment.findOneAndUpdate = async (filter, update) => {
        if (filter.provisioningState?.$ne === registry.provisioningState) return null;
        registry = { ...registry, ...update.$set }; return { ...registry };
    };
    Environment.updateOne = async () => ({ modifiedCount: 0 });
    factory.definitions.set('Environment', { exported: Environment });
    return { factory, payload, entered, resume, runtime, audits, registry: () => registry };
}

test('concurrent identical provisioning retries leave both registry and runtime READY', async () => {
    const fixture = provisioningFixture({ pauseFirstPreparing: true });
    const slow = fixture.factory.provisionEnvironment(fixture.payload);
    await fixture.entered.promise;
    await fixture.factory.provisionEnvironment(fixture.payload);
    assert.equal(fixture.registry().provisioningState, 'READY');
    fixture.resume.resolve();
    await slow;
    assert.equal(fixture.runtime.state, 'READY', 'a late retry must not leave the durable provisioning state PREPARING');
    assert.equal(fixture.audits.length, 1, 'only the successful READY transition emits an audit event');
});

test('an interrupted late provisioning retry cannot regress an already READY runtime record', async () => {
    const fixture = provisioningFixture({ pauseFirstPreparing: true, interruptLateRetry: true });
    const slow = fixture.factory.provisionEnvironment(fixture.payload);
    const interrupted = assert.rejects(slow, error => error.code === 'SYNTHETIC_INTERRUPTION');
    await fixture.entered.promise;
    await fixture.factory.provisionEnvironment(fixture.payload);
    fixture.resume.resolve();
    await interrupted;
    assert.equal(fixture.registry().provisioningState, 'READY');
    assert.equal(fixture.runtime.state, 'READY');
    const retried = await fixture.factory.provisionEnvironment(fixture.payload);
    assert.equal(retried.provisioningState, 'READY');
    assert.equal(fixture.runtime.state, 'READY');
    assert.equal(fixture.audits.length, 1);
});

test('READY provisioning retries reject the same immutable ID with a different System', async () => {
    const fixture = provisioningFixture({ ready: true });
    await assert.rejects(fixture.factory.provisionEnvironment({ ...fixture.payload, systemId: id() }),
        error => ['PROVISIONING_RETRY_CONFLICT', 'ENVIRONMENT_ROUTING_CONFLICT'].includes(error.code));
    assert.equal(String(fixture.registry().systemId), String(fixture.payload.systemId));
});

test('identical explicit-ID READY provisioning retries remain idempotent', async () => {
    const fixture = provisioningFixture({ ready: true });
    const result = await fixture.factory.provisionEnvironment(fixture.payload);
    assert.equal(String(result._id), String(fixture.payload._id));
    assert.equal(fixture.audits.length, 0);
});

test('routed lean() preserves flat ticket creator and historical IDs through the real DTO projection', async () => {
    const environmentId = id(), systemId = id(), roomId = id(), creatorId = id(), ticketId = id();
    const row = { _id: environmentId, systemId, databaseName: topology.environmentDatabaseName(environmentId),
        connectionKey: 'primary', provisioningState: 'READY', schemaVersion: 1 };
    const document = { _id: ticketId, systemId, environmentId, storageEnvironmentId: environmentId,
        originalRoomId: roomId, currentRoomId: roomId, visibleRoomIds: [roomId], createdBy: creatorId,
        status: 'OPEN', version: 3, subject: 'Review', ticketNumber: 'review-1', sequenceNumber: 1,
        activeAssigneeIds: [], priority: 'NORMAL', createdAt: new Date(), updatedAt: new Date() };
    const physicalConnection = mongoose.createConnection();
    const schema = new mongoose.Schema({}, { strict: false });
    const Physical = physicalConnection.model('ReviewPhysicalTicket', schema);
    Physical.find = function (filter) {
        const query = mongoose.Model.find.call(this, filter);
        query.exec = async () => query._mongooseOptions.lean ? [{ ...document }] : [Physical.hydrate(document)];
        return query;
    };
    const registry = { find() { return { sort() { return this; }, async toArray() { return [row]; } }; } };
    const connection = { readyState: 1, useDb(name) { return {
        name, models: { Ticket: Physical }, collection(collection) {
            if (collection === 'organizationRegistry') return registry;
            if (collection === 'ticketDirectory') return { async distinct() { return [environmentId]; } };
            throw Error('Unexpected collection: ' + collection);
        }
    }; } };
    const factory = loadFactory(connection);
    const Ticket = factory.registerModel('Ticket', schema.clone(), { database: 'environment', collection: 'tickets', route: 'ticket' });
    await factory.withDatabaseContext({ systemTask: 'TEST_FIXTURE' }, async () => {
        const [leanTicket] = await Ticket.find({ _id: String(ticketId) }).lean();
        assert.equal(leanTicket instanceof mongoose.Document, false);
        assert.equal(Object.hasOwn(leanTicket, 'createdBy'), true);
        const [hydrated] = await Ticket.find({ _id: String(ticketId) }).lean(false);
        assert.equal(hydrated instanceof mongoose.Document, true, 'explicit lean(false) retains Mongoose semantics');
        const TicketService = actualRequire('../../modules/tickets/services/TicketService.js');
        const service = new TicketService({ historyRepository: { async latestReopenByTicketIds(ids) {
            assert.equal(ids[0], String(ticketId));
            return new Map([[String(ticketId), { versionAfter: 2, reopenedAt: new Date('2026-01-01') }]]);
        } } });
        const [projected] = await service.withReopenMarkers([leanTicket]);
        const dto = actualRequire('../../modules/tickets/services/ticketDto.js').toTicketDto(projected, {});
        assert.equal(dto.id, String(ticketId));
        assert.equal(dto.creator.id, String(creatorId));
        assert.equal(dto.originalRoomId, String(roomId));
        assert.equal(dto.reopenedAt.toISOString(), '2026-01-01T00:00:00.000Z');
    });
});

test('acceptance stop-SLA control waits for all Environment leases to become idle', async () => {
    const file = path.resolve(__dirname, '../../e2e/multi-db-migration/app-runtime.cjs');
    const source = fs.readFileSync(file, 'utf8');
    const start = source.indexOf('async function processControl()');
    const finish = source.indexOf('\nasync function close()', start);
    assert.ok(start >= 0 && finish > start, 'read the actual acceptance runtime control handler');
    let scans = 0, response, stops = 0;
    const states = () => {
        scans += 1;
        return [{ owner: null, leaseUntil: new Date(0) },
            { owner: scans === 1 ? 'owned-worker' : null, leaseUntil: scans === 1 ? new Date(Date.now() + 60000) : new Date(0) }];
    };
    const sandbox = {
        module: { exports: {} }, path, Date, temporary: 'owned-synthetic-runtime', runId: 'review-run', audit: { output: 'owned-evidence' },
        workerChild: { pid: 123 }, alive: () => true,
        fs: { readdirSync: () => ['abc.request.json'], existsSync: () => false,
            readFileSync: () => JSON.stringify({ runId: 'review-run', id: 'abc', action: 'stop-sla-worker' }),
            writeFileSync: (name, body) => { response = JSON.parse(body); }, appendFileSync() {} },
        readDb: () => ({ collection: () => ({ async findOne() { return states()[0]; }, find() { return { async toArray() { return states(); } }; } }) }),
        pause: async () => {}, writeOwnership() {},
        async stopOwnedChild() {
            stops += 1;
            assert.ok(scans >= 2, 'the second Environment still owns an unexpired lease on the first scan');
            return { stopped: true };
        }
    };
    vm.runInNewContext(source.slice(start, finish) + '\nmodule.exports = processControl;', sandbox, { filename: file });
    await sandbox.module.exports();
    assert.equal(response.ok, true, response.error);
    assert.equal(stops, 1);
    assert.ok(scans >= 2);
});

function routingFixture() {
    const actorA = id(), actorB = id(), systemId = id();
    const rows = [id(), id()].map(environmentId => ({ _id: environmentId, systemId,
        databaseName: topology.environmentDatabaseName(environmentId), connectionKey: 'primary',
        schemaVersion: 1, provisioningState: 'READY' }));
    const memberships = new Map([[String(actorA), [rows[0]._id]], [String(actorB), [rows[1]._id]]]);
    const reads = { registry: 0, memberships: 0, databases: [], directoryFilters: [] };
    const models = new Map(rows.map(row => [row.databaseName, { modelName: 'Room', databaseName: row.databaseName }]));
    const registry = { find(filter) {
        reads.registry += 1;
        const allowed = filter._id?.$in || filter.$or?.find(part => part._id)?._id.$in;
        return { sort() { return this; }, async toArray() {
            return rows.filter(row => !allowed || allowed.some(candidate => String(candidate) === String(row._id)));
        } };
    } };
    const connection = { readyState: 1, useDb(name) {
        reads.databases.push(name);
        return { name, models: { Room: models.get(name), Ticket: models.get(name) }, collection(collection) {
            if (collection === 'organizationRegistry') return registry;
            if (collection === 'users') return { async findOne(filter) { return { _id: filter._id, isActive: true }; } };
            if (collection === 'memberships') return { find(filter) {
                reads.memberships += 1;
                return { async toArray() { return (memberships.get(String(filter.userId)) || []).map(environmentId => ({ environmentId })); } };
            } };
            if (collection === 'ticketDirectory') return { async distinct(field, filter) {
                reads.directoryFilters.push(filter); return [rows[0]._id];
            } };
            throw Error('Unexpected routing collection: ' + collection);
        } };
    } };
    return { factory: loadFactory(connection), actorA, actorB, rows, memberships, reads };
}

test('query Environment hints cannot manufacture an absent actor or server-task context', async () => {
    const fixture = routingFixture();
    await assert.rejects(fixture.factory.modelsForQuery({ name: 'Room', database: 'environment' },
        { environmentId: fixture.rows[1]._id }), error => error.code === 'DATABASE_CONTEXT_REQUIRED');
    assert.equal(fixture.reads.registry, 0, 'reject before looking up client-supplied Environment hints');
    await assert.rejects(fixture.factory.modelsForQuery({ name: 'Ticket', database: 'environment', route: 'ticket' },
        { storageEnvironmentId: fixture.rows[1]._id }), error => error.code === 'DATABASE_CONTEXT_REQUIRED');
    assert.equal(fixture.reads.directoryFilters.length, 0, 'storage hints also cannot query the directory without authorization context');
});

test('ticket-reference context rejects ticket payload access and hierarchy creation', async () => {
    const fixture = routingFixture();
    await fixture.factory.withDatabaseContext({ systemTask: 'TICKET_REFERENCES',
        systemIds: [fixture.rows[0].systemId], roomIds: [id()] }, async () => {
        await assert.rejects(fixture.factory.modelsForQuery({ name: 'Ticket', database: 'environment', route: 'ticket' }, {}),
            error => error.code === 'TICKET_REFERENCE_SCOPE_REQUIRED');
        await assert.rejects(fixture.factory.modelsForQuery({ name: 'Room', database: 'environment' }, {}, {},
            { environmentId: fixture.rows[0]._id }), error => error.code === 'TICKET_REFERENCE_SCOPE_REQUIRED');
    });
    assert.equal(fixture.reads.registry, 0);
});

test('actor routing rejects another Environment hint and rejects corrupt registry routing metadata', async () => {
    const fixture = routingFixture();
    await fixture.factory.withActorDatabaseContext(fixture.actorA, async () => {
        const models = await fixture.factory.modelsForQuery({ name: 'Room', database: 'environment' },
            { environmentId: fixture.rows[1]._id });
        assert.equal(models.length, 0);
        assert.equal(fixture.reads.databases.includes(fixture.rows[1].databaseName), false);
    });
    fixture.rows[0].databaseName = topology.environmentDatabaseName('ffffffffffffffffffffffff', 'foreign');
    await assert.rejects(fixture.factory.withActorDatabaseContext(fixture.actorA,
        () => fixture.factory.registryRows()), error => error.code === 'ENVIRONMENT_ROUTING_INVALID');
});

test('concurrent actor contexts keep routing caches separate and new calculations observe revocation', async () => {
    const fixture = routingFixture();
    const aReady = deferred(), bReady = deferred();
    await Promise.all([
        fixture.factory.withActorDatabaseContext(fixture.actorA, async () => {
            const before = await fixture.factory.registryRows();
            aReady.resolve(); await bReady.promise;
            const cached = await fixture.factory.registryRows();
            assert.equal(cached, before);
            assert.equal(String(cached[0]._id), String(fixture.rows[0]._id));
        }),
        fixture.factory.withActorDatabaseContext(fixture.actorB, async () => {
            await aReady.promise;
            const selected = await fixture.factory.registryRows();
            bReady.resolve();
            assert.equal(String(selected[0]._id), String(fixture.rows[1]._id));
        })
    ]);
    assert.equal(fixture.reads.memberships, 2);
    fixture.memberships.set(String(fixture.actorA), []);
    await fixture.factory.withActorDatabaseContext(fixture.actorA, async () => {
        assert.equal((await fixture.factory.registryRows()).length, 0);
    });
    assert.equal(fixture.reads.memberships, 3);
    assert.equal(fixture.factory.getDatabaseContext(), undefined);
});

test('ticket string IDs are cast before the native directory routing query', async () => {
    const fixture = routingFixture(), ticketId = id(), assigneeId = id();
    await fixture.factory.withActorDatabaseContext(fixture.actorA, () => fixture.factory.modelsForQuery(
        { name: 'Ticket', route: 'ticket', database: 'environment' },
        { _id: String(ticketId), activeAssigneeIds: { $in: [String(assigneeId)] } }
    ));
    const filter = fixture.reads.directoryFilters[0].$and[0];
    assert.ok(filter._id instanceof mongoose.Types.ObjectId);
    assert.equal(String(filter._id), String(ticketId));
    assert.ok(filter.activeAssigneeIds.$in[0] instanceof mongoose.Types.ObjectId);
    assert.equal(String(filter.activeAssigneeIds.$in[0]), String(assigneeId));
});
