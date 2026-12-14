import { authenticatedHttpClient } from '../tickets/boards/api/authenticatedHttpClient.js';
const queryString = input => {
    const params = new URLSearchParams();
    Object.entries(input || {}).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '' && value !== 'all') params.set(key, String(value));
    });
    return params.size ? '?' + params.toString() : '';
};
export const createSlaApi = (request = authenticatedHttpClient) => ({
    get: (roomId, options = {}) => request(`/api/sla/rooms/${encodeURIComponent(roomId)}`, options),
    preview: (roomId, policy) => request(`/api/sla/rooms/${encodeURIComponent(roomId)}/preview`, { method: 'POST', body: { policy }, notifyOnError: false }),
    activate: (roomId, body) => request(`/api/sla/rooms/${encodeURIComponent(roomId)}`, { method: 'PUT', body, notifyOnError: false }),
    events: (ticketId, page = 1, options = {}) => request(`/api/sla/tickets/${encodeURIComponent(ticketId)}/events${queryString({ page, limit: 25 })}`, options),
    items: (scope, selection, page, options = {}) => request('/api/dashboard/sla-items' + queryString({
        roomId: scope.roomId, dateFrom: scope.dateFrom, dateTo: scope.dateTo, slaStatus: selection === 'attention' ? scope.slaStatus : undefined, selection, page, limit: 25
    }), options)
});
export const slaApi = createSlaApi();
