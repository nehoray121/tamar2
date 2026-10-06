const { toSlaDto } = require('../../../sla/slaCore.js');
const id = (value) => value ? String(value) : null;

const toCategorySummary = (category) => category ? ({
    id: id(category._id),
    name: category.name,
    color: category.color || null,
    isActive: Boolean(category.isActive),
    version: category.version
}) : null;

const toCategoryDto = (category) => ({
    ...toCategorySummary(category),
    roomId: id(category.roomId),
    boardType: category.boardType,
    description: category.description || null,
    archivedAt: category.archivedAt || null,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt
});

const toStateDto = (state, { category = null, capabilities } = {}) => ({
    category: toCategorySummary(category),
    isPinned: Boolean(state?.isPinned),
    pinnedAt: state?.pinnedAt || null,
    version: state?.version || 0,
    capabilities: {
        canChangeCategory: Boolean(capabilities?.canChangeCategory),
        canChangePin: Boolean(capabilities?.canChangePin)
    }
});

const toTicketSummary = (ticket, capabilities = {}, now = new Date()) => ({
    id: id(ticket._id),
    ticketNumber: ticket.ticketNumber,
    subject: ticket.subject,
    description: ticket.description || '',
    priority: ticket.priority,
    status: ticket.status,
    currentRoomId: id(ticket.currentRoomId),
    fieldValues: ticket.fieldValues || {},
    sla: toSlaDto(ticket, now),
    version: ticket.version,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    closedAt: ticket.closedAt || null,
    reopenedAt: ticket.status === 'OPEN' ? (ticket.reopenedAt || null) : null,
    capabilities: capabilities || {}
});

const toTicketBoardItem = (
    ticket,
    boardType,
    roomId,
    state,
    category,
    capabilities,
    ticketCapabilities = {},
    now = new Date()
) => ({
    itemType: 'TICKET',
    boardType,
    roomId: id(roomId),
    ticket: toTicketSummary(ticket, ticketCapabilities, now),
    transfer: null,
    boardState: toStateDto(state, { category, capabilities })
});

const toTransferBoardItem = (
    transfer,
    ticket,
    boardType,
    roomId,
    state,
    category,
    capabilities,
    externalState,
    ticketCapabilities = {},
    now = new Date()
) => ({
    itemType: 'TRANSFER',
    boardType,
    roomId: id(roomId),
    ticket: toTicketSummary(ticket, ticketCapabilities, now),
    transfer: {
        id: id(transfer._id),
        sequence: transfer.sequence,
        status: transfer.status,
        externalState,
        sourceRoomId: id(transfer.sourceRoomId),
        destinationRoomId: id(transfer.destinationRoomId),
        initiatedAt: transfer.initiatedAt,
        acceptedAt: transfer.acceptedAt || null,
        cancelledAt: transfer.cancelledAt || null,
        version: transfer.version ?? null
    },
    boardState: toStateDto(state, { category, capabilities })
});

module.exports = {
    toCategoryDto,
    toCategorySummary,
    toStateDto,
    toTicketBoardItem,
    toTransferBoardItem
};
