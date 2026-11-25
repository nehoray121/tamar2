const { toSlaDto } = require('../../sla/slaCore.js');
const { publicExternalActor } = require('../domain/ticketClosureActor.js');
const id = (value) => value ? String(value) : null;

const toTicketDto = (ticket, capabilities, activeAssignees = [], now = new Date()) => ({
    id: id(ticket._id),
    ticketNumber: ticket.ticketNumber,
    sequenceNumber: ticket.sequenceNumber,
    systemId: id(ticket.systemId),
    environmentId: id(ticket.environmentId),
    subEnvironmentId: id(ticket.subEnvironmentId),
    originalRoomId: id(ticket.originalRoomId),
    currentRoomId: id(ticket.currentRoomId),
    activeTransferId: id(ticket.activeTransferId),
    visibleRoomIds: (ticket.visibleRoomIds || []).map(id),
    subject: ticket.subject,
    description: ticket.description,
    priority: ticket.priority,
    fieldValues: ticket.fieldValues || {},
    fieldValidationPolicy: ticket.fieldValidationPolicy || null,
    sla: toSlaDto(ticket, now),
    status: ticket.status,
    creator: ticket.creator || { id: id(ticket.createdBy), displayName: null },
    reopenedBy: ticket.reopenedBy || null,
    ...(ticket.latestTransfer ? { latestTransfer: ticket.latestTransfer } : {}),
    activeAssigneeIds: (ticket.activeAssigneeIds || []).map(id),
    activeAssignees,
    closure: ticket.status === 'CLOSED'
        ? {
            closedBy: id(ticket.closedBy),
            ...(ticket.closedByExternal ? { source: 'ITZI', actor: publicExternalActor(ticket.closedByExternal) } : {}),
            ...(ticket.closureActor ? { actor: ticket.closureActor } : {}),
            closedAt: ticket.closedAt,
            summary: ticket.closureSummary
        }
        : null,
    reopenedAt: ticket.status === 'OPEN' ? (ticket.reopenedAt || null) : null,
    version: ticket.version,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    capabilities
});

const toAssignmentDto = (assignment, summaries) => ({
    id: id(assignment._id),
    user: summaries.get(id(assignment.userId)) || {
        id: id(assignment.userId),
        displayName: null,
        email: null
    },
    roomId: id(assignment.roomId),
    assignedBy: summaries.get(id(assignment.assignedBy)) || {
        id: id(assignment.assignedBy),
        displayName: null,
        email: null
    },
    assignedAt: assignment.assignedAt,
    source: assignment.assignmentSource,
    isActive: assignment.isActive,
    endedBy: assignment.endedBy
        ? (summaries.get(id(assignment.endedBy)) || {
            id: id(assignment.endedBy),
            displayName: null,
            email: null
        })
        : null,
    endedAt: assignment.endedAt || null,
    endedReason: assignment.endedReason || null
});

const actorSummary = (actor) => {
    if (actor && typeof actor === 'object' && actor._id) {
        return {
            userId: id(actor._id),
            displayName: actor.displayName || null,
            email: actor.email || null
        };
    }
    return {
        userId: id(actor),
        displayName: null,
        email: null
    };
};

const toHistoryDto = (entry) => ({
    id: id(entry._id),
    ticketId: id(entry.ticketId),
    ticketNumber: entry.ticketNumber,
    eventType: entry.eventType,
    actor: {
        ...actorSummary(entry.actorUserId),
        ...(entry.externalActor ? publicExternalActor(entry.externalActor) : {}),
        displayName: entry.actorDisplayName || entry.actorUserId?.displayName || null,
        roleContext: entry.actorRoleContext
    },
    versionBefore: entry.versionBefore,
    versionAfter: entry.versionAfter,
    changedFields: entry.changedFields,
    changes: entry.changes || {},
    metadata: Object.fromEntries(Object.entries(entry.metadata || {}).filter(([key]) => key !== 'professionalClose')),
    createdAt: entry.createdAt
});

module.exports = { toTicketDto, toAssignmentDto, toHistoryDto };
