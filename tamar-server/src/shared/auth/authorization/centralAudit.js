const mongoose = require('mongoose');
const { connectionFor } = require('../../../infrastructure/database/modelFactory.js');

const ACTIONS = Object.freeze(['USER_CREATED', 'USER_DELETED', 'MEMBERSHIP_GRANTED',
    'MEMBERSHIP_REVOKED', 'ACCESS_REQUEST_APPROVED']);
const TARGETS = Object.freeze(['USER', 'MEMBERSHIP', 'ACCESS_REQUEST']);
const objectId = (value, field) => {
    if (typeof value === 'number' || !mongoose.isValidObjectId(value)) throw new Error(`Invalid central audit ${field}`);
    return new mongoose.Types.ObjectId(String(value));
};

// Explicit projection prevents profile fields, identity strings, tokens or whole
// business records from becoming a second hidden account/history authority.
function centralAuditRecord(input, now = new Date()) {
    if (!ACTIONS.includes(input.action) || !TARGETS.includes(input.targetType)) {
        throw new Error('Unsupported central administrative audit action');
    }
    const row = {
        action: input.action, eventType: input.action,
        actorUserId: objectId(input.actorUserId, 'actorUserId'),
        entityType: input.targetType, entityId: objectId(input.targetId, 'targetId'),
        systemId: objectId(input.systemId, 'systemId'), createdAt: now
    };
    for (const field of ['environmentId', 'subEnvironmentId', 'roomId']) {
        if (input[field] !== undefined && input[field] !== null) row[field] = objectId(input[field], field);
    }
    return row;
}

async function appendCentralAudit(input, { session } = {}) {
    if (!session) throw new Error('Administrative audit mutations require the business transaction session');
    const row = centralAuditRecord(input);
    await connectionFor('management').collection('auditEvents').insertOne(row, { session });
    return row;
}

module.exports = { ACTIONS, centralAuditRecord, appendCentralAudit };
