// Explicit offline administration only. No application service imports this file.
const { createHmac } = require('node:crypto');
const { identityKey } = require('../../../shared/contracts/identity.js');
const oldFields = ['personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState'];
const has = (row, key) => Object.prototype.hasOwnProperty.call(row, key);
const sameBinding = (a, b) => a?.provider === b?.provider && a?.subject === b?.subject;

function buildRelatedCleanup({ users, requests, revocations, userPlan, requestSource = [], normalizePersonalNumber, legacyHmacKey }) {
    const diagnostics = [], operations = [], pendingKeys = new Map();
    const canonicalUsers = users.map(user => {
        const change = userPlan.operations.find(item => String(item.filter._id) === String(user._id));
        return { ...user, ...change?.update.$set };
    });
    const sources = new Map();
    for (const [index, source] of requestSource.entries()) {
        if (!source || typeof source.requestId !== 'string' || sources.has(source.requestId)
            || !requests.some(row => String(row._id) === source.requestId)) {
            diagnostics.push({ code: 'REQUEST_SOURCE_INVALID', sourceRows: [index + 1] });
        } else sources.set(source.requestId, source);
    }
    for (const row of requests) {
        const snapshot = row.requesterIdentitySnapshot || {};
        const next = { ...snapshot };
        for (const key of oldFields) delete next[key];
        const pending = row.status === 'PENDING';
        let user = row.requesterUserId && canonicalUsers.find(user => String(user._id) === String(row.requesterUserId));
        if (!row.requesterDeletedAt && (!snapshot.provider || !snapshot.subject)) {
            diagnostics.push({ code: 'REQUEST_BINDING_MISSING', requestIds: [String(row._id)] });
            continue;
        }
        if (pending && row.requesterUserId && (!user || !sameBinding(user.externalIdentity, snapshot))) {
            diagnostics.push({ code: 'REQUEST_USER_BINDING_CONFLICT', requestIds: [String(row._id)] });
            continue;
        }
        if (pending && !row.requesterUserId) {
            const source = sources.get(String(row._id));
            user = canonicalUsers.find(user => sameBinding(user.externalIdentity, snapshot));
            const number = next.personalNumber ?? source?.personalNumber ?? user?.personalNumber;
            let valid = typeof number === 'string';
            try { valid &&= normalizePersonalNumber(number) === number; } catch { valid = false; }
            if (source && (!sameBinding(source.externalIdentity, snapshot) || source.personalNumber !== number)) valid = false;
            if (has(snapshot, 'personalNumberLookupHash')) {
                valid &&= Boolean(legacyHmacKey) && createHmac('sha256', legacyHmacKey).update(number || '').digest('hex') === snapshot.personalNumberLookupHash;
            }
            if (!valid || (user && user.personalNumber !== number)) {
                diagnostics.push({ code: 'REQUEST_TRUSTED_NUMBER_REQUIRED', requestIds: [String(row._id)] });
                continue;
            }
            const otherOwner = canonicalUsers.find(user => user.personalNumber === number && !sameBinding(user.externalIdentity, snapshot));
            if (otherOwner?.externalIdentity?.provider) {
                diagnostics.push({ code: 'REQUEST_NUMBER_BINDING_CONFLICT', requestIds: [String(row._id)] });
                continue;
            }
            next.personalNumber = number;
        } else delete next.personalNumber;
        const requesterKey = row.requesterDeletedAt ? `deleted:${row.requesterUserId}` : identityKey(snapshot);
        if (pending) {
            const key = JSON.stringify([requesterKey, row.requestedRole, row.requestedScopeType, String(row.requestedScopeId)]);
            if (pendingKeys.has(key)) diagnostics.push({ code: 'DUPLICATE_CANONICAL_REQUEST', requestIds: [pendingKeys.get(key), String(row._id)] });
            pendingKeys.set(key, String(row._id));
        }
        if (requesterKey !== row.requesterKey || JSON.stringify(next) !== JSON.stringify(snapshot)) {
            operations.push({ collection: 'accessRequests', filter: { _id: row._id, requesterKey: row.requesterKey, status: row.status, requesterIdentitySnapshot: snapshot },
                update: { $set: { requesterKey, requesterIdentitySnapshot: next } } });
        }
    }
    for (const row of revocations) {
        // No deployed hash-era credentials exist. Keep all provider+subject cutoffs.
        if (/^[a-f0-9]{64}$/.test(row._id)) operations.push({ collection: 'deletedUserIdentities', filter: { _id: row._id, revokedBefore: row.revokedBefore }, remove: true });
        else if (!/^external:[a-f0-9]{64}$/.test(row._id)) diagnostics.push({ code: 'UNKNOWN_REVOCATION_KEY' });
    }
    return { operations, diagnostics, counts: {
        requestsChecked: requests.length,
        requestCleanupPlanned: operations.filter(item => item.collection === 'accessRequests').length,
        obsoleteRevocationsPlanned: operations.filter(item => item.remove).length
    } };
}

module.exports = { buildRelatedCleanup };
