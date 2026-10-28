'use strict';
const mongoose = require('mongoose');
const Ticket = require('../tickets/models/Ticket.js');
const { SlaPolicy } = require('./slaSchemas.js');
const core = require('./slaCore.js');
const { sourceStages } = require('../analytics/dashboardSource.js');
const row = facet => facet?.[0]?.count || 0;
function metricPipeline(scopeMatch, query, now) {
    const closedPeriod = query.dateFrom || query.dateTo ? { closedAt: {
        ...(query.dateFrom ? { $gte: query.dateFrom } : {}), ...(query.dateTo ? { $lte: query.dateTo } : {})
    } } : {};
    const closed = extra => [{ $match: { $and: [{ status: 'CLOSED' }, closedPeriod, extra] } }, { $count: 'count' }];
    return [{ $match: scopeMatch }, ...sourceStages(query.source), { $facet: {
        breached: [{ $match: core.slaMatch('breached', now) }, { $count: 'count' }],
        near: [{ $match: core.slaMatch('near', now) }, { $count: 'count' }],
        within: [{ $match: core.slaMatch('within', now) }, { $count: 'count' }],
        missingOpen: [{ $match: { status: 'OPEN', 'sla.enabled': true, 'sla.dueAt': null } }, { $count: 'count' }],
        met: closed({ 'sla.enabled': true, 'sla.outcome': 'met' }),
        missed: closed({ 'sla.enabled': true, 'sla.outcome': 'breached' }),
        missingClosed: closed({ 'sla.enabled': true, 'sla.outcome': 'unmeasurable' })
    } }];
}
async function summary(scopeMatch, query, now) {
    const [result = {}] = await Ticket.aggregate(metricPipeline(scopeMatch, query, now)).option({ maxTimeMS: 10000 }).exec();
    const met = row(result.met); const missed = row(result.missed); const measured = met + missed;
    const near = row(result.near); const breached = row(result.breached); const within = row(result.within);
    const missingOpen = row(result.missingOpen); const missingClosed = row(result.missingClosed);
    const policyEnabled = query.roomId ? Boolean(await SlaPolicy.exists({
        _id: new mongoose.Types.ObjectId(String(query.roomId)), 'policy.mode': { $in: ['date', 'select'] }
    }).maxTimeMS(5000)) : false;
    return { enabled: policyEnabled || (measured + near + breached + within + missingOpen + missingClosed) > 0,
        met, missed, measured, percent: measured ? Number((met * 100 / measured).toFixed(1)) : null,
        near, breached, within, missingOpen, missingClosed, evaluatedAt: now.toISOString(),
        complianceDateBasis: 'closedAt', currentCountsIgnoreDateRange: true, resultFilterAffectsDenominator: false };
}
const SELECTIONS = ['within', 'near', 'breached', 'closed_met', 'closed_breached', 'missing', 'none', 'measured', 'missing_closed', 'attention'];
function drilldownMatch(scopeMatch, query, selection, now) {
    if (!SELECTIONS.includes(selection)) throw core.failure('Invalid SLA drilldown selection');
    const parts = [scopeMatch];
    if (selection === 'attention') parts.push(core.requiresAttentionMatch(now), core.slaMatch(query.slaStatus, now));
    else if (selection === 'measured') parts.push({ status: 'CLOSED', 'sla.enabled': true, 'sla.outcome': { $in: ['met', 'breached'] } });
    else if (selection === 'missing_closed') parts.push({ status: 'CLOSED', 'sla.enabled': true, 'sla.outcome': 'unmeasurable' });
    else parts.push(core.slaMatch(selection, now));
    if (['closed_met', 'closed_breached', 'measured', 'missing_closed'].includes(selection) && (query.dateFrom || query.dateTo)) {
        parts.push({ closedAt: { ...(query.dateFrom ? { $gte: query.dateFrom } : {}), ...(query.dateTo ? { $lte: query.dateTo } : {}) } });
    }
    if (selection === 'missing') parts.push({ status: 'OPEN' });
    return { $and: parts };
}

function attentionPipeline(scopeMatch, query, now, projection, page, limit) {
    return [ { $match: drilldownMatch(scopeMatch, query, 'attention', now) },
        ...sourceStages(query.source),
        { $set: { __slaRank: { $cond: [
            { $and: [{ $eq: ['$sla.enabled', true] }, { $eq: [{ $type: '$sla.dueAt' }, 'date'] }, { $lt: ['$sla.dueAt', now] }] }, 0,
            { $cond: [{ $and: [{ $eq: ['$sla.enabled', true] }, { $eq: [{ $type: '$sla.dueAt' }, 'date'] }, { $lte: ['$sla.dueAt', new Date(now.getTime() + core.ATTENTION_MS)] }] }, 1, 2] }
        ] } } },
        { $sort: { __slaRank: 1, 'sla.dueAt': 1, priority: 1, createdAt: 1, _id: 1 } },
        { $facet: { items: [{ $skip: (page - 1) * limit }, { $limit: limit }, { $project: projection }], count: [{ $count: 'count' }] } } ];
}
module.exports = { metricPipeline, summary, SELECTIONS, drilldownMatch, attentionPipeline };

