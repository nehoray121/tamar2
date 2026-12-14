import { authenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const toQuery = (params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '' && value !== 'all') query.set(key, String(value));
    });
    const encoded = query.toString();
    return encoded ? `?${encoded}` : '';
};

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalidData = () => Object.assign(new Error('השרת החזיר נתוני לוח בקרה לא תקינים. ניתן לנסות שוב.'), { code: 'DASHBOARD_INVALID_RESPONSE' });

export function validateDashboardData(data) {
    if (!isRecord(data) || !isRecord(data.metrics)) throw invalidData();
    for (const key of ['trend', 'categoryTrend', 'priorityData', 'workload', 'attention', 'inquiries']) {
        if (data[key] !== undefined && (!Array.isArray(data[key]) || !data[key].every(isRecord))) throw invalidData();
    }
    for (const group of [...(data.trend || []), ...(data.categoryTrend || [])]) {
        if (typeof group.label !== 'string' || (group.items !== undefined
            && (!Array.isArray(group.items) || !group.items.every(isRecord)))) throw invalidData();
    }
    return data;
}

export const createDashboardApi = (request = authenticatedHttpClient, { timeoutMs = 15000 } = {}) => ({
    getKpiItems(params, options = {}) {
        // The drilldown owns its inline error and retry action.
        return request(`/api/dashboard/kpi-items${toQuery(params)}`, { signal: options.signal, notifyOnError: false });
    },
    async getDashboard({ paged, includeExportDetails, ...params } = {}, { signal } = {}) {
        // Older running servers ignore media parameters but reject unknown
        // query keys. Negotiate richer data without breaking ordinary charts.
        const controller = new AbortController();
        if (signal?.aborted) throw new DOMException('Request cancelled', 'AbortError');
        let timer, cancel;
        const boundary = new Promise((_resolve, reject) => {
            cancel = () => { reject(new DOMException('Request cancelled', 'AbortError')); controller.abort(); };
            signal?.addEventListener('abort', cancel, { once: true });
            timer = setTimeout(() => {
                reject(Object.assign(new Error('השרת לא השיב בזמן לטעינת לוח הבקרה. ניתן לנסות שוב.'), { code: 'DASHBOARD_REQUEST_TIMEOUT' }));
                controller.abort();
            }, timeoutMs);
        });
        try {
            const response = await Promise.race([boundary, request(`/api/dashboard${toQuery(params)}`, {
                signal: controller.signal,
                notifyOnError: false,
                ...(includeExportDetails ? { headers: { Accept: 'application/json; tamar-export-details=1' + (paged ? '; tamar-paged=1' : '') } } : {})
            })]);
            validateDashboardData(response.data);
            return response;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
        }
    }
});

export const dashboardApi = createDashboardApi();
