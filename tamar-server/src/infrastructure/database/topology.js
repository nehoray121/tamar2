const mongoose = require('mongoose');
const naming = require('./environmentDatabaseName.js');

const DATABASES = Object.freeze({ users: 'tamar_users', management: 'tamar_management' });
const COLLECTIONS = Object.freeze({
    users: Object.freeze(['users', 'memberships', 'accessRequests', 'userLifecycle', 'learningProgress']),
    management: Object.freeze(['organizationRegistry', 'ticketDirectory', 'runtime', 'auditEvents', 'integrationClients', 'intakeDirectory', 'operationsReports', 'operationsReportReceipts']),
    environment: Object.freeze(['organizationNodes', 'settings', 'tickets', 'ticketMessages', 'events', 'boardCategories', 'userBoardState', 'slaPolicies', 'runtime', 'itziRouting', 'intakeRequests', 'integrationTicketLinks', 'intakeCategories', 'operationsViews', 'operationsSessions', 'operationsActivity'])
});
const RECORD_KINDS = Object.freeze({
    userLifecycle: ['LIFECYCLE_LOCK', 'DELETION_RECEIPT', 'IDENTITY_REVOCATION', 'ACCESS_SESSION_REVOCATION'],
    organizationRegistry: ['SYSTEM', 'ENVIRONMENT'],
    organizationNodes: ['SUB_ENVIRONMENT', 'ROOM'],
    events: ['TICKET_HISTORY', 'ASSIGNMENT', 'TRANSFER', 'SLA_EVENT', 'ADMINISTRATIVE'],
    userBoardState: ['ROOM_BOARD_ITEM'],
    managementRuntime: ['CC_PULSE', 'CC_VISIT', 'CC_REPORT', 'TICKET_SEQUENCE', 'NUMBER_RESERVATION', 'PROVISIONING', 'MIGRATION', 'MIGRATED_SLA_COORDINATION'],
    environmentRuntime: ['SLA_WORKER', 'CUSTOMER_EMAIL']
});
function validatorFor(scope, collection) {
    if (scope === 'management' && collection === 'operationsReports') return require('../../modules/itzi/operationsReportPolicy.js').reportValidator;
    if (scope === 'management' && collection === 'operationsReportReceipts') return require('../../modules/itzi/operationsReportPolicy.js').receiptValidator;
    const activityValidator = require('../../modules/itzi/operations/operationsActivityValidators.js')[collection];
    if (scope === 'environment' && activityValidator) return activityValidator;
    const itziValidator = require('../../modules/itzi/storageContract.js').validators[collection];
    if (itziValidator) return itziValidator;
    const kinds = collection === 'runtime' ? RECORD_KINDS[scope + 'Runtime'] : RECORD_KINDS[collection];
    if (scope === 'management' && collection === 'organizationRegistry') {
        return { $jsonSchema: { bsonType: 'object', required: ['recordKind'], oneOf: [
            { properties: { recordKind: { enum: ['SYSTEM'] } } },
            { properties: { recordKind: { enum: ['ENVIRONMENT'] }, ou: { bsonType: 'string', pattern: '^[0-9]{1,10}$', not: { pattern: '[^0-9]' } },
                ouVersion: { bsonType: ['int', 'long', 'double', 'decimal'], minimum: 0, multipleOf: 1 } } }
        ] } };
    }
    if (scope === 'environment' && collection === 'runtime') {
        return { $jsonSchema: { bsonType: 'object', required: ['recordKind'], properties: { recordKind: { enum: kinds } },
            oneOf: [
                { properties: { recordKind: { enum: ['SLA_WORKER'] } } },
                require('../../modules/customerNotifications/storageContract.js').customerEmailValidator
            ] } };
    }
    if (kinds) return { $jsonSchema: { bsonType: 'object', required: ['recordKind'], properties: { recordKind: { enum: kinds } } } };
    if (collection === 'users') return { $jsonSchema: { bsonType: 'object', required: ['personalNumber'], properties: { personalNumber: { bsonType: 'string', minLength: 1 } } } };
    return { $jsonSchema: { bsonType: 'object' } };
}
const baseIndexes = {
    management: {
        runtime: [
            {key:{recordKind:1,owner:1,at:-1},name:'management_owner_time'},
            {key:{recordKind:1,nextAt:1},name:'management_due_reports'},
            {key:{ccExpiresAt:1},name:'management_pulse_expiry',expireAfterSeconds:0}
        ],
        ticketDirectory: [
            { key: { creationRequestKey: 1 }, name: 'uniq_directory_creation_request', unique: true, partialFilterExpression: { creationRequestKey: { $type: 'string' } } },
            { key: { ticketNumber: 1 }, name: 'uniq_directory_ticket_number', unique: true },
            { key: { systemId: 1, sequenceNumber: 1 }, name: 'uniq_directory_system_sequence', unique: true },
            { key: { currentRoomId: 1, storageEnvironmentId: 1 }, name: 'directory_current_room_storage' },
            { key: { visibleRoomIds: 1, storageEnvironmentId: 1 }, name: 'directory_visible_room_storage' },
            { key: { activeAssigneeIds: 1, storageEnvironmentId: 1 }, name: 'directory_assignees_storage' },
            { key: { currentEnvironmentId: 1, storageEnvironmentId: 1 }, name: 'directory_environment_storage' },
            { key: { systemId: 1, storageEnvironmentId: 1 }, name: 'directory_system_storage' }
        ],
        auditEvents: [{ key: { systemId: 1, createdAt: -1, _id: -1 }, name: 'central_audit_system_time' }]
    }
};
function loadModelCatalog() {
    for (const file of [
        '../../modules/users/models/User.js','../../modules/memberships/models/OrganizationMembership.js','../../modules/accessRequests/models/AccessRequest.js',
        '../../modules/learning/LearningProgress.js',
        '../../modules/users/models/UserLifecycleLock.js','../../modules/users/models/UserDeletionReceipt.js','../../modules/users/models/DeletedUserIdentity.js','../../modules/users/models/RevokedAccessSession.js',
        '../../modules/organization/models/System.js','../../modules/organization/models/Environment.js','../../modules/organization/models/SubEnvironment.js','../../modules/organization/models/Room.js','../../modules/settings/models/OrganizationSetting.js',
        '../../modules/tickets/models/Ticket.js','../../modules/tickets/models/TicketAssignment.js','../../modules/tickets/models/TicketHistory.js',
        '../../modules/tickets/models/TicketSequence.js','../../modules/tickets/models/TicketNumberReservation.js',
        '../../modules/tickets/transfers/models/TicketTransfer.js','../../modules/tickets/messages/models/TicketMessage.js',
        '../../modules/tickets/boards/models/TicketBoardCategory.js','../../modules/tickets/boards/models/TicketBoardItemState.js',
        '../../modules/sla/slaSchemas.js', '../../modules/customerNotifications/CustomerNotification.js', '../../modules/itzi/models.js',
        '../../modules/itzi/operations/operationsActivityModels.js', '../../modules/itzi/OperationsReport.js'
    ]) require(file);
}
function getIndexContracts(scope) {
    loadModelCatalog();
    const result = Object.fromEntries(COLLECTIONS[scope].map(name => [name, [...(baseIndexes[scope]?.[name] || [])]]));
    for (const definition of require('./modelFactory.js').definitions.values()) {
        if (definition.database !== scope) continue;
        for (const [key, options] of definition.schema.indexes()) {
            const { background, ...rest } = options;
            const spec = { key, ...rest };
            if (!result[definition.collection].some(index => index.name === spec.name && JSON.stringify(index.key) === JSON.stringify(spec.key))) result[definition.collection].push(spec);
        }
    }
    return result;
}
async function prepareDatabase(db, scope) {
    if (!COLLECTIONS[scope]) throw new Error('Unknown database scope');
    if (scope === 'environment') {
        if (!naming.isEnvironmentDatabaseName(db.databaseName)) throw new Error('Unexpected Environment database name');
    } else if (db.databaseName !== DATABASES[scope]) throw new Error('Unexpected central database name');
    const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name).filter(name => !name.startsWith('system.'));
    const extras = existing.filter(name => !COLLECTIONS[scope].includes(name));
    if (extras.length) throw Object.assign(new Error('Unapproved application collections exist: ' + extras.join(', ')), { code: 'TOPOLOGY_COLLECTION_CONFLICT' });
    const indexes = getIndexContracts(scope);
    for (const name of COLLECTIONS[scope]) {
        const validator = validatorFor(scope, name);
        if (!existing.includes(name)) {
            try { await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' }); }
            catch (error) { if (error.code !== 48) throw error; }
        }
        // Existing application data must already conform; no migration or data repair is implicit.
        await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
        if (indexes[name].length) {
            try { await db.collection(name).createIndexes(indexes[name]); }
            catch (cause) { throw Object.assign(new Error('Required indexes could not be provisioned for ' + name + '. Inspect duplicate records or incompatible indexes and perform a controlled migration. No records or existing indexes were deleted.'), { code: 'REQUIRED_INDEX_PROVISION_FAILED', collection: name, mongoCode: Number(cause.code) || null }); }
        }
    }
    return { database: db.databaseName, collections: COLLECTIONS[scope], indexes };
}
module.exports = { DATABASES, COLLECTIONS, RECORD_KINDS, ...naming, validatorFor, prepareDatabase, getIndexContracts, loadModelCatalog };
Object.defineProperty(module.exports, 'indexContracts', { enumerable: true, get: () => Object.fromEntries(Object.keys(COLLECTIONS).map(scope => [scope, getIndexContracts(scope)])) });
