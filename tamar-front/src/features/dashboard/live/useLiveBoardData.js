import { useEffect, useRef, useState } from 'react';
import { dashboardApi } from '../api/dashboardApi.js';
import { ticketBoardsApi } from '../../tickets/boards/api/ticketBoardsApi.js';
import { subscribeRoomDashboardRealtime, subscribeItziRealtime } from '../../tickets/boards/realtime/boardSocket.js';
import { adaptLiveBoard } from './liveBoardModel.js';
import { ticketsApi } from '../../tickets/api/ticketsApi.js';
import { completeTransferSources } from './transferSources.js';

export async function loadApprovalPages(roomId, boardType, query, signal) {
    const items = [];
    for (let page = 1; ; page++) {
        const response = await ticketBoardsApi.getBoardItems({ roomId, boardType, query: { ...query, page, limit: 100 }, signal });
        if (!Array.isArray(response.data?.items)) throw new Error('לא התקבל תור קליטה תקין מהשרת.');
        items.push(...response.data.items);
        if (page >= (response.data?.pagination?.totalPages || 1)) return items;
    }
}
export const loadPendingRequests = (roomId, signal) => loadApprovalPages(roomId, 'INTAKE', { status: 'PENDING' }, signal);
export const loadPendingTransfers = (roomId, signal) => loadApprovalPages(roomId, 'EXTERNAL_RECEIVED', { transferStatus: 'PENDING_ACCEPTANCE' }, signal);

export function useLiveBoardData({ room, scopeKey, availability, rooms = [] }) {
    const [state, setState] = useState({ scopeKey: '', snapshot: null, lastOk: 0, connected: false, error: '' });
    const roomId = String(room?.backendId || room?.id || '');
    // Availability's `enabled` describes routing, not read permission. A room
    // may still have pending items after routing changes. The existing items
    // endpoint remains the authority for whether this user may read them.
    const intakeEnabled = availability.status === 'ready' || availability.lastVerified === true;
    const contextKey = JSON.stringify([scopeKey, intakeEnabled]);
    const currentContext = useRef({ room, rooms });
    currentContext.current = { room, rooms };
    useEffect(() => {
        let disposed = false, busy = false, queued = false, timer, retryDelay = 15000;
        let controller;
        setState({ scopeKey: contextKey, snapshot: null, lastOk: 0, connected: false, error: '' });
        const refresh = async () => {
            if (disposed) return;
            if (busy) { queued = true; return; }
            clearTimeout(timer); busy = true;
            controller = new AbortController();
            try {
                const [response, pending, transfers] = await Promise.all([
                    dashboardApi.getDashboard({ roomId, includeExportDetails: true }, { signal: controller.signal }),
                    intakeEnabled ? loadPendingRequests(roomId, controller.signal).catch(error => {
                        // Losing intake-review permission must remove that queue,
                        // without hiding other queues the user may still read.
                        if (error.status === 403) return [];
                        throw error;
                    }) : Promise.resolve([]),
                    loadPendingTransfers(roomId, controller.signal)
                ]);
                const namedTransfers = await completeTransferSources(transfers, currentContext.current.rooms, ticketsApi.getTransfer, controller.signal);
                const snapshot = adaptLiveBoard(response.data, currentContext.current.room, pending, namedTransfers, currentContext.current.rooms);
                retryDelay = 15000;
                if (!disposed) setState(previous => ({ ...previous, scopeKey: contextKey, snapshot, lastOk: Date.now(), error: '' }));
            } catch (error) {
                controller.abort();
                retryDelay = Math.min(retryDelay * 2, 60000);
                if (!disposed && error.name !== 'AbortError') setState(previous => ({ ...previous, error: error.message || 'טעינת הנתונים נכשלה',
                    ...([401, 403, 404].includes(error.status) || error.code === 'AUTH_TOKEN_UNAVAILABLE' ? { snapshot: null, lastOk: 0 } : {}) }));
            } finally {
                busy = false;
                if (!disposed) {
                    if (queued) { queued = false; refresh(); }
                    else timer = setTimeout(refresh, retryDelay);
                }
            }
        };
        const subscriptions = [
            subscribeRoomDashboardRealtime({ roomId, onInvalidate: refresh,
                onConnectionChange: connected => { if (!disposed) setState(previous => ({ ...previous, connected })); } }),
            subscribeItziRealtime({ roomId, onInvalidate: refresh })
        ];
        refresh();
        return () => { disposed = true; controller?.abort(); clearTimeout(timer); subscriptions.forEach(unsubscribe => unsubscribe()); };
    }, [roomId, contextKey, intakeEnabled]);
    const current = state.scopeKey === contextKey ? state : { snapshot: null, lastOk: 0, connected: false, error: '' };
    return { ...current, error: current.error || (availability.error && availability.error.status !== 403 ? availability.error.message : ''),
        pendingKnown: availability.status === 'ready' || availability.lastVerified === true || availability.error?.status === 403,
        pendingMessage: availability.status === 'error' ? 'בקשות ממתינות לקליטה אינן זמינות' : 'בקשות ממתינות לקליטה: בודק זמינות' };
}
