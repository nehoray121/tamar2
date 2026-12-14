import { authenticatedHttpClient, getRequestContextVersion } from '../../tickets/boards/api/authenticatedHttpClient.js';

const encode = encodeURIComponent;

export const createSettingsApi = (request = authenticatedHttpClient, contextVersion = getRequestContextVersion) => {
    const pending = new Map();
    return {
        previewCustomerEmail(roomId, type, options = {}) {
            return request(`/api/settings/rooms/${encode(roomId)}/customer-email-preview?type=${encode(type)}`, { signal: options.signal });
        },
        async getRoomSettings(roomId, { signal, minimumVersion = 0 } = {}) {
            signal?.throwIfAborted();
            const key = JSON.stringify([contextVersion(), roomId]);
            let read = pending.get(key);
            if (!read || read.minimumVersion < minimumVersion) {
                const controller = new AbortController();
                const entry = { controller, minimumVersion, consumers: 0, settled: false };
                entry.promise = request(`/api/settings/rooms/${encode(roomId)}`, { signal: controller.signal }).finally(() => {
                    entry.settled = true;
                    if (pending.get(key) === entry) pending.delete(key);
                });
                pending.set(key, entry);
                read = entry;
            }
            read.consumers++;
            let onAbort;
            try {
                if (!signal) return await read.promise;
                const cancelled = new Promise((_, reject) => {
                    onAbort = () => reject(signal.reason);
                    signal.addEventListener('abort', onAbort, { once: true });
                });
                return await Promise.race([read.promise, cancelled]);
            } finally {
                signal?.removeEventListener('abort', onAbort);
                if (--read.consumers === 0 && !read.settled) {
                    if (pending.get(key) === read) pending.delete(key);
                    read.controller.abort();
                }
            }
        },
        getTicketCreationSettings(roomId, destinationRoomId, options = {}) {
            return request(`/api/tickets/creation-targets/${encode(destinationRoomId)}/settings?roomId=${encode(roomId)}`,
                { signal: options.signal, notifyOnError: false });
        },
        async saveRoomSettings(roomId, value, version, options = {}) {
            const key = JSON.stringify([contextVersion(), roomId]);
            pending.delete(key);
            const response = await request(`/api/settings/rooms/${encode(roomId)}`, {
                method: 'PUT',
                headers: { 'If-Match': `"${version}"` },
                body: { value },
                signal: options.signal,
                notifyOnError: options.notifyOnError
            });
            pending.delete(key);
            return response;
        }
    };
};

export const settingsApi = createSettingsApi();
