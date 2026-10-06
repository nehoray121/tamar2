class TicketRealtimePublisher {
    constructor({ logger, audienceResolver = null }) {
        this.logger = logger;
        this.audienceResolver = audienceResolver;
        this.io = null;
    }

    setIo(io) {
        this.io = io;
    }

    publish(eventType, ticket) {
        if (!this.io) return;

        const visibleRoomIds = [...new Set([
            ...(ticket.visibleRoomIds || []),
            ticket.originalRoomId, ticket.currentRoomId
        ].filter(Boolean).map(String))];

        const payload = {
            eventType,
            ticketId: String(ticket._id),
            ticketNumber: ticket.ticketNumber,
            systemId: String(ticket.systemId),
            environmentId: String(ticket.environmentId),
            subEnvironmentId: String(ticket.subEnvironmentId),
            currentRoomId: String(ticket.currentRoomId),
            visibleRoomIds,
            status: ticket.status,
            version: ticket.version,
            updatedAt: ticket.updatedAt
        };

        const rooms = [...new Set([
                `system:${payload.systemId}`,
                `environment:${payload.environmentId}`,
                `subEnvironment:${payload.subEnvironmentId}`,
                ...visibleRoomIds.map((roomId) => `room:${roomId}`)
            ])];

        const emit = (channels) => {
            try {
                const channel = this.io.to(channels);
                channel.emit(eventType, payload);
                channel.emit('dashboard:invalidate', {
                    ...payload,
                    reason: eventType
                });
            } catch (error) {
                this.logger?.warn('ticket.realtime_publish_failed', {
                    eventType,
                    ticketId: payload.ticketId,
                    reason: error?.code || 'publish_failed'
                });
            }
        };
        if (!this.audienceResolver) return emit(rooms);
        // A transport/lookup failure must not undo a committed database mutation.
        return Promise.resolve()
            .then(() => this.audienceResolver.resolve(ticket, rooms, {}))
            .then(emit)
            .catch((error) => {
                this.logger?.warn('ticket.realtime_scope_lookup_failed', {
                    ticketId: payload.ticketId, reason: error?.code || 'scope_lookup_failed'
                });
                // Preserve the existing direct-room/current-scope delivery on lookup failure.
                emit(rooms);
            });
    }
}

module.exports = TicketRealtimePublisher;
