import { useEffect } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { ticketsApi } from '../api/ticketsApi.js';
import { ticketBoardsApi } from '../boards/api/ticketBoardsApi.js';
import { BOARD_TYPES } from '../boards/domain/boardTypes.js';
import { firstTicketPageQuery, ticketCacheScope, ticketPageCache, ticketPageKey } from '../boards/api/ticketPageCache.js';

const roomOf = state => String(state.selectedRoom?.backendId || state.selectedRoom?.id || '');
const jobs = new Map();
const categoriesQuery = { page: 1, limit: 100, includeArchived: false, sortBy: 'name', sortDirection: 'asc' };

function prefetch({ scope, roomId, limit }) {
    const query = firstTicketPageQuery(limit);
    const identity = ticketPageKey(scope, roomId, 'OPEN', query);
    if (jobs.has(identity)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const inScope = state => ticketCacheScope(state) === scope && roomOf(state) === roomId;
    if (!inScope(useSessionStore.getState())) return;
    const boards = [BOARD_TYPES.OPEN, BOARD_TYPES.CLOSED, BOARD_TYPES.EXTERNAL_RECEIVED];
    const read = boardType => [ticketPageKey(scope, roomId, boardType, query),
        signal => ticketBoardsApi.getBoardItems({ roomId, boardType, query, signal })];
    const work = [
        read(BOARD_TYPES.OPEN),
        [ticketPageKey(scope, roomId, 'MY_TASKS', query),
            signal => ticketsApi.list({ ...query, roomId, view: 'MY_TASKS' }, { signal, notifyOnError: false })],
        ...boards.slice(1).map(read),
        ...boards.map(boardType => [ticketPageKey(scope, roomId, `${boardType}:categories`, {}),
            signal => ticketBoardsApi.getBoardCategories({ roomId, boardType, query: categoriesQuery, signal })])
    ];
    if (work.every(([key]) => ticketPageCache.ready(key))) return;
    jobs.set(identity, controller);
    const stop = useSessionStore.subscribe(state => {
        if (!inScope(state)) controller.abort();
    });
    const onOffline = () => controller.abort();
    globalThis.addEventListener?.('offline', onOffline);
    const start = setTimeout(async () => {
        try {
            // A single background request per room entry. Foreground readers
            // can join it through the same cache while changing routes.
            for (const [key, loader] of work) {
                if (signal.aborted || globalThis.navigator?.onLine === false) break;
                try { await ticketPageCache.load(key, loader, { signal }); }
                catch (error) {
                    if (signal.aborted || error.authorization || [401, 403, 404].includes(error.status)) break;
                    if (error.status === 0 || error.status === 429 || error.status >= 500) break;
                }
            }
        } finally { finish(); }
    }, 150);
    function finish() {
        clearTimeout(start);
        stop();
        globalThis.removeEventListener?.('offline', onOffline);
        if (jobs.get(identity) === controller) jobs.delete(identity);
    }
    signal.addEventListener('abort', finish, { once: true });
}

export function useDashboardTicketPrefetch({ ready, roomId, limit, access }) {
    const scope = useSessionStore(ticketCacheScope);
    // The ordinary board authorization policy covers OPEN, CLOSED and the
    // external boards equally. Intake has separate IT-Zi authorization.
    const allowed = access?.isActive && access.roomIds?.some(id => String(id) === String(roomId));
    useEffect(() => {
        if (!ready || !scope || !allowed || !Number.isInteger(limit) || limit < 1) return;
        const start = () => prefetch({ scope, roomId: String(roomId), limit });
        start();
        globalThis.addEventListener?.('online', start);
        return () => globalThis.removeEventListener?.('online', start);
    }, [ready, scope, allowed, roomId, limit]);
}
