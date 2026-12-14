const mongoose = require('mongoose');
const TicketBoardItemState = require('../models/TicketBoardItemState.js');
const TicketBoardCategory = require('../models/TicketBoardCategory.js');
const factory = require('../../../../infrastructure/database/modelFactory.js');
const { comparator } = require('../../../../infrastructure/database/distributedAggregate.js');
require('../../models/Ticket.js');
require('../../transfers/models/TicketTransfer.js');
const BATCH_SIZE = 100;

async function roomBoardJoins(pipeline, { roomId, boardType, itemIds, session } = {}) {
    if (!roomId || !boardType || !Array.isArray(itemIds)) throw new TypeError('Authorized room board and bounded item context are required');
    if (itemIds.length > BATCH_SIZE) throw new TypeError('Board join batch exceeds its bound');
    const stateField = boardType === 'OPEN' || boardType === 'CLOSED' ? 'ticketId' : 'transferId';
    const states = itemIds.length ? await TicketBoardItemState.find({ roomId, boardType, [stateField]: { $in: itemIds } })
        .session(session || null).lean().maxTimeMS(5000).exec() : [];
    const categoryIds = [...new Set(states.map(state => state.categoryId).filter(Boolean).map(String))];
    const categories = categoryIds.length ? await TicketBoardCategory.find({ roomId, boardType, _id: { $in: categoryIds } })
        .session(session || null).lean().maxTimeMS(5000).exec() : [];
    return pipeline.map(stage => {
        const lookup = stage.$lookup;
        if (lookup?.as === '_boardStates') return { $set: { _boardStates: { $filter: {
            input: { $literal: states }, as: 'state', cond: { $eq: [`$$state.${stateField}`, lookup.let.itemId] }
        } } } };
        if (lookup?.as === '_boardCategories') return { $set: { _boardCategories: { $filter: {
            input: { $literal: categories }, as: 'category', cond: { $eq: ['$$category._id', '$_boardState.categoryId'] }
        } } } };
        return stage;
    });
}

// Cursor only identifiers from matching authoritative stores. Room-owned board
// state is joined in batches of 100 within the same snapshot; payloads are read
// only for the final page. Historical board size never becomes a literal array.
async function aggregateBoard(modelName, pipeline, context) {
    const facetIndex = pipeline.findIndex(stage => stage.$facet);
    const stateIndex = pipeline.findIndex(stage => stage.$lookup?.as === '_boardStates');
    if (facetIndex < 0 || stateIndex < 0) throw new TypeError('Canonical board pipeline required');
    const facets = pipeline[facetIndex].$facet;
    const skip = facets.items.find(stage => stage.$skip !== undefined)?.$skip || 0;
    const limit = facets.items.find(stage => stage.$limit !== undefined)?.$limit;
    if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('Bounded board page required');
    const windowSize = skip + limit;
    const sort = [...pipeline.slice(0, facetIndex)].reverse().find(stage => stage.$sort)?.$sort;
    const compare = comparator(sort);
    const rankProjection = Object.fromEntries(['_id', ...Object.keys(sort || {})].map(key => [key, 1]));
    const sourcePrefix = pipeline.slice(0, stateIndex);
    const filter = { $and: sourcePrefix.filter(stage => stage.$match).map(stage => stage.$match) };
    const outer = factory.getDatabaseContext();
    const session = await mongoose.startSession();
    let result;
    try {
        await session.withTransaction(async () => {
            result = await factory.withDatabaseContext({ ...outer, session }, async () => {
                const models = await factory.modelsForQuery(factory.definitions.get(modelName), filter, { session });
                let totalItems = 0; let ranking = [];
                // Most boards have very few pins. Rank inside each store in the
                // same snapshot and merge only its top K. Join full state and
                // categories once for the final page. Retain the bounded cursor
                // path for deep pages, transfer boards and state predicates.
                const simple = modelName === 'Ticket' && windowSize <= 1000 &&
                    !pipeline.slice(stateIndex, facetIndex).some(stage => stage.$match);
                const pins = simple ? await TicketBoardItemState.find({
                    roomId: context.roomId, boardType: context.boardType, isPinned: true
                }).select('ticketId pinnedAt').limit(BATCH_SIZE + 1)
                    .session(session).lean().maxTimeMS(5000).exec() : null;
                for (const model of models) {
                    if (pins && pins.length <= BATCH_SIZE) {
                        const pinRank = pins.length ? [
                            { $set: { _pin: { $arrayElemAt: [{ $filter: { input: { $literal: pins },
                                as: 'pin', cond: { $eq: ['$$pin.ticketId', '$_id'] } } }, 0] } } },
                            { $set: { _isPinned: { $cond: ['$_pin.ticketId', 1, 0] },
                                _pinnedAt: { $ifNull: ['$_pin.pinnedAt', new Date(0)] } } }
                        ] : [];
                        const [top] = await model.aggregate([...sourcePrefix, { $project: rankProjection },
                            { $facet: { total: facets.total, items: [...pinRank, { $sort: sort }, { $limit: windowSize }] } }
                        ]).session(session).option({ maxTimeMS: 5000 }).exec();
                        totalItems += top.total[0]?.count || 0;
                        ranking.push(...top.items.map(row => ({ ...row, model })));
                        ranking.sort(compare);
                        if (ranking.length > windowSize) ranking.length = windowSize;
                        continue;
                    }
                    const cursor = model.aggregate([...sourcePrefix, { $project: { _id: 1 } }])
                        .session(session).option({ maxTimeMS: 5000 }).cursor({ batchSize: BATCH_SIZE });
                    const consume = async ids => {
                        if (!ids.length) return;
                        const prepared = await roomBoardJoins(pipeline.slice(0, facetIndex), { ...context, itemIds: ids, session });
                        const rows = await model.aggregate([{ $match: { _id: { $in: ids } } }, ...prepared,
                            { $project: rankProjection }]).session(session).option({ maxTimeMS: 5000 }).exec();
                        totalItems += rows.length;
                        ranking.push(...rows.map(row => ({ ...row, model })));
                        ranking.sort(compare);
                        if (ranking.length > windowSize) ranking.length = windowSize;
                    };
                    let ids = [];
                    try {
                        for await (const row of cursor) {
                            ids.push(row._id);
                            if (ids.length === BATCH_SIZE) { await consume(ids); ids = []; }
                        }
                        await consume(ids);
                    } finally { await cursor.close(); }
                }
                const page = ranking.slice(skip, skip + limit);
                const positions = new Map(page.map((row, index) => [String(row._id), index]));
                const items = [];
                for (const model of models) {
                    const ids = page.filter(row => row.model === model).map(row => row._id);
                    if (!ids.length) continue;
                    const prepared = await roomBoardJoins(pipeline.slice(0, facetIndex), { ...context, itemIds: ids, session });
                    items.push(...await model.aggregate([{ $match: { _id: { $in: ids } } }, ...prepared])
                        .session(session).option({ maxTimeMS: 5000 }).exec());
                }
                items.sort((left, right) => positions.get(String(left._id)) - positions.get(String(right._id)));
                return [{ items, total: totalItems ? [{ count: totalItems }] : [] }];
            });
        }, { readConcern: { level: 'snapshot' }, maxCommitTimeMS: 5000 });
    } finally { await session.endSession(); }
    return result;
}

class TicketBoardQueryRepository {
    aggregateTickets(pipeline, context) { return aggregateBoard('Ticket', pipeline, context); }
    aggregateTransfers(pipeline, context) { return aggregateBoard('TicketTransfer', pipeline, context); }
}
module.exports = TicketBoardQueryRepository;
module.exports.roomBoardJoins = roomBoardJoins;
module.exports.aggregateBoard = aggregateBoard;
