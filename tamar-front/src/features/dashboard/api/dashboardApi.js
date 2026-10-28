import { authenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const toQuery = (params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '' && value !== 'all') query.set(key, String(value));
    });
    const encoded = query.toString();
    return encoded ? `?${encoded}` : '';
};

export const createDashboardApi = (request = authenticatedHttpClient) => ({
    getKpiItems(params, options = {}) {
        // The drilldown owns its inline error and retry action.
        return request(`/api/dashboard/kpi-items${toQuery(params)}`, { signal: options.signal, notifyOnError: false });
    },
    getDashboard({ includeExportDetails, ...params } = {}, options = {}) {
        // Older running servers ignore media parameters but reject unknown
        // query keys. Negotiate richer data without breaking ordinary charts.
        return request(`/api/dashboard${toQuery(params)}`, {
            signal: options.signal,
            ...(includeExportDetails ? { headers: { Accept: 'application/json; tamar-export-details=1' } } : {})
        });
    }
});

export const dashboardApi = createDashboardApi();
