import { authenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';
import { toUserManagementApiError } from './userManagementErrors.js';
const encode = encodeURIComponent;
const withQuery = (path, params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '' && value !== 'all') query.set(key, String(value));
    });
    return query.size ? `${path}?${query}` : path;
};
export const createUsersApi = (transport = authenticatedHttpClient) => {
    const request = (path, options) => transport(path, { ...options, errorAdapter: toUserManagementApiError });
    return ({
    list(params, options = {}) { return request(withQuery('/api/users', params), { signal: options.signal }); },
    options(options = {}) { return request('/api/users/options', { signal: options.signal }); },
    get(id, options = {}) { return request(`/api/users/${encode(id)}`, { signal: options.signal }); },
    create(input, options = {}) { return request('/api/users', { method: 'POST', body: input, signal: options.signal }); },
    addRoomMembershipByPersonalNumber(input) { return request('/api/users/room-memberships', { method: 'POST', body: input }); },
    update(id, input, version, options = {}) { return request(`/api/users/${encode(id)}`, { method: 'PATCH', body: input, headers: { 'If-Match': `"${version}"` }, signal: options.signal }); },
    deletionPreview(id, options = {}) { return request(`/api/users/${encode(id)}/deletion-preview`, { signal: options.signal }); },
    delete(id, confirmationToken, options = {}) { return request(`/api/users/${encode(id)}`, { method: 'DELETE', body: { confirmationToken }, signal: options.signal }); },
    addMembership(id, input, options = {}) { return request(`/api/users/${encode(id)}/memberships`, { method: 'POST', body: input, signal: options.signal }); },
    removeMembership(id, membershipId, reason = 'הוסר דרך ניהול משתמשים', options = {}) { return request(`/api/users/${encode(id)}/memberships/${encode(membershipId)}`, { method: 'DELETE', body: { reason }, signal: options.signal }); }
    });
};
export const usersApi = createUsersApi();
