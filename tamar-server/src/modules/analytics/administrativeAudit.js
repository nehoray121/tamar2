const { superAdminSystemIds } = require('../../shared/auth/policy/authority.js');
'use strict';
const mongoose = require('mongoose');
const { connectionFor } = require('../../infrastructure/database/modelFactory.js');
const oid = value => new mongoose.Types.ObjectId(String(value));

async function centralAdministrativeEvents(access, query = {}, { limit = 100, session } = {}) {
    if (!access?.isActive) return [];
    const systems = access.global ? access.systemIds : superAdminSystemIds(access);
    if (!systems.length) return [];
    const conditions = [{ systemId: { $in: systems.map(oid) } }];
    for (const field of ['systemId', 'environmentId', 'subEnvironmentId', 'roomId']) {
        if (query[field]) conditions.push({ [field]: oid(query[field]) });
    }
    if (query.dateFrom || query.dateTo) conditions.push({ createdAt: {
        ...(query.dateFrom ? { $gte: query.dateFrom } : {}), ...(query.dateTo ? { $lte: query.dateTo } : {})
    } });
    const rows = await connectionFor('management').collection('auditEvents').find({ $and: conditions }, {
        ...(session ? { session } : {}), projection: { _id: 1, eventType: 1, action: 1,
            actorUserId: 1, actorId: 1, entityType: 1, entityId: 1, entityLabel: 1, targetType: 1, targetId: 1,
            systemId: 1, environmentId: 1, subEnvironmentId: 1, roomId: 1, createdAt: 1,
            changedFields: 1, result: 1 }
    }).sort({ createdAt: -1, _id: -1 }).limit(Math.min(limit, 100)).toArray();
    return rows.map(event => ({ ...event, _auditSource: 'CENTRAL',
        actorUserId: event.actorUserId || event.actorId,
        eventType: event.eventType || event.action || 'ADMINISTRATIVE',
        ticketNumber: event.entityLabel || event.entityType || event.targetType || 'פעולה מנהלית',
        roomId: event.roomId || event.subEnvironmentId || event.environmentId || event.systemId,
        changedFields: Array.isArray(event.changedFields) ? event.changedFields : []
    }));
}

function mergeAuditEvents(ticketEvents, centralEvents, limit = 100) {
    const byIdentity = new Map();
    for (const event of [...ticketEvents, ...centralEvents]) {
        const source = event._auditSource || 'TICKET';
        const identity = `${source}:${String(event._id)}`;
        if (!byIdentity.has(identity)) byIdentity.set(identity, event);
    }
    return [...byIdentity.values()].sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt)
        || String(right._id).localeCompare(String(left._id))).slice(0, limit);
}

module.exports = { centralAdministrativeEvents, mergeAuditEvents };
