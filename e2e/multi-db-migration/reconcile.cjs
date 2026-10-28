'use strict';
// Read-only independent physical reconciliation of one explicitly owned run.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { MongoClient, BSON } = require('../../tamar-server/node_modules/mongodb');
const topology = require('../../tamar-server/src/infrastructure/database/topology.js');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const canonical = value => JSON.stringify(stable(BSON.EJSON.serialize(value, { relaxed: false })));
const same = (left, right) => String(left ?? '') === String(right ?? '');
const ids = values => (values || []).map(String).sort();
const bsonId = value => value?._bsontype === 'ObjectId' && /^[a-f0-9]{24}$/i.test(String(value));
const referenceSet = values => canonical((values || []).map(value => canonical(value)).sort());
const document = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const retainedIdentityKey = value => value !== null && typeof value === 'object'
    && Object.entries(value).some(([key, nested]) => /personalNumber|personal_number|legacy_missing/i.test(key) || retainedIdentityKey(nested));
const queryOptions = { maxTimeMS: 10000 };
const scan = (collection, filter = {}, projection) => collection.find(filter, { ...queryOptions, ...(projection ? { projection } : {}) }).batchSize(100);
const issueList = []; let issueCount = 0;
function check(condition, code, details = {}) {
    if (condition) return;
    issueCount++;
    if (issueList.length < 1000) issueList.push({ code, ...details });
}
function under(root, relative) {
    const resolved = path.resolve(root, relative);
    if (path.isAbsolute(relative) || !resolved.startsWith(path.resolve(root) + path.sep)) throw Error('MANIFEST_PATH_INVALID');
    return resolved;
}
function captureFiles(root) {
    function walk(relative) {
        const full = path.join(root, relative); if (!fs.existsSync(full)) return [];
        return fs.readdirSync(full, { withFileTypes: true }).flatMap(entry => {
            if (/^(node_modules|__pycache__|test-results|playwright-report|\.cache)$/.test(entry.name)) return [];
            const file = path.join(relative, entry.name); return entry.isDirectory() ? walk(file) : [file];
        });
    }
    const dirs = ['tamar-front/src', 'tamar-server/src', 'tamar-server/scripts', 'tamar-server/tests', 'tamar-server/migrations', 'tamar-server/docs', 'scripts', 'e2e', 'tests', 'docs'];
    const individual = fs.readdirSync(root).filter(file => fs.statSync(path.join(root, file)).isFile() && /\.(?:json|js|cjs|html|css|md)$/.test(file))
        .concat(['tamar-server/package.json', 'tamar-server/package-lock.json', 'tamar-server/README.md', '.gitignore', '.editorconfig']);
    return [...new Set([...dirs.flatMap(walk), ...individual, 'tamar-server/.env.example'])].filter(file => fs.existsSync(path.join(root, file))
        && (file.endsWith('.env.example') || !/(^|[/\\])(?:\.env[^/\\]*|active-run\.json|before-run\.json|storageState[^/\\]*|session-state[^/\\]*|[^/\\]+\.(?:pem|key|pyc))$/i.test(file)))
        .map(file => file.replaceAll('\\', '/')).sort();
}
function integrity(run, manifest) {
    const changed = root => manifest.files.filter(file => {
        const full = under(root, file.path);
        return !fs.existsSync(full) || fs.statSync(full).size !== file.size || hash(fs.readFileSync(full)) !== file.sha256;
    }).map(file => file.path);
    const expectedPaths = manifest.files.map(file => file.path).sort();
    const candidateChanged = changed(run.candidate); const workingChanged = changed(run.root);
    const candidateFilesMatch = canonical(captureFiles(run.candidate)) === canonical(expectedPaths);
    const workingFilesMatch = canonical(captureFiles(run.root)) === canonical(expectedPaths);
    const aggregateMatches = hash(JSON.stringify(manifest.files)) === manifest.aggregate && manifest.aggregate === run.aggregate;
    return { checkedAt: new Date().toISOString(), aggregate: manifest.aggregate, checkedFiles: manifest.files.length,
        workingCheckedFiles: manifest.files.length, candidateChanged, workingChanged,
        productionChanged: workingChanged.filter(file => file.startsWith('tamar-front/src/') || file.startsWith('tamar-server/src/')),
        candidateFilesMatch, workingFilesMatch, aggregateMatches,
        status: candidateChanged.length || workingChanged.length || !candidateFilesMatch || !workingFilesMatch || !aggregateMatches ? 'FAIL' : 'PASS' };
}

async function reconcile(client, runtime) {
    const management = client.db('tamar_management'); const users = client.db('tamar_users');
    const registry = management.collection('organizationRegistry'); const directory = management.collection('ticketDirectory');
    const environments = []; const systems = new Map();
    for await (const row of scan(registry, { recordKind: 'SYSTEM' })) systems.set(String(row._id), row);
    for await (const row of scan(registry, { recordKind: 'ENVIRONMENT' })) {
        check(row.provisioningState === 'READY', 'ENVIRONMENT_NOT_READY', { idDigest: hash(String(row._id)) });
        check(topology.isEnvironmentDatabaseName(row.databaseName,row._id) && row.connectionKey === 'primary' && row.schemaVersion === 1,
            'ENVIRONMENT_ROUTE_INVALID', { idDigest: hash(String(row._id)) });
        check(systems.has(String(row.systemId)), 'ENVIRONMENT_SYSTEM_ORPHAN');
        if (row.provisioningState === 'READY' && topology.isEnvironmentDatabaseName(row.databaseName,row._id)
            && row.connectionKey === 'primary' && row.schemaVersion === 1) environments.push(row);
    }
    const envById = new Map(environments.map(row => [String(row._id), row]));
    const expectedDbs = ['tamar_users', 'tamar_management', ...environments.map(row => row.databaseName)].sort();
    const actualDbs = (await client.db('admin').admin().listDatabases({ nameOnly: true })).databases.map(row => row.name)
        .filter(name => !['admin', 'config', 'local'].includes(name)).sort();
    check(canonical(actualDbs) === canonical(expectedDbs), 'APPLICATION_DATABASE_SET_MISMATCH', { actualDbs, expectedDbs });
    const counts = {}; const indexes = {}; const validators = {};
    const scopes = [['tamar_users', 'users'], ['tamar_management', 'management'], ...environments.map(row => [row.databaseName, 'environment'])];
    for (const [name, scope] of scopes) {
        const db = client.db(name); const expectedCollections = topology.COLLECTIONS[scope];
        const actual = (await db.listCollections({}, { nameOnly: false }).toArray()).filter(row => !row.name.startsWith('system.'));
        check(canonical(actual.map(row => row.name).sort()) === canonical([...expectedCollections].sort()), 'COLLECTION_SET_MISMATCH', { database: name });
        const contract = topology.getIndexContracts(scope);
        for (const collectionName of expectedCollections) {
            const full = `${name}.${collectionName}`; const collection = db.collection(collectionName);
            const metadata = actual.find(row => row.name === collectionName);
            if (!metadata) continue;
            counts[full] = await collection.countDocuments({}, queryOptions);
            validators[full] = metadata.options;
            check(canonical(metadata.options?.validator || {}) === canonical(topology.validatorFor(scope, collectionName))
                && metadata.options?.validationLevel === 'strict' && metadata.options?.validationAction === 'error', 'COLLECTION_VALIDATOR_MISMATCH', { collection: full });
            check(await collection.countDocuments({ $nor: [topology.validatorFor(scope, collectionName)] }, queryOptions) === 0,
                'EXISTING_DOCUMENT_VALIDATOR_MISMATCH', { collection: full });
            indexes[full] = await collection.indexes();
            for (const expected of contract[collectionName] || []) {
                const found = indexes[full].find(row => expected.name ? row.name === expected.name : JSON.stringify(row.key) === JSON.stringify(expected.key));
                check(found && JSON.stringify(found.key) === JSON.stringify(expected.key) && Boolean(found.unique) === Boolean(expected.unique)
                    && Boolean(found.sparse) === Boolean(expected.sparse) && found.expireAfterSeconds === expected.expireAfterSeconds
                    && canonical(found.partialFilterExpression || {}) === canonical(expected.partialFilterExpression || {})
                    && canonical(found.collation || {}) === canonical(expected.collation || {}), 'INDEX_CONTRACT_MISMATCH', { collection: full, index: expected.name || JSON.stringify(expected.key) });
            }
        }
    }
    const cache = new Map();
    async function node(id, kind) {
        const key = `${kind}:${id}`; if (cache.has(key)) return cache.get(key);
        let found = null;
        for (const env of environments) {
            const value = await client.db(env.databaseName).collection('organizationNodes').findOne({ _id: id, recordKind: kind }, queryOptions);
            if (!value) continue;
            check(!found, 'DUPLICATE_ORGANIZATION_NODE');
            check(same(value.environmentId, env._id) && same(value.systemId, env.systemId), 'NODE_ENVIRONMENT_MISMATCH');
            found = value;
        }
        if (cache.size >= 2000) cache.delete(cache.keys().next().value);
        cache.set(key, found); return found;
    }
    async function ticketFor(id) {
        const route = await directory.findOne({ _id: id }, queryOptions);
        const env = route && envById.get(String(route.storageEnvironmentId));
        if (!env) return null;
        return client.db(env.databaseName).collection('tickets').findOne({ _id: id }, queryOptions);
    }
    const nonString = await users.collection('users').countDocuments({ $or: [{ personalNumber: { $not: { $type: 'string' } } }, { personalNumber: '' }] }, queryOptions);
    check(nonString === 0, 'USER_IDENTITY_NOT_CANONICAL_STRING');
    const legacy = {};
    for (const field of ['personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState']) {
        legacy[field] = await users.collection('users').countDocuments({ [field]: { $exists: true } }, queryOptions);
        check(legacy[field] === 0, 'USER_LEGACY_IDENTITY_FIELD', { field });
    }
    let duplicateNumberGroups = 0;
    for await (const ignored of users.collection('users').aggregate([{ $group: { _id: '$personalNumber', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } }, { $project: { _id: 0, count: 1 } }], queryOptions)) duplicateNumberGroups++;
    check(duplicateNumberGroups === 0, 'USER_DUPLICATE_NUMBER');
    check(!indexes['tamar_users.users']?.some(index => index.name === 'uniq_user_personal_number_lookup'), 'USER_LEGACY_HASH_INDEX');
    let orphanMemberships = 0;
    const roleScopes = { SUPER_ADMIN: 'SYSTEM', ENVIRONMENT_ADMIN: 'ENVIRONMENT', SYSTEM_ADMIN: 'SUB_ENVIRONMENT', ROOM_MANAGER: 'ROOM', ROOM_USER: 'ROOM' };
    for await (const membership of scan(users.collection('memberships'))) {
        const user = await users.collection('users').findOne({ _id: membership.userId }, { ...queryOptions, projection: { _id: 1 } });
        if (!user) orphanMemberships++;
        check(Boolean(user), 'MEMBERSHIP_USER_ORPHAN');
        check(Object.hasOwn(roleScopes, membership.role) && roleScopes[membership.role] === membership.scopeType, 'MEMBERSHIP_ROLE_SCOPE_MISMATCH');
        let scope;
        if (membership.scopeType === 'SYSTEM') scope = systems.get(String(membership.scopeId));
        else if (membership.scopeType === 'ENVIRONMENT') scope = envById.get(String(membership.scopeId));
        else if (['ROOM', 'SUB_ENVIRONMENT'].includes(membership.scopeType)) scope = await node(membership.scopeId, membership.scopeType);
        check(Boolean(scope) && same(membership.systemId, membership.scopeType === 'SYSTEM' ? scope?._id : scope?.systemId), 'MEMBERSHIP_SCOPE_ORPHAN_OR_FOREIGN');
        let referencesMatch = false;
        if (scope && membership.scopeType === 'SYSTEM') referencesMatch = same(membership.scopeId, membership.systemId)
            && membership.environmentId == null && membership.subEnvironmentId == null && membership.roomId == null;
        if (scope && membership.scopeType === 'ENVIRONMENT') referencesMatch = same(membership.scopeId, membership.environmentId)
            && same(scope._id, membership.environmentId) && membership.subEnvironmentId == null && membership.roomId == null;
        if (scope && membership.scopeType === 'SUB_ENVIRONMENT') referencesMatch = same(membership.scopeId, membership.subEnvironmentId)
            && same(scope.environmentId, membership.environmentId) && membership.roomId == null;
        if (scope && membership.scopeType === 'ROOM') referencesMatch = same(membership.scopeId, membership.roomId)
            && same(scope.environmentId, membership.environmentId) && same(scope.subEnvironmentId, membership.subEnvironmentId);
        check(referencesMatch, 'MEMBERSHIP_HIERARCHY_REFERENCE_MISMATCH');
    }
    let completedCount = 0; let retainedIdentityCopies = 0;
    for await (const request of scan(users.collection('accessRequests'))) {
        if (request.status !== 'PENDING') {
            completedCount++;
            if (retainedIdentityKey(request.requesterIdentitySnapshot)) retainedIdentityCopies++;
        } else if (request.requesterUserId) check(Boolean(await users.collection('users').findOne({ _id: request.requesterUserId }, { ...queryOptions, projection: { _id: 1 } })), 'PENDING_REQUEST_USER_ORPHAN');
    }
    check(retainedIdentityCopies === 0, 'COMPLETED_REQUEST_IDENTITY_RETAINED');
    let settingsRooms = 0; let duplicateFieldRooms = 0; let ticketsChecked = 0; let payloadReferences = 0; let boardReferences = 0;
    const logicalCounts = { tickets: 0, messages: 0, assignments: 0, transfers: 0, history: 0, slaEvents: 0 };
    let representative = null;
    for (const env of environments) {
        const db = client.db(env.databaseName);
        for await (const row of scan(db.collection('organizationNodes'))) {
            check(same(row.environmentId, env._id) && same(row.systemId, env.systemId), 'LOCAL_NODE_LINEAGE_MISMATCH');
            if (row.recordKind === 'ROOM') {
                const sub = await node(row.subEnvironmentId, 'SUB_ENVIRONMENT');
                check(sub && same(sub.environmentId, env._id) && same(sub.systemId, row.systemId), 'ROOM_SUBENVIRONMENT_ORPHAN');
            }
        }
        for await (const setting of scan(db.collection('settings'), { namespace: 'room-settings' })) {
            settingsRooms++; const fields = (setting.value?.fields || []).map(field => field.id);
            if (new Set(fields).size !== fields.length) duplicateFieldRooms++;
            const room = await node(setting.scopeId, 'ROOM');
            check(room && same(room.environmentId, env._id) && setting.scopeType === 'ROOM' && same(setting.scopeId, setting.roomId), 'SETTING_ROOM_ORPHAN');
        }
        for await (const ticket of scan(db.collection('tickets'))) {
            ticketsChecked++; logicalCounts.tickets++; representative ||= { env, ticket };
            check(same(ticket.storageEnvironmentId, env._id), 'TICKET_WRONG_ORIGIN_STORE');
            const original = await node(ticket.originalRoomId, 'ROOM'); const current = await node(ticket.currentRoomId, 'ROOM');
            check(original && same(original.environmentId, env._id) && same(original.systemId, ticket.systemId), 'TICKET_ORIGINAL_ROOM_LINEAGE');
            check(current && same(current.environmentId, ticket.environmentId) && same(current.subEnvironmentId, ticket.subEnvironmentId)
                && same(current.systemId, ticket.systemId), 'TICKET_CURRENT_ROOM_LINEAGE');
            const visibleEnvironments = [];
            for (const id of ticket.visibleRoomIds || []) {
                const room = await node(id, 'ROOM'); check(room && same(room.systemId, ticket.systemId), 'TICKET_VISIBILITY_ROOM_ORPHAN');
                if (room) visibleEnvironments.push(room.environmentId);
            }
            check((ticket.visibleRoomIds || []).some(id => same(id, ticket.originalRoomId)) && (ticket.visibleRoomIds || []).some(id => same(id, ticket.currentRoomId))
                && new Set(ids(ticket.visibleRoomIds)).size === (ticket.visibleRoomIds || []).length, 'TICKET_VISIBILITY_INVALID');
            const route = await directory.findOne({ _id: ticket._id }, queryOptions);
            check(Boolean(route), 'TICKET_DIRECTORY_MISSING');
            if (route) {
                check(['_id', 'systemId', 'storageEnvironmentId', 'originEnvironmentId', 'currentEnvironmentId', 'originalRoomId', 'currentRoomId']
                    .every(field => bsonId(route[field])) && (route.activeTransferId == null || bsonId(route.activeTransferId))
                    && ['visibleRoomIds', 'visibleEnvironmentIds', 'activeAssigneeIds'].every(field => Array.isArray(route[field]) && route[field].every(bsonId)), 'TICKET_DIRECTORY_REFERENCE_TYPE_MISMATCH');
                for (const field of ['systemId', 'originalRoomId', 'currentRoomId', 'ticketNumber', 'sequenceNumber', 'activeTransferId', 'status', 'version'])
                    check(canonical(route[field] ?? null) === canonical(ticket[field] ?? null), 'TICKET_DIRECTORY_FIELD_MISMATCH', { field });
                const directoryHasRequestKey = Object.hasOwn(route, 'creationRequestKey');
                // Legacy optional String fields may be null. Migration retains
                // that source value but emits routing metadata only for strings.
                check(ticket.creationRequestKey == null ? !directoryHasRequestKey
                    : directoryHasRequestKey && typeof ticket.creationRequestKey === 'string' && typeof route.creationRequestKey === 'string'
                    && route.creationRequestKey === ticket.creationRequestKey, 'TICKET_DIRECTORY_CREATION_REQUEST_MISMATCH');
                check(canonical(route.storageEnvironmentId) === canonical(env._id) && canonical(route.originEnvironmentId) === canonical(env._id)
                    && canonical(route.currentEnvironmentId) === canonical(ticket.environmentId), 'TICKET_DIRECTORY_STORAGE_MISMATCH');
                check(referenceSet(route.visibleRoomIds) === referenceSet(ticket.visibleRoomIds) && referenceSet(route.activeAssigneeIds) === referenceSet(ticket.activeAssigneeIds)
                    && referenceSet(route.visibleEnvironmentIds) === referenceSet([...new Map(visibleEnvironments.map(id => [String(id), id])).values()]), 'TICKET_DIRECTORY_SET_MISMATCH');
                check(!['subject', 'description', 'fieldValues', 'messages', 'history', 'activeAssignments', 'currentTransfer'].some(field => Object.hasOwn(route, field)), 'TICKET_DIRECTORY_PAYLOAD_COPY');
            }
            const active = [];
            for await (const assignment of scan(db.collection('events'), { recordKind: 'ASSIGNMENT', ticketId: ticket._id, isActive: true })) active.push(assignment);
            check(canonical(ids(active.map(row => row.userId))) === canonical(ids(ticket.activeAssigneeIds)), 'ACTIVE_ASSIGNMENT_SET_MISMATCH');
            check(Array.isArray(ticket.activeAssignments), 'ACTIVE_ASSIGNMENT_MIRROR_NOT_ARRAY');
            const mirrorRows = Array.isArray(ticket.activeAssignments) ? ticket.activeAssignments : [];
            check(mirrorRows.length === active.length, 'ACTIVE_ASSIGNMENT_MIRROR_LENGTH');
            check(mirrorRows.every(row => document(row) && row._id != null), 'ACTIVE_ASSIGNMENT_MIRROR_INVALID_ROW');
            const snapshot = new Map(mirrorRows.filter(row => document(row) && row._id != null).map(row => [String(row._id), row]));
            check(snapshot.size === mirrorRows.length, 'ACTIVE_ASSIGNMENT_MIRROR_DUPLICATE_ID');
            check(snapshot.size === active.length, 'ACTIVE_ASSIGNMENT_MIRROR_COUNT');
            const business = row => Object.fromEntries(Object.entries(row || {}).filter(([key]) => !['recordKind', 'storageEnvironmentId'].includes(key)));
            for (const assignment of active) {
                check(canonical(business(assignment)) === canonical(business(snapshot.get(String(assignment._id)))), 'ACTIVE_ASSIGNMENT_MIRROR_MISMATCH');
                check(Boolean(await users.collection('users').findOne({ _id: assignment.userId }, { ...queryOptions, projection: { _id: 1 } })), 'ACTIVE_ASSIGNMENT_USER_ORPHAN');
            }
            const pendingRows = await scan(db.collection('events'), { recordKind: 'TRANSFER', ticketId: ticket._id, status: 'PENDING_ACCEPTANCE' }).limit(2).toArray();
            check(pendingRows.length <= 1, 'PENDING_TRANSFER_CARDINALITY_MISMATCH');
            const pending = pendingRows[0] || null;
            check(pending ? document(ticket.currentTransfer) && same(pending._id, ticket.activeTransferId)
                && canonical(business(pending)) === canonical(business(ticket.currentTransfer))
                : ticket.currentTransfer == null && ticket.activeTransferId == null, 'CURRENT_TRANSFER_MIRROR_MISMATCH');
        }
        for (const [name, baseFilter] of [['ticketMessages', {}], ['events', {}]]) for await (const row of scan(db.collection(name), baseFilter)) {
            if (name === 'ticketMessages') logicalCounts.messages++;
            else {
                const counter = { ASSIGNMENT: 'assignments', TRANSFER: 'transfers', TICKET_HISTORY: 'history', SLA_EVENT: 'slaEvents' }[row.recordKind];
                if (counter) logicalCounts[counter]++;
            }
            if (row.ticketId) {
                payloadReferences++; const ticket = await db.collection('tickets').findOne({ _id: row.ticketId }, { ...queryOptions, projection: { _id: 1, systemId: 1 } });
                check(ticket && same(row.storageEnvironmentId, env._id) && (!row.systemId || same(row.systemId, ticket.systemId)), 'PAYLOAD_REFERENCE_OR_WRONG_STORE');
            } else if (row.roomId) {
                const room = await node(row.roomId, 'ROOM'); check(room && same(room.environmentId, env._id), 'ROOM_EVENT_ORPHAN');
            } else check(row.recordKind === 'ADMINISTRATIVE', 'EVENT_OWNER_MISSING');
        }
        for await (const category of scan(db.collection('boardCategories'))) {
            const room = await node(category.roomId, 'ROOM'); check(room && same(room.environmentId, env._id) && same(room.systemId, category.systemId), 'BOARD_CATEGORY_ROOM_ORPHAN');
        }
        for await (const state of scan(db.collection('userBoardState'))) {
            boardReferences++; const room = await node(state.roomId, 'ROOM'); const ticket = await ticketFor(state.ticketId);
            check(room && ticket && same(room.environmentId, env._id) && same(room.systemId, ticket.systemId), 'BOARD_STATE_OWNER_OR_TICKET_ORPHAN');
            if (state.categoryId) {
                const category = await db.collection('boardCategories').findOne({ _id: state.categoryId }, queryOptions);
                check(category && same(category.roomId, state.roomId) && category.boardType === state.boardType, 'BOARD_STATE_CATEGORY_ORPHAN');
            }
            if (state.transferId && ticket) {
                const owner = envById.get(String(ticket.storageEnvironmentId));
                const transfer = owner && await client.db(owner.databaseName).collection('events').findOne({ _id: state.transferId, recordKind: 'TRANSFER', ticketId: ticket._id }, queryOptions);
                check(Boolean(transfer), 'BOARD_STATE_TRANSFER_ORPHAN');
            }
        }
        for await (const policy of scan(db.collection('slaPolicies'))) {
            const room = await node(policy.roomId || policy._id, 'ROOM'); check(room && same(room.environmentId, env._id), 'SLA_POLICY_ROOM_ORPHAN');
        }
    }
    check(duplicateFieldRooms === 0, 'DUPLICATE_SETTING_FIELD_IDS');
    let directoriesChecked = 0;
    for await (const route of scan(directory)) {
        directoriesChecked++; const env = envById.get(String(route.storageEnvironmentId));
        check(env && Boolean(await client.db(env.databaseName).collection('tickets').findOne({ _id: route._id }, { ...queryOptions, projection: { _id: 1 } })), 'DIRECTORY_TICKET_ORPHAN');
    }
    check(directoriesChecked === ticketsChecked, 'DIRECTORY_PAYLOAD_CARDINALITY_MISMATCH');
    const explains = [];
    if (representative) for (const [label, collection, filter] of [
        ['directory-current-room', directory, { currentRoomId: representative.ticket.currentRoomId }],
        ['origin-ticket-current-room', client.db(representative.env.databaseName).collection('tickets'), { currentRoomId: representative.ticket.currentRoomId, status: 'OPEN' }]
    ]) {
        const started = performance.now(); const plan = await collection.find(filter, queryOptions).limit(25).explain('executionStats');
        explains.push({ label, collection: collection.namespace, elapsedMs: performance.now() - started,
            winningPlan: plan.queryPlanner?.winningPlan, execution: { nReturned: plan.executionStats?.nReturned,
                totalKeysExamined: plan.executionStats?.totalKeysExamined, totalDocsExamined: plan.executionStats?.totalDocsExamined,
                executionTimeMillis: plan.executionStats?.executionTimeMillis } });
    }
    for (const [full, before] of Object.entries(counts)) {
        const split = full.indexOf('.'); const after = await client.db(full.slice(0, split)).collection(full.slice(split + 1)).countDocuments({}, queryOptions);
        check(before === after, 'CONCURRENT_COLLECTION_CHANGE_DURING_RECONCILIATION', { collection: full, before, after });
    }
    return { architecture: 'multi-db-v1', topology: { users: 4, management: 4, perEnvironment: 9, environments: environments.length },
        counts, logicalCounts, validators, indexes, users: { nonString, duplicateNumberGroups, legacyFields: legacy },
        orphanMemberships, completedAccessRequests: { count: completedCount, retainedIdentityCopies },
        roomFields: { rooms: settingsRooms, duplicateFieldRooms }, canonicalStorage: { ticketsChecked, directoriesChecked, payloadReferences, boardReferences },
        explains, readOnly: true, reconciliationEvidence: 'Independent raw physical reads; application routing is not reused. Expected index/validator definitions come from executable topology. This does not replace browser or socket evidence.' };
}

async function main() {
    if (!process.env.TAMAR_E2E_RUN_POINTER) throw Error('EXPLICIT_MULTI_DB_RUN_POINTER_REQUIRED');
    const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
    if (run.architecture !== 'multi-db-v1' || !run.candidate || !run.aggregate) throw Error('FROZEN_MULTI_DB_CANDIDATE_REQUIRED');
    const runtime = JSON.parse(fs.readFileSync(path.join(run.output, 'private/runtime.json')));
    if (runtime.architecture !== 'multi-db-v1' || path.resolve(runtime.appRoot) !== path.resolve(run.candidate)) throw Error('MULTI_DB_RUNTIME_CANDIDATE_MISMATCH');
    require('../full-system-acceptance/ownership.cjs')(run, runtime);
    const outputs = [path.join(run.output, 'database/final-reconciliation.json'), path.join(run.output, 'manifests/final-integrity.json')];
    if (outputs.some(file => fs.existsSync(file))) throw Error('FINAL_EVIDENCE_ALREADY_EXISTS');
    const manifest = JSON.parse(fs.readFileSync(path.join(run.output, 'manifests/candidate.json')));
    const beforeIntegrity = integrity(run, manifest); check(beforeIntegrity.status === 'PASS', 'INITIAL_MANIFEST_INTEGRITY_FAILED');
    let result = {}; let client;
    try {
        if (beforeIntegrity.status !== 'PASS') throw Error('CANDIDATE_OR_WORKING_TREE_CHANGED');
        client = new MongoClient(runtime.uri, { serverSelectionTimeoutMS: 5000, maxPoolSize: 2 });
        await client.connect(); const hello = await client.db('admin').command({ hello: 1 });
        if (hello.setName !== new URL(runtime.uri).searchParams.get('replicaSet') || !hello.isWritablePrimary) throw Error('LIVE_OWNED_REPLICA_MISMATCH');
        result = await reconcile(client, runtime);
    } catch (error) { check(false, 'RECONCILIATION_COMMAND_FAILED', { error: String(error.code || error.message || error.name).slice(0, 200) }); }
    finally { await client?.close(); }
    const finalIntegrity = integrity(run, manifest); check(finalIntegrity.status === 'PASS', 'FINAL_MANIFEST_INTEGRITY_FAILED');
    const final = { recordedAt: new Date().toISOString(), runId: run.runId, aggregate: run.aggregate,
        ...result, status: issueCount ? 'FAIL' : 'PASS', issueCount, issues: issueList };
    fs.writeFileSync(outputs[0], JSON.stringify(final, null, 2), { flag: 'wx' });
    fs.writeFileSync(outputs[1], JSON.stringify(finalIntegrity, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ status: final.status, issueCount, runId: run.runId, outputs }));
    if (issueCount) process.exitCode = 1;
}
main().catch(error => { console.error(String(error.code || error.message)); process.exitCode = 1; });
