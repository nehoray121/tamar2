const { hasSystemAuthority, superAdminSystemIds } = require('../../shared/auth/policy/authority.js');
const mongoose = require('mongoose');
const slaCore = require('../sla/slaCore.js');
const slaAnalytics = require('../sla/slaAnalytics.js');
const AppError = require('../../shared/errors/AppError.js');
const Ticket = require('../tickets/models/Ticket.js');
const TicketHistory = require('../tickets/models/TicketHistory.js');
const TicketTransfer = require('../tickets/transfers/models/TicketTransfer.js');
const User = require('../users/models/User.js');
const OrganizationMembership = require('../memberships/models/OrganizationMembership.js');
const System = require('../organization/models/System.js');
const Environment = require('../organization/models/Environment.js');
const SubEnvironment = require('../organization/models/SubEnvironment.js');
const Room = require('../organization/models/Room.js');
const { ROLES } = require('../../shared/auth/policy/constants.js');
const { attachActorSummaries, attachWorkloadSummaries } = require('./centralUserSummaries.js');
const { centralAdministrativeEvents, mergeAuditEvents } = require('./administrativeAudit.js');
const { loadExportSchema, projectExportValues } = require('./dashboardExportDetails.js');
const { metricExpression, metricsGroup } = require('./dashboardMetrics.js');
const { sourceCapability, sourceStages } = require('./dashboardSource.js');
const { normalizeExternalClosureActor, EXTERNAL_REQUESTER_ROLE, EXTERNAL_PROFESSIONAL_ROLE, publicExternalActor } = require('../tickets/domain/ticketClosureActor.js');

const OVERDUE_HOURS = 48;
const RECENTLY_HANDLED_DAYS = 7;
const oid = (value) => new mongoose.Types.ObjectId(String(value));
const sameId = (left, right) => String(left ?? '') === String(right ?? '');
const periodDate = (query) => ({ $type: 'date', ...(query.dateFrom ? { $gte: query.dateFrom } : {}), ...(query.dateTo ? { $lte: query.dateTo } : {}) });
const formatAuditActor = (event = {}) => {
    const availableText = (value) => {
        if (typeof value !== 'string') return null;
        const text = value.trim();
        return text && !['undefined', 'null', '[object Object]'].includes(text) ? text : null;
    };
    const actor = event?.actorUserId;
    const name = availableText(event?.actorDisplayName) || availableText(actor?.displayName);
    if (name) return name;
    if (event?.ticketId) return 'פרטי המבצע לא נשמרו';
    const id = actor?._id ?? actor;
    if (id instanceof mongoose.Types.ObjectId) return String(id);
    const identifier = availableText(id);
    if (identifier) return identifier;
    if (event?.eventType === 'TICKET_CLOSED' && [EXTERNAL_REQUESTER_ROLE, EXTERNAL_PROFESSIONAL_ROLE].includes(event.actorRoleContext)) {
        try {
            normalizeExternalClosureActor(event.externalActor);
            return publicExternalActor(event.externalActor).displayName;
        } catch {
            // Malformed historical metadata must not invent an external identity
            // or prevent the rest of the authorized audit page from rendering.
        }
    }
    return (event?.eventType || event?.action) === 'LOCAL_INSTALLATION_BOOTSTRAPPED' ? 'מערכת' : 'לא זמין';
};
const priorityLabels = Object.freeze({ CRITICAL: 'קריטית', HIGH: 'גבוהה', MEDIUM: 'בינונית', LOW: 'נמוכה' });
const priorityColors = Object.freeze({ CRITICAL: '#EF4444', HIGH: '#F97316', MEDIUM: '#3B82F6', LOW: '#10B981' });
const uiPriorityLabels = Object.freeze({ CRITICAL: 'גבוהה-1', HIGH: 'גבוהה-1', MEDIUM: 'בינונית-2', LOW: 'נמוכה-3' });
const uiPriorityClasses = Object.freeze({ CRITICAL: 'bg-red-50 text-red-600', HIGH: 'bg-orange-50 text-orange-600', MEDIUM: 'bg-blue-50 text-blue-600', LOW: 'bg-emerald-50 text-emerald-600' });

const periodExpression = (grouping) => {
    if (grouping === 'daily') return { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Jerusalem' } };
    if (grouping === 'weekly') return { $concat: [{ $toString: { $isoWeekYear: '$createdAt' } }, '-W', { $toString: { $isoWeek: '$createdAt' } }] };
    return { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'Asia/Jerusalem' } };
};
const closedPeriodExpression = (grouping) => {
    const base = periodExpression(grouping);
    return JSON.parse(JSON.stringify(base).replaceAll('$createdAt', '$closedAt'));
};
const dateLabel = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};
const paginationDefaults = Object.freeze({ page: 1, limit: 25, totalItems: 0, totalPages: 0, hasNext: false, hasPrevious: false });

// tamar-dashboard-dynamic-category-aggregation:v1
const dashboardCategoryPipeline = (groupField, summaryShape) => {
    // tamar-dashboard-empty-category-pipeline-runtime-fix:v1
    if (!groupField) return [{ $match: { $expr: { $eq: [1, 0] } } }];
    const valueExpression = groupField === 'priority' ? '$priority' : `$fieldValues.${groupField}`;
    return [
        { $set: { __dashboardGroupValue: valueExpression } },
        { $set: {
            __dashboardGroupValues: {
                $cond: [
                    { $isArray: '$__dashboardGroupValue' },
                    '$__dashboardGroupValue',
                    ['$__dashboardGroupValue']
                ]
            }
        } },
        { $unwind: { path: '$__dashboardGroupValues', preserveNullAndEmptyArrays: true } },
        { $set: {
            __dashboardGroupLabel: {
                $let: {
                    vars: {
                        normalized: {
                            $trim: {
                                input: {
                                    $convert: {
                                        input: '$__dashboardGroupValues',
                                        to: 'string',
                                        onError: '',
                                        onNull: ''
                                    }
                                }
                            }
                        }
                    },
                    in: { $cond: [{ $eq: ['$$normalized', ''] }, 'ללא ערך', '$$normalized'] }
                }
            }
        } },
        { $group: { _id: '$__dashboardGroupLabel', total: { $sum: 1 }, items: { $push: summaryShape } } },
        { $sort: { total: -1, _id: 1 } }
    ];
};

// A $facet result is a single BSON document. Keep IDs in the groups and
// reuse the recent rows before fetching any remaining authorized details.
const DASHBOARD_BATCH = 2000;
// Keep at most two independent reads in flight per dashboard. Wait for both
// before scheduling more so a failed request cannot leave a queue of reads.
async function readDashboardBatches(items, read) {
    for (let i = 0; i < items.length; i += DASHBOARD_BATCH * 2) {
        const first = read(items.slice(i, i + DASHBOARD_BATCH));
        const next = i + DASHBOARD_BATCH;
        const second = next < items.length ? read(items.slice(next, next + DASHBOARD_BATCH)) : undefined;
        await Promise.all([first, second]);
    }
}

async function loadDashboardItems(facet, match, projection) {
    const rows = new Map(facet.inquiries.map(row => [String(row._id), row]));
    const missing = facet.trend.flatMap(group => group.items).filter(id => !rows.has(String(id)));
    await readDashboardBatches(missing, async ids => {
        const batch = await Ticket.find({ $and: [match, { _id: { $in: ids } }] })
            .select(projection).lean().exec();
        for (const row of batch) rows.set(String(row._id), row);
    });
    for (const group of [...facet.trend, ...facet.categoryTrend]) {
        group.items = group.items.map(id => rows.get(String(id))).filter(Boolean);
    }
}

class AnalyticsService {
    constructor({ organization, scopeResolver, userManagementService, historyRepository }) {
        Object.assign(this, { organization, scopeResolver, userManagementService, historyRepository });
    }

    async resolveMatch(userId, query, { includePending = false } = {}) {
        const access = await this.scopeResolver.resolveEffectiveAccess(userId);
        if (!access.isActive) throw new AppError({ statusCode: 403, code: 'ANALYTICS_FORBIDDEN', message: 'Analytics require an active organizational membership' });
        let lineage = null;
        if (query.roomId) lineage = await this.organization.integrityService.resolveRoom(query.roomId, {
            systemId: query.systemId, environmentId: query.environmentId, subEnvironmentId: query.subEnvironmentId, requireOperational: true
        });
        else if (query.subEnvironmentId) lineage = await this.organization.integrityService.resolveSubEnvironment(query.subEnvironmentId, {
            systemId: query.systemId, environmentId: query.environmentId, requireOperational: true
        });
        else if (query.environmentId) lineage = await this.organization.integrityService.resolveEnvironment(query.environmentId, {
            systemId: query.systemId, requireOperational: true
        });
        else if (query.systemId) lineage = await this.organization.integrityService.resolveSystem(query.systemId, { requireOperational: true });

        const requestedSystemId = lineage?.system?._id || query.systemId;
        if (requestedSystemId && !access.systemIds.some((id) => sameId(id, requestedSystemId))) {
            throw new AppError({ statusCode: 403, code: 'ANALYTICS_SCOPE_FORBIDDEN', message: 'Requested analytics scope is outside the authenticated authority' });
        }
        if (query.roomId && !access.global && !access.roomIds.some((id) => sameId(id, query.roomId))) {
            throw new AppError({ statusCode: 403, code: 'ANALYTICS_SCOPE_FORBIDDEN', message: 'Requested room is outside the authenticated authority' });
        }
        if (query.subEnvironmentId && !access.global && !access.subEnvironmentIds.some((id) => sameId(id, query.subEnvironmentId))) {
            throw new AppError({ statusCode: 403, code: 'ANALYTICS_SCOPE_FORBIDDEN', message: 'Requested sub-environment is outside the authenticated authority' });
        }
        if (query.environmentId && !access.global && !access.environmentIds.some((id) => sameId(id, query.environmentId))) {
            throw new AppError({ statusCode: 403, code: 'ANALYTICS_SCOPE_FORBIDDEN', message: 'Requested environment is outside the authenticated authority' });
        }

        const superSystems = (access.global ? access.systemIds : superAdminSystemIds(access)).map(oid);
        const roomIds = access.roomIds.map(oid);
        const visibility = [];
        if (superSystems.length) visibility.push({ systemId: { $in: superSystems } });
        if (roomIds.length) visibility.push({ currentRoomId: { $in: roomIds } });
        const conditions = [{ $or: visibility.length ? visibility : [{ _id: null }] }];
        for (const field of ['systemId', 'environmentId', 'subEnvironmentId']) if (query[field]) conditions.push({ [field]: oid(query[field]) });
        // Incoming work belongs to this room's transfer queue until explicit receipt.
        if (query.roomId) conditions.push({ currentRoomId: oid(query.roomId), ...(includePending ? {} : { activeTransferId: null }) });
        if (query.assigneeId) conditions.push({ activeAssigneeIds: oid(query.assigneeId) });
        if (query.dateFrom || query.dateTo) conditions.push({ createdAt: {
            ...(query.dateFrom ? { $gte: query.dateFrom } : {}), ...(query.dateTo ? { $lte: query.dateTo } : {})
        } });
        const capability = await sourceCapability(lineage, query.roomId);
        return { access, match: { $and: conditions }, lineage, sourceCapability: capability,
            source: capability.eligible ? (query.source || 'all') : 'all' };
    }

    async aggregate(userId, query = {}, { administrativeSystemIds, summaryOnly = false } = {}) {
        const now = new Date();
        const resolved = await this.resolveMatch(userId, summaryOnly ? { ...query, dateFrom: undefined, dateTo: undefined } : query,
            { includePending: summaryOnly });
        query = { ...query, source: resolved.source };
        const { access } = resolved;
        const baseMatch = administrativeSystemIds
            ? { $and: [resolved.match, { systemId: { $in: administrativeSystemIds.map(oid) } }] }
            : resolved.match;
        const match = query.slaStatus ? { $and: [baseMatch, slaCore.slaMatch(query.slaStatus, now)] } : baseMatch;
        const grouping = query.grouping || 'monthly';
        const summaryProjection = {
            _id: 1, ticketNumber: 1, subject: 1, description: 1, priority: 1, status: 1,
            currentRoomId: 1, originalRoomId: 1, createdBy: 1, closedBy: 1, closedByExternal: 1, version: 1, activeAssigneeIds: 1, createdAt: 1, updatedAt: 1, closedAt: 1, sla: 1,
            ...(query.includeExportDetails ? { fieldValues: 1 } : {})
        };
        const categoryTrendPipeline = dashboardCategoryPipeline(query.groupField, '$_id');
        const openedInPeriod = summaryOnly ? [{ $match: { createdAt: periodDate(query) } }] : [];
        const closedInPeriod = [{ $match: { status: 'CLOSED', closedAt: summaryOnly ? periodDate(query) : { $ne: null } } }];
        const detailFacets = summaryOnly ? {} : {
            trend: [
                { $group: { _id: periodExpression(grouping), total: { $sum: 1 }, items: { $push: '$_id' } } },
                { $sort: { _id: 1 } }
            ],
            categoryTrend: categoryTrendPipeline,
            inquiries: [{ $sort: { createdAt: -1 } }, { $limit: 250 }, { $project: summaryProjection }]
        };
        const batchedOrigins = !summaryOnly && query.allowPaged && query.source === 'all';
        const metricDefinition = metricsGroup(now);
        if (summaryOnly) delete metricDefinition.averageHandlingMs;
        const [facet = {}] = await Ticket.aggregate([
            { $match: match },
            ...sourceStages(query.source, { classify: !batchedOrigins }),
            { $facet: {
                metrics: [{ $group: metricDefinition }],
                ...detailFacets,
                ...(summaryOnly ? {
                    pending: [{ $match: { status: 'OPEN', activeTransferId: { $ne: null } } }, { $count: 'count' }],
                    handling: [...closedInPeriod, { $match: { createdAt: { $type: 'date' }, $expr: { $gte: ['$closedAt', '$createdAt'] } } }, {
                        $group: { _id: null, count: { $sum: 1 }, elapsed: { $sum: { $subtract: ['$closedAt', '$createdAt'] } } }
                    }]
                } : {}),
                openedTrend: [
                    ...openedInPeriod,
                    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Jerusalem' } }, value: { $sum: 1 } } },
                    { $sort: { _id: 1 } }
                ],
                closedTrend: [
                    ...closedInPeriod,
                    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$closedAt', timezone: 'Asia/Jerusalem' } }, value: { $sum: 1 } } },
                    { $sort: { _id: 1 } }
                ],
                priorities: [...openedInPeriod, { $group: { _id: '$priority', value: { $sum: 1 } } }, { $sort: { value: -1, _id: 1 } }],
                workload: [
                    { $match: { status: 'OPEN', activeTransferId: null } },
                    { $set: { activeAssigneeIds: { $setUnion: [{ $ifNull: ['$activeAssigneeIds', []] }, []] } } },
                    { $unwind: '$activeAssigneeIds' },
                    { $group: {
                        _id: '$activeAssigneeIds', total: { $sum: 1 },
                        urgent: { $sum: { $cond: [{ $in: ['$priority', ['HIGH', 'CRITICAL', 'MEDIUM']] }, 1, 0] } },
                        slaBreached: { $sum: { $cond: [{ $and: [
                            { $eq: ['$sla.enabled', true] },
                            { $eq: [{ $type: '$sla.dueAt' }, 'date'] },
                            { $lt: ['$sla.dueAt', now] }
                        ] }, 1, 0] } }
                    } },
                    { $project: { _id: 0, userId: { $toString: '$_id' }, total: 1, urgent: 1, slaBreached: 1 } }
                ],
                environmentLoad: [{ $match: { status: 'OPEN', activeTransferId: null } }, { $group: { _id: '$environmentId', value: { $sum: 1 } } }, { $sort: { value: -1 } }],
                subEnvironmentLoad: [{ $match: { status: 'OPEN', activeTransferId: null } }, { $group: { _id: '$subEnvironmentId', value: { $sum: 1 } } }, { $sort: { value: -1 } }],
                roomLoad: [{ $match: { status: 'OPEN', activeTransferId: null } }, { $group: { _id: '$currentRoomId', value: { $sum: 1 } } }, { $sort: { value: -1 } }]
            } }
        ]).exec();
        if (batchedOrigins && facet.metrics?.length) {
            // Bound the join to IDs already selected by the exact authorized match.
            // A transfer can leave the immutable origin in a different database.
            const { definitions, modelsForQuery } = require('../../infrastructure/database/modelFactory.js');
            const stores = await modelsForQuery(definitions.get('Ticket'), match);
            const linked = new Set();
            await readDashboardBatches(facet.trend.flatMap(group => group.items), async ids => {
                for (const store of stores) {
                    const links = await store.db.db.collection('integrationTicketLinks').find(
                        { ticketId: { $in: ids }, source: 'ITZI' },
                        { projection: { _id: 0, ticketId: 1 }, maxTimeMS: 5000 }
                    ).toArray();
                    for (const link of links) linked.add(String(link.ticketId));
                }
            });
            facet.metrics[0].appInquiries = linked.size;
        }
        // Large interactive charts fetch details in authorized pages. Exports and
        // the TV client retain the full, explicitly requested representation.
        const paged = !summaryOnly && query.allowPaged && facet.metrics?.[0]?.total > 20000;
        if (paged) {
            for (const group of [...facet.trend, ...facet.categoryTrend]) group.items = [];
        }
        if (!paged && !summaryOnly && facet.trend?.length) await loadDashboardItems(facet, match, summaryProjection);
        const metricsRow = facet.metrics?.[0] || {};
        const handling = facet.handling?.[0];
        const averageMs = summaryOnly ? (handling?.count ? handling.elapsed / handling.count : null) : metricsRow.averageHandlingMs;
        const metrics = {
            total: metricsRow.total || 0, open: metricsRow.open || 0, closed: metricsRow.closed || 0,
            overdue: metricsRow.overdue || 0, urgentOpen: metricsRow.urgentOpen || 0,
            unassigned: metricsRow.unassigned || 0, recentlyHandled: metricsRow.recentlyHandled || 0,
            openedToday: metricsRow.openedToday || 0,
            appInquiries: metricsRow.appInquiries || 0,
            ...(summaryOnly ? { pending: facet.pending?.[0]?.count || 0 } : {}),
            averageHandlingHours: averageMs == null && summaryOnly ? null : Number(((averageMs || 0) / 3600000).toFixed(1))
        };
        const slaScope = await this.resolveMatch(userId, { ...query, dateFrom: undefined, dateTo: undefined, slaStatus: undefined });
        const slaScopeMatch = administrativeSystemIds
            ? { $and: [slaScope.match, { systemId: { $in: administrativeSystemIds.map(oid) } }] }
            : slaScope.match;
        if (!summaryOnly && (query.dateFrom || query.dateTo)) {
            // A chart of closures is not a cohort of tickets opened in the same
            // period. Retain the cohort only for the inventory and its export.
            const closingMatch = { $and: [slaScopeMatch, {status:'CLOSED',closedAt:periodDate(query)}] };
            if (query.slaStatus) closingMatch.$and.push(slaCore.slaMatch(query.slaStatus, now));
            facet.closedTrend = await Ticket.aggregate([
                {$match: closingMatch}, ...sourceStages(query.source),
                {$group:{_id:{$dateToString:{format:'%Y-%m-%d',date:'$closedAt',timezone:'Asia/Jerusalem'}},value:{$sum:1}}},
                {$sort:{_id:1}}
            ]).exec();
        }
        const [attentionFacet = {}] = summaryOnly ? [] : await Ticket.aggregate(slaAnalytics.attentionPipeline(slaScopeMatch, query, now, summaryProjection, 1, 100)).option({ maxTimeMS: 10000 }).exec();
        facet.attention = attentionFacet.items || [];
        facet.attentionCount = attentionFacet.count || [];
        const allSummaries = [...(facet.inquiries || []), ...(facet.attention || []), ...(facet.trend || []).flatMap((entry) => entry.items || [])];
        const unique = [...new Map(allSummaries.map(item => [String(item._id), item])).values()];
        const actorsById = new Map();
        await readDashboardBatches(unique, async tickets => {
            const actors = await this.historyRepository.withTicketActors(tickets);
            for (const actor of actors) actorsById.set(String(actor._id), actor);
        });
        const userIds = [...new Set(allSummaries.flatMap(item => item.activeAssigneeIds || []).filter(Boolean).map(String))].map(oid);
        const users = userIds.length ? await User.find({ _id: { $in: userIds } }).select('_id displayName').lean().exec() : [];
        const names = new Map(users.map((user) => [String(user._id), user.displayName]));
        const exportSchema = !summaryOnly && query.includeExportDetails ? await loadExportSchema([
            query.roomId, ...(facet.trend || []).flatMap(entry => (entry.items || []).map(ticket => ticket.currentRoomId))
        ], access) : undefined;
        const exportRooms = new Map((exportSchema?.rooms || []).map(room => [room.id, room]));
        const projectInquiry = (ticket) => ({
            id: ticket.ticketNumber || String(ticket._id), ticketId: String(ticket._id),
            requester: actorsById.get(String(ticket._id))?.creator.displayName || 'פרטי המבצע לא נשמרו',
            closedByName: actorsById.get(String(ticket._id))?.closureActor?.displayName || null,
            assignee: names.get(String(ticket.activeAssigneeIds?.[0])) || 'לא משויך',
            priority: uiPriorityLabels[ticket.priority] || ticket.priority,
            priorityLabel: priorityLabels[ticket.priority] || ticket.priority,
            priorityKey: ticket.priority, priorityLevel: ticket.priority === 'CRITICAL' ? 0 : ticket.priority === 'HIGH' ? 1 : ticket.priority === 'MEDIUM' ? 2 : 3,
            priorityColor: uiPriorityClasses[ticket.priority] || uiPriorityClasses.MEDIUM,
            chartColor: priorityColors[ticket.priority] || priorityColors.MEDIUM,
            date: dateLabel(ticket.createdAt), status: String(ticket.status || '').toLowerCase(),
            subject: ticket.subject, description: ticket.description, phone: 'לא זמין', location: '',
            currentRoomId: String(ticket.currentRoomId), createdAt: ticket.createdAt, closedAt: ticket.closedAt || null,
            sla: slaCore.toSlaDto(ticket, now),
            ...(exportSchema ? { exportValues: projectExportValues(ticket, exportRooms.get(String(ticket.currentRoomId))?.fields || []) } : {})
        });
        // Trend, category and recent lists can share the very same authorized
        // row. Reuse its projection only for this request and this row object.
        const projections = new WeakMap();
        const toInquiry = ticket => {
            if (!projections.has(ticket)) projections.set(ticket, projectInquiry(ticket));
            return projections.get(ticket);
        };
        const activityByDate = new Map();
        (facet.openedTrend || []).forEach((item) => activityByDate.set(item._id, { label: item._id, opened: item.value, closed: 0 }));
        (facet.closedTrend || []).forEach((item) => activityByDate.set(item._id, { ...(activityByDate.get(item._id) || { label: item._id, opened: 0 }), closed: item.value }));
        let workloadRows = await attachWorkloadSummaries(facet.workload || []);
        if (query.roomId) {
            const room = await Room.findById(query.roomId).lean();
            workloadRows = await require('./RoomWorkloadService.js').roomWorkload(room, this.scopeResolver, {now, source: query.source});
            workloadRows.sort((a,b)=>b.total-a.total||a.userId.localeCompare(b.userId));
        }

        const sla = await slaAnalytics.summary(slaScopeMatch, query, now);
        return {
            ...(paged ? { paged: true } : {}),
            sla,
            sourceCapability: resolved.sourceCapability,
            source: query.source,
            evaluatedAt: now.toISOString(),
            ...(exportSchema ? { exportSchema } : {}),
            attentionTotal: facet.attentionCount?.[0]?.count || 0,
            definitions: { overdueHours: OVERDUE_HOURS, recentlyHandledDays: RECENTLY_HANDLED_DAYS, urgentPriorities: ['HIGH', 'CRITICAL', 'MEDIUM'] },
            metrics,
            trend: (facet.trend || []).map((entry) => ({ label: entry._id, sortKey: entry._id, total: entry.total, items: (entry.items || []).map(toInquiry) })),
            categoryTrend: (facet.categoryTrend || []).map((entry) => ({ key: entry._id, fieldId: query.groupField, ...(query.groupField === 'priority' ? { color: priorityColors[entry._id] } : {}), label: entry._id, sortKey: entry._id, total: entry.total, items: (entry.items || []).map(toInquiry) })),
            activityTrend: [...activityByDate.values()].sort((a, b) => a.label.localeCompare(b.label)),
            priorityData: (facet.priorities || []).map((item) => ({ key: item._id, label: priorityLabels[item._id] || item._id, rawLabel: uiPriorityLabels[item._id] || item._id, value: item.value, color: priorityColors[item._id] || '#64748B' })),
            workload: workloadRows, attention: (facet.attention || []).map(toInquiry),
            inquiries: (facet.inquiries || []).map(toInquiry), loads: {
                environments: facet.environmentLoad || [], subEnvironments: facet.subEnvironmentLoad || [], rooms: facet.roomLoad || []
            }, access
        };
    }

    async kpiDrilldown(userId, query, selection, page, limit, evaluatedAt, search = '') {
        const now = evaluatedAt || new Date();
        const expression = metricExpression(selection, now);
        const category = query.bucket && query.groupField
            ? dashboardCategoryPipeline(query.groupField, '$_id').slice(0, -2) : [];
        if (query.bucket && !query.groupField) {
            category.push({ $match: { $expr: { $eq: [periodExpression(query.grouping), { $literal: query.bucket }] } } });
        } else if (query.bucket) {
            category.push({ $match: { __dashboardGroupLabel: query.bucket } });
        }
        const { match: scopeMatch, source } = await this.resolveMatch(userId, query);
        const conditions = [scopeMatch, { $expr: expression }];
        if (query.slaStatus) conditions.push(slaCore.slaMatch(query.slaStatus, now));
        if (search) {
            const text = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            conditions.push({ $or: ['ticketNumber', 'subject', 'description'].map(key => ({ [key]: { $regex: text, $options: 'i' } })) });
        }
        const [result = {}] = await Ticket.aggregate([
            { $match: scopeMatch }, ...sourceStages(source, { classify: selection === 'appInquiries' }),
            { $match: { $and: conditions } }, ...category,
            { $facet: { items: [{ $sort: { createdAt: -1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, { $project: { ticketNumber: 1, subject: 1, description: 1, status: 1, priority: 1, currentRoomId: 1, createdAt: 1, closedAt: 1, sla: 1, createdBy: 1, closedBy: 1, closedByExternal: 1, version: 1, activeAssigneeIds: 1 } }], count: [{ $count: 'count' }] } }
        ]).option({ maxTimeMS: 10000 }).exec();
        const totalItems = result.count?.[0]?.count || 0;
        const items = await this.historyRepository.withTicketActors(result.items || []);
        const userIds = [...new Set(items.flatMap(ticket => ticket.activeAssigneeIds || []).filter(Boolean).map(String))];
        const users = userIds.length ? await User.find({ _id: { $in: userIds.map(oid) } }).select('_id displayName').lean().exec() : [];
        const names = new Map(users.map(user => [String(user._id), user.displayName]));
        return { items: items.map(ticket => ({
            id: ticket.ticketNumber || String(ticket._id), ticketId: String(ticket._id), subject: ticket.subject,
            description: ticket.description, priority: uiPriorityLabels[ticket.priority] || ticket.priority,
            status: String(ticket.status).toLowerCase(), currentRoomId: String(ticket.currentRoomId),
            date: dateLabel(ticket.createdAt), requester: ticket.creator.displayName || 'פרטי המבצע לא נשמרו',
            closedByName: ticket.closureActor?.displayName || null,
            assignee: ticket.activeAssigneeIds?.length ? ticket.activeAssigneeIds.map(id => names.get(String(id)) || 'מטפל').join(', ') : 'לא משויך',
            createdAt: ticket.createdAt, closedAt: ticket.closedAt, sla: slaCore.toSlaDto(ticket, now)
        })), totalItems, page, totalPages: Math.ceil(totalItems / limit), evaluatedAt: now.toISOString() };
    }

    async slaDrilldown(userId, query, selection, page, limit) {
        const now = new Date();
        const { match: scopeMatch, source } = await this.resolveMatch(userId, { ...query, dateFrom: undefined, dateTo: undefined, slaStatus: undefined });
        query = { ...query, source };
        const match = slaAnalytics.drilldownMatch(scopeMatch, query, selection, now);
        const projection = { ticketNumber: 1, subject: 1, description: 1, status: 1, priority: 1, currentRoomId: 1, originalRoomId: 1, createdAt: 1, closedAt: 1, sla: 1, createdBy: 1, closedBy: 1, closedByExternal: 1, version: 1 };
        const pipeline = selection === 'attention' ? slaAnalytics.attentionPipeline(scopeMatch, query, now, projection, page, limit) : [
            { $match: match }, ...sourceStages(source), { $sort: { 'sla.dueAt': 1, _id: 1 } },
            { $facet: { items: [ { $skip: (page - 1) * limit }, { $limit: limit }, { $project: projection } ], count: [{ $count: 'count' }] } }
        ];
        const [result = {}] = await Ticket.aggregate(pipeline).option({ maxTimeMS: 10000 }).exec();
        const totalItems = result.count?.[0]?.count || 0;
        const items = await this.historyRepository.withTicketActors(result.items || []);
        return { items: items.map(ticket => ({
            id: ticket.ticketNumber || String(ticket._id), ticketId: String(ticket._id), subject: ticket.subject,
            description: ticket.description, priority: uiPriorityLabels[ticket.priority] || ticket.priority,
            priorityKey: ticket.priority, status: String(ticket.status).toLowerCase(),
            requester: ticket.creator.displayName, closedByName: ticket.closureActor?.displayName || null,
            currentRoomId: String(ticket.currentRoomId), createdAt: ticket.createdAt, closedAt: ticket.closedAt,
            sla: slaCore.toSlaDto(ticket, now)
        })), totalItems, page, totalPages: Math.ceil(totalItems / limit), evaluatedAt: now.toISOString() };
    }

    async organizationData(access, query, loads) {
        const systemIds = access.systemIds.map(oid);
        const [systems, environments, subEnvironments, rooms] = await Promise.all([
            System.find({ _id: { $in: systemIds }, isActive: true, archivedAt: null }).lean().exec(),
            Environment.find({ systemId: { $in: systemIds }, isActive: true, archivedAt: null }).lean().exec(),
            SubEnvironment.find({ systemId: { $in: systemIds }, isActive: true, archivedAt: null }).lean().exec(),
            Room.find({ systemId: { $in: systemIds }, isActive: true, archivedAt: null }).lean().exec()
        ]);
        const map = (entity, kind) => ({
            id: String(entity._id), name: entity.name, key: entity.key, kind,
            description: typeof entity.description === 'string' ? entity.description : '',
            systemId: entity.systemId ? String(entity.systemId) : String(entity._id),
            environmentId: entity.environmentId ? String(entity.environmentId) : null,
            subEnvironmentId: entity.subEnvironmentId ? String(entity.subEnvironmentId) : null,
            status: entity.isActive ? 'תקין' : 'לא פעיל'
        });
        const envItems = environments.map((item) => map(item, 'environment'));
        const subItems = subEnvironments.map((item) => map(item, 'sub'));
        const roomItems = rooms.map((item) => map(item, 'room'));
        const loadMap = (items) => new Map(items.map((item) => [String(item._id), item.value]));
        const envLoad = loadMap(loads.environments); const subLoad = loadMap(loads.subEnvironments); const roomLoad = loadMap(loads.rooms);
        const byId = (items) => new Map(items.map((item) => [item.id, item]));
        const envById = byId(envItems); const subById = byId(subItems);
        const loadRows = {
            environmentLoad: envItems.map((item) => ({ id: item.id, label: item.name, name: item.name, value: envLoad.get(item.id) || 0 })),
            subEnvironmentLoad: subItems.map((item) => ({ id: item.id, label: item.name, name: item.name, contextName: envById.get(item.environmentId)?.name || '', value: subLoad.get(item.id) || 0 })),
            roomLoad: roomItems.map((item) => ({ id: item.id, label: item.name, name: item.name, contextName: subById.get(item.subEnvironmentId)?.name || '', value: roomLoad.get(item.id) || 0 }))
        };
        const scope = { environmentId: query.environmentId || '', subEnvironmentId: query.subEnvironmentId || '', roomId: query.roomId || '' };
        const visibleItems = query.roomId ? roomItems.filter((item) => item.id === query.roomId)
            : query.subEnvironmentId ? [...subItems.filter((item) => item.id === query.subEnvironmentId), ...roomItems.filter((item) => item.subEnvironmentId === query.subEnvironmentId)]
                : query.environmentId ? [...envItems.filter((item) => item.id === query.environmentId), ...subItems.filter((item) => item.environmentId === query.environmentId), ...roomItems.filter((item) => item.environmentId === query.environmentId)]
                    : [...envItems, ...subItems, ...roomItems];
        return { systems: systems.map((item) => map(item, 'system')), environments: envItems, subEnvironments: subItems, rooms: roomItems, visibleItems, selected: visibleItems[0] || null, scope, ...loadRows };
    }

    async controlCenter(userId, query = {}) {
        const { access, lineage } = await this.resolveMatch(userId, query);
        if (!access.global && (!superAdminSystemIds(access).length
            || (lineage?.system?._id && !hasSystemAuthority(access, lineage.system._id)))) throw new AppError({ statusCode: 403, code: 'CONTROL_CENTER_FORBIDDEN', message: 'System Control Center requires SUPER_ADMIN authority' });
        const administrativeSystems = access.global ? access.systemIds : superAdminSystemIds(access);
        const transferScope = { systemId: { $in: administrativeSystems.map(oid) }, status: 'ACCEPTED', acceptedAt: periodDate(query) };
        for (const [field, destination] of Object.entries({ environmentId: 'destinationEnvironmentId',
            subEnvironmentId: 'destinationSubEnvironmentId', roomId: 'destinationRoomId' })) {
            if (query[field]) transferScope[destination] = oid(query[field]);
        }
        const [analytics, transferredTickets] = await Promise.all([
            this.aggregate(userId, { ...query, grouping: 'daily' }, { administrativeSystemIds: administrativeSystems, summaryOnly: true }),
            TicketTransfer.distinct('ticketId', transferScope).maxTimeMS(10000).exec()
        ]);
        const organization = await this.organizationData({ ...analytics.access, systemIds: administrativeSystems }, query, analytics.loads);
        const userData = await this.userManagementService.list(userId, {
            environmentId: query.environmentId, subEnvironmentId: query.subEnvironmentId, roomId: query.roomId,
            page: 1, limit: 100, includeSummary: true
        });
        const scopeConditions = [];
        for (const field of ['systemId', 'environmentId', 'subEnvironmentId']) if (query[field]) scopeConditions.push({ [field]: oid(query[field]) });
        if (query.roomId) scopeConditions.push({ roomId: oid(query.roomId) });
        const historyFilter = { $and: [{ systemId: { $in: administrativeSystems.map(oid) }, createdAt: periodDate(query) }, ...scopeConditions] };
        const ticketAuditEvents = await TicketHistory.find(historyFilter)
    .sort({ createdAt: -1 })
    .limit(100)
    .lean()
    .exec();
        const centralAuditEvents = await centralAdministrativeEvents(analytics.access, query);
        const auditEvents = await attachActorSummaries(mergeAuditEvents(ticketAuditEvents, centralAuditEvents));
        const checks = [];
        if (analytics.metrics.unassigned) checks.push({ id: 'unassigned', severity: 'critical', category: 'תפעול', title: 'פניות ללא מטפל', entity: 'היקף נבחר', explanation: `${analytics.metrics.unassigned} פניות פתוחות ללא שיוך`, detectedAt: 'כעת', action: 'פתח פניות' });
        if (analytics.metrics.overdue) checks.push({ id: 'overdue', severity: 'warning', category: 'תפעול', title: 'פניות באיחור', entity: 'היקף נבחר', explanation: `${analytics.metrics.overdue} פניות פתוחות מעל ${OVERDUE_HOURS} שעות`, detectedAt: 'כעת', action: 'פתח פניות' });
        const activeUsers = userData.summary.active;
        const managerCount = userData.summary.managers;
        const namesById = new Map([organization.systems, organization.environments, organization.subEnvironments, organization.rooms]
            .flat().map(item => [item.id, item.name]));
        const visibleIds = new Set(organization.visibleItems.map(item => item.id));
        const roomLoads = organization.roomLoad.filter(item => visibleIds.has(item.id));
        const scopeLabel = [
            organization.environments.find((item) => item.id === query.environmentId)?.name,
            organization.subEnvironments.find((item) => item.id === query.subEnvironmentId)?.name,
            organization.rooms.find((item) => item.id === query.roomId)?.name
        ].filter(Boolean).join(' / ') || 'כל המערכת';
        return {
            scopeLabel,
            overview: {
                kpis: [
                    { id: 'open', title: 'פניות פתוחות כעת', value: analytics.metrics.open, trend: '', status: analytics.metrics.open ? 'לטיפול' : 'תקין', icon: 'layers' },
                    { id: 'pending', title: 'פניות ממתינות לקבלה', value: analytics.metrics.pending, trend: '', status: analytics.metrics.pending ? 'לטיפול' : 'תקין', icon: 'clock' },
                    { id: 'transferred', title: 'פניות שהתקבלו בהעברה בטווח', value: transferredTickets.length, trend: '', status: 'תקין', icon: 'layers' },
                    { id: 'overdue', title: 'פניות באיחור', value: analytics.metrics.overdue, trend: '', status: analytics.metrics.overdue ? 'חריג' : 'תקין', icon: 'clock' },
                    { id: 'unassigned', title: 'פניות ללא מטפל', value: analytics.metrics.unassigned, trend: '', status: analytics.metrics.unassigned ? 'לטיפול' : 'תקין', icon: 'users' },
                    { id: 'avg', title: 'זמן טיפול ממוצע', value: analytics.metrics.averageHandlingHours == null ? 'אין נתונים' : `${analytics.metrics.averageHandlingHours} ש׳`, trend: '', status: 'תקין', icon: 'activity' },
                    { id: 'rooms', title: 'חדרים עם פניות פתוחות', value: roomLoads.filter((item) => item.value > 0).length, trend: '', status: 'תקין', icon: 'alertTriangle' },
                    { id: 'users', title: 'משתמשים פעילים', value: activeUsers, trend: '', status: 'תקין', icon: 'users' }
                ],
                trend: analytics.activityTrend, trendSubtitle: 'פניות שנפתחו מול נסגרו בטווח שנבחר',
                trendBounds: { minDate: analytics.activityTrend[0]?.label || '', maxDate: analytics.activityTrend.at(-1)?.label || '' },
                attention: checks.slice(0, 3)
            },
            performance: {
                workload: analytics.workload,
                environmentLoad: organization.environmentLoad.filter(item => visibleIds.has(item.id)),
                subEnvironmentLoad: organization.subEnvironmentLoad.filter(item => visibleIds.has(item.id)),
                roomLoad: roomLoads,
                categories: analytics.priorityData.map((item) => ({ label: item.label || 'ללא דחיפות', value: item.value })),
                assignment: [], assignmentFailures: null,
                response: [
                    { id: 'averageHandlingHours', type: 'duration', unit: 'hours', label: 'זמן טיפול ממוצע', value: analytics.metrics.averageHandlingHours },
                    { id: 'overdue', type: 'count', unit: 'count', label: 'פניות באיחור', value: analytics.metrics.overdue },
                    { id: 'recentlyHandled', type: 'count', unit: 'count', label: 'נסגרו ב־7 הימים האחרונים', value: analytics.metrics.recentlyHandled },
                    { id: 'slaBreached', type: 'count', unit: 'count', label: 'פתוחות בחריגת SLA', value: analytics.sla.breached },
                    { id: 'slaCompliance', type: 'percent', unit: 'percent', label: 'עמידה ב־SLA בסגירה', value: analytics.sla.percent }
                ],
                openVsClosed: [{ label: 'פתוחות', value: analytics.metrics.open }, { label: 'סגורות', value: analytics.metrics.closed }]
            },
            organization,
            users: {
                rows: userData.items.map((user) => ({ id: user.id, personalNumberMasked: user.personalNumberMasked, name: user.displayName, status: user.isActive ? 'פעיל' : 'לא פעיל', primaryRole: user.primaryRole, roleLabel: user.primaryScope?.roleLabel || '', scopeLabel: user.primaryScope?.scopeLabel || '', lastActivity: user.lastLoginAt || user.updatedAt, anomalies: 0 })),
                kpis: [
                    { title: 'סה״כ משתמשים', value: userData.pagination.totalItems, tone: 'neutral' },
                    { title: 'משתמשים פעילים', value: activeUsers, tone: 'success' },
                    { title: 'ללא שיוך פעיל', value: userData.summary.unassigned, tone: 'warning' },
                    { title: 'מנהלים', value: managerCount, tone: 'primary' },
                    { title: 'הרשאות חריגות', value: 'אין נתונים', tone: 'neutral' }
                ]
            },
            checks,
            auditEvents: auditEvents.map((event) => {
                const actor = formatAuditActor(event);
                return {
                    id: event._auditSource === 'CENTRAL' ? `central:${String(event._id)}` : String(event._id),
                    type: event.eventType,
                    action: event.eventType,
                    actor: /^[a-f0-9]{24}$/i.test(actor) ? 'פרטי המבצע לא נשמרו' : actor,
                    timestamp: event.createdAt,
                    date: new Intl.DateTimeFormat('he-IL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem' }).format(event.createdAt),
                    result: event.result || 'הושלם',
                    entity: event.ticketNumber,
                    scope: namesById.get(String(event.roomId || event.subEnvironmentId || event.environmentId || event.systemId)) || 'תחום לא זמין',
                    roomName: namesById.get(String(event.roomId)),
                    sourceRoomName: namesById.get(String(event.metadata?.sourceRoomId)),
                    targetRoomName: namesById.get(String(event.metadata?.destinationRoomId)),
                    details: Array.isArray(event.changedFields) ? event.changedFields.join(', ') : ''
                };
            })
        };
    }
}

module.exports = AnalyticsService;
module.exports.METRIC_DEFINITIONS = { OVERDUE_HOURS, RECENTLY_HANDLED_DAYS };
module.exports.dashboardCategoryPipeline = dashboardCategoryPipeline;
module.exports.formatAuditActor = formatAuditActor;
