const { Routing } = require('../itzi/models.js');

// Eligibility describes the saved destination, independently of ingestion readiness.
// The caller must resolve and authorize this exact room before consulting routing.
async function sourceCapability(lineage, requestedRoomId) {
    const environmentId = lineage?.environment?._id;
    const roomId = lineage?.room?._id;
    const eligible = Boolean(environmentId && roomId && String(roomId) === String(requestedRoomId)
        && await Routing.exists({ environmentId, roomId }));
    return { eligible, environmentId: environmentId ? String(environmentId) : null,
        roomId: roomId ? String(roomId) : null };
}

// Tickets and their immutable origin links live in the SAME origin database,
// including after transfer. Never infer creation source from a manual binding,
// public/revoked visibility, current room fields or a pending intake record.
function sourceStages(source = 'all', { classify = false } = {}) {
    if (source === 'all' && !classify) return [];
    return [
        // The unique ticketId index bounds this equality join to one origin per ticket.
        { $lookup: { from: 'integrationTicketLinks', localField: '_id', foreignField: 'ticketId', as: '__dashboardOrigin' } },
        { $set: { __dashboardSource: { $cond: [{ $in: ['ITZI', '$__dashboardOrigin.source'] }, 'ITZI', 'TAMAR'] } } },
        { $unset: '__dashboardOrigin' },
        ...(source === 'all' ? [] : [{ $match: { __dashboardSource: source } }])
    ];
}
module.exports = { sourceCapability, sourceStages };
