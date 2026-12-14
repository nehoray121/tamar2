import { useSlaRefresh } from '../../sla/useSlaRefresh.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { dashboardApi } from '../api/dashboardApi.js';
import { subscribeBoardRealtime, subscribeItziRealtime } from '../../tickets/boards/realtime/boardSocket.js';
import { settingsRepository } from '../../settings/services/settingsRepository.js';
import { ticketCacheScope, ticketPageCache, ticketPageKey } from '../../tickets/boards/api/ticketPageCache.js';
import { dashboardQueryKey } from '../export/dashboardExportSnapshot.js';
import { categoryColor } from '../utils/dashboardDistribution.js';

const defaultFilters = Object.freeze({ dateFrom: '', dateTo: '', grouping: 'monthly', category: 'period', sortOrder: 'desc', slaStatus: 'all', source: 'all' });
const emptyData = Object.freeze({
    metrics: { total: 0, open: 0, closed: 0, overdue: 0, urgentOpen: 0, unassigned: 0, recentlyHandled: 0, openedToday: 0, averageHandlingHours: 0 },
    trend: [], categoryTrend: [], priorityData: [], workload: [], attention: [], inquiries: []
});
const sortOptions = Object.freeze([
    { value: 'desc', label: 'מהגבוה לנמוך' },
    { value: 'asc', label: 'מהנמוך לגבוה' }
]);

// tamar-dashboard-room-field-categories:v1
const CATEGORY_FIELD_TYPES = new Set(['select', 'multiselect', 'text', 'phone', 'user', 'date']);
const CATEGORY_EXCLUDED_IDS = new Set(['status', 'openDate', 'closingDate', 'description']);
const FIXED_CATEGORY_FIELDS = Object.freeze([{ id: 'customerName', name: 'שם לקוח', type: 'text', active: true, visible: true }]);
const PRIORITY_CATEGORY_LABELS = Object.freeze({ CRITICAL: 'קריטית', HIGH: 'גבוהה', MEDIUM: 'בינונית', LOW: 'נמוכה' });
const isCategoryField = (field) => Boolean(
    field?.id
    && field.active !== false
    && field.visible !== false
    && CATEGORY_FIELD_TYPES.has(field.type)
    && !CATEGORY_EXCLUDED_IDS.has(field.id)
);
const normalizeCategoryFields = (fields) => {
    const normalized = (fields || []).filter(isCategoryField);
    const ids = new Set(normalized.map((field) => field.id));
    FIXED_CATEGORY_FIELDS.forEach((field) => { if (!ids.has(field.id)) normalized.push(field); });
    return normalized;
};
const displayCategoryLabel = (field, label) => field?.id === 'priority'
    ? (PRIORITY_CATEGORY_LABELS[label] || label)
    : label;
export const mergeCategoryBars = (bars, field) => {
    const options = (field?.options || []).map(option => typeof option === 'object' ? option : { value: option, label: option });
    const byKey = new Map((bars || []).map(bar => [String(bar.key ?? bar.label), bar]));
    for (const option of options) {
        const key = String(option.value ?? option.id ?? '');
        if (key && !byKey.has(key)) byKey.set(key, { key, total: 0, items: [] });
    }
    return [...byKey].map(([key, bar]) => {
        const option = options.find(option => String(option.value ?? option.id) === key);
        const id = `${field?.id || bar.fieldId}:${key}`;
        return { ...bar, key, id, fieldId: field?.id || bar.fieldId,
            label: String(displayCategoryLabel(field, option?.label || bar.label || key)), sortKey: key,
            color: categoryColor(id, bar.color || option?.color || field?.optionColors?.[key]) };
    });
};

export function useDashboardData() {
    const selectedRoom = useSessionStore((state) => state.selectedRoom);
    const authStatus = useSessionStore((state) => state.authStatus);
    const userId = useSessionStore((state) => state.currentUser?.id);
    const memberships = useSessionStore((state) => state.memberships);
    const readScope = useSessionStore(ticketCacheScope);
    const environmentId = useSessionStore(state => state.selectedEnvironment?.id);
    const scopeKey = `${userId || ''}:${environmentId || ''}:${selectedRoom?.id || ''}`;
    const [filterState, setFilterState] = useState(defaultFilters);
    const filters = { ...filterState, source: filterState.scopeKey === scopeKey ? filterState.source : 'all' };
    const setFilters = useCallback(update => setFilterState(previous => {
        const current = { ...previous, source: previous.scopeKey === scopeKey ? previous.source : 'all' };
        return { ...(typeof update === 'function' ? update(current) : update), scopeKey };
    }), [scopeKey]);
    const [categoryFields, setCategoryFields] = useState([]);
    const [roomPaging, setRoomPaging] = useState(null);
    const [state, setState] = useState({ status: 'idle', data: emptyData, error: '' });
    const requestSequence = useRef(0);
    const activeRequest = useRef(null);
    const liveScope = useRef(scopeKey); liveScope.current = scopeKey;
    const queryKey = dashboardQueryKey({ roomId: selectedRoom?.id, userId, filters });
    useEffect(() => { setFilters(current => ({ ...current, source: 'all' })); }, [scopeKey, setFilters]);
    const currentData = state.scopeKey === scopeKey && state.queryKey === queryKey ? state.data : emptyData;

    useEffect(() => {
        if (authStatus !== 'authenticated' || !selectedRoom?.id) {
            setCategoryFields([]);
            setRoomPaging(null);
            return undefined;
        }
        const controller = new AbortController();
        const roomId = selectedRoom.backendId || selectedRoom.id;
        const key = readScope ? ticketPageKey(readScope, roomId, 'room-settings', {}) : null;
        ticketPageCache.load(key, signal => settingsRepository.load(roomId, { signal }), { signal: controller.signal }).then((result) => {
            if (controller.signal.aborted) return;
            setCategoryFields(normalizeCategoryFields(result.settings?.fields || []));
            setRoomPaging({ roomId: selectedRoom.id, limit: Number(result.settings.general?.inquiriesPerPage) || 7 });
        }).catch(() => {
            if (!controller.signal.aborted) setCategoryFields([]);
        });
        return () => controller.abort();
    }, [authStatus, selectedRoom?.id, selectedRoom?.backendId, readScope]);

    const load = useCallback(async () => {
        if (authStatus !== 'authenticated') return;
        const current = activeRequest.current;
        if (current && !current.controller.signal.aborted && current.scopeKey === scopeKey
            && current.queryKey === queryKey && current.memberships === memberships) {
            current.refreshQueued = true;
            return;
        }
        const sequence = ++requestSequence.current;
        current?.controller.abort();
        const controller = new AbortController();
        const request = { controller, scopeKey, queryKey, memberships, refreshQueued: false };
        activeRequest.current = request;
        const { signal } = controller;
        // Rapid filter changes can overlap a refresh. Keep the current scope's
        // controls mounted so keyboard focus survives; currentData below still
        // fences every stale query/room result until the new response arrives.
        setState((current) => ({ ...current, status: current.scopeKey === scopeKey
            && ['ready', 'refreshing'].includes(current.status) ? 'refreshing' : 'loading', error: '' }));
        try {
            const response = await dashboardApi.getDashboard({
                roomId: selectedRoom?.id || undefined,
                includeExportDetails: true, paged: true,
                dateFrom: filters.dateFrom,
                dateTo: filters.dateTo,
                grouping: filters.grouping,
                slaStatus: filters.slaStatus,
                source: filters.source,
                groupField: filters.category === 'period' ? undefined : filters.category
            }, { signal });
            if (signal?.aborted || sequence !== requestSequence.current || liveScope.current !== scopeKey) return;
            const payload = response.data;
            if (!payload.sourceCapability?.eligible && filters.source !== 'all') setFilters(current => ({ ...current, source: 'all' }));
            // The existing trend response already contains the complete authorized population.
            // Reuse it by reference instead of transmitting a second, unbounded inquiries copy.
            const inquiries = !payload.paged && Array.isArray(payload.trend)
                ? [...new Map(payload.trend.flatMap(group => group.items || []).map(item => [item.ticketId || item.id, item])).values()]
                : payload.inquiries || [];
            setState({ status: 'ready', data: { ...payload, inquiries }, scopeKey, queryKey, exportMemberships: memberships, error: '' });
        } catch (error) {
            if (error?.name === 'AbortError' || sequence !== requestSequence.current || liveScope.current !== scopeKey) return;
            setState({ status: 'error', data: emptyData, scopeKey, queryKey,
                error: error?.message || 'לא ניתן לטעון את נתוני לוח הבקרה.' });
        } finally {
            if (activeRequest.current === request) {
                activeRequest.current = null;
                // Several realtime events during one read need only one follow-up.
                if (request.refreshQueued && !signal.aborted && liveScope.current === scopeKey) {
                    void liveLoad.current();
                }
            }
        }
    }, [authStatus, selectedRoom?.id, scopeKey, filters.dateFrom, filters.dateTo, filters.grouping, filters.category, filters.slaStatus, filters.source, queryKey, memberships, setFilters]);
    const liveLoad = useRef(load); liveLoad.current = load;

    useEffect(() => {
        load();
        return () => {
            const request = activeRequest.current;
            activeRequest.current = null;
            requestSequence.current += 1;
            request?.controller.abort();
        };
    }, [load]);

    useEffect(() => {
        if (authStatus !== 'authenticated' || !selectedRoom?.id) return undefined;
        let timer;
        const invalidate = () => {
            clearTimeout(timer);
            timer = setTimeout(() => liveLoad.current(), 200);
        };
        const subscriptions = ['OPEN', 'CLOSED'].map((boardType) => subscribeBoardRealtime({
            roomId: selectedRoom.id,
            boardType,
            onInvalidate: invalidate
        }));
        subscriptions.push(subscribeItziRealtime({ roomId: selectedRoom.id, onInvalidate: invalidate }));
        return () => { clearTimeout(timer); subscriptions.forEach(unsubscribe => unsubscribe?.()); };
    }, [authStatus, selectedRoom?.id, scopeKey]);

    useSlaRefresh(() => load(), authStatus === 'authenticated');

    const categoryFieldById = useMemo(() => new Map(categoryFields.map((field) => [field.id, field])), [categoryFields]);
    const selectedCategoryField = filters.category === 'period' ? null : categoryFieldById.get(filters.category) || null;

    useEffect(() => {
        if (filters.category === 'period' || categoryFieldById.has(filters.category)) return;
        setFilters((current) => ({ ...current, category: 'period' }));
    }, [categoryFieldById, filters.category]);

    const groupedBarData = useMemo(() => {
        const source = filters.category === 'period'
            ? [...(currentData.trend || [])]
            : mergeCategoryBars(currentData.categoryTrend || [], selectedCategoryField);
        return filters.sortOrder === 'asc'
            ? source.sort((a, b) => a.total - b.total || a.label.localeCompare(b.label))
            : source.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    }, [currentData.trend, currentData.categoryTrend, filters.category, filters.sortOrder, selectedCategoryField]);
    const categoryOptions = useMemo(() => [
        { value: 'period', label: 'לפי תקופה' },
        ...categoryFields.map((field) => ({ value: field.id, label: field.name || field.id }))
    ], [categoryFields]);

    return {
        ...state,
        ticketPageSize: roomPaging?.roomId === selectedRoom?.id ? roomPaging?.limit : undefined,
        status: state.scopeKey !== scopeKey ? 'loading'
            : state.queryKey !== queryKey && state.status !== 'error' ? 'refreshing' : state.status,
        isCurrent: state.queryKey === queryKey && state.exportMemberships === memberships,
        data: currentData,
        sourceEligible: state.scopeKey === scopeKey && state.data.sourceCapability?.eligible === true,
        retry: () => load(),
        filters,
        setFilters,
        filteredBarData: currentData.inquiries || [],
        groupedBarData,
        categoryOptions,
        sortOptions,
        selectedCategoryField,
        exportReady: authStatus === 'authenticated' && state.status === 'ready' && state.queryKey === queryKey && state.exportMemberships === memberships && state.data.exportSchema?.version === 1,
        exportUnavailableReason: '',
        hasActiveFilters: Boolean(filters.dateFrom || filters.dateTo || filters.source !== 'all' || (filters.slaStatus && filters.slaStatus !== 'all'))
    };
}
