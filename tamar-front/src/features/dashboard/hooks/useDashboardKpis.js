import { useEffect, useMemo, useRef, useState } from 'react';
import { moveDashboardKpiId } from '../utils/dashboard.utils.js';
import { DEFAULT_DASHBOARD_KPI_IDS } from '../constants/dashboard.constants.js';
import { settingsRepository } from '../../settings/services/settingsRepository.js';
import { subscribeRoomSettingsRealtime } from '../../tickets/boards/realtime/boardSocket.js';

export function useDashboardKpis({ metrics, roomId, canManage = false, userId }) {
    const [isKpiEditorOpen, setIsKpiEditorOpen] = useState(false);
    const [layout, setLayout] = useState(null);
    const [draftKpiIds, setDraftKpiIds] = useState(DEFAULT_DASHBOARD_KPI_IDS);
    const [undoState, setUndoState] = useState(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const lock = useRef(false);
    const context = `${userId}:${roomId}`;
    const current = useRef({ context, canManage }); current.current = { context, canManage };
    const selectedKpiIds = layout?.context === context ? layout.ids : DEFAULT_DASHBOARD_KPI_IDS;
    const ready = layout?.context === context;
    useEffect(() => {
        let active = true;
        setIsKpiEditorOpen(false); setUndoState(null); setError('');
        const load = async () => {
            try {
                const result = await settingsRepository.load(roomId);
                if (active) setLayout(previous => previous?.context === context && previous.version > result.version
                    ? previous : { context, version: result.version, ids: result.settings.dashboardKpiIds ?? DEFAULT_DASHBOARD_KPI_IDS });
            } catch (failure) { if (active) setError(failure.message || 'טעינת המדדים נכשלה'); }
        };
        if (roomId && userId) void load();
        const unsubscribe = roomId ? subscribeRoomSettingsRealtime({ roomId, onInvalidate: () => { if (!lock.current) void load(); } }) : null;
        return () => { active = false; unsubscribe?.(); };
    }, [context, revision]);
    useEffect(() => { if (!canManage) { setIsKpiEditorOpen(false); setUndoState(null); } }, [canManage]);
    const values = metrics || {};

    const kpiDefinitions = useMemo(() => {
        const total = Number(values.total) || 0;
        const open = Number(values.open) || 0;
        const closed = Number(values.closed) || 0;
        const overdue = Number(values.overdue) || 0;
        const urgentOpen = Number(values.urgentOpen) || 0;
        const unassigned = Number(values.unassigned) || 0;
        const openedToday = Number(values.openedToday) || 0;
        const recentlyHandled = Number(values.recentlyHandled) || 0;
        const averageHandlingHours = Number(values.averageHandlingHours) || 0;
        const percent = (part, whole) => whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%';

        return [
            { id: 'open', title: 'פניות פתוחות', subtitle: `${openedToday} נפתחו היום`, value: open, icon: 'chartBar', accent: 'amber' },
            { id: 'overdue', title: 'פניות באיחור', subtitle: 'פתוחות מעל 48 שעות', value: overdue, icon: 'clock', accent: 'rose' },
            { id: 'urgent', title: 'דחופות פתוחות', subtitle: 'דחיפות גבוהה או בינונית', value: urgentOpen, icon: 'target', accent: 'rose' },
            { id: 'unassigned', title: 'ללא גורם מטפל', subtitle: 'פניות פתוחות ללא שיוך', value: unassigned, icon: 'user', accent: 'amber' },
            { id: 'averageTime', title: 'זמן טיפול ממוצע', subtitle: 'בשעות, לפניות שנסגרו', value: averageHandlingHours, icon: 'dashboard', accent: 'blue' },
            { id: 'recentlyHandled', title: 'טופלו לאחרונה', subtitle: 'ב־7 הימים האחרונים', value: recentlyHandled, icon: 'check', accent: 'emerald' },

            // tamar-dashboard-extra-kpi-catalog:v2
            { id: 'total', title: 'סה״כ פניות', subtitle: 'כל הפניות בטווח הנוכחי', value: total, icon: 'list', accent: 'violet' },
            { id: 'closed', title: 'פניות סגורות', subtitle: 'כל הפניות שהסתיימו', value: closed, icon: 'check', accent: 'emerald' },
            { id: 'openedToday', title: 'נפתחו היום', subtitle: 'פניות שנוצרו מאז תחילת היום', value: openedToday, icon: 'calendar', accent: 'cyan' },
            { id: 'closureRate', title: 'אחוז סגירה', subtitle: 'פניות סגורות מתוך כלל הפניות', value: percent(closed, total), icon: 'check', accent: 'emerald' },
            { id: 'unassignedRate', title: 'אחוז ללא מטפל', subtitle: 'מתוך הפניות הפתוחות', value: percent(unassigned, open), icon: 'user', accent: 'amber' },
            { id: 'overdueRate', title: 'אחוז באיחור', subtitle: 'מתוך הפניות הפתוחות', value: percent(overdue, open), icon: 'clock', accent: 'rose' },
            { id: 'urgentRate', title: 'אחוז דחופות', subtitle: 'מתוך הפניות הפתוחות', value: percent(urgentOpen, open), icon: 'target', accent: 'rose' },
            { id: 'assignedOpen', title: 'פתוחות עם מטפל', subtitle: 'פניות פתוחות שכבר משויכות', value: Math.max(0, open - unassigned), icon: 'user', accent: 'blue' }
        ];
    }, [values.total, values.open, values.closed, values.overdue, values.urgentOpen, values.unassigned, values.openedToday, values.recentlyHandled, values.averageHandlingHours]);

    const selectedKpis = useMemo(() => selectedKpiIds.map((id) => kpiDefinitions.find((kpi) => kpi.id === id)).filter(Boolean), [selectedKpiIds, kpiDefinitions]);
    useEffect(() => {
        if (!undoState) return undefined;
        const timerId = window.setTimeout(() => setUndoState(null), 4200);
        return () => window.clearTimeout(timerId);
    }, [undoState]);
    const normalizeKpiIds = (ids) => {
        const availableIds = kpiDefinitions.map((kpi) => kpi.id);
        return [...new Set(Array.isArray(ids) ? ids : [])].filter((id) => availableIds.includes(id)).slice(0, 6);
    };
    const persistSelectedKpis = async (nextIds) => {
        if (!canManage || !ready || lock.current) return false;
        lock.current = true; setSaving(true); setError('');
        const normalizedIds = normalizeKpiIds(nextIds);
        try {
            const latest = await settingsRepository.load(roomId);
            if (current.current.context !== context || !current.current.canManage) return false;
            const saved = await settingsRepository.save(roomId, { ...latest.settings, dashboardKpiIds: normalizedIds }, latest.version);
            if (current.current.context !== context) return false;
            setLayout({ context, version: saved.version, ids: normalizedIds }); setDraftKpiIds(normalizedIds);
            return true;
        } catch (failure) {
            if (current.current.context === context) setError(failure.message || 'שמירת המדדים נכשלה');
            return false;
        } finally { lock.current = false; setSaving(false); }
    };
    const openKpiEditor = () => { if (!canManage || !ready || lock.current) return; setDraftKpiIds(selectedKpiIds); setIsKpiEditorOpen(true); };
    const closeKpiEditor = () => { setDraftKpiIds(selectedKpiIds); setIsKpiEditorOpen(false); };
    const handleDraftAddKpi = (id) => { if (canManage && !saving) setDraftKpiIds(current => current.includes(id) || current.length >= 6 ? current : [...current, id]); };
    const handleDraftRemoveKpi = (id) => { if (canManage && !saving) setDraftKpiIds(current => current.filter(item => item !== id)); };
    const handleDraftMoveKpi = (from, to) => { if (canManage && !saving) setDraftKpiIds(current => moveDashboardKpiId(current, from, to)); };
    const handleSaveKpiLayout = async () => { if (await persistSelectedKpis(draftKpiIds)) setIsKpiEditorOpen(false); };
    const removeSelectedKpi = async (id) => {
        if (!selectedKpiIds.includes(id)) return;
        if (await persistSelectedKpis(selectedKpiIds.filter(item => item !== id))) setUndoState({ removedId: id, previousIds: selectedKpiIds });
    };
    const restoreRemovedKpi = async () => { if (undoState?.previousIds && await persistSelectedKpis(undoState.previousIds)) setUndoState(null); };
    return {
        isKpiEditorOpen: isKpiEditorOpen && canManage && ready, selectedKpis, draftKpiIds, kpiDefinitions, undoState, saving, error, ready,
        retry: () => setRevision(value => value + 1),
        openKpiEditor, closeKpiEditor, handleDraftAddKpi, handleDraftRemoveKpi,
        handleDraftMoveKpi, handleSaveKpiLayout, removeSelectedKpi, restoreRemovedKpi,
        dismissUndo: () => setUndoState(null)
    };
}
