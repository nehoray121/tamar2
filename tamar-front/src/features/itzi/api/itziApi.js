import { authenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const encode = value => encodeURIComponent(String(value));
const queryString = (query = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    }
    return params.size ? `?${params}` : '';
};

export const createItziApi = (request = authenticatedHttpClient) => ({
    getConfig: ({ environmentId, signal }) => request(`/api/itzi/environments/${encode(environmentId)}/config`, { signal }),
    getFieldMappings: ({ environmentId, roomId, signal }) => request(`/api/itzi/environments/${encode(environmentId)}/rooms/${encode(roomId)}/field-mappings`, { signal }),
    saveConfig: ({ environmentId, input, signal }) => request(`/api/itzi/environments/${encode(environmentId)}/config`, { method: 'PUT', body: input, signal }),
    getUnresolved: ({ environmentId, query, signal }) => request(`/api/itzi/environments/${encode(environmentId)}/unresolved${queryString(query)}`, { signal }),
    getAvailability: ({ roomId, signal }) => request(`/api/itzi/rooms/${encode(roomId)}/availability`, { signal, notifyOnError: false }),
    getIntake: ({ id, signal }) => request(`/api/itzi/intake-requests/${encode(id)}`, { signal, notifyOnError: false }),
    getRequestContext: ({ id, signal }) => request(`/api/itzi/inquiries/${encode(id)}/request-context`, { signal, notifyOnError: false }),
    bindRequester: ({ id, input, personToken, signal }) => request(`/api/itzi/intake-requests/${encode(id)}/requester-binding`, { method: 'PUT', body: input, headers: { 'X-ITZI-User-Token': personToken }, signal, notifyOnError: false }),
    revokeRequester: ({ id, input, signal }) => request(`/api/itzi/intake-requests/${encode(id)}/requester-binding/revoke`, { method: 'POST', body: input, signal, notifyOnError: false }),
    saveDraft: ({ id, input, signal }) => request(`/api/itzi/intake-requests/${encode(id)}`, { method: 'PATCH', body: input, signal, notifyOnError: false }),
    approve: ({ id, input, signal }) => request(`/api/itzi/intake-requests/${encode(id)}/approve`, { method: 'POST', body: input, signal, notifyOnError: false }),
    reject: ({ id, input, signal }) => request(`/api/itzi/intake-requests/${encode(id)}/reject`, { method: 'POST', body: input, signal, notifyOnError: false })
});

export const itziApi = createItziApi();
