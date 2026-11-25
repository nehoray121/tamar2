const mongoose = require('mongoose');
const Environment = require('../../organization/models/Environment.js');
const { modelForEnvironment } = require('../../../infrastructure/database/modelFactory.js');
const { TICKET_HISTORY_EVENTS: events } = require('../domain/constants.js');

const WINDOW_MS = 168 * 60 * 60 * 1000;

// History preserves closes after a reopen. For an action still represented on
// the ticket, prefer its actual timestamp/actor to the audit insertion time.
function historyPipeline(ids, window) {
    const creation = { $eq: ['$eventType', events.CREATED] };
    const currentClosure = { $and: [
        { $eq: ['$ticket.status', 'CLOSED'] }, { $eq: ['$ticket.version', '$versionAfter'] }
    ] };
    return [
        { $match: { recordKind: 'TICKET_HISTORY', actorUserId: { $in: ids }, externalActor: null,
            actorRoleContext: { $nin: ['EXTERNAL_REQUESTER', 'EXTERNAL_PROFESSIONAL'] },
            eventType: { $in: [events.CREATED, events.CLOSED] }, createdAt: window } },
        { $lookup: { from: 'tickets', localField: 'ticketId', foreignField: '_id', as: 'ticket' } },
        { $unwind: '$ticket' },
        { $project: {
            actorUserId: 1,
            actor: { $cond: [creation, { $ifNull: ['$ticket.createdBy', '$actorUserId'] },
                { $cond: [currentClosure, { $ifNull: ['$ticket.closedBy', '$actorUserId'] }, '$actorUserId'] }] },
            external: { $cond: [currentClosure, '$ticket.closedByExternal', null] },
            occurredAt: { $cond: [creation, { $ifNull: ['$ticket.createdAt', '$createdAt'] },
                { $cond: [currentClosure, { $ifNull: ['$ticket.closedAt', '$createdAt'] }, '$createdAt'] }] }
        } },
        { $match: { external: null, occurredAt: window,
            $expr: { $eq: [{ $convert: { input: '$actor', to: 'string', onError: null } }, { $toString: '$actorUserId' }] } } },
        { $group: { _id: '$actorUserId' } }
    ];
}

// Input is exclusively the server-authorized target-room workload pool.
// Activity is global to each account, including tickets in other origin
// stores. Only matching candidate IDs leave these indexed physical reads.
async function recentAssignmentActivity(candidateIds, { now = new Date(), session } = {}) {
    const pending = new Set(candidateIds.map(String));
    const active = new Set();
    if (!pending.size) return active;
    const window = { $gte: new Date(now.getTime() - WINDOW_MS), $lte: now };
    const environments = await Environment.find({ provisioningState: 'READY' }).select('_id').session(session || null).lean();
    // Migrated records can have the same identifier stored as a hex string.
    const remainingIds = () => [...pending].flatMap(id => [new mongoose.Types.ObjectId(id), id]);
    function collect(ids) {
        for (const id of ids) if (pending.delete(String(id))) active.add(String(id));
    }
    for (const environment of environments) {
        const model = await modelForEnvironment('Ticket', environment._id, { session });
        const tickets = model.collection;
        collect(await tickets.distinct('createdBy', { createdBy: { $in: remainingIds() }, createdAt: window }, { session }));
        if (!pending.size) break;
        collect(await tickets.distinct('closedBy', { closedBy: { $in: remainingIds() }, closedAt: window,
            status: 'CLOSED', closedByExternal: null }, { session }));
        if (!pending.size) break;
        const history = await model.db.collection('events').aggregate(historyPipeline(remainingIds(), window), { session }).toArray();
        collect(history.map(row => row._id));
        if (!pending.size) break;
    }
    return active;
}

module.exports = { recentAssignmentActivity };
