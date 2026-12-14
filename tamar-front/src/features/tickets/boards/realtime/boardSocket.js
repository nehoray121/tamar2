import { getApiBaseUrl } from '../../../../config/runtimeConfiguration.js';
import { io } from 'socket.io-client';
import { getSocketAuthentication, usesWindowsRequestContext } from '../api/authenticatedHttpClient.js';
import { BOARD_TYPES } from '../domain/boardTypes.js';
import { LOCAL_TRANSFER_RESOLVED_EVENT } from './localTransferResolution.js';

const BOARD_EVENTS = [
    'board:category-created',
    'board:category-updated',
    'board:category-archived',
    'board:item-state-updated'
];

const WORKFLOW_EVENTS = [
    'ticket:created',
    'ticket:updated',
    'ticket:closed',
    'ticket:reopened',
    'ticket:deleted',
    'transfer:initiated',
    'transfer:accepted',
    'transfer:cancelled'
];

const CHAT_EVENTS = [
    'chat:message-created',
    'chat:message-updated',
    'chat:message-deleted'
];

const ACCESS_REQUEST_EVENTS = [
    'access-request:created',
    'access-request:updated',
    'permissions:updated'
];

const ORGANIZATION_EVENTS = [
    'organization:environment-created',
    'organization:sub-environment-created',
    'organization:room-created'
];

const SETTINGS_EVENTS = ['settings:updated'];
const ASSIGNMENT_EVENTS = ['assignment:updated'];
const USER_MANAGEMENT_EVENTS = ['user-management:updated'];

const SYSTEM_EVENTS = [
    ...ORGANIZATION_EVENTS,
    ...USER_MANAGEMENT_EVENTS,
    ...SETTINGS_EVENTS,
    'permissions:updated',
    'dashboard:invalidate'
];

const workflowBoardTypes = Object.freeze({
    'ticket:created': new Set([BOARD_TYPES.OPEN]),
    'ticket:updated': new Set(Object.values(BOARD_TYPES)),
    'ticket:closed': new Set(Object.values(BOARD_TYPES)),
    'ticket:reopened': new Set(Object.values(BOARD_TYPES)),
    'ticket:deleted': new Set(Object.values(BOARD_TYPES)),
    'transfer:initiated': new Set([
        BOARD_TYPES.OPEN,
        BOARD_TYPES.EXTERNAL_SENT,
        BOARD_TYPES.EXTERNAL_RECEIVED
    ]),
    'transfer:accepted': new Set([
        BOARD_TYPES.OPEN,
        BOARD_TYPES.EXTERNAL_SENT,
        BOARD_TYPES.EXTERNAL_RECEIVED
    ]),
    'transfer:cancelled': new Set([
        BOARD_TYPES.OPEN,
        BOARD_TYPES.EXTERNAL_SENT,
        BOARD_TYPES.EXTERNAL_RECEIVED
    ])
});

const AUTH_EXPIRED_EVENT = 'tamar:socket-auth-expired';

let socket = null;
const subscriptions = new Set();
const dataRefreshers = new Map();
export const refreshSubscribedData = ({ periodic = false } = {}) => {
    for (const [refresh, poll] of dataRefreshers) {
        if (!periodic || poll) refresh();
    }
};

export const retryInactiveSocket = () => {
    if (!windowsTransportDenied && subscriptions.size && socket && !socket.active && !socket.connected) socket.connect();
};
let accessGeneration = 0;
let authExpiryNotified = false;
let windowsTransportDenied = false;

const dispatchAuthExpired = (detail = {}) => {
    if (authExpiryNotified) return;
    authExpiryNotified = true;

    if (
        typeof window !== 'undefined'
        && typeof window.dispatchEvent === 'function'
    ) {
        window.dispatchEvent(
            new CustomEvent(
                AUTH_EXPIRED_EVENT,
                { detail }
            )
        );
    }
};

const getSocket = () => {
    if (socket) return socket;

    const windows = usesWindowsRequestContext();
    let authenticationAttempt = 0;
    const activeSocket = io(getApiBaseUrl(), {
        autoConnect: false,
        transports: windows ? ['polling'] : ['websocket', 'polling'],
        tryAllTransports: !windows,
        ...(windows ? { withCredentials: true, extraHeaders: { 'X-Tamar-Request': '1' } } : {}),
        reconnection: true,
        reconnectionAttempts: windows ? 4 : Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 30000,
        auth: async (callback) => {
            const generation = accessGeneration;
            const attempt = ++authenticationAttempt;
            let credentials;
            try {
                credentials = await getSocketAuthentication();
            } catch {
                if (windows) return;
                credentials = {};
            }
            // Socket.IO sends CONNECT when this callback runs, even if the
            // token lookup outlived the subscription/session that requested it.
            if (socket === activeSocket && subscriptions.size > 0
                && generation === accessGeneration
                && attempt === authenticationAttempt) {
                callback(credentials);
            }
        }
    });
    socket = activeSocket;


    activeSocket.on('connect', () => {
        if (socket !== activeSocket) return;
        authExpiryNotified = false;
    });

    activeSocket.on('disconnect', (reason) => {
        if (socket !== activeSocket || subscriptions.size === 0 || reason !== 'io server disconnect') return;
        // Account disable/logout revocation drops server subscriptions before
        // any permissions event can reach this socket. A forced disconnect is
        // therefore an authorization recheck, even without that later event.
        accessGeneration += 1;
        dispatchAuthExpired({ reason: 'server-disconnected' });
    });

    activeSocket.on('auth:token-expired', (payload) => {
        if (socket !== activeSocket || subscriptions.size === 0) return;
        accessGeneration += 1;
        activeSocket.disconnect();
        dispatchAuthExpired({
            reason: 'token-expired',
            ...payload
        });
    });

    activeSocket.on('connect_error', (error) => {
        if (socket !== activeSocket || subscriptions.size === 0) return;
        if (windows && [401, 403].includes(Number(error?.description ?? error?.context?.status))) {
            windowsTransportDenied = true;
            activeSocket.disconnect();
            dispatchAuthExpired({ reason: 'authentication-required' });
            return;
        }
        if (
            error?.message === 'AUTHENTICATION_REQUIRED'
            || error?.data?.code === 'AUTHENTICATION_REQUIRED'
        ) {
            accessGeneration += 1;
            activeSocket.disconnect();
            dispatchAuthExpired({
                reason: 'authentication-required'
            });
        }
    });

    return socket;
};

const payloadRoomIds = (payload) => [
    payload?.roomId,
    payload?.currentRoomId,
    payload?.sourceRoomId,
    payload?.destinationRoomId,
    ...(Array.isArray(payload?.visibleRoomIds)
        ? payload.visibleRoomIds
        : [])
].filter(Boolean).map(String);

const workflowMatchesRoom = (payload, roomId) => (
    payloadRoomIds(payload).includes(String(roomId))
);

export const shouldInvalidateBoardEvent = (
    payload,
    roomId,
    boardType
) => (
    String(payload?.roomId) === String(roomId)
    && payload?.boardType === boardType
);

export const shouldInvalidateWorkflowEvent = (
    eventName,
    payload,
    roomId,
    boardType
) => (
    Boolean(workflowBoardTypes[eventName]?.has(boardType))
    && workflowMatchesRoom(payload, roomId)
);

export const shouldRefreshAfterSocketConnect = (
    hasConnectedBefore
) => Boolean(hasConnectedBefore);

export const shouldInvalidateChatEvent = (
    payload,
    ticketId
) => (
    Boolean(ticketId)
    && String(payload?.ticketId) === String(ticketId)
);

export const shouldInvalidateAssignmentEvent = (
    payload,
    ticketId
) => (
    Boolean(ticketId)
    && String(payload?.ticketId) === String(ticketId)
);

const createSubscription = ({
    eventHandlers,
    onConnectionChange,
    onReconnect,
    pollWhenDisconnected = false,
    onDispose
}) => {
    const activeSocket = getSocket();

    let disposed = false;
    let hasConnected = activeSocket.connected;

    eventHandlers.forEach((handler, eventName) => {
        activeSocket.on(eventName, handler);
    });

    const onConnect = () => {
        if (disposed || socket !== activeSocket) return;
        const reconnect = shouldRefreshAfterSocketConnect(
            hasConnected
        );
        hasConnected = true;
        onConnectionChange?.(true);

        if (reconnect) onReconnect?.();
    };

    const onDisconnect = (reason) => {
        if (disposed || socket !== activeSocket) return;
        onConnectionChange?.(false, reason);
    };

    const onConnectError = (error) => {
        if (disposed || socket !== activeSocket) return;
        onConnectionChange?.(false, error?.message || 'connect_error');
    };

    activeSocket.on('connect', onConnect);
    activeSocket.on('disconnect', onDisconnect);
    activeSocket.on('connect_error', onConnectError);

    const unsubscribe = () => {
        if (disposed) return;
        disposed = true;
        onDispose?.();

        eventHandlers.forEach((handler, eventName) => {
            activeSocket.off(eventName, handler);
        });

        activeSocket.off('connect', onConnect);
        activeSocket.off('disconnect', onDisconnect);
        activeSocket.off('connect_error', onConnectError);

        subscriptions.delete(unsubscribe);
        dataRefreshers.delete(onReconnect);

        if (socket === activeSocket && subscriptions.size === 0) {
            closeBoardSocket();
        }
    };
    subscriptions.add(unsubscribe);
    if (onReconnect) dataRefreshers.set(onReconnect, pollWhenDisconnected);

    onConnectionChange?.(activeSocket.connected);

    // Socket.IO remains active while its handshake or automatic reconnect is pending.
    if (!disposed && socket === activeSocket && !activeSocket.connected && !activeSocket.active) {
        activeSocket.connect();
    }

    return unsubscribe;
};

const createDebouncedSubscription = ({
    eventNames,
    matches = () => true,
    delay = 180,
    onInvalidate,
    onConnectionChange,
    reconnectPayload,
    pollWhenDisconnected,
    onDispose
}) => {
    let timer = null;
    let disposed = false;
    let latestPayload = null;

    const schedule = (eventName, payload = {}) => {
        if (disposed || !matches(payload)) return;

        latestPayload = {
            eventType: eventName,
            ...payload
        };

        clearTimeout(timer);
        timer = setTimeout(() => {
            const next = latestPayload;
            latestPayload = null;
            onInvalidate?.(next);
        }, delay);
    };

    const eventHandlers = new Map(
        eventNames.map((eventName) => [
            eventName,
            (payload) => schedule(eventName, payload)
        ])
    );

    const unsubscribe = createSubscription({
        eventHandlers,
        onConnectionChange,
        pollWhenDisconnected,
        onDispose: () => {
            disposed = true;
            clearTimeout(timer);
            latestPayload = null;
            onDispose?.();
        },
        onReconnect: () => onInvalidate?.(
            typeof reconnectPayload === 'function'
                ? reconnectPayload()
                : {
                    eventType: 'socket:reconnect',
                    ...(reconnectPayload || {})
                }
        )
    });

    return () => {
        disposed = true;
        clearTimeout(timer);
        latestPayload = null;
        unsubscribe();
    };
};

export const subscribeTicketPageInvalidation = invalidate => createSubscription({
    eventHandlers: new Map([
        ...[...WORKFLOW_EVENTS, ...SETTINGS_EVENTS, ...ASSIGNMENT_EVENTS].map(event => [event, payload => invalidate(payloadRoomIds(payload))]),
        ...BOARD_EVENTS.map(event => [event, payload => invalidate(payloadRoomIds(payload), payload?.boardType)])
    ]),
    onReconnect: () => invalidate()
});

export const subscribeBoardRealtime = ({
    roomId,
    boardType,
    onInvalidate,
    onConnectionChange
}) => {
    let timer = null;
    let disposed = false;

    const schedule = (reason) => {
        if (disposed) return;
        clearTimeout(timer);
        timer = setTimeout(
            () => onInvalidate?.(reason),
            180
        );
    };

    const onBoardEvent = (payload) => {
        if (
            shouldInvalidateBoardEvent(
                payload,
                roomId,
                boardType
            )
        ) {
            schedule(payload?.eventType);
        }
    };

    const eventHandlers = new Map(
        BOARD_EVENTS.map((eventName) => [
            eventName,
            onBoardEvent
        ])
    );

    WORKFLOW_EVENTS.forEach((eventName) => {
        eventHandlers.set(eventName, (payload) => {
            if (
                shouldInvalidateWorkflowEvent(
                    eventName,
                    payload,
                    roomId,
                    boardType
                )
            ) {
                schedule(eventName);
            }
        });
    });
    for (const event of [...SETTINGS_EVENTS, ...ASSIGNMENT_EVENTS]) {
        eventHandlers.set(event, payload => { if (workflowMatchesRoom(payload, roomId)) schedule(event); });
    }

    const onLocalResolution = ({ detail }) => eventHandlers.get(detail?.eventType)?.(detail);
    const stopLocalResolution = () => {
        if (typeof window !== 'undefined') window.removeEventListener(LOCAL_TRANSFER_RESOLVED_EVENT, onLocalResolution);
    };
    if (typeof window !== 'undefined') window.addEventListener(LOCAL_TRANSFER_RESOLVED_EVENT, onLocalResolution);

    const unsubscribe = createSubscription({
        eventHandlers,
        onConnectionChange,
        onDispose: () => {
            disposed = true;
            clearTimeout(timer);
            stopLocalResolution();
        },
        pollWhenDisconnected: true,
        onReconnect: () => schedule('socket:reconnect')
    });

    return () => {
        disposed = true;
        clearTimeout(timer);
        stopLocalResolution();
        unsubscribe();
    };
};

export const subscribeTicketChatRealtime = ({
    ticketId,
    onInvalidate,
    onConnectionChange
}) => createDebouncedSubscription({
    eventNames: CHAT_EVENTS,
    pollWhenDisconnected: true,
    matches: (payload) => (
        shouldInvalidateChatEvent(
            payload,
            ticketId
        )
    ),
    onInvalidate,
    onConnectionChange,
    reconnectPayload: () => ({
        eventType: 'socket:reconnect',
        ticketId
    })
});

export const subscribeAssignmentRealtime = ({
    ticketId,
    onInvalidate,
    onConnectionChange
}) => createDebouncedSubscription({
    eventNames: ASSIGNMENT_EVENTS,
    pollWhenDisconnected: true,
    matches: (payload) => (
        shouldInvalidateAssignmentEvent(
            payload,
            ticketId
        )
    ),
    delay: 120,
    onInvalidate,
    onConnectionChange,
    reconnectPayload: () => ({
        eventType: 'socket:reconnect',
        ticketId
    })
});

export const subscribeRoomDashboardRealtime = ({ roomId, onInvalidate, onConnectionChange }) => createDebouncedSubscription({
    eventNames: [...WORKFLOW_EVENTS, ...ASSIGNMENT_EVENTS],
    matches: payload => workflowMatchesRoom(payload, roomId),
    onInvalidate, onConnectionChange
});

export const subscribeAccessRequestRealtime = ({
    onInvalidate,
    onPermissionsUpdated,
    onConnectionChange
}) => {
    let timer = null;
    let disposed = false;
    let latestPermissionPayload = null;
    let latestPayload = null;

    const schedule = (eventName, payload = {}) => {
        if (disposed) return;

        latestPayload = {
            eventType: eventName,
            ...payload
        };

        if (eventName === 'permissions:updated') {
            latestPermissionPayload = payload;
        }

        clearTimeout(timer);
        timer = setTimeout(() => {
            const nextPayload = latestPayload;
            const permissionsPayload = latestPermissionPayload;

            latestPayload = null;
            latestPermissionPayload = null;

            onInvalidate?.(nextPayload);

            if (permissionsPayload) {
                onPermissionsUpdated?.(
                    permissionsPayload
                );
            }
        }, 180);
    };

    const eventHandlers = new Map(
        ACCESS_REQUEST_EVENTS.map((eventName) => [
            eventName,
            (payload) => schedule(
                eventName,
                payload
            )
        ])
    );

    const unsubscribe = createSubscription({
        eventHandlers,
        onConnectionChange,
        onDispose: () => {
            disposed = true;
            clearTimeout(timer);
            latestPayload = null;
            latestPermissionPayload = null;
        },
        onReconnect: () => schedule(
            'socket:reconnect',
            {}
        )
    });

    return () => {
        disposed = true;
        clearTimeout(timer);
        unsubscribe();
    };
};

export const subscribeUserManagementRealtime = ({
    onInvalidate,
    onConnectionChange
}) => createDebouncedSubscription({
    eventNames: USER_MANAGEMENT_EVENTS,
    onInvalidate,
    onConnectionChange
});

export const subscribeOrganizationRealtime = ({
    onInvalidate,
    onConnectionChange
}) => createDebouncedSubscription({
    eventNames: ORGANIZATION_EVENTS,
    onInvalidate,
    onConnectionChange
});

export const subscribeRoomSettingsRealtime = ({
    roomId,
    onInvalidate,
    onConnectionChange
}) => {
    let lastVersion = null;
    let lastUpdatedAt = null;

    return createDebouncedSubscription({
        eventNames: SETTINGS_EVENTS,
        matches: (payload) => {
            if (
                String(payload?.roomId)
                !== String(roomId)
            ) {
                return false;
            }

            const version = payload?.version ?? null;
            const updatedAt = payload?.updatedAt ?? null;

            if (
                version !== null
                && version === lastVersion
                && updatedAt === lastUpdatedAt
            ) {
                return false;
            }

            lastVersion = version;
            lastUpdatedAt = updatedAt;
            return true;
        },
        delay: 140,
        onInvalidate,
        onConnectionChange,
        reconnectPayload: () => ({
            eventType: 'socket:reconnect',
            roomId
        })
    });
};

export const subscribeSystemRealtime = ({
    onInvalidate,
    onConnectionChange
}) => createDebouncedSubscription({
    eventNames: SYSTEM_EVENTS,
    onInvalidate,
    onConnectionChange
});

// Intake events carry identifiers only. Every consumer reloads through an
// authorized HTTP read before displaying data from the changed destination.
export const subscribeItziRealtime = ({ roomId, environmentId, onInvalidate, onConnectionChange, pollWhenDisconnected = true }) => {
    let disposed = false;
    const matches = payload => (!payload?.roomId || !roomId || String(payload.roomId) === String(roomId))
        && (!payload?.environmentId || !environmentId || String(payload.environmentId) === String(environmentId));
    const local = event => { if (!disposed && matches(event.detail || {})) onInvalidate?.({ eventType: 'itzi:changed', ...event.detail }); };
    if (typeof window !== 'undefined') window.addEventListener('tamar:itzi-invalidated', local);
    const unsubscribe = createDebouncedSubscription({
        eventNames: ['itzi:changed', 'permissions:updated', 'user-management:updated', 'settings:updated'],
        pollWhenDisconnected,
        matches, onInvalidate, onConnectionChange,
        onDispose: () => {
            disposed = true;
            if (typeof window !== 'undefined') window.removeEventListener('tamar:itzi-invalidated', local);
        }
    });
    return () => {
        if (typeof window !== 'undefined') window.removeEventListener('tamar:itzi-invalidated', local);
        unsubscribe();
    };
};

export const refreshBoardSocketAccess = () => {
    const activeSocket = socket;
    if (!activeSocket || subscriptions.size === 0) return;
    windowsTransportDenied = false;
    const generation = ++accessGeneration;
    // Also stop an in-flight connection/retry so refresh requests fresh auth.
    activeSocket.disconnect();
    queueMicrotask(() => {
        if (socket === activeSocket && subscriptions.size > 0
            && generation === accessGeneration && !activeSocket.connected && !activeSocket.active) {
            activeSocket.connect();
        }
    });
};

// These events contain identifiers only; all content is reloaded with authorization.
export const subscribeOperationsRealtime = ({ onInvalidate, onConnectionChange }) => createDebouncedSubscription({
    eventNames: ['itzi:activity-changed', 'itzi:reports-changed', 'itzi:changed', 'permissions:updated', 'user-management:updated', 'settings:updated', ...WORKFLOW_EVENTS],
    onInvalidate,
    onConnectionChange
});

export const closeBoardSocket = () => {
    const activeSocket = socket;
    socket = null;
    accessGeneration += 1;
    // Dispose timers as well as listeners, including before React unmounts.
    [...subscriptions].forEach((unsubscribe) => unsubscribe());
    if (activeSocket) {
        activeSocket.removeAllListeners();
        activeSocket.disconnect();
    }
    authExpiryNotified = false;
    windowsTransportDenied = false;
};

export const SOCKET_AUTH_EXPIRED_EVENT = AUTH_EXPIRED_EVENT;
