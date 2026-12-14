import {
    authenticatedHttpClient
} from '../boards/api/authenticatedHttpClient.js';
import { invalidateTicketPages } from '../boards/api/ticketPageCache.js';

const encode = encodeURIComponent;
const withQuery = (path, params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (
            value !== undefined
            && value !== null
            && value !== ''
            && !['pinMode', 'categoryMode', 'categoryId'].includes(key)
        ) {
            query.set(key, String(value));
        }
    });
    return query.size ? `${path}?${query}` : path;
};

const versionHeader = (version) => ({
    'If-Match': `"${Number(version)}"`
});

export const createTicketsApi = (
    request = authenticatedHttpClient
) => ({
    getCreationTargets(roomId, options = {}) {
        return request(withQuery('/api/tickets/creation-targets', { roomId }), { signal: options.signal, notifyOnError: false });
    },
    recommendAssignment(roomId) {
        return request('/api/tickets/assignment-recommendation',{method:'POST',body:{roomId}});
    },
    reserveNumber(roomId, options = {}) {
        return request('/api/tickets/number-reservations', {
            method: 'POST',
            body: { roomId },
            signal: options.signal
        });
    },
    create(input, options = {}) {
        return request('/api/tickets', {
            method: 'POST',
            body: input,
            signal: options.signal,
            notifyOnError: options.notifyOnError
        });
    },

    list(params, options = {}) {
        return request(withQuery('/api/tickets', params), {
            signal: options.signal,
            notifyOnError: options.notifyOnError
        });
    },

    get(ticketId, options = {}) {
        return request(`/api/tickets/${encode(ticketId)}`, {
            signal: options.signal
        });
    },

    customerNotifications(ticketId, options = {}) {
        return request(`/api/tickets/${encode(ticketId)}/customer-notifications`, { signal: options.signal });
    },

    retryCustomerNotification(ticketId, notificationId, options = {}) {
        return request(`/api/tickets/${encode(ticketId)}/customer-notifications/${encode(notificationId)}/retry`, {
            method: 'POST', body: {}, signal: options.signal
        });
    },

    update(ticketId, input, version, options = {}) {
        return request(`/api/tickets/${encode(ticketId)}`, {
            method: 'PATCH',
            headers: versionHeader(version),
            body: input,
            signal: options.signal
        });
    },

    history(ticketId, params = {}, options = {}) {
        return request(
            withQuery(
                `/api/tickets/${encode(ticketId)}/history`,
                params
            ),
            { signal: options.signal }
        );
    },

    getTransferTargets(ticketId, params = {}, options = {}) {
        return request(
            withQuery(
                `/api/tickets/${encode(ticketId)}/transfer-targets`,
                params
            ),
            { signal: options.signal }
        );
    },

    getTransferTargetSettings(ticketId, roomId, options = {}) {
        return request(`/api/tickets/${encode(ticketId)}/transfer-targets/${encode(roomId)}/settings`, {
            signal: options.signal,
            notifyOnError: false
        });
    },

    getTransfer(transferId, options = {}) {
        return request(`/api/ticket-transfers/${encode(transferId)}`, { signal: options.signal });
    },

    initiateTransfer(ticketId, input, version, options = {}) {
        return request(
            `/api/tickets/${encode(ticketId)}/transfers`,
            {
                method: 'POST',
                headers: versionHeader(version),
                body: input,
                signal: options.signal,
                notifyOnError: options.notifyOnError
            }
        );
    },

    acceptTransfer(transferId, ticketVersion, options = {}) {
        return request(
            `/api/ticket-transfers/${encode(transferId)}/accept`,
            {
                method: 'POST',
                headers: versionHeader(ticketVersion),
                body: {},
                signal: options.signal
            }
        );
    },

    cancelTransfer(
        transferId,
        ticketVersion,
        reason,
        options = {}
    ) {
        return request(
            `/api/ticket-transfers/${encode(transferId)}/cancel`,
            {
                method: 'POST',
                headers: versionHeader(ticketVersion),
                body: { reason },
                signal: options.signal
            }
        );
    },

    getAssignableUsers(ticketId, params = {}, options = {}) {
        return request(
            withQuery(
                `/api/tickets/${encode(ticketId)}/assignable-users`,
                params
            ),
            { signal: options.signal }
        );
    },

    replaceAssignees(
        ticketId,
        assigneeIds,
        version,
        options = {}
    ) {
        return request(
            `/api/tickets/${encode(ticketId)}/assignees`,
            {
                method: 'PUT',
                headers: versionHeader(version),
                body: { assigneeIds },
                signal: options.signal
            }
        );
    }
});

export const ticketsApi = createTicketsApi(async (path, options) => {
    const result = await authenticatedHttpClient(path, options);
    const mutation = options.method && options.method !== 'GET' && /^(\/api\/tickets(?:\/[^/?]{24}(?:\/(?:transfers|close|reopen))?)?|\/api\/ticket-transfers\/[^/?]+\/(?:accept|cancel))$/u.test(path);
    if (mutation) {
        const ticket = result.data?.ticket || result.data;
        invalidateTicketPages([options.body?.roomId, options.body?.destinationRoomId, ticket?.currentRoomId, ticket?.originalRoomId,
            ...(ticket?.visibleRoomIds || []), result.data?.transfer?.sourceRoomId, result.data?.transfer?.destinationRoomId]);
    }
    return result;
});
