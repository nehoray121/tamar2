const { sessionReads } = require('../../../infrastructure/database/sessionReads.js');
const mongoose = require('mongoose');
const TicketHistory = require('../models/TicketHistory.js');
const { TICKET_HISTORY_EVENTS } = require('../domain/constants.js');
const { ticketError } = require('../domain/errors.js');
const { attachActorSummaries } = require('../../analytics/centralUserSummaries.js');
const { actorNames, actionActor, snapshotName, linkedExternalNames, externalReferenceKey } = require('../services/actionActors.js');
const { publicExternalActor } = require('../domain/ticketClosureActor.js');
const { withTicketReferences } = require('../services/ticketReferenceContext.js');
const Room = require('../../organization/models/Room.js');
const events = TICKET_HISTORY_EVENTS;

class TicketHistoryRepository {
    async withTicketActors(tickets) {
        if (!tickets.length) return [];
        const ids = tickets.map(ticket => new mongoose.Types.ObjectId(String(ticket._id)));
        const rows = await TicketHistory.aggregate([
            { $match: { ticketId: { $in: ids }, eventType: { $in: [events.CREATED, events.CLOSED, events.REOPENED] } } },
            { $sort: { versionAfter: -1, _id: -1 } },
            { $group: { _id: { ticket: '$ticketId', type: '$eventType' }, createdAt: { $first: '$createdAt' },
                actorUserId: { $first: '$actorUserId' }, actorDisplayName: { $first: '$actorDisplayName' },
                externalActor: { $first: '$externalActor' }, versionAfter: { $first: '$versionAfter' } } }
        ]).option({ maxTimeMS: 5000 }).exec();
        const names = await actorNames([...tickets.flatMap(t => [t.createdBy, t.closedBy]), ...rows.map(r => r.actorUserId)]);
        const projected = this.projectTicketActors(tickets, rows, names);
        const legacy = projected.filter(t => t.closureActor.kind && !t.closureActor.displayName);
        if (legacy.length) {
            const historical = new Map(rows.filter(r => r._id.type === events.CLOSED).map(r => [String(r._id.ticket), r.externalActor]));
            const references = legacy.map(ticket => ({ ticket, externalActor: ticket.closedByExternal || historical.get(String(ticket._id)) }));
            const external = await linkedExternalNames(references);
            for (const { ticket, externalActor } of references) {
                ticket.closureActor.displayName = external.get(externalReferenceKey(ticket._id, externalActor)) || null;
            }
        }
        return projected;
    }

    projectTicketActors(tickets, rows, names) {
        const byAction = new Map(rows.map(row => [row._id.ticket + ':' + row._id.type, row]));
        return tickets.map(ticket => {
            const lookup = type => byAction.get(ticket._id + ':' + type);
            const creation = lookup(events.CREATED);
            const closure = lookup(events.CLOSED);
            // A closed ticket is read-only. A previous cycle's close is never
            // evidence for this closure if its version differs.
            const closed = closure?.versionAfter === ticket.version ? closure : null;
            const reopened = lookup(events.REOPENED);
            const openAgain = ticket.status === 'OPEN' && reopened && reopened.versionAfter <= ticket.version;
            const external = ticket.closedByExternal || (!ticket.closedBy && closed?.externalActor);
            const closer = external ? { ...publicExternalActor(external),
                displayName: externalReferenceKey(ticket._id, closed?.externalActor) === externalReferenceKey(ticket._id, external) ? closed.actorDisplayName : null }
                : actionActor(ticket.closedBy, closed, names);
            return { ...ticket, creator: actionActor(ticket.createdBy, creation, names), closureActor: closer,
                reopenedAt: openAgain ? reopened.createdAt : null,
                reopenedBy: openAgain ? actionActor(null, reopened, names) : null };
        });
    }

    async withTransferActors(transfers) {
        if (!transfers.length) return [];
        const rows = await TicketHistory.find({ ticketId: { $in: transfers.map(t => t.ticketId) },
            'metadata.transferId': { $in: transfers.map(t => String(t._id)) },
            eventType: { $in: [events.TRANSFER_INITIATED, events.TRANSFER_ACCEPTED, events.TRANSFER_CANCELLED] }
        }).select('ticketId metadata.transferId eventType actorUserId actorDisplayName').lean().exec();
        const byAction = new Map(rows.map(row => [[row.ticketId, row.metadata.transferId, row.eventType].join(':'), row]));
        const names = await actorNames([...transfers.flatMap(t => [t.initiatedBy, t.acceptedBy, t.cancelledBy]), ...rows.map(r => r.actorUserId)]);
        const rooms = new Map();
        const roomsBySystem = new Map();
        for (const transfer of transfers) {
            const system = String(transfer.systemId);
            if (!roomsBySystem.has(system)) roomsBySystem.set(system, new Set());
            for (const room of [transfer.sourceRoomId, transfer.destinationRoomId]) roomsBySystem.get(system).add(String(room));
        }
        for (const [systemId, ids] of roomsBySystem) {
            const references = await withTicketReferences({ systemId }, [...ids], () =>
                Room.find({ _id: { $in: [...ids] } }).select('_id name').lean().exec());
            for (const room of references) rooms.set(String(room._id), room.name);
        }
        return transfers.map(t => {
            const actor = (field, type) => actionActor(t[field], byAction.get([t.ticketId, t._id, type].join(':')), names);
            return { ...t, actors: { initiatedBy: actor('initiatedBy', events.TRANSFER_INITIATED),
                acceptedBy: t.status === 'ACCEPTED' ? actor('acceptedBy', events.TRANSFER_ACCEPTED) : null,
                cancelledBy: t.status === 'CANCELLED' ? actor('cancelledBy', events.TRANSFER_CANCELLED) : null },
                sourceRoomName: rooms.get(String(t.sourceRoomId)) || null, destinationRoomName: rooms.get(String(t.destinationRoomId)) || null };
        });
    }

    async findFieldsBeforeTransfer(transfer, { session }) {
        const entry = await TicketHistory.findOne({
            ticketId: transfer.ticketId, eventType: events.TRANSFER_INITIATED,
            'metadata.transferId': String(transfer._id),
            versionAfter: transfer.ticketVersionAfterInitiation
        }).select('changes.fieldValues.before').session(session).lean().exec();
        return entry?.changes?.fieldValues?.before;
    }

    async append(payload, { session } = {}) {
        try {
            const actorDisplayName = payload.actorUserId ? await snapshotName(payload.actorUserId, session) : payload.actorDisplayName;
            const [entry] = await TicketHistory.create([{ ...payload, actorDisplayName }], { session });
            return entry;
        } catch (error) {
            if (error?.hasErrorLabel?.('TransientTransactionError')) {
                throw error;
            }
            throw ticketError(
                500,
                'TICKET_HISTORY_WRITE_FAILED',
                'Unable to append ticket history'
            );
        }
    }

    async list(
        ticketId,
        { page, limit, sortDirection = 'asc', session } = {}
    ) {
        const filter = { ticketId };
        const direction = sortDirection === 'desc' ? -1 : 1;
        const [items, totalItems] = await sessionReads([
            () => TicketHistory.find(filter)
                .sort({ createdAt: direction, _id: direction })
                .skip((page - 1) * limit)
                .limit(limit)
                .session(session || null)
                .lean()
                .exec(),
            () => TicketHistory.countDocuments(filter)
                .session(session || null)
                .exec()
        ], { session });

        const external = await linkedExternalNames(items, session);
        for (const entry of items) {
            if (entry.externalActor && !entry.actorDisplayName) {
                entry.actorDisplayName = external.get(externalReferenceKey(entry.ticketId, entry.externalActor)) || null;
            }
        }
        return { items: await attachActorSummaries(items, { session }), totalItems };
    }
}

module.exports = TicketHistoryRepository;
