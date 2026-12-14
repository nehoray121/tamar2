const { sessionReads } = require('../../../infrastructure/database/sessionReads.js');
const Ticket = require('../models/Ticket.js');
const {lockRoomWorkload}=require('../../analytics/RoomWorkloadService.js');
const { withTicketReferences } = require('../services/ticketReferenceContext.js');
const { readCursorPage } = require('../domain/ticketPagination.js');

class TicketRepository {
    async lockWorkload(id, session, otherRoomId) {
        if (!session) return;
        const ticket=await Ticket.findById(id).select('currentRoomId systemId').session(session).lean();
        if (!ticket) return;
        const rooms = [ticket.currentRoomId, otherRoomId];
        await withTicketReferences(ticket, rooms, () => lockRoomWorkload(rooms, session), session);
    }

    async create(payload, { session } = {}) {
        const [ticket] = await Ticket.create([payload], { session });
        return ticket;
    }

    async findById(id, { session, lean = true } = {}) {
        const query = Ticket.findById(id).session(session || null);
        return (lean ? query.lean() : query).exec();
    }

    async findManyByIds(ids, { session } = {}) {
        return Ticket.find({ _id: { $in: ids } }).session(session || null).lean().exec();
    }

    async list(filter, { page, limit, sort, session, cursorMode = false, afterFilter } = {}) {
        if (cursorMode) {
            const items = await readCursorPage(filter, afterFilter, limit + 1, (match, pageSize) =>
                Ticket.find(match).sort(sort).limit(pageSize).maxTimeMS(5000).session(session || null).lean().exec());
            return { items: items.slice(0, limit), hasNextPage: items.length > limit };
        }
        const [items, totalItems] = await sessionReads([
            () => Ticket.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).maxTimeMS(5000).session(session || null).lean().exec(),
            () => Ticket.countDocuments(filter).maxTimeMS(5000).session(session || null).exec()
        ], { session });
        return { items, totalItems };
    }

    async updateOpen(id, expectedVersion, updates, { session } = {}) {
        return Ticket.findOneAndUpdate(
            { _id: id, status: 'OPEN', version: expectedVersion, activeTransferId: null },
            { $set: updates, $inc: { version: 1 } },
            { returnDocument: 'after', runValidators: true, session }
        ).lean().exec();
    }

    async close(id, expectedVersion, closure, { session } = {}) {
        await this.lockWorkload(id, session);
        return Ticket.findOneAndUpdate(
            { _id: id, status: 'OPEN', version: expectedVersion, activeTransferId: null },
            { $set: closure, $inc: { version: 1 } },
            { returnDocument: 'after', runValidators: true, session }
        ).lean().exec();
    }

    async reopen(id, expectedVersion, { session, sla } = {}) {
        await this.lockWorkload(id, session);
        return Ticket.findOneAndUpdate(
            {
                _id: id,
                status: 'CLOSED',
                version: expectedVersion,
                activeTransferId: null
            },
            {
                $set: {
                    status: 'OPEN',
                    closedBy: null,
                    closedByExternal: null,
                    closedAt: null,
                    closureSummary: null,
                    ...(sla !== undefined ? { sla } : {})
                },
                $unset: {
                    'fieldValues.treatment': 1,
                    'fieldValues.status': 1,
                    'fieldValues.closingDate': 1,
                    'fieldValues.closedAt': 1,
                    'fieldValues.closureSummary': 1
                },
                $inc: { version: 1 }
            },
            {
                returnDocument: 'after',
                runValidators: true,
                session
            }
        ).lean().exec();
    }

    async replaceAssigneesOpen(id, expectedVersion, activeAssigneeIds, { session } = {}) {
        await this.lockWorkload(id, session);
        return Ticket.findOneAndUpdate(
            { _id: id, status: 'OPEN', version: expectedVersion, activeTransferId: null },
            { $set: { activeAssigneeIds }, $inc: { version: 1 } },
            { returnDocument: 'after', runValidators: true, session }
        ).lean().exec();
    }

    async beginTransfer(id, expectedVersion, updates, { session } = {}) {
        await this.lockWorkload(id, session, updates.currentRoomId);
        return Ticket.findOneAndUpdate(
            { _id: id, status: 'OPEN', version: expectedVersion, activeTransferId: null },
            { $set: updates, $inc: { version: 1 } },
            { returnDocument: 'after', runValidators: true, session }
        ).lean().exec();
    }

    async resolveTransfer(id, expectedVersion, activeTransferId, currentRoomId, updates, { session } = {}) {
        await this.lockWorkload(id, session, updates.currentRoomId);
        return Ticket.findOneAndUpdate(
            { _id: id, status: 'OPEN', version: expectedVersion, activeTransferId, currentRoomId },
            { $set: updates, $inc: { version: 1 } },
            { returnDocument: 'after', runValidators: true, session }
        ).lean().exec();
    }
}

module.exports = TicketRepository;
