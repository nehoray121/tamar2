const AppError = require('../../shared/errors/AppError.js');

// One definition for both aggregation and drilldown. Overdue is age, not SLA.
function dashboardMetricExpressions(now) {
    const open = { $and: [{ $eq: ['$status', 'OPEN'] }, { $eq: [{ $ifNull: ['$activeTransferId', null] }, null] }] };
    const closed = { $eq: ['$status', 'CLOSED'] };
    const israelDay = date => ({ $dateToString: { date, format: '%Y-%m-%d', timezone: 'Asia/Jerusalem' } });
    const unassigned = { $eq: [{ $size: { $ifNull: ['$activeAssigneeIds', []] } }, 0] };
    return {
        total: { $literal: true }, open, closed,
        appInquiries: { $eq: ['$__dashboardSource', 'ITZI'] },
        overdue: { $and: [open, { $lte: ['$createdAt', new Date(now.getTime() - 48 * 3600000)] }] },
        urgent: { $and: [open, { $in: ['$priority', ['HIGH', 'CRITICAL', 'MEDIUM']] }] },
        unassigned: { $and: [open, unassigned] },
        assignedOpen: { $and: [open, { $not: [unassigned] }] },
        recentlyHandled: { $and: [closed, { $gte: ['$closedAt', new Date(now.getTime() - 7 * 24 * 3600000)] }] },
        openedToday: { $eq: [israelDay('$createdAt'), israelDay(now)] },
        averageTime: { $and: [closed, { $ne: [{ $ifNull: ['$closedAt', null] }, null] }] }
    };
}
function metricExpression(id, now) {
    const aliases = { closureRate: 'closed', unassignedRate: 'unassigned', overdueRate: 'overdue', urgentRate: 'urgent' };
    const expressions = dashboardMetricExpressions(now);
    const key = Object.hasOwn(aliases, id) ? aliases[id] : id;
    const expression = Object.hasOwn(expressions, key) ? expressions[key] : null;
    if (!expression) throw new AppError({ statusCode: 400, code: 'INVALID_DASHBOARD_METRIC', message: 'Unknown dashboard metric' });
    return expression;
}
function metricsGroup(now) {
    const expressions = dashboardMetricExpressions(now);
    return {
        _id: null,
        ...Object.fromEntries(Object.entries(expressions).filter(([id]) => id !== 'averageTime').map(([id, expression]) => [id === 'urgent' ? 'urgentOpen' : id, { $sum: { $cond: [expression, 1, 0] } }])),
        averageHandlingMs: { $avg: { $cond: [expressions.averageTime, { $subtract: ['$closedAt', '$createdAt'] }, null] } }
    };
}
module.exports = { dashboardMetricExpressions, metricExpression, metricsGroup };
