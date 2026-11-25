const { EXTERNAL_TRANSFER_STATES, TRANSFER_STATUSES } = require('./transfer.constants.js');

const id = (value) => value ? String(value) : null;

const deriveExternalState = (transfer, ticket) => {
    if (transfer.status === TRANSFER_STATUSES.PENDING_ACCEPTANCE) return EXTERNAL_TRANSFER_STATES.PENDING;
    if (transfer.status === TRANSFER_STATUSES.CANCELLED) return EXTERNAL_TRANSFER_STATES.CANCELLED;
    return ticket?.status === 'CLOSED' ? EXTERNAL_TRANSFER_STATES.DONE : EXTERNAL_TRANSFER_STATES.PROCESSING;
};

const toSafeUser = (value, summaries, actor) => {
    if (actor) return { email: summaries?.get(actor.id)?.email || null, ...actor };
    const userId = id(value);
    return userId ? (summaries?.get(userId) || { id: userId, displayName: null, email: null }) : null;
};

const transferActionSummary = transfer => ({
    id: id(transfer._id), sequence: transfer.sequence, status: transfer.status,
    sourceRoomId: id(transfer.sourceRoomId), sourceRoomName: transfer.sourceRoomName || null,
    destinationRoomId: id(transfer.destinationRoomId), destinationRoomName: transfer.destinationRoomName || null,
    initiatedAt: transfer.initiatedAt, acceptedAt: transfer.acceptedAt || null, cancelledAt: transfer.cancelledAt || null,
    ...transfer.actors
});

const toTransferDto = (transfer, { ticket, capabilities, userSummaries } = {}) => ({
    ticketId: id(transfer.ticketId),
    ticketNumber: transfer.ticketNumber,
    systemId: id(transfer.systemId),
    sourceEnvironmentId: id(transfer.sourceEnvironmentId),
    sourceSubEnvironmentId: id(transfer.sourceSubEnvironmentId),
    destinationEnvironmentId: id(transfer.destinationEnvironmentId),
    destinationSubEnvironmentId: id(transfer.destinationSubEnvironmentId),
    externalState: ticket ? deriveExternalState(transfer, ticket) : undefined,
    ...transferActionSummary(transfer),
    reason: transfer.transferReason,
    initiatedBy: toSafeUser(transfer.initiatedBy, userSummaries, transfer.actors?.initiatedBy),
    acceptedBy: toSafeUser(transfer.acceptedBy, userSummaries, transfer.actors?.acceptedBy),
    cancelledBy: toSafeUser(transfer.cancelledBy, userSummaries, transfer.actors?.cancelledBy),
    cancellationReason: transfer.cancellationReason || null,
    ticketVersionBeforeInitiation: transfer.ticketVersionBeforeInitiation,
    ticketVersionAfterInitiation: transfer.ticketVersionAfterInitiation,
    ticketVersionBeforeResolution: transfer.ticketVersionBeforeResolution ?? null,
    ticketVersionAfterResolution: transfer.ticketVersionAfterResolution ?? null,
    createdAt: transfer.createdAt,
    updatedAt: transfer.updatedAt,
    capabilities
});

const toTicketSummary = (ticket) => ticket ? ({
    id: id(ticket._id),
    ticketNumber: ticket.ticketNumber,
    subject: ticket.subject,
    priority: ticket.priority,
    status: ticket.status,
    currentRoomId: id(ticket.currentRoomId),
    activeTransferId: id(ticket.activeTransferId),
    version: ticket.version,
    updatedAt: ticket.updatedAt
}) : null;

const toRoomSummary = (room) => room ? ({ id: id(room._id), key: room.key, name: room.name }) : null;

module.exports = { transferActionSummary, deriveExternalState, toRoomSummary, toTicketSummary, toTransferDto };
