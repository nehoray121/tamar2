import { useEffect, useMemo, useRef, useState } from 'react';
import { ticketsApi } from '../api/ticketsApi.js';
import { adaptTicketListItem } from '../domain/ticketListAdapter.js';
import { BOARD_TYPES } from '../boards/domain/boardTypes.js';
import { subscribeBoardRealtime } from '../boards/realtime/boardSocket.js';
import { invalidateTicketPages, ticketPageCache, ticketPageKey } from '../boards/api/ticketPageCache.js';

const emptyPagination = { page: 1, limit: 25, totalItems: 0, totalPages: 0, hasNext: false, hasPrevious: false };

export const useMyTasks = ({ roomId, query, enabled, cacheScope }) => {
    const [items, setItems] = useState([]);
    const [pagination, setPagination] = useState(emptyPagination);
    const [loaded, setLoaded] = useState(false);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);
    const [realtimeConnected, setRealtimeConnected] = useState(false);
    const controllerRef = useRef(null);
    const sequenceRef = useRef(0);
    const loadedRef = useRef(false);
    const committed = useRef(null);
    const active = useRef(null);
    const loadRef = useRef(null);
    const queryKey = useMemo(() => JSON.stringify(query || {}), [query]);
    const datasetKey = ticketPageKey(cacheScope, roomId, 'MY_TASKS', { ...query, page: undefined });
    const pageKey = cacheScope ? ticketPageKey(cacheScope, roomId, 'MY_TASKS', query) : null;
    const inScope = enabled && committed.current?.datasetKey === datasetKey;
    const saved = enabled && pageKey && committed.current?.pageKey !== pageKey ? ticketPageCache.peek(pageKey) : null;

    useEffect(() => { loadedRef.current = loaded; }, [loaded]);

    const load = ({ background = false } = {}) => {
        if (!enabled) return Promise.resolve();
        if (!background && active.current?.pageKey === pageKey) return active.current.promise;
        const sequence = ++sequenceRef.current;
        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        const install = response => {
            setItems((response.data?.items || []).map(ticket => adaptTicketListItem(ticket)));
            setPagination(response.data?.pagination || emptyPagination);
            committed.current = { datasetKey, pageKey };
            loadedRef.current = true;
            setLoaded(true);
        };
        if (saved && !background) install(saved);
        if (loadedRef.current && committed.current?.datasetKey === datasetKey) setRefreshing(true);
        else { setLoading(true); setLoaded(false); setItems([]); }
        setError(null);
        const read = (nextQuery, signal) => ticketsApi.list({ ...nextQuery, view: 'MY_TASKS', roomId }, { signal, notifyOnError: false });
        const promise = ticketPageCache.load(pageKey, signal => read(query, signal), { signal: controller.signal, fresh: background }).then((response) => {
            if (sequence !== sequenceRef.current) return;
            install(response);
            const pagination = response.data?.pagination;
            if (pageKey && !background && pagination?.hasNextPage) {
                const next = { ...query, page: pagination.page + 1 };
                void ticketPageCache.load(ticketPageKey(cacheScope, roomId, 'MY_TASKS', next), signal => read(next, signal),
                    { signal: controller.signal }).catch(() => {});
            }
        }).catch((loadError) => {
            if (loadError?.name === 'AbortError' || sequence !== sequenceRef.current) return;
            if (loadError.authorization || [401, 403, 404].includes(loadError.status)) {
                invalidateTicketPages([roomId], 'MY_TASKS');
                committed.current = null;
                setLoaded(false);
                setItems([]);
            }
            setError(loadError);
        }).finally(() => {
            if (sequence === sequenceRef.current) { setLoading(false); setRefreshing(false); }
            if (active.current?.promise === promise) active.current = null;
        });
        active.current = { pageKey, promise };
        return promise;
    };
    loadRef.current = load;

    useEffect(() => {
        if (!enabled) {
            controllerRef.current?.abort();
            committed.current = null;
            setItems([]); setPagination(emptyPagination); setLoaded(false); setError(null);
            return undefined;
        }
        load();
        return () => { sequenceRef.current++; controllerRef.current?.abort(); active.current = null; };
    }, [enabled, queryKey, roomId, cacheScope]);

    useEffect(() => {
        if (!enabled || !roomId) return undefined;
        return subscribeBoardRealtime({
            roomId,
            boardType: BOARD_TYPES.OPEN,
            onInvalidate: () => loadRef.current?.({ background: true }),
            onConnectionChange: setRealtimeConnected
        });
    }, [enabled, roomId, cacheScope]);

    return { items: saved ? (saved.data?.items || []).map(ticket => adaptTicketListItem(ticket)) : inScope ? items : [],
        pagination: saved?.data?.pagination || (inScope ? pagination : emptyPagination), loaded: Boolean(saved || (inScope && loaded)),
        loading: !saved && loading, refreshing, error, realtimeConnected, refresh: () => load({ background: true }) };
};
