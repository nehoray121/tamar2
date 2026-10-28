'use strict';

const { createHash } = require('node:crypto');
const { BSON } = require('mongoose').mongo;
const { BOARD_TYPE_VALUES } = require('../../../modules/tickets/boards/domain/board.constants.js');
const { allocateEnvironmentDatabaseNames } = require('../environmentDatabaseName.js');

const LEGACY_COLLECTIONS = Object.freeze([
    'accessRequests', 'deletedUserIdentities', 'environments', 'organizationMemberships',
    'organizationSettings', 'rooms', 'slaEvents', 'slaPolicies', 'slaRuntime',
    'subEnvironments', 'systems', 'ticketAssignments', 'ticketBoardCategories',
    'ticketBoardItemStates', 'ticketHistory', 'ticketmessages', 'ticketNumberReservations',
    'ticketSequences', 'tickets', 'ticketTransfers', 'userDeletionReceipts',
    'userLifecycleLocks', 'users'
]);
const LEGACY_IDENTITY_FIELDS = Object.freeze(['personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState']);
const stable = value => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
    return value;
};
const canonical = value => JSON.stringify(stable(BSON.EJSON.serialize(value, { relaxed: false })));
const digest = value => createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex');
const idKey = value => canonical(value);
const fail = (code, collection, id) => Object.assign(new Error(code), { code, collection, ...(id === undefined ? {} : { idDigest: digest(id) }) });
const validId = value => Boolean(value && /^[a-f0-9]{24}$/i.test(String(value)) && value._bsontype === 'ObjectId');
const same = (a, b) => String(a) === String(b);
const route = (database, collection, document) => ({ database, collection, document });

// This module never connects or writes. It is shared by inspection, resumable copy,
// and semantic verification so the transformation has one explicit definition.
function createMapper({ source, environmentDatabaseName, usersDatabase = 'tamar_users', managementDatabase = 'tamar_management' }) {
    const cache = new Map();
    let names;
    const databaseNameFor = async id => {
        names ??= source.collection('environments').find({}).toArray().then(rows => allocateEnvironmentDatabaseNames(rows, environmentDatabaseName));
        const name = (await names).get(String(id));
        if (!name) throw fail('MIGRATION_ENVIRONMENT_ID_INVALID', 'environments', id);
        return name;
    };
    const lookup = async (collection, id, required = true) => {
        if (id === null || id === undefined) {
            if (required) throw fail('MIGRATION_MISSING_REFERENCE', collection, id);
            return null;
        }
        const key = `${collection}:${idKey(id)}`;
        if (cache.has(key)) return cache.get(key);
        const row = await source.collection(collection).findOne({ _id: id });
        if (!row && required) throw fail('MIGRATION_ORPHAN_REFERENCE', collection, id);
        if (cache.size >= 2048) cache.delete(cache.keys().next().value);
        cache.set(key, row);
        return row;
    };
    const environment = async id => {
        if (!validId(id)) throw fail('MIGRATION_ENVIRONMENT_ID_INVALID', 'environments', id);
        const row = await lookup('environments', id);
        await lookup('systems', row.systemId);
        return row;
    };
    const room = async id => {
        const row = await lookup('rooms', id);
        const env = await environment(row.environmentId);
        const sub = await lookup('subEnvironments', row.subEnvironmentId);
        if (!same(row.systemId, env.systemId) || !same(sub.systemId, env.systemId) || !same(sub.environmentId, env._id)) {
            throw fail('MIGRATION_INCONSISTENT_LINEAGE', 'rooms', id);
        }
        return row;
    };
    const ticketStorage = async ticket => {
        const original = await room(ticket.originalRoomId);
        if (!same(original.systemId, ticket.systemId)) throw fail('MIGRATION_TICKET_LINEAGE_MISMATCH', 'tickets', ticket._id);
        return original.environmentId;
    };
    const ticketFor = async row => {
        const ticket = await lookup('tickets', row.ticketId);
        if (row.systemId && !same(row.systemId, ticket.systemId)) throw fail('MIGRATION_TICKET_LINEAGE_MISMATCH', 'tickets', row.ticketId);
        return ticket;
    };
    const local = async (collection, row, environmentId, extra = {}) => {
        await environment(environmentId);
        return route(await databaseNameFor(environmentId), collection, { ...row, ...extra });
    };
    const byRoom = async (collection, row, extra = {}) => {
        const owner = await room(row.roomId || row.scopeId || row._id);
        if (row.environmentId && !same(row.environmentId, owner.environmentId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
        if (row.systemId && !same(row.systemId, owner.systemId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
        if (row.subEnvironmentId && !same(row.subEnvironmentId, owner.subEnvironmentId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
        return local(collection, row, owner.environmentId, extra);
    };
    const mirrorAssignments = async ticket => {
        const rows = [];
        let bytes = BSON.calculateObjectSize(ticket);
        for await (const row of source.collection('ticketAssignments').find({ ticketId: ticket._id, isActive: true }).sort({ assignedAt: 1, _id: 1 }).batchSize(100)) {
            bytes += BSON.calculateObjectSize(row) + 16;
            if (bytes > 16 * 1024 * 1024) throw fail('MIGRATION_CURRENT_STATE_DOCUMENT_TOO_LARGE', 'tickets', ticket._id);
            rows.push(row);
        }
        const actual = rows.map(row => String(row.userId)).sort();
        const projected = (ticket.activeAssigneeIds || []).map(String).sort();
        if (canonical(actual) !== canonical(projected)) throw fail('MIGRATION_ASSIGNMENT_PROJECTION_MISMATCH', 'tickets', ticket._id);
        return rows;
    };
    return async (collection, row) => {
        if (!LEGACY_COLLECTIONS.includes(collection)) throw fail('MIGRATION_UNSUPPORTED_COLLECTION', collection, row?._id);
        if (!row || row._id === undefined) throw fail('MIGRATION_RECORD_ID_MISSING', collection, null);
        if (Object.hasOwn(row, 'recordKind') || Object.hasOwn(row, 'storageEnvironmentId')) throw fail('MIGRATION_UNSUPPORTED_SCHEMA', collection, row._id);
        switch (collection) {
        case 'users': {
            if (typeof row.personalNumber !== 'string' || !row.personalNumber.length || row.personalNumber.length > 128 || /[\u0000-\u001F\u007F]/u.test(row.personalNumber)) {
                throw fail('MIGRATION_VERIFIED_IDENTITY_BACKFILL_REQUIRED', collection, row._id);
            }
            const user = { ...row };
            for (const key of LEGACY_IDENTITY_FIELDS) delete user[key];
            return [route(usersDatabase, 'users', user)];
        }
        case 'organizationMemberships': {
            await lookup('users', row.userId);
            const scopeCollection = { SYSTEM: 'systems', ENVIRONMENT: 'environments', SUB_ENVIRONMENT: 'subEnvironments', ROOM: 'rooms' }[row.scopeType];
            if (!scopeCollection) throw fail('MIGRATION_UNSUPPORTED_MEMBERSHIP_SCOPE', collection, row._id);
            const scope = await lookup(scopeCollection, row.scopeId);
            await lookup('systems', row.systemId);
            if (scopeCollection === 'systems' && !same(row.systemId, scope._id)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            if (scopeCollection !== 'systems' && !same(scope.systemId, row.systemId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            if (row.environmentId) {
                const env = await environment(row.environmentId);
                if (!same(env.systemId, row.systemId) || !same(scopeCollection === 'environments' ? scope._id : scope.environmentId, env._id)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            }
            if (row.subEnvironmentId) {
                const sub = await lookup('subEnvironments', row.subEnvironmentId);
                if (!same(sub.environmentId, row.environmentId) || !same(scopeCollection === 'subEnvironments' ? scope._id : scope.subEnvironmentId, sub._id)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            }
            if (row.roomId) { await room(row.roomId); if (!same(row.scopeId, row.roomId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id); }
            return [route(usersDatabase, 'memberships', { ...row })];
        }
        case 'accessRequests': {
            if (row.status === 'PENDING') {
                if (row.requesterUserId) await lookup('users', row.requesterUserId);
                const env = await environment(row.environmentId);
                const sub = await lookup('subEnvironments', row.subEnvironmentId);
                if (!same(env.systemId, row.systemId) || !same(sub.systemId, row.systemId)
                    || !same(sub.environmentId, env._id)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
                if (row.roomId) {
                    const target = await room(row.roomId);
                    if (!same(target.subEnvironmentId, sub._id) || !same(target.environmentId, env._id)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
                }
                const scopeId = { SYSTEM: row.systemId, ENVIRONMENT: row.environmentId, SUB_ENVIRONMENT: row.subEnvironmentId, ROOM: row.roomId }[row.requestedScopeType];
                if (!scopeId || !same(scopeId, row.requestedScopeId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            }
            const snapshot = { ...row.requesterIdentitySnapshot };
            if (row.status === 'PENDING' && row.requestType === 'INITIAL_ACCESS' && !row.requesterUserId
                && (typeof snapshot.personalNumber !== 'string' || !snapshot.personalNumber.length)) throw fail('MIGRATION_VERIFIED_IDENTITY_BACKFILL_REQUIRED', collection, row._id);
            for (const key of LEGACY_IDENTITY_FIELDS) delete snapshot[key];
            if (row.status !== 'PENDING' && Object.hasOwn(snapshot, 'personalNumber')) throw fail('MIGRATION_COMPLETED_REQUEST_IDENTITY_REMEDIATION_REQUIRED', collection, row._id);
            return [route(usersDatabase, 'accessRequests', { ...row, requesterIdentitySnapshot: snapshot })];
        }
        case 'userLifecycleLocks': return [route(usersDatabase, 'userLifecycle', { ...row, recordKind: 'LIFECYCLE_LOCK' })];
        case 'userDeletionReceipts': return [route(usersDatabase, 'userLifecycle', { ...row, recordKind: 'DELETION_RECEIPT' })];
        case 'deletedUserIdentities': {
            if (!/^external:[a-f0-9]{64}$/.test(row._id)) throw fail('MIGRATION_UNSUPPORTED_REVOCATION_IDENTITY', collection, row._id);
            return [route(usersDatabase, 'userLifecycle', { ...row, recordKind: 'IDENTITY_REVOCATION' })];
        }
        case 'systems': return [route(managementDatabase, 'organizationRegistry', { ...row, recordKind: 'SYSTEM' })];
        case 'environments': {
            await environment(row._id);
            return [route(managementDatabase, 'organizationRegistry', { ...row, recordKind: 'ENVIRONMENT', databaseName: await databaseNameFor(row._id), connectionKey: 'primary', provisioningState: 'READY', schemaVersion: 1 })];
        }
        case 'subEnvironments': {
            const env = await environment(row.environmentId);
            if (!same(env.systemId, row.systemId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            return [await local('organizationNodes', row, row.environmentId, { recordKind: 'SUB_ENVIRONMENT' })];
        }
        case 'rooms': await room(row._id); return [await local('organizationNodes', row, row.environmentId, { recordKind: 'ROOM' })];
        case 'organizationSettings':
            if (row.scopeType !== 'ROOM' || !same(row.scopeId, row.roomId)) throw fail('MIGRATION_UNSUPPORTED_SETTING_SCOPE', collection, row._id);
            return [await byRoom('settings', row)];
        case 'tickets': {
            const storageEnvironmentId = await ticketStorage(row);
            const current = await room(row.currentRoomId);
            if (!same(row.environmentId, current.environmentId) || !same(row.subEnvironmentId, current.subEnvironmentId) || !same(row.systemId, current.systemId)) throw fail('MIGRATION_TICKET_LINEAGE_MISMATCH', collection, row._id);
            const visibleEnvironmentIds = [];
            const roomIds = new Set((row.visibleRoomIds || []).map(String));
            if (!roomIds.has(String(row.originalRoomId)) || !roomIds.has(String(row.currentRoomId)) || roomIds.size !== row.visibleRoomIds.length) throw fail('MIGRATION_TICKET_VISIBILITY_INVALID', collection, row._id);
            for (const id of row.visibleRoomIds) {
                const visible = await room(id);
                if (!same(visible.systemId, row.systemId)) throw fail('MIGRATION_TICKET_LINEAGE_MISMATCH', collection, row._id);
                const value = visible.environmentId;
                if (!visibleEnvironmentIds.some(id => same(id, value))) visibleEnvironmentIds.push(value);
            }
            const activeAssignments = await mirrorAssignments(row);
            let currentTransfer = null;
            if (row.activeTransferId) {
                currentTransfer = await lookup('ticketTransfers', row.activeTransferId);
                if (!same(currentTransfer.ticketId, row._id) || currentTransfer.status !== 'PENDING_ACCEPTANCE') throw fail('MIGRATION_TRANSFER_PROJECTION_MISMATCH', collection, row._id);
            }
            const directory = { _id: row._id, systemId: row.systemId, storageEnvironmentId, originEnvironmentId: storageEnvironmentId, currentEnvironmentId: row.environmentId,
                originalRoomId: row.originalRoomId, currentRoomId: row.currentRoomId, visibleRoomIds: row.visibleRoomIds, visibleEnvironmentIds,
                ticketNumber: row.ticketNumber, sequenceNumber: row.sequenceNumber, activeAssigneeIds: row.activeAssigneeIds || [], activeTransferId: row.activeTransferId || null,
                status: row.status, version: row.version, createdAt: row.createdAt, updatedAt: row.updatedAt };
            if (typeof row.creationRequestKey === 'string') directory.creationRequestKey = row.creationRequestKey;
            return [await local('tickets', row, storageEnvironmentId, { storageEnvironmentId, activeAssignments, currentTransfer }), route(managementDatabase, 'ticketDirectory', directory)];
        }
        case 'ticketmessages': {
            const storageEnvironmentId = await ticketStorage(await ticketFor(row));
            return [await local('ticketMessages', row, storageEnvironmentId, { storageEnvironmentId })];
        }
        case 'ticketAssignments':
        case 'ticketHistory':
        case 'ticketTransfers': {
            const ticket = await ticketFor(row);
            const storageEnvironmentId = await ticketStorage(ticket);
            if (row.roomId) {
                const owner = await room(row.roomId);
                if (!same(owner.systemId, ticket.systemId) || (row.environmentId && !same(row.environmentId, owner.environmentId)) || (row.subEnvironmentId && !same(row.subEnvironmentId, owner.subEnvironmentId))) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            }
            if (collection === 'ticketAssignments' && row.isActive) await lookup('users', row.userId);
            if (collection === 'ticketTransfers') {
                for (const prefix of ['source', 'destination']) {
                    const endpoint = await room(row[`${prefix}RoomId`]);
                    if ((row[`${prefix}EnvironmentId`] && !same(row[`${prefix}EnvironmentId`], endpoint.environmentId))
                        || (row[`${prefix}SubEnvironmentId`] && !same(row[`${prefix}SubEnvironmentId`], endpoint.subEnvironmentId))
                        || !same(endpoint.systemId, row.systemId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
                }
                if (row.status === 'PENDING_ACCEPTANCE' && !same(ticket.activeTransferId, row._id)) throw fail('MIGRATION_TRANSFER_PROJECTION_MISMATCH', collection, row._id);
            }
            return [await local('events', row, storageEnvironmentId, { storageEnvironmentId, recordKind: { ticketAssignments: 'ASSIGNMENT', ticketHistory: 'TICKET_HISTORY', ticketTransfers: 'TRANSFER' }[collection] })];
        }
        case 'ticketSequences':
            await lookup('systems', row.systemId);
            if (!Number.isSafeInteger(row.value) || row.value < 0) throw fail('MIGRATION_COUNTER_VALUE_INVALID', collection, row._id);
            return [route(managementDatabase, 'runtime', { ...row, recordKind: 'TICKET_SEQUENCE' })];
        case 'ticketNumberReservations': {
            const owner = await room(row.roomId);
            if (!same(owner.systemId, row.systemId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            return [route(managementDatabase, 'runtime', { ...row, recordKind: 'NUMBER_RESERVATION' })];
        }
        case 'ticketBoardCategories':
            if (!BOARD_TYPE_VALUES.includes(row.boardType)) throw fail('MIGRATION_UNSUPPORTED_BOARD_TYPE', collection, row._id);
            return [await byRoom('boardCategories', row)];
        case 'ticketBoardItemStates': {
            if (!BOARD_TYPE_VALUES.includes(row.boardType)) throw fail('MIGRATION_UNSUPPORTED_BOARD_TYPE', collection, row._id);
            const ticket = await ticketFor(row);
            const owner = await room(row.roomId);
            if (!same(owner.systemId, ticket.systemId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            if (row.categoryId) {
                const category = await lookup('ticketBoardCategories', row.categoryId);
                if (!same(category.roomId, row.roomId) || category.boardType !== row.boardType) throw fail('MIGRATION_BOARD_CATEGORY_SCOPE_MISMATCH', collection, row._id);
            }
            if (row.transferId) {
                const transfer = await lookup('ticketTransfers', row.transferId);
                if (!same(transfer.ticketId, row.ticketId)) throw fail('MIGRATION_BOARD_TRANSFER_TICKET_MISMATCH', collection, row._id);
            }
            return [await byRoom('userBoardState', row, { recordKind: 'ROOM_BOARD_ITEM' })];
        }
        case 'slaPolicies': return [await byRoom('slaPolicies', row)];
        case 'slaEvents': {
            const owner = await room(row.roomId);
            const ticket = row.ticketId ? await ticketFor(row) : null;
            if (ticket && !same(owner.systemId, ticket.systemId)) throw fail('MIGRATION_INCONSISTENT_LINEAGE', collection, row._id);
            const storageEnvironmentId = ticket ? await ticketStorage(ticket) : owner.environmentId;
            return [await local('events', row, storageEnvironmentId, { storageEnvironmentId, recordKind: 'SLA_EVENT' })];
        }
        case 'slaRuntime':
            // Retained operational evidence is not a live lease. Every target
            // environment starts its own worker lease and dedupes existing events.
            return [route(managementDatabase, 'runtime', { ...row, recordKind: 'MIGRATED_SLA_COORDINATION' })];
        default: throw fail('MIGRATION_UNSUPPORTED_COLLECTION', collection, row._id);
        }
    };
}

module.exports = { LEGACY_COLLECTIONS, LEGACY_IDENTITY_FIELDS, canonical, digest, idKey, fail, createMapper };
