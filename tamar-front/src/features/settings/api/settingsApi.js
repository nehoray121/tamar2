import { authenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const encode = encodeURIComponent;

export const createSettingsApi = (request = authenticatedHttpClient) => ({
    previewCustomerEmail(roomId, type, options = {}) {
        return request(`/api/settings/rooms/${encode(roomId)}/customer-email-preview?type=${encode(type)}`, { signal: options.signal });
    },
    getRoomSettings(roomId, options = {}) {
        return request(`/api/settings/rooms/${encode(roomId)}`, { signal: options.signal });
    },
    getTicketCreationSettings(roomId, destinationRoomId, options = {}) {
        return request(`/api/tickets/creation-targets/${encode(destinationRoomId)}/settings?roomId=${encode(roomId)}`,
            { signal: options.signal, notifyOnError: false });
    },
    saveRoomSettings(roomId, value, version, options = {}) {
        return request(`/api/settings/rooms/${encode(roomId)}`, {
            method: 'PUT',
            headers: { 'If-Match': `"${version}"` },
            body: { value },
            signal: options.signal
        });
    }
});

export const settingsApi = createSettingsApi();
