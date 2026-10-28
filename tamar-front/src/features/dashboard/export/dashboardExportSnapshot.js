import { SLA_LABELS } from '../../sla/slaPresentation.js';
import { snapshotExportFields, categoryBreakdowns } from './exportFields.js';

export const dashboardQueryKey = ({ roomId, userId, filters = {} }) => JSON.stringify([
    roomId || '', userId || '', filters.dateFrom || '', filters.dateTo || '',
    filters.grouping || 'monthly', filters.category || 'period', filters.slaStatus || 'all', filters.source || 'all'
]);

const text = value => String(value ?? '');
export const inquiryKey = item => text(item.ticketId || item.id);
const freeze = value => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
};

// Capture synchronously before lazy imports/ZIP work. Explicitly project the
// existing export fields; never serialize raw DTOs, custom fields or identities.
export function createDashboardExportSnapshot({ source, groups, inquiries, metrics, filters, scope, exportSchema, periodGroups, evaluatedAt, exportedAt = new Date() }) {
    if (!source?.type || !source?.title || !Array.isArray(groups) || !Array.isArray(inquiries)) throw new Error('חסר הקשר מקור לייצוא.');
    const unique = new Map(inquiries.map(item => [inquiryKey(item), item]));
    if (unique.has('') || unique.size !== inquiries.length || unique.size !== metrics?.total) {
        throw new Error('נתוני הפניות אינם שלמים. יש לרענן את לוח הבקרה ולנסות שוב.');
    }
    const memberships = new Map([...unique.keys()].map(key => [key, []]));
    const categories = groups.map((group, index) => {
        const count = Number(group.total ?? group.value);
        const items = group.items || [];
        if (!Number.isSafeInteger(count) || count < 0 || items.length !== count) throw new Error('ספירת התרשים אינה תואמת לפירוט הפניות.');
        items.forEach(item => {
            const membership = memberships.get(inquiryKey(item));
            if (!membership) throw new Error('קטגוריה כוללת פנייה מחוץ להיקף הייצוא.');
            membership.push(index);
        });
        return { label: text(group.label), count, color: text(group.color) };
    });
    if ([...memberships.values()].some(values => values.length === 0)) throw new Error('חסרות קטגוריות לחלק מהפניות. יש לרענן ולנסות שוב.');
    const { fields, detailById } = snapshotExportFields(exportSchema, inquiries);
    const periods = new Map();
    for (const group of periodGroups || []) for (const item of group.items || []) {
        const key = inquiryKey(item);
        if (!unique.has(key) || periods.has(key)) throw new Error('קיבוץ התקופות אינו תואם לפניות הייחודיות.');
        periods.set(key, text(group.label));
    }
    if (periods.size !== unique.size) throw new Error('חסר קיבוץ תקופות מלא לייצוא.');
    const rows = [...unique.entries()].map(([key, item]) => ({
        groups: memberships.get(key), id: text(item.id), date: text(item.date),
        createdAt: text(item.createdAt), closedAt: text(item.closedAt),
        assignee: text(item.assignee), priority: text(item.priorityLabel || item.priority),
        color: text(item.chartColor), status: text(item.status), phone: text(item.phone),
        requester: text(item.requester), location: text(item.location), subject: text(item.subject),
        description: text(item.description), period: periods.get(key),
        sla: { dueAt: text(item.sla?.dueAt), status: text(item.sla?.status || 'none'), breachedAt: text(item.sla?.breachedAt) },
        ...detailById.get(key)
    }));
    const open = rows.filter(item => item.status === 'open').length;
    const closed = rows.filter(item => item.status === 'closed').length;
    if (open !== metrics.open || closed !== metrics.closed) throw new Error('מדדי הפניות אינם תואמים לתמונת הנתונים.');
    const membershipCount = categories.reduce((sum, group) => sum + group.count, 0);
    const groupingLabels = { daily: 'יומי', weekly: 'שבועי', monthly: 'חודשי' };
    return freeze({
        source: { type: source.type, title: text(source.title), groupingLabel: text(source.groupingLabel), categoryLabel: text(source.categoryLabel || source.groupingLabel), stacking: source.stacking || 'clustered' },
        categories, rows, fields, breakdowns: categoryBreakdowns(fields, rows, filters.category),
        metrics: { total: rows.length, open, closed, memberships: membershipCount },
        overlapping: [...memberships.values()].some(indices => indices.length > 1),
        scope: { environment: text(scope?.environment || 'כל הסביבות המורשות'), room: text(scope?.room || 'כל החדרים המורשים') },
        filters: { ...filters },
        filterLabel: `מקור: ${{ all: 'כל המקורות', TAMAR: 'תמר', ITZI: 'IT-Zi / Operations' }[filters.source || 'all']} · קיבוץ: ${source.groupingLabel || groupingLabels[filters.grouping] || 'לפי תקופה'} · מיון: ${source.orderLabel || (filters.sortOrder === 'asc' ? 'מהנמוך לגבוה' : 'מהגבוה לנמוך')} · SLA: ${SLA_LABELS[filters.slaStatus || 'all'] || filters.slaStatus}`,
        periodLabel: `${filters.dateFrom || 'ללא הגבלת התחלה'} עד ${filters.dateTo || 'ללא הגבלת סיום'}`,
        exportedAt: new Date(exportedAt).toISOString(), evaluatedAt: text(evaluatedAt)
    });
}
