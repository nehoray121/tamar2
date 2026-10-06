const uniqueIds = (values) => [...new Set(values.filter((id) => id != null && String(id).trim()).map(String))];
const { withTicketReferences } = require('./ticketReferenceContext.js');

// Only server-owned ticket visibility and same-system room records are used.
// This class never joins sockets, grants access or sends ticket contents.
class TicketRealtimeAudienceResolver {
    constructor({ roomRepository }) {
        this.roomRepository = roomRepository;
    }

    async resolve(ticket, baseRooms, { transfer } = {}) {
        const systemId = ticket?.systemId || transfer?.systemId;
        if (!systemId) return [...new Set(baseRooms)];
        const roomIds = uniqueIds([
            ...(ticket?.visibleRoomIds || []), ticket?.originalRoomId, ticket?.currentRoomId,
            transfer?.sourceRoomId, transfer?.destinationRoomId
        ]);
        const scopes = await withTicketReferences({ systemId }, roomIds,
            () => this.roomRepository.findRealtimeScopes(roomIds, systemId));
        const allowedIds = new Set(roomIds);
        const channels = new Set(baseRooms);
        for (const room of scopes) {
            if (String(room.systemId) !== String(systemId) || !allowedIds.has(String(room._id))) continue;
            if (room.environmentId) channels.add(`environment:${room.environmentId}`);
            if (room.subEnvironmentId) channels.add(`subEnvironment:${room.subEnvironmentId}`);
        }
        return [...channels];
    }
}

module.exports = TicketRealtimeAudienceResolver;
