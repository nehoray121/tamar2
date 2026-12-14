import { useEffect, useMemo, useRef, useState } from 'react';
import { ticketBoardsApi } from '../api/ticketBoardsApi.js';
import { BoardApiError } from '../api/boardApiErrors.js';
import { adaptBoardItem, adaptCategory, replaceBoardItemState } from '../domain/boardItemAdapter.js';
import { subscribeBoardRealtime, subscribeItziRealtime } from '../realtime/boardSocket.js';
import { invalidateTicketPages, ticketPageCache, ticketPageKey } from '../api/ticketPageCache.js';

const emptyPagination = { page: 1, limit: 25, totalItems: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false };
const conflictCodes = new Set(['BOARD_STATE_VERSION_CONFLICT', 'BOARD_CATEGORY_VERSION_CONFLICT', 'PRECONDITION_REQUIRED', 'ITZI_VERSION_CONFLICT', 'ITZI_VERSION_REQUIRED']);
export const stateReflectsInput = (state, input) => Object.entries(input).every(([key, value]) => {
    if (key === 'categoryId') return String(state?.category?.id || '') === String(value || '');
    if (key === 'isPinned') return Boolean(state?.isPinned) === Boolean(value);
    return true;
});

export const runBounded = async (values, worker, concurrency = 4) => {
    const queue = [...values];
    const results = [];
    const run = async () => {
        while (queue.length) {
            const value = queue.shift();
            try { results.push({ value, ok: true, result: await worker(value) }); }
            catch (error) { results.push({ value, ok: false, error }); }
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, run));
    return results;
};

export const toBoardRuntimeError = (error, fallback = 'לא ניתן לטעון את לוח הפניות.') => ({
    message: error?.message || fallback,
    code: error?.code || 'BOARD_REQUEST_FAILED',
    status: Number(error?.status) || 0,
    requestId: error?.requestId || null,
    authorization: Boolean(error?.authorization),
    retryable: Boolean(error?.retryable)
});

export const useTicketBoard = ({ roomId, boardType, query, enabled, cacheScope }) => {
    const [items, setItems] = useState([]);
    const [categories, setCategories] = useState([]);
    const [pagination, setPagination] = useState(emptyPagination);
    const [counts, setCounts] = useState({});
    const noCapabilities = { canChangeCategory: false, canChangePin: false };
    const [capabilities, setCapabilities] = useState(noCapabilities);
    const [loaded, setLoaded] = useState(false);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);
    const [conflict, setConflict] = useState(null);
    const [pendingIds, setPendingIds] = useState([]);
    const [pendingCategoryIds, setPendingCategoryIds] = useState([]);
    const [bulkProgress, setBulkProgress] = useState(null);
    const [realtimeConnected, setRealtimeConnected] = useState(false);
    const [invalidationEpoch, setInvalidationEpoch] = useState(0);
    const itemRequestRef = useRef(null);
    const categoryRequestRef = useRef(null);
    const requestSequenceRef = useRef(0);
    const activeLoadRef = useRef(null);
    const itemsRef = useRef(items);
    const categoriesRef = useRef(categories);
    const loadedRef = useRef(loaded);
    const refreshRef = useRef(null);
    const retryRef = useRef(null);
    const queryKey = useMemo(() => JSON.stringify(query || {}), [query]);
    const datasetKey = ticketPageKey(cacheScope, roomId, boardType, { ...query, page: undefined });
    const requestKey = ticketPageKey(cacheScope, roomId, boardType, query);
    const [committed, setCommitted] = useState(null);
    const committedDataset = useRef(null);
    const caching = Boolean(cacheScope && boardType !== 'INTAKE');
    const pageKey = enabled && caching ? requestKey : null;
    const categoryKey = enabled && caching ? ticketPageKey(cacheScope, roomId, `${boardType}:categories`, {}) : null;
    const savedPage = pageKey && committed !== requestKey ? ticketPageCache.peek(pageKey) : null;
    const activeDataset = useRef(datasetKey);
    activeDataset.current = datasetKey;

    useEffect(() => { itemsRef.current = items; }, [items]);
    useEffect(() => { categoriesRef.current = categories; }, [categories]);
    useEffect(() => { loadedRef.current = loaded; }, [loaded]);

    const loadCategories = async ({ includeArchived = false, signal, commit = true } = {}) => {
        const response = await ticketPageCache.load(includeArchived ? null : categoryKey, requestSignal => ticketBoardsApi.getBoardCategories({
            roomId,
            boardType,
            query: { page: 1, limit: 100, includeArchived, sortBy: 'name', sortDirection: 'asc' },
            signal: requestSignal
        }), { signal, fresh: commit });
        const next = (response.data?.items || []).map((category) => adaptCategory(category));
        if (commit) setCategories(next);
        return next;
    };

    const loadBoard = ({ background = false, invalidate = false, fresh = false } = {}) => {
        if (!enabled) return Promise.resolve();
        if (!fresh && activeLoadRef.current?.key === requestKey) {
            // Do not lose a workflow event received while an older snapshot is loading.
            if (invalidate) activeLoadRef.current.invalidated = true;
            return activeLoadRef.current.promise;
        }

        const sequence = ++requestSequenceRef.current;
        itemRequestRef.current?.abort();
        categoryRequestRef.current?.abort();
        const itemController = new AbortController();
        const categoryController = new AbortController();
        itemRequestRef.current = itemController;
        categoryRequestRef.current = categoryController;
        const hit = pageKey ? ticketPageCache.peek(pageKey) : null;
        const installPage = response => {
            const data = response.data;
            setItems((data?.items || []).map(adaptBoardItem));
            setPagination(data?.pagination || emptyPagination);
            setCounts(data?.counts || {});
            setCapabilities(data?.capabilities || noCapabilities);
            committedDataset.current = datasetKey;
            setCommitted(requestKey);
            loadedRef.current = true;
            setLoaded(true);
        };
        if (hit && !fresh && !invalidate) installPage(hit);
        const retainData = loadedRef.current && committedDataset.current === datasetKey && (background || caching);
        if (retainData) {
            setRefreshing(true);
        } else {
            loadedRef.current = false;
            setLoaded(false);
            setLoading(true);
            setItems([]);
            setPagination(emptyPagination);
        }
        setError(null);

        const promise = (async () => {
            try {
                const [itemResponse, nextCategories] = await Promise.all([
                    ticketPageCache.load(pageKey, requestSignal => ticketBoardsApi.getBoardItems({ roomId, boardType, query, signal: requestSignal }),
                        { signal: itemController.signal, fresh: fresh || invalidate || background }),
                    loadCategories({ signal: categoryController.signal, commit: false })
                ]);
                if (sequence !== requestSequenceRef.current) return;
                installPage(itemResponse);
                setCategories(nextCategories);
                categoriesRef.current = nextCategories;
                setError(null);
                const pagination = itemResponse.data?.pagination;
                if (pageKey && !background && pagination?.hasNextPage) {
                    const nextQuery = { ...query, page: pagination.page + 1 };
                    const nextKey = ticketPageKey(cacheScope, roomId, boardType, nextQuery);
                    void ticketPageCache.load(nextKey, signal => ticketBoardsApi.getBoardItems({ roomId, boardType, query: nextQuery, signal }),
                        { signal: itemController.signal }).catch(() => {});
                }
            } catch (nextError) {
                if (nextError?.name === 'AbortError' || sequence !== requestSequenceRef.current) return;
                setError(toBoardRuntimeError(nextError));
                if (nextError.authorization || [401, 403, 404].includes(nextError.status)) {
                    invalidateTicketPages([roomId], boardType);
                    committedDataset.current = null;
                    setItems([]); setCategories([]); setPagination(emptyPagination);
                    setCounts({}); loadedRef.current = false; setLoaded(false);
                    setCapabilities({ canChangeCategory: false, canChangePin: false });
                    setInvalidationEpoch(value => value + 1);
                }
            } finally {
                if (sequence === requestSequenceRef.current) {
                    setLoading(false);
                    setRefreshing(false);
                }
                if (activeLoadRef.current?.promise === promise) {
                    const invalidated = activeLoadRef.current.invalidated;
                    activeLoadRef.current = null;
                    if (invalidated && !itemController.signal.aborted && sequence === requestSequenceRef.current) {
                        queueMicrotask(() => {
                            if (!itemController.signal.aborted && sequence === requestSequenceRef.current) {
                                refreshRef.current?.({ background: true });
                            }
                        });
                    }
                }
            }
        })();
        activeLoadRef.current = { key: requestKey, promise };
        return promise;
    };
    refreshRef.current = loadBoard;

    useEffect(() => {
        loadedRef.current = false;
        setLoaded(false);
        setItems([]);
        setCategories([]);
        setPagination(emptyPagination);
        setError(null);
        setConflict(null);
        retryRef.current = null;
        committedDataset.current = null;
    }, [roomId, boardType, cacheScope]);

    useEffect(() => {
        if (!enabled) {
            requestSequenceRef.current += 1;
            itemRequestRef.current?.abort();
            categoryRequestRef.current?.abort();
            activeLoadRef.current = null;
            loadedRef.current = false;
            committedDataset.current = null;
            setLoaded(false);
            setLoading(false);
            setRefreshing(false);
            setError(null);
            setItems([]);
            setCategories([]);
            setPagination(emptyPagination);
            return undefined;
        }
        loadBoard();
        return () => {
            requestSequenceRef.current += 1;
            itemRequestRef.current?.abort();
            categoryRequestRef.current?.abort();
            activeLoadRef.current = null;
        };
    }, [roomId, boardType, queryKey, enabled, cacheScope]);

    useEffect(() => {
        if (!enabled) return undefined;
        const subscribe = boardType === 'INTAKE' ? subscribeItziRealtime : subscribeBoardRealtime;
        return subscribe({
            roomId,
            boardType,
            onInvalidate: payload => {
                const invalidateIntake = boardType === 'INTAKE' && payload?.eventType !== 'socket:reconnect';
                if (invalidateIntake) { setItems([]); setInvalidationEpoch(value => value + 1); }
                refreshRef.current?.({ background: !invalidateIntake, invalidate: true });
            },
            onConnectionChange: setRealtimeConnected
        });
    }, [roomId, boardType, enabled, cacheScope]);
    const refetchState = async (itemId) => {
        const response = await ticketBoardsApi.getBoardItemState({ roomId, boardType, itemId });
        if (activeDataset.current === datasetKey) setItems((current) => current.map((row) => row.boardItemId === itemId
            ? replaceBoardItemState(row, response.data, response.etag)
            : row));
        return response;
    };

    const updateItemState = async (itemId, input, { refreshAfter = true, recoverConflict = true } = {}) => {
        const row = itemsRef.current.find((item) => item.boardItemId === itemId);
        if (!row) throw new BoardApiError({ code: 'BOARD_ITEM_NOT_FOUND', message: 'הפנייה אינה זמינה עוד בלוח זה.' });
        setPendingIds((current) => [...new Set([...current, itemId])]);
        setError(null);
        try {
            const response = await ticketBoardsApi.updateBoardItemState({
                roomId,
                boardType,
                itemId,
                input,
                ifMatch: row.boardStateEtag || String(row.boardStateVersion)
            });
            if (activeDataset.current === datasetKey) setItems((current) => current.map((item) => item.boardItemId === itemId
                ? replaceBoardItemState(item, response.data, response.etag)
                : item));
            setConflict(null);
            retryRef.current = null;
            if (refreshAfter) await loadBoard({ background: true });
            return response.data;
        } catch (nextError) {
            if (conflictCodes.has(nextError?.code) && recoverConflict) {
                let latest = null;
                try { latest = await refetchState(itemId); } catch {}
                await loadBoard({ background: true });
                if (latest && stateReflectsInput(latest.data, input)) {
                    setConflict(null);
                    retryRef.current = null;
                    setError(null);
                    return latest.data;
                }
                setConflict({ itemId, input });
                retryRef.current = () => updateItemState(itemId, input);
            } else if (recoverConflict && ['BOARD_ITEM_NOT_ELIGIBLE', 'BOARD_CATEGORY_ARCHIVED'].includes(nextError?.code)) {
                await loadBoard({ background: true });
            }
            setError(toBoardRuntimeError(nextError, 'לא ניתן לעדכן את הפנייה.'));
            throw nextError;
        } finally {
            setPendingIds((current) => current.filter((id) => id !== itemId));
        }
    };

    const withCategoryPending = async (categoryId, operation) => {
        const pendingKey = categoryId || 'new';
        setPendingCategoryIds((current) => [...new Set([...current, pendingKey])]);
        try { return await operation(); }
        finally { setPendingCategoryIds((current) => current.filter((id) => id !== pendingKey)); }
    };

    const createCategory = (input) => withCategoryPending(null, async () => {
        const response = await ticketBoardsApi.createBoardCategory({ roomId, boardType, input });
        await loadCategories();
        return adaptCategory(response.data, response.etag);
    });

    const updateCategory = (categoryId, input) => withCategoryPending(categoryId, async () => {
        const category = categoriesRef.current.find((item) => item.id === categoryId);
        if (!category || category.archived) throw new BoardApiError({ code: 'BOARD_CATEGORY_NOT_FOUND', message: 'הקטגוריה אינה זמינה לעריכה.' });
        try {
            const response = await ticketBoardsApi.updateBoardCategory({
                roomId, boardType, categoryId, input, ifMatch: category.categoryEtag || String(category.categoryVersion)
            });
            await Promise.all([loadCategories(), loadBoard({ background: true })]);
            return adaptCategory(response.data, response.etag);
        } catch (nextError) {
            if (conflictCodes.has(nextError?.code)) await loadCategories();
            throw nextError;
        }
    });

    const archiveCategory = (categoryId) => withCategoryPending(categoryId, async () => {
        const category = categoriesRef.current.find((item) => item.id === categoryId);
        if (!category || category.archived) throw new BoardApiError({ code: 'BOARD_CATEGORY_NOT_FOUND', message: 'הקטגוריה אינה זמינה לארכוב.' });
        try {
            await ticketBoardsApi.archiveBoardCategory({
                roomId, boardType, categoryId, ifMatch: category.categoryEtag || String(category.categoryVersion)
            });
            await Promise.all([loadCategories(), loadBoard({ background: true })]);
        } catch (nextError) {
            if (conflictCodes.has(nextError?.code)) await loadCategories();
            throw nextError;
        }
    });

    const updateMany = async (itemIds, inputForItem) => {
        setBulkProgress({ total: itemIds.length, completed: 0, succeeded: 0, failed: 0, conflicts: 0 });
        const results = await runBounded(itemIds, async (itemId) => {
            try {
                const result = await updateItemState(itemId, inputForItem(itemId), { refreshAfter: false, recoverConflict: false });
                setBulkProgress((current) => ({ ...current, completed: current.completed + 1, succeeded: current.succeeded + 1 }));
                return result;
            } catch (nextError) {
                setBulkProgress((current) => ({
                    ...current,
                    completed: current.completed + 1,
                    failed: current.failed + 1,
                    conflicts: current.conflicts + (nextError?.conflict ? 1 : 0)
                }));
                throw nextError;
            }
        }, 4);
        const failures = results.filter((result) => !result.ok);
        const conflicts = failures.filter((result) => result.error?.conflict).length;
        setBulkProgress({
            total: itemIds.length,
            completed: itemIds.length,
            succeeded: itemIds.length - failures.length,
            failed: failures.length,
            conflicts
        });
        await loadBoard({ background: true });
        return { results, failedIds: failures.map((result) => result.value) };
    };

    const inScope = enabled && committedDataset.current === datasetKey;
    return {
        items: savedPage ? (savedPage.data?.items || []).map(adaptBoardItem) : inScope ? items : [],
        invalidationEpoch,
        categories: inScope ? categories : [],
        pagination: savedPage?.data?.pagination || (inScope ? pagination : emptyPagination),
        counts: savedPage?.data?.counts || (inScope ? counts : {}),
        capabilities: savedPage?.data?.capabilities || (inScope ? capabilities : noCapabilities),
        loaded: Boolean(savedPage || (inScope && loaded)),
        loading: !savedPage && loading,
        refreshing,
        error,
        conflict,
        pendingIds,
        pendingCategoryIds,
        bulkProgress,
        realtimeConnected,
        refresh: ({ fresh = false } = {}) => loadBoard({ background: loadedRef.current, fresh }),
        retryConflict: () => retryRef.current?.(),
        createCategory,
        updateCategory,
        archiveCategory,
        assignCategory: (itemId, categoryId) => updateItemState(itemId, { categoryId: categoryId || null }),
        setPinned: (itemId, isPinned) => updateItemState(itemId, { isPinned }),
        assignManyCategory: (itemIds, categoryId) => updateMany(itemIds, () => ({ categoryId: categoryId || null })),
        setManyPinned: (itemIds, isPinned) => updateMany(itemIds, () => ({ isPinned }))
    };
};
