const AppError = require('../../shared/errors/AppError.js');
const { assertExactKeys, optionalObjectId, requireString, parsePositiveInteger } = require('../../shared/validation/strictValidation.js');

const { parseSlaFilter, startOfLocalDay } = require('../../modules/sla/slaCore.js');

// tamar-dashboard-group-field-query:v1
const parseGroupField = (value) => {
    if (value === undefined) return undefined;
    const field = requireString(value, 'groupField', { maxLength: 128 });
    if (!/^[A-Za-z0-9_-]+$/u.test(field)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'groupField is invalid' });
    }
    return field;
};

const parseDate = (value, field, endOfDay = false, localCalendar = false) => {
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: `${field} must use YYYY-MM-DD` });
    }
    const date = localCalendar ? startOfLocalDay(value, endOfDay) : new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
    if (!date || Number.isNaN(date.getTime()) || (!localCalendar && date.toISOString().slice(0, 10) !== value)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: `${field} is invalid` });
    }
    return localCalendar && endOfDay ? new Date(date.getTime() - 1) : date;
};

const parseQuery = (query, { localCalendar = false } = {}) => {
    assertExactKeys(query, ['systemId', 'environmentId', 'subEnvironmentId', 'roomId', 'assigneeId', 'groupField', 'dateFrom', 'dateTo', 'grouping', 'slaStatus', 'source', 'includeExportDetails'], 'query');
    if (query.source !== undefined && !['all', 'TAMAR', 'ITZI'].includes(query.source)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'source is invalid' });
    }
    if (query.includeExportDetails !== undefined && !['true', 'false'].includes(query.includeExportDetails)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'includeExportDetails must be true or false' });
    }
    const grouping = query.grouping || 'monthly';
    if (!['daily', 'weekly', 'monthly'].includes(grouping)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'grouping is invalid' });
    }
    const parsed = {
        systemId: optionalObjectId(query.systemId, 'systemId'),
        environmentId: optionalObjectId(query.environmentId, 'environmentId'),
        subEnvironmentId: optionalObjectId(query.subEnvironmentId, 'subEnvironmentId'),
        roomId: optionalObjectId(query.roomId, 'roomId'),
        assigneeId: optionalObjectId(query.assigneeId, 'assigneeId'),
        groupField: parseGroupField(query.groupField),
        dateFrom: parseDate(query.dateFrom, 'dateFrom', false, localCalendar),
        dateTo: parseDate(query.dateTo, 'dateTo', true, localCalendar),
        grouping,
        source: query.source || 'all',
        includeExportDetails: query.includeExportDetails === 'true',
        slaStatus: parseSlaFilter(query.slaStatus)
    };
    if (parsed.dateFrom && parsed.dateTo && parsed.dateFrom > parsed.dateTo) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'dateFrom cannot be later than dateTo' });
    }
    return parsed;
};

function createAnalyticsController({ analyticsService, liveDashboardMode = 'OPEN_ONLY' }) {
    return {
        management: handle => async (request, response) => {
            response.setHeader('Cache-Control', 'private, no-store');
            const data = await handle(request.user._id, request.body);
            response.json({ success: true, data });
        },
        dashboard: async (request, response) => {
            const accept = String(request.get?.('Accept') || request.headers?.accept || '');
            const exportDetails = /(?:^|[;,]\s*)tamar-export-details=1(?:\s*[;,]|\s*$)/i.test(accept);
            const data = await analyticsService.aggregate(request.user._id, { ...parseQuery({
                ...request.query,
                ...(exportDetails ? { includeExportDetails: 'true' } : {})
            }, {localCalendar:true}), allowPaged: /tamar-paged=1/i.test(accept) });
            response.setHeader('Cache-Control', 'no-store');
            response.json({ success: true, data: { ...data, liveDashboardMode } });
        },

        kpiItems: async (request, response) => {
            const { selection, page, limit, evaluatedAt, search, bucket, ...scopeQuery } = request.query;
            const at = evaluatedAt === undefined ? undefined : new Date(evaluatedAt);
            if (evaluatedAt !== undefined && (typeof evaluatedAt !== 'string' || !Number.isFinite(at.getTime()))) {
                throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'evaluatedAt must be a timestamp' });
            }
            const data = await analyticsService.kpiDrilldown(request.user._id, { ...parseQuery(scopeQuery, {localCalendar:true}),
                ...(bucket !== undefined ? { bucket: requireString(bucket, 'bucket', { maxLength: 500 }) } : {}) },
                requireString(selection, 'selection', { maxLength: 40 }),
                parsePositiveInteger(page, 'page', 1, 100000), parsePositiveInteger(limit, 'limit', 25, 100), at,
                search === undefined ? '' : requireString(search, 'search', { maxLength: 200 }));
            response.setHeader('Cache-Control', 'no-store');
            response.json({ success: true, data });
        },

        slaItems: async (request, response) => {
            const { selection, page, limit, ...scopeQuery } = request.query;
            const data = await analyticsService.slaDrilldown(request.user._id, parseQuery(scopeQuery, {localCalendar:true}), selection,
                parsePositiveInteger(page, 'page', 1, 100000), parsePositiveInteger(limit, 'limit', 25, 100));
            response.setHeader('Cache-Control', 'no-store');
            response.json({ success: true, data });
        },

        controlCenter: async (request, response) => {
            const data = await analyticsService.controlCenter(request.user._id, parseQuery(request.query, { localCalendar: true }));
            response.setHeader('Cache-Control', 'no-store');
            response.json({ success: true, data });
        }
    };
}

module.exports = createAnalyticsController;
module.exports.parseQuery = parseQuery;
