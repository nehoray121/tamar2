'use strict';
// Isolated tests of reviewed functions. No project startup, database or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const P = 'tamar-server/src/';
const MODULE_PATHS = [
    'errors/AppError.js', 'domain/access/constants.js', 'modules/sla/slaCore.js',
    'modules/tickets/domain/assignmentConstants.js', 'modules/tickets/domain/constants.js',
    'modules/tickets/domain/errors.js', 'modules/tickets/services/ticketDto.js',
    'modules/tickets/services/TicketAuthorizationService.js',
    'modules/tickets/services/TicketCapabilityService.js',
    'modules/tickets/transfers/domain/transfer.constants.js',
    'modules/tickets/transfers/domain/transfer.dto.js',
    'modules/tickets/transfers/domain/transfer.errors.js',
    'modules/tickets/transfers/services/TicketTransferAuthorizationService.js',
    'modules/tickets/transfers/services/TicketTransferService.js',
    'modules/tickets/transfers/services/TicketTransferRealtimePublisher.js'
].map((p) => P + p);
const clone = (value) => structuredClone(value);
function loadModules(read) {
    const allowed = new Set(MODULE_PATHS); const cache = new Map();
    const load = (file) => {
        if (!allowed.has(file)) throw new Error(`Unreviewed test dependency: ${file}`);
        if (cache.has(file)) return cache.get(file).exports;
        const module = { exports: {} }; cache.set(file, module);
        const localRequire = (name) => {
            // Pure SLA calculation is now used by the real ticket DTO. No I/O dependency is allowed.
            if (name === 'node:crypto') return require('node:crypto');
            if (!name.startsWith('.')) throw new Error(`External test dependency forbidden: ${name}`);
            return load(path.posix.normalize(path.posix.join(path.posix.dirname(file), name)));
        };
        new vm.Script(`(function(require,module,exports){\n${read(file)}\n})`, { filename: file })
            .runInThisContext()(localRequire, module, module.exports);
        return module.exports;
    };
    return load;
}
async function verify(root, { read = (rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'), log = console.log } = {}) {
    const tests = [];
    const test = (name, fn) => tests.push({ name, fn });
    const load = loadModules(read);
    const Authorization = load(P + 'modules/tickets/services/TicketAuthorizationService.js');
    const Capability = load(P + 'modules/tickets/services/TicketCapabilityService.js');
    const TransferAuthorization = load(P + 'modules/tickets/transfers/services/TicketTransferAuthorizationService.js');
    const TransferService = load(P + 'modules/tickets/transfers/services/TicketTransferService.js');
    const Publisher = load(P + 'modules/tickets/transfers/services/TicketTransferRealtimePublisher.js');
    const { ROLES, ROLE_SCOPE_TYPES } = load(P + 'domain/access/constants.js');
    const { TRANSFER_STATUSES: S } = load(P + 'modules/tickets/transfers/domain/transfer.constants.js');
    const { toTransferDto, deriveExternalState } = load(P + 'modules/tickets/transfers/domain/transfer.dto.js');
    const rooms = {
        A: { systemId: 'system', environmentId: 'env-a', subEnvironmentId: 'sub-a', roomId: 'A' },
        B: { systemId: 'system', environmentId: 'env-a', subEnvironmentId: 'sub-a', roomId: 'B' },
        C: { systemId: 'system', environmentId: 'env-a', subEnvironmentId: 'sub-c', roomId: 'C' },
        D: { systemId: 'system', environmentId: 'env-d', subEnvironmentId: 'sub-d', roomId: 'D' },
        X: { systemId: 'other-system', environmentId: 'env-x', subEnvironmentId: 'sub-x', roomId: 'X' }
    };
    const roleList = [ROLES.SUPER_ADMIN, ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN, ROLES.ROOM_MANAGER, ROLES.ROOM_USER];
    function membership(role, room = 'A', extra = {}) {
        const scope = rooms[room];
        const scopeId = role === ROLES.SUPER_ADMIN ? scope.systemId
            : role === ROLES.ENVIRONMENT_ADMIN ? scope.environmentId
                : role === ROLES.SYSTEM_ADMIN ? scope.subEnvironmentId : scope.roomId;
        return {
            userId: 'actor', role, systemId: scope.systemId,
            ...(role !== ROLES.SUPER_ADMIN ? { environmentId: scope.environmentId } : {}),
            ...([ROLES.SYSTEM_ADMIN, ROLES.ROOM_MANAGER, ROLES.ROOM_USER].includes(role) ? { subEnvironmentId: scope.subEnvironmentId } : {}),
            ...([ROLES.ROOM_MANAGER, ROLES.ROOM_USER].includes(role) ? { roomId: scope.roomId } : {}),
            scopeType: ROLE_SCOPE_TYPES[role], scopeId, isActive: true, ...extra
        };
    }
    const access = (memberships, visibleRooms = ['A', 'B', 'C', 'D'], extra = {}) => ({
        userId: 'actor', isActive: true, memberships, roomIds: visibleRooms,
        managedRoomIds: memberships.filter((m) => m.role === ROLES.ROOM_MANAGER && m.isActive).map((m) => m.roomId), ...extra
    });
    const transferRecord = (source = 'A', destination = 'B', extra = {}) => ({
        _id: 'transfer-1', ticketId: 'ticket', ticketNumber: 'TMR-00000042', systemId: rooms[source].systemId,
        sourceEnvironmentId: rooms[source].environmentId,
        sourceSubEnvironmentId: rooms[source].subEnvironmentId, sourceRoomId: source,
        destinationEnvironmentId: rooms[destination].environmentId,
        destinationSubEnvironmentId: rooms[destination].subEnvironmentId, destinationRoomId: destination,
        status: S.PENDING_ACCEPTANCE, initiatedBy: 'actor', ...extra
    });
    const authorization = new Authorization({ scopeResolver: null });
    const policy = new TransferAuthorization({ ticketAuthorizationService: authorization });
    // Distinct branches ensure an admin role on one side cannot leak into another.
    for (const sourceRole of roleList) for (const targetRole of roleList) {
        test(`scope matrix ${sourceRole} -> ${targetRole}`, () => {
            const a = access([membership(sourceRole, 'A'), membership(targetRole, 'D')]);
            const expected = sourceRole === ROLES.SUPER_ADMIN || targetRole === ROLES.SUPER_ADMIN
                || (sourceRole !== ROLES.ROOM_USER && targetRole !== ROLES.ROOM_USER);
            assert.equal(policy.canAutoAcceptInitiated(a, transferRecord('A', 'D')), expected);
        });
    }
    for (const [role, from, to, expected] of [
        [ROLES.SUPER_ADMIN, 'A', 'D', true],
        [ROLES.ENVIRONMENT_ADMIN, 'A', 'C', true],
        [ROLES.ENVIRONMENT_ADMIN, 'A', 'D', false],
        [ROLES.SYSTEM_ADMIN, 'A', 'B', true],
        [ROLES.SYSTEM_ADMIN, 'A', 'C', false],
        [ROLES.ROOM_MANAGER, 'A', 'B', false],
        [ROLES.ROOM_USER, 'A', 'B', false]
    ]) test(`single membership ${role} ${from}/${to}`, () => {
        assert.equal(policy.canAutoAcceptInitiated(access([membership(role, from)]), transferRecord(from, to)), expected);
    });
    const dual = () => access([membership(ROLES.ROOM_MANAGER, 'A'), membership(ROLES.ROOM_MANAGER, 'B')]);
    const malformed = [
        ['inactive account', (a) => { a.isActive = false; }],
        ['missing account flag', (a) => { delete a.isActive; }],
        ['revoked destination membership', (a) => { a.memberships[1].isActive = false; }],
        ['revocation timestamp', (a) => { a.memberships[1].revokedAt = new Date(); }],
        ['revocation actor', (a) => { a.memberships[1].revokedBy = 'admin'; }],
        ['missing active flag', (a) => { delete a.memberships[1].isActive; }],
        ['wrong membership owner', (a) => { a.memberships[1].userId = 'someone-else'; }],
        ['wrong scope type', (a) => { a.memberships[1].scopeType = 'ENVIRONMENT'; }],
        ['wrong scope id', (a) => { a.memberships[1].scopeId = 'C'; }],
        ['wrong system', (a) => { a.memberships[1].systemId = 'other-system'; }],
        ['wrong environment', (a) => { a.memberships[1].environmentId = 'env-d'; }],
        ['wrong sub-environment', (a) => { a.memberships[1].subEnvironmentId = 'sub-d'; }],
        ['missing account id', (a) => { delete a.userId; }],
        ['no memberships', (a) => { a.memberships = []; }],
        ['primary scope does not grant management', (a) => { a.memberships[1].role = ROLES.ROOM_USER; a.primaryScope = { role: ROLES.SUPER_ADMIN }; }],
        ['managed-room cache does not grant management', (a) => { a.memberships[1].role = ROLES.ROOM_USER; a.managedRoomIds = ['A', 'B']; }],
        ['global flag does not grant management', (a) => { a.memberships = []; a.global = true; }],
        ['room list cannot grant management', (a) => { a.memberships = [membership(ROLES.ROOM_USER, 'A'), membership(ROLES.ROOM_USER, 'B')]; }],
        ['destination not visible', (a) => { a.roomIds = ['A']; }]
    ];
    for (const [name, change] of malformed) test(`deny ${name}`, () => {
        const a = dual(); change(a);
        assert.equal(policy.canAutoAcceptInitiated(a, transferRecord()), false);
    });
    test('manager of both rooms with additional rooms remains eligible', () => {
        const a = dual(); a.memberships.push(membership(ROLES.ROOM_MANAGER, 'C'));
        assert.equal(policy.canAutoAcceptInitiated(a, transferRecord()), true);
    });
    test('super admin remains system-scoped', () => {
        assert.equal(policy.canAutoAcceptInitiated(access([membership(ROLES.SUPER_ADMIN, 'X')]), transferRecord()), false);
    });
    test('same room never auto-accepts', () => assert.equal(policy.canAutoAcceptInitiated(dual(), transferRecord('A', 'A')), false));
    test('missing room ids fail closed', () => assert.equal(policy.canAutoAcceptInitiated(dual(), { systemId: 'system' }), false));
    test('different initiating actor fails closed', () => assert.equal(policy.canAutoAcceptInitiated(dual(), transferRecord('A', 'B', { initiatedBy: 'other' })), false));
    test('already accepted transfer fails closed', () => assert.equal(policy.canAutoAcceptInitiated(dual(), transferRecord('A', 'B', { status: S.ACCEPTED })), false));
    test('null transfer fails closed', () => assert.equal(policy.canAutoAcceptInitiated(dual(), null), false));
    test('null access fails closed', () => assert.equal(policy.canAutoAcceptInitiated(null, transferRecord()), false));
    test('ObjectId-like values compare by value', () => {
        const a = dual(); const t = transferRecord();
        a.memberships.forEach((m) => {
            for (const k of ['userId', 'systemId', 'environmentId', 'subEnvironmentId', 'roomId', 'scopeId']) {
                const v = m[k]; if (v) m[k] = { toString: () => v };
            }
        });
        assert.equal(policy.canAutoAcceptInitiated(a, t), true);
    });
    // In-memory adapters validate the same-session calls and conditional versions.
    // They do not stand in for actual MongoDB transaction/concurrency tests.
    function fixture(a = dual(), options = {}) {
        let state = {
            ticket: {
                _id: 'ticket', ticketNumber: 'TMR-00000042', sequenceNumber: 42,
                systemId: 'system', environmentId: 'env-a', subEnvironmentId: 'sub-a',
                originalRoomId: 'A', currentRoomId: 'A', visibleRoomIds: ['older-room', 'A'],
                createdBy: 'original-opener', subject: 'Test request', description: 'Original content',
                priority: 'HIGH', status: 'OPEN', activeTransferId: null,
                activeAssigneeIds: options.assignments ? ['old-assignee'] : [], version: 7,
                fieldValues: { custom: 'unchanged', slaDueAt: '2030-01-01T08:00:00Z' },
                ...options.ticket
            },
            transfers: [], history: [],
            assignments: options.assignments ? [{ userId: 'old-assignee', isActive: true }] : []
        };
        const events = []; const calls = []; const stats = { transactions: 0, resolves: 0 };
        const marker = {}; let inTransaction = false; let committed = false;
        const useSession = (name, opts) => {
            assert.equal(opts?.session, marker, `${name} must receive current session`);
            assert.equal(inTransaction, true, `${name} must execute within transaction`);
            calls.push(name);
            if (options.failAt === name) throw Object.assign(new Error(name + ' failed'), { code: 'TEST_FAILURE' });
        };
        const auth = new Authorization({ scopeResolver: { resolveEffectiveAccess: async (id, opts) => {
            useSession('resolveAccess', opts); stats.resolves++; assert.equal(id, a.userId);
            return clone(a);
        } } });
        const capability = new Capability({ authorizationService: auth });
        if (options.denyAcceptance) {
            const original = capability.forTicket.bind(capability);
            capability.forTicket = (...args) => ({ ...original(...args), canAcceptTransfer: false });
        }
        const service = new TransferService({
            authorizationService: auth,
            transferAuthorizationService: new TransferAuthorization({ ticketAuthorizationService: auth }),
            capabilityService: capability,
            transactionRunner: { async run(work) {
                assert.equal(inTransaction, false, 'no nested transactions'); stats.transactions++;
                const before = clone(state); inTransaction = true; committed = false;
                try { const result = await work(marker); committed = true; return result; }
                catch (error) { state = before; throw error; }
                finally { inTransaction = false; }
            } },
            organization: { integrityService: { async resolveRoom(id, opts) {
                useSession('lineage:' + id, opts);
                const r = rooms[id];
                if (!r) throw Object.assign(new Error('not found'), { code: 'ROOM_NOT_FOUND' });
                if (options.inactiveRoom === id) throw Object.assign(new Error('inactive'), { code: 'ORGANIZATION_SCOPE_INACTIVE' });
                if (opts.systemId !== r.systemId) throw Object.assign(new Error('wrong system'), { code: 'INCONSISTENT_ORGANIZATION_LINEAGE' });
                return { system: { _id: r.systemId }, environment: { _id: r.environmentId }, subEnvironment: { _id: r.subEnvironmentId }, room: { _id: id } };
            } } },
            ticketRepository: {
                async findById(id, opts) { useSession('ticket.find', opts); return id === 'ticket' ? clone(state.ticket) : null; },
                async beginTransfer(id, version, updates, opts) {
                    useSession('ticket.begin', opts);
                    if (options.beginConflict || id !== state.ticket._id || state.ticket.version !== version
                        || state.ticket.activeTransferId || state.ticket.status !== 'OPEN') return null;
                    state.ticket = { ...state.ticket, ...clone(updates), version: version + 1 }; return clone(state.ticket);
                },
                async resolveTransfer(id, version, transferId, roomId, updates, opts) {
                    useSession('ticket.resolve', opts);
                    if (options.resolveConflict || id !== state.ticket._id || state.ticket.version !== version
                        || state.ticket.activeTransferId !== transferId || state.ticket.currentRoomId !== roomId
                        || state.ticket.status !== 'OPEN') return null;
                    state.ticket = { ...state.ticket, ...clone(updates), version: version + 1 }; return clone(state.ticket);
                }
            },
            transferRepository: {
                async nextSequence(id, opts) { useSession('transfer.sequence', opts); return state.transfers.length + 1; },
                async create(payload, opts) {
                    useSession('transfer.create', opts);
                    const t = { _id: 'transfer-' + payload.sequence, ...clone(payload) };
                    state.transfers.push(t); return { ...clone(t), toObject: () => clone(t) };
                },
                async findById(id, opts) { useSession('transfer.find', opts); return clone(state.transfers.find((t) => t._id === id) || null); },
                async acceptPending(id, updates, opts) {
                    useSession('transfer.accept', opts);
                    const t = state.transfers.find((v) => v._id === id && v.status === S.PENDING_ACCEPTANCE);
                    if (!t || options.acceptConflict) return null;
                    Object.assign(t, clone(updates), { status: S.ACCEPTED }); return clone(t);
                },
                async cancelPending(id, updates, opts) {
                    useSession('transfer.cancel', opts);
                    const t = state.transfers.find((v) => v._id === id && v.status === S.PENDING_ACCEPTANCE);
                    if (!t) return null; Object.assign(t, clone(updates), { status: S.CANCELLED }); return clone(t);
                }
            },
            assignmentRepository: {
                async findActiveByTicketId(id, opts) { useSession('assignment.find', opts); return clone(state.assignments.filter((v) => v.isActive)); },
                async endActive(id, ids, updates, opts) {
                    useSession('assignment.end', opts);
                    const found = state.assignments.filter((v) => v.isActive && ids.includes(v.userId));
                    found.forEach((v) => Object.assign(v, clone(updates)));
                    return { modifiedCount: options.assignmentConflict ? 0 : found.length };
                }
            },
            historyRepository: { async append(payload, opts) { useSession('history:' + payload.eventType, opts); state.history.push(clone(payload)); } },
            assigneeSummaryService: {
                async forTicket(ticket) { assert.equal(inTransaction, false); return ticket.activeAssigneeIds.map((id) => ({ id })); },
                async mapByIds(ids) { assert.equal(inTransaction, false); return new Map(ids.filter(Boolean).map((id) => [String(id), { id: String(id), displayName: id }])); }
            },
            realtimePublisher: { publish(type, transfer, ticket, extra) {
                assert.equal(inTransaction, false, 'events occur only after the outer transaction');
                assert.equal(committed, true); events.push({ type, transfer: clone(transfer), ticket: clone(ticket), extra });
            } }
        });
        return { service, state: () => state, events, calls, stats,
            send: (destination = 'B', version = 7, extra = {}) => service.initiate(a.userId, 'ticket', version, { destinationRoomId: destination, reason: 'Test transfer reason', ...extra }) };
    }
    for (const role of roleList.slice(0, 4)) test(`automatic acceptance service ${role}`, async () => {
        const memberships = role === ROLES.ROOM_MANAGER ? dual().memberships : [membership(role)];
        const f = fixture(access(memberships)); const result = await f.send();
        assert.equal(result.transfer.status, S.ACCEPTED); assert.equal(result.transfer.acceptedBy.id, 'actor');
        assert.equal(result.ticket.creator.id, 'original-opener'); assert.equal(result.ticket.activeTransferId, null);
        assert.equal(result.ticket.version, 9); assert.equal(f.stats.transactions, 1); assert.equal(f.stats.resolves, 1);
        assert.deepEqual(result.ticket.activeAssigneeIds, []); assert.deepEqual(result.ticket.activeAssignees, []);
    });
    for (const [name, memberships, target] of [
        ['ordinary user in both', [membership(ROLES.ROOM_USER), membership(ROLES.ROOM_USER, 'B')], 'B'],
        ['manager source user target', [membership(ROLES.ROOM_MANAGER), membership(ROLES.ROOM_USER, 'B')], 'B'],
        ['user source manager target', [membership(ROLES.ROOM_USER), membership(ROLES.ROOM_MANAGER, 'B')], 'B'],
        ['environment admin outside managed branch', [membership(ROLES.ENVIRONMENT_ADMIN), membership(ROLES.ROOM_USER, 'D')], 'D'],
        ['sub-environment admin outside managed branch', [membership(ROLES.SYSTEM_ADMIN), membership(ROLES.ROOM_USER, 'C')], 'C']
    ]) test(`normal pending path: ${name}`, async () => {
        const f = fixture(access(memberships)); const result = await f.send(target);
        assert.equal(result.transfer.status, S.PENDING_ACCEPTANCE); assert.equal(result.transfer.acceptedBy, null);
        assert.equal(result.ticket.version, 8); assert.equal(f.state().history.length, 1);
        assert.deepEqual(f.events.map((e) => e.type), ['transfer:initiated']);
    });
    test('existing destination capability remains mandatory', async () => {
        const f = fixture(dual(), { denyAcceptance: true });
        assert.equal((await f.send()).transfer.status, S.PENDING_ACCEPTANCE);
    });
    test('no destination access: normal transfer remains available without auto acceptance', async () => {
        const f = fixture(access([membership(ROLES.ROOM_MANAGER)], ['A']));
        assert.equal((await f.send()).transfer.status, S.PENDING_ACCEPTANCE);
    });
    test('source transfer permission remains mandatory', async () => {
        const f = fixture(access([membership(ROLES.ROOM_MANAGER, 'B')], ['B']));
        await assert.rejects(f.send(), (e) => e.code === 'TICKET_NOT_FOUND');
        assert.equal(f.events.length, 0); assert.equal(f.state().transfers.length, 0);
    });
    test('automatic history records both operations, actor and reason without replacing creator', async () => {
        const f = fixture(); const before = clone(f.state().ticket); await f.send();
        const after = f.state();
        assert.deepEqual(after.history.map((h) => h.eventType), ['TICKET_TRANSFER_INITIATED', 'TICKET_TRANSFER_ACCEPTED']);
        assert.deepEqual(after.history.map((h) => [h.versionBefore, h.versionAfter]), [[7, 8], [8, 9]]);
        const acceptance = after.history[1]; assert.equal(acceptance.metadata.acceptanceMode, 'AUTOMATIC');
        assert.equal(acceptance.actorUserId, 'actor'); assert.equal(acceptance.metadata.acceptedBy, 'actor');
        for (const key of ['createdBy', 'originalRoomId', 'ticketNumber', 'sequenceNumber', 'description', 'fieldValues']) {
            assert.deepEqual(after.ticket[key], before[key], key);
        }
        assert.deepEqual(after.ticket.visibleRoomIds, ['older-room', 'A', 'B']);
        assert.equal(after.transfers.length, 1); assert.equal(after.transfers[0].acceptedBy, 'actor');
    });
    test('old assignments end as before, none are created for accepting manager', async () => {
        const f = fixture(dual(), { assignments: true }); await f.send();
        assert.equal(f.state().assignments.length, 1); assert.equal(f.state().assignments[0].isActive, false);
        assert.deepEqual(f.state().ticket.activeAssigneeIds, []);
        assert.equal(f.events[0].extra.endedAssigneeCount, 1);
        assert.ok(f.state().history.some((h) => h.eventType === 'TICKET_ASSIGNEES_UPDATED'));
    });
    test('manual ordinary-user acceptance stays unchanged without personal assignment', async () => {
        const f = fixture(access([membership(ROLES.ROOM_USER), membership(ROLES.ROOM_USER, 'B')]));
        const pending = await f.send();
        const result = await f.service.accept('actor', pending.transfer.id, 8);
        assert.equal(result.transfer.status, S.ACCEPTED); assert.deepEqual(result.ticket.activeAssigneeIds, []);
        assert.equal(result.ticket.creator.id, 'original-opener');
        assert.equal(f.state().history[1].metadata.acceptanceMode, undefined);
        assert.equal(f.stats.transactions, 2);
    });
    test('accepted capability DTO is not incorrectly marked pending', async () => {
        const result = await fixture().send();
        assert.equal(result.ticket.capabilities.canAcceptTransfer, false);
        assert.equal(result.ticket.capabilities.canCancelTransfer, false);
        assert.equal(result.ticket.capabilities.canTransfer, true);
        assert.equal(result.ticket.capabilities.canAssign, true);
        assert.equal(result.transfer.externalState, 'PROCESSING');
    });
    test('final committed state is used for both realtime event payloads', async () => {
        const f = fixture(); await f.send();
        assert.deepEqual(f.events.map((e) => e.type), ['transfer:initiated', 'transfer:accepted']);
        f.events.forEach((e) => { assert.equal(e.transfer.status, S.ACCEPTED); assert.equal(e.ticket.activeTransferId, null); assert.equal(e.ticket.version, 9); });
    });
    test('duplicate initiation with old version does not create a second transfer', async () => {
        const f = fixture(); await f.send();
        await assert.rejects(f.send('C', 7), (e) => e.code === 'VERSION_CONFLICT');
        assert.equal(f.state().transfers.length, 1); assert.equal(f.events.length, 2);
    });
    test('duplicate acceptance does not add another history event', async () => {
        const f = fixture(); await f.send();
        await assert.rejects(f.service.accept('actor', 'transfer-1', 9), (e) => e.code === 'TRANSFER_NOT_PENDING');
        assert.equal(f.state().history.length, 2);
    });
    test('return transfer preserves creator and full chronological sequence', async () => {
        const f = fixture(); await f.send(); const result = await f.send('A', 9);
        assert.equal(result.transfer.status, S.ACCEPTED); assert.equal(result.transfer.sequence, 2);
        assert.equal(result.ticket.version, 11); assert.equal(result.ticket.creator.id, 'original-opener');
        assert.equal(f.state().history.length, 4);
    });
    for (const [name, options, destination, version, code] of [
        ['closed ticket', { ticket: { status: 'CLOSED' } }, 'B', 7, 'TRANSFER_TICKET_CLOSED'],
        ['existing pending transfer', { ticket: { activeTransferId: 'existing' } }, 'B', 7, 'TRANSFER_ALREADY_PENDING'],
        ['stale version', {}, 'B', 6, 'VERSION_CONFLICT'],
        ['same room', {}, 'A', 7, 'TRANSFER_TARGET_SAME_AS_SOURCE'],
        ['other system', {}, 'X', 7, 'TRANSFER_CROSS_SYSTEM_FORBIDDEN'],
        ['missing target', {}, 'missing', 7, 'TRANSFER_TARGET_NOT_FOUND'],
        ['inactive source', { inactiveRoom: 'A' }, 'B', 7, 'TRANSFER_SOURCE_INACTIVE'],
        ['inactive destination', { inactiveRoom: 'B' }, 'B', 7, 'TRANSFER_DESTINATION_INACTIVE'],
        ['begin version conflict', { beginConflict: true }, 'B', 7, 'VERSION_CONFLICT'],
        ['resolution version conflict', { resolveConflict: true }, 'B', 7, 'VERSION_CONFLICT'],
        ['accept conflict', { acceptConflict: true }, 'B', 7, 'TRANSFER_NOT_PENDING'],
        ['assignment conflict', { assignments: true, assignmentConflict: true }, 'B', 7, 'TRANSFER_ASSIGNMENT_TERMINATION_FAILED']
    ]) test(`reject and keep state: ${name}`, async () => {
        const f = fixture(dual(), options); const before = clone(f.state());
        await assert.rejects(f.send(destination, version), (e) => e.code === code);
        assert.deepEqual(f.state(), before); assert.equal(f.events.length, 0);
    });
    for (const failAt of ['transfer.create', 'ticket.begin', 'history:TICKET_TRANSFER_INITIATED', 'ticket.resolve', 'transfer.accept', 'history:TICKET_TRANSFER_ACCEPTED']) {
        test(`transaction error propagation: ${failAt}`, async () => {
            const f = fixture(dual(), { failAt, assignments: true }); const before = clone(f.state());
            await assert.rejects(f.send(), (e) => e.code === 'TEST_FAILURE');
            assert.deepEqual(f.state(), before); assert.equal(f.events.length, 0);
        });
    }
    test('pending cancellation remains unchanged', async () => {
        const f = fixture(access([membership(ROLES.ROOM_USER), membership(ROLES.ROOM_USER, 'B')])); await f.send();
        const result = await f.service.cancel('actor', 'transfer-1', 8, 'Cancel test');
        assert.equal(result.transfer.status, S.CANCELLED); assert.equal(result.ticket.currentRoomId, 'A');
        assert.equal(result.ticket.creator.id, 'original-opener'); assert.deepEqual(result.ticket.activeAssigneeIds, []);
    });
    test('client-supplied flags do not confer automatic acceptance', async () => {
        const f = fixture(access([membership(ROLES.ROOM_USER), membership(ROLES.ROOM_USER, 'B')]));
        const result = await f.send('B', 7, { autoAccept: true, role: ROLES.SUPER_ADMIN, acceptedBy: 'actor', status: 'ACCEPTED' });
        assert.equal(result.transfer.status, S.PENDING_ACCEPTANCE);
    });
    test('source and target realtime channels refresh queues and counts', () => {
        const entries = []; const publisher = new Publisher({ logger: { warn() {} } });
        publisher.setIo({ to: (channels) => ({ emit: (type, payload) => entries.push({ channels, type, payload }) }) });
        publisher.publish('transfer:accepted', transferRecord('A', 'B', { status: S.ACCEPTED, acceptedAt: new Date() }), {
            _id: 'ticket', currentRoomId: 'B', visibleRoomIds: ['A', 'B'], status: 'OPEN', version: 9
        });
        assert.ok(entries.every((v) => v.channels.includes('room:A') && v.channels.includes('room:B')));
        for (const type of ['transfer:accepted', 'ticket:updated', 'ticket:history:created', 'dashboard:invalidate']) {
            assert.ok(entries.some((v) => v.type === type), type);
        }
        assert.ok(entries.every((v) => v.payload.transferStatus === S.ACCEPTED));
    });
    test('external transfer lifecycle continues to distinguish open accepted and done', () => {
        assert.equal(deriveExternalState({ status: S.ACCEPTED }, { status: 'OPEN' }), 'PROCESSING');
        assert.equal(deriveExternalState({ status: S.ACCEPTED }, { status: 'CLOSED' }), 'DONE');
        assert.equal(toTransferDto(transferRecord()).acceptedBy, null);
    });
    test('automatic history has a visible label while ordinary history label is preserved', () => {
        const text = read('tamar-front/src/pages/TicketListPage/TicketModal.jsx');
        assert.match(text, /entry\.metadata\?\.acceptanceMode === 'AUTOMATIC'/);
        assert.match(text, /העברת הפנייה התקבלה אוטומטית/);
        assert.match(text, /TICKET_TRANSFER_ACCEPTED: 'העברת הפנייה התקבלה'/);
    });
    test('acceptance API still forbids caller-provided acceptance identity and flags', () => {
        const text = read(P + 'modules/tickets/transfers/domain/transfer.validators.js');
        assert.match(text, /assertExactKeys\(request\.body, \['destinationRoomId', 'reason'\]\)/);
        assert.match(text, /assertExactKeys\(body, \[\]\)/);
    });
    test('repository resolution remains conditional on version, active transfer and room', () => {
        const text = read(P + 'modules/tickets/repositories/TicketRepository.js');
        assert.match(text, /version: expectedVersion, activeTransferId, currentRoomId/);
        assert.match(text, /\$inc: \{ version: 1 \}/);
    });
    test('automatic path shares acceptance helper and never calls public accept', () => {
        const text = read(P + 'modules/tickets/transfers/services/TicketTransferService.js');
        const initiate = text.slice(text.indexOf('    async initiate('), text.indexOf('    async acceptInSession('));
        assert.match(initiate, /this\.acceptInSession\(/); assert.doesNotMatch(initiate, /this\.accept\(/);
        const helper = text.slice(text.indexOf('    async acceptInSession('), text.indexOf('    async accept(userId'));
        assert.doesNotMatch(helper, /transactionRunner\.run|Promise\.all/);
    });
    let passed = 0;
    for (const { name, fn } of tests) {
        try { await fn(); passed++; log('[PASS] ' + name); }
        catch (error) { log('[FAIL] ' + name + ': ' + error.message); throw error; }
    }
    log(`SUMMARY: ${passed}/${tests.length} PASS (isolated source checks; no live database or browser)`);
    return { passed, total: tests.length };
}
module.exports = { verify };
if (require.main === module) {
    const args = process.argv.slice(2);
    let root = path.resolve(__dirname, '..');
    if (args.length) {
        if (args.length !== 2 || args[0] !== '--root') throw new Error('Usage: node verify-transfer-autoaccept.cjs [--root <project>]');
        root = path.resolve(args[1]);
    }
    verify(root).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
}
