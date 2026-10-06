const { sessionReads } = require('../../../services/authorization/sessionReads.js');
const mongoose = require('mongoose');
const TicketHistory = require('../models/TicketHistory.js');
const { TICKET_HISTORY_EVENTS } = require('../domain/constants.js');
const { ticketError } = require('../domain/errors.js');
const { attachActorSummaries } = require('../../../services/analytics/centralUserSummaries.js');

class TicketHistoryRepository {
    async latestReopenByTicketIds(ticketIds, { session } = {}) {
        const ids = [...new Set(ticketIds.map(String))];
        if (!ids.length) return new Map();
        // Aggregations do not cast identifiers automatically. IDs come from authorized rows.
        const rows = await TicketHistory.aggregate([
            { $match: { ticketId: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) },
                eventType: TICKET_HISTORY_EVENTS.REOPENED } },
            { $sort: { ticketId: 1, versionAfter: -1, _id: -1 } },
            { $group: { _id: '$ticketId', reopenedAt: { $first: '$createdAt' },
                versionAfter: { $first: '$versionAfter' } } }
        ]).option({ maxTimeMS: 5000 }).session(session || null).exec();
        return new Map(rows.map((row) => [String(row._id), row]));
    }

    async append(payload, { session } = {}) {
        try {
            const [entry] = await TicketHistory.create([payload], { session });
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

        return { items: await attachActorSummaries(items, { session }), totalItems };
    }
}

module.exports = TicketHistoryRepository;
