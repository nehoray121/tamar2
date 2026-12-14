import { useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { useTicketBoard } from '../boards/hooks/useTicketBoard.js';
import { BOARD_LABELS, resolveBoardTypeFromView } from '../boards/domain/boardTypes.js';
import { ticketCacheScope } from '../boards/api/ticketPageCache.js';
import { deriveInquiryRuntimeState } from '../boards/domain/inquiryRuntimeState.js';
import { inquirySelectionModel } from '../services/inquirySelectionModel.js';
import {
    loadAllMatchingBoardRows,
    updateSelectedBoardRows
} from '../services/bulkTableSelectionService.js';
import { useMyTasks } from './useMyTasks.js';
import { useTicketListRoute } from './useTicketListRoute.js';

const objectIdPattern = /^[0-9a-f]{24}$/iu;

export const resolveCanonicalRoomId = (room) => {
    const candidate = String(room?.backendId || room?.id || '');
    return objectIdPattern.test(candidate) ? candidate : '';
};

const systemFilters = [
    {
        id: 'all',
        name: 'כל הפניות',
        color: '#3B82F6',
        system: true,
        categoryMode: 'ALL'
    },
    {
        id: 'categorized',
        name: 'פניות עם קטגוריה',
        color: '#6366F1',
        system: true,
        categoryMode: 'CATEGORIZED'
    },
    {
        id: 'uncategorized',
        name: 'ללא קטגוריה',
        color: '#94A3B8',
        system: true,
        categoryMode: 'UNCATEGORIZED'
    }
];

const withoutPagination = (query = {}) => {
    const next = { ...query };
    delete next.page;
    delete next.limit;
    return next;
};

export const useInquiryOrganization = ({
    viewType = 'open',
    toggleState = 'received',
    query = {},
    settingsReady = true
} = {}) => {
    const selectedRoom = useSessionStore(
        (state) => state.selectedRoom
    );
    const authStatus = useSessionStore(
        (state) => state.authStatus
    );
    const cacheScope = useSessionStore(ticketCacheScope);
    const authError = useSessionStore(
        (state) => state.authError
    );
    const initializeRuntimeContext = useSessionStore(
        (state) => state.initializeRuntimeContext
    );
    const navigate = useSessionStore(
        (state) => state.navigate
    );

    const roomId = resolveCanonicalRoomId(selectedRoom);
    const roomName = selectedRoom?.name || '';
    const boardType = resolveBoardTypeFromView({
        viewType,
        toggleState
    });
    const taskView = viewType === 'my_tasks';

    const [selectedCategoryId, setSelectedCategoryId] = useTicketListRoute().field('Category', 'all');
    const [selectedIds, setSelectedIds] = useState([]);
    const [selectedRows, setSelectedRows] = useState([]);
    const [selectionMode, setSelectionMode] = useState(false);
    const [selectionScope, setSelectionScope] = useState('NONE');
    const [selectingAll, setSelectingAll] = useState(false);
    const [bulkProgress, setBulkProgress] = useState(null);
    const [bulkRunning, setBulkRunning] = useState(false);
    const bulkOperation = useRef(null);
    const selectionGeneration = useRef(0);
    const selectionRequest = useRef(null);

    const selectedFilter = systemFilters.find(
        (item) => item.id === selectedCategoryId
    );

    const effectiveQuery = useMemo(() => ({
        ...query,
        categoryMode: selectedFilter?.categoryMode || 'ALL',
        categoryId: selectedFilter
            ? undefined
            : selectedCategoryId
    }), [
        query,
        selectedCategoryId,
        selectedFilter?.categoryMode
    ]);

    const selectionQueryKey = useMemo(
        () => JSON.stringify(withoutPagination(effectiveQuery)),
        [effectiveQuery]
    );
    const bulkScope = JSON.stringify([roomId, boardType, selectionQueryKey]);
    const activeBulkScope = useRef(bulkScope);
    activeBulkScope.current = bulkScope;

    const enabled = Boolean(
        !taskView
        && authStatus === 'authenticated'
        && cacheScope
        && settingsReady
        && roomId
        && boardType
    );

    const board = useTicketBoard({
        roomId,
        boardType,
        query: effectiveQuery,
        enabled,
        cacheScope
    });

    const myTasks = useMyTasks({
        roomId,
        query: effectiveQuery,
        cacheScope,
        enabled: Boolean(
            taskView
            && authStatus === 'authenticated'
            && cacheScope
            && settingsReady
            && roomId
        )
    });

    const clearSelected = () => {
        setSelectedIds([]);
        setSelectedRows([]);
        setSelectionMode(true);
        setSelectionScope('NONE');
        setSelectingAll(false);
        setBulkProgress(null);
    };

    const clearSelection = () => {
        setSelectedIds([]);
        setSelectedRows([]);
        setSelectionMode(false);
        setSelectionScope('NONE');
        setSelectingAll(false);
        setBulkProgress(null);
    };

    useEffect(() => {
        clearSelection();
    }, [roomId, boardType]);

    useEffect(() => {
        selectionGeneration.current += 1;
        selectionRequest.current?.abort();
        return () => { selectionGeneration.current += 1; selectionRequest.current?.abort(); };
    }, [roomId, boardType, selectionQueryKey, board.invalidationEpoch]);

    useEffect(() => {
        if (selectionMode) {
            clearSelected();
        } else {
            clearSelection();
        }
    }, [selectionQueryKey]);

    useEffect(() => {
        if (boardType === 'INTAKE') clearSelection();
    }, [boardType, board.invalidationEpoch]);

    const visibleItems = taskView
        ? myTasks.items
        : board.items;

    const rowById = useMemo(() => {
        const map = new Map();

        for (const row of [
            ...selectedRows,
            ...visibleItems
        ]) {
            map.set(row.boardItemId, row);
        }

        return map;
    }, [selectedRows, visibleItems]);

    const commitSelection = (
        ids,
        rows,
        scope = 'CUSTOM'
    ) => {
        const uniqueIds = inquirySelectionModel.unique(ids);
        const allowed = new Set(uniqueIds);

        setSelectionMode(true);
        setSelectedIds(uniqueIds);
        setSelectedRows(
            rows.filter((row) => allowed.has(row.boardItemId))
        );
        setSelectionScope(
            uniqueIds.length ? scope : 'NONE'
        );
    };

    const toggleSelection = (id) => {
        const exists = selectedIds.includes(id);

        if (exists) {
            commitSelection(
                selectedIds.filter((item) => item !== id),
                selectedRows.filter(
                    (row) => row.boardItemId !== id
                ),
                'CUSTOM'
            );
            return;
        }

        const row = rowById.get(id);

        commitSelection(
            [...selectedIds, id],
            row
                ? [...selectedRows, row]
                : selectedRows,
            'CUSTOM'
        );
    };

    const startSelectionWith = (id) => {
        const row = rowById.get(id);

        commitSelection(
            [...selectedIds, id],
            row
                ? [...selectedRows, row]
                : selectedRows,
            'CUSTOM'
        );
    };

    const selectMany = (ids) => {
        const wanted = new Set(ids);

        commitSelection(
            ids,
            visibleItems.filter(
                (row) => wanted.has(row.boardItemId)
            ),
            'PAGE'
        );
    };

    const toggleCurrentPage = (ids) => {
        const pageIds = inquirySelectionModel.unique(ids);
        const everySelected = (
            pageIds.length > 0
            && pageIds.every(
                (id) => selectedIds.includes(id)
            )
        );

        if (everySelected) {
            const pageSet = new Set(pageIds);

            commitSelection(
                selectedIds.filter(
                    (id) => !pageSet.has(id)
                ),
                selectedRows.filter(
                    (row) => !pageSet.has(row.boardItemId)
                ),
                selectionScope === 'ALL_MATCHING'
                    ? 'CUSTOM'
                    : 'CUSTOM'
            );
            return;
        }

        const mergedIds = inquirySelectionModel.unique([
            ...selectedIds,
            ...pageIds
        ]);
        const pageSet = new Set(pageIds);
        const pageRows = visibleItems.filter(
            (row) => pageSet.has(row.boardItemId)
        );
        const existingRows = new Map(
            selectedRows.map(
                (row) => [row.boardItemId, row]
            )
        );

        for (const row of pageRows) {
            existingRows.set(row.boardItemId, row);
        }

        commitSelection(
            mergedIds,
            [...existingRows.values()],
            'CUSTOM'
        );
    };

    const selectAllMatching = async () => {
        if (
            taskView
            || !roomId
            || !boardType
            || selectingAll
        ) {
            return false;
        }

        setSelectionMode(true);
        setSelectingAll(true);
        const generation = selectionGeneration.current;
        const controller = new AbortController();
        selectionRequest.current?.abort();
        selectionRequest.current = controller;

        try {
            const rows = await loadAllMatchingBoardRows({
                roomId,
                boardType,
                query: effectiveQuery,
                signal: controller.signal,
                onProgress: ({ completed, total }) => {
                    if (controller.signal.aborted || generation !== selectionGeneration.current) return;
                    setBulkProgress({
                        total,
                        completed,
                        succeeded: completed,
                        failed: 0,
                        conflicts: 0,
                        phase: 'selecting'
                    });
                }
            });

            if (controller.signal.aborted || generation !== selectionGeneration.current) return false;
            commitSelection(
                rows.map((row) => row.boardItemId),
                rows,
                'ALL_MATCHING'
            );

            setBulkProgress(null);
            return true;
        } catch (error) {
            if (controller.signal.aborted || error?.name === 'AbortError') return false;
            throw error;
        } finally {
            if (generation === selectionGeneration.current) setSelectingAll(false);
        }
    };

    const categoryCounts = {
        all: taskView
            ? myTasks.pagination.totalItems
            : board.pagination.totalItems,
        ...(boardType === 'INTAKE' ? board.counts : {})
    };

    const categories = [
        ...systemFilters,
        ...board.categories
    ];

    const hasActiveFilters = Boolean(
        String(query.search || '').trim()
        || query.priority
        || (query.status && query.status !== 'PENDING')
        || (query.slaStatus && query.slaStatus !== 'all')
        || (query.pinMode && query.pinMode !== 'ALL')
        || selectedCategoryId !== 'all'
    );

    const viewState = deriveInquiryRuntimeState({
        taskView,
        boardType,
        authStatus,
        authError,
        roomId,
        roomName,
        loaded: taskView ? myTasks.loaded : board.loaded,
        loading: taskView ? myTasks.loading : board.loading,
        refreshing: taskView ? myTasks.refreshing : board.refreshing,
        error: taskView ? myTasks.error : board.error,
        itemCount: visibleItems.length,
        hasActiveFilters
    });

    const retryCurrentState = () => {
        if (viewState.action === 'retry_auth') {
            return initializeRuntimeContext({
                force: true
            });
        }

        if (viewState.action === 'select_room') {
            return navigate('hierarchy');
        }

        return taskView
            ? myTasks.refresh()
            : board.refresh();
    };

    const finishBulk = async (outcome) => {
        if (activeBulkScope.current !== bulkScope) return outcome;
        await board.refresh({ fresh: true });
        if (activeBulkScope.current !== bulkScope) return outcome;

        if (outcome.failedIds.length) {
            const failedSet = new Set(outcome.failedIds);

            setSelectedIds(outcome.failedIds);
            setSelectedRows(
                selectedRows.filter(
                    (row) => failedSet.has(row.boardItemId)
                )
            );
            setSelectionMode(true);
            setSelectionScope('CUSTOM');
        } else {
            clearSelection();
        }

        return outcome;
    };

    const runBulkStateChange = async (inputForRow) => {
        if (bulkOperation.current) return bulkOperation.current;
        const selectedSet = new Set(selectedIds);

        const rows = selectedRows.filter(
            (row) => selectedSet.has(row.boardItemId)
        );

        const operation = updateSelectedBoardRows({
            roomId,
            boardType,
            rows,
            inputForRow,
            onProgress: setBulkProgress
        }).then(finishBulk);
        bulkOperation.current = operation;
        setBulkRunning(true);
        try {
            return await operation;
        } finally {
            bulkOperation.current = null;
            setBulkRunning(false);
        }
    };

    const totalMatchingCount = taskView
        ? myTasks.pagination.totalItems
        : board.pagination.totalItems;

    const allMatchingSelected = Boolean(
        !taskView
        && totalMatchingCount > 0
        && selectedIds.length === totalMatchingCount
        && selectionScope === 'ALL_MATCHING'
    );

    return {
        tickets: visibleItems,
        categories,
        rawCategories: board.categories,
        categoryCounts,
        selectedCategoryId,
        setSelectedCategoryId,
        selectionMode,
        setSelectionMode,
        selectionScope,
        selectedIds,
        setSelectedIds,
        toggleSelection,
        startSelectionWith,
        selectMany,
        toggleCurrentPage,
        selectAllMatching,
        selectingAll,
        allMatchingSelected,
        totalMatchingCount,
        pruneSelection: () => undefined,
        clearSelected,
        clearSelection,
        loadingIds: board.pendingIds,
        loaded: taskView ? myTasks.loaded : board.loaded,
        loading: taskView ? myTasks.loading : board.loading,
        refreshing: taskView ? myTasks.refreshing : board.refreshing,
        error: (taskView ? myTasks.error : board.error)?.message || '',
        boardError: taskView ? myTasks.error : board.error,
        viewState,
        hasActiveFilters,
        filtersAvailable: !viewState.blocking,
        retryCurrentState,
        conflict: board.conflict,
        retryConflict: board.retryConflict,
        pagination: taskView ? myTasks.pagination : board.pagination,
        capabilities: taskView
            ? {
                canChangeCategory: false,
                canChangePin: false
            }
            : board.capabilities,
        bulkProgress: bulkProgress || board.bulkProgress,
        bulkRunning,
        realtimeConnected: taskView
            ? myTasks.realtimeConnected
            : board.realtimeConnected,
        boardType,
        boardLabel: BOARD_LABELS[boardType] || '',
        roomId,
        roomName,
        refresh: taskView
            ? myTasks.refresh
            : board.refresh,
        selectOrganizationalRoom: () => navigate('hierarchy'),
        togglePin: (id) => {
            const item = board.items.find(
                (row) => row.boardItemId === id
            );

            return board.setPinned(
                id,
                !item?.isPinned
            );
        },
        createCategory: board.createCategory,
        renameCategory: board.updateCategory,
        deleteCategory: board.archiveCategory,
        assignCategory: (itemId, categoryId) => (
            board.assignCategory(
                itemId,
                categoryId === 'all'
                    ? null
                    : categoryId
            )
        ),
        assignManyCategory: (categoryId) => (
            runBulkStateChange(() => ({
                categoryId: categoryId === 'all'
                    ? null
                    : categoryId
            }))
        ),
        setManyPinned: (pinned) => (
            runBulkStateChange(() => ({
                isPinned: pinned
            }))
        ),
        canManageCategories: board.capabilities.canManageCategories === true,
        pendingCategoryIds: board.pendingCategoryIds
    };
};
