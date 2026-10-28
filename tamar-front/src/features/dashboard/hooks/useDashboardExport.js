import { useRef, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { createDashboardExportSnapshot } from '../export/dashboardExportSnapshot.js';

export function useDashboardExport({ dashboard, distributionGroups }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const running = useRef(false);
    const exportWorkbook = async type => {
        if (running.current || !dashboard.exportReady) return;
        running.current = true;
        setBusy(true);
        setError('');
        try {
            const session = useSessionStore.getState();
            const { data, filters, selectedCategoryField, groupedBarData } = dashboard;
            const distribution = type === 'doughnut' || type === 'pie';
            const snapshot = createDashboardExportSnapshot({
                source: { type, title: distribution ? 'התפלגות פניות' : 'פניות לפי תקופה',
                    orderLabel: distribution && filters.category === 'period' ? 'סדר רמות הדחיפות במקור' : undefined,
                    categoryLabel: selectedCategoryField?.name || (distribution ? 'רמת דחיפות' : 'תקופה'),
                    groupingLabel: selectedCategoryField?.name || (distribution ? 'רמת דחיפות' : { daily: 'יומי', weekly: 'שבועי', monthly: 'חודשי' }[filters.grouping]) },
                groups: distribution ? distributionGroups : groupedBarData,
                inquiries: data.inquiries, metrics: data.metrics, filters,
                exportSchema: data.exportSchema, periodGroups: data.trend,
                scope: { environment: session.selectedEnvironment?.name, room: session.selectedRoom?.name },
                evaluatedAt: data.evaluatedAt
            });
            const isAuthorized = () => {
                const current = useSessionStore.getState();
                return current.authStatus === 'authenticated' && current.currentUser === session.currentUser
                    && current.selectedRoom?.id === session.selectedRoom?.id
                    && current.memberships === session.memberships;
            };
            const { downloadDashboardWorkbook } = await import('../export/dashboardWorkbook.js');
            await downloadDashboardWorkbook(snapshot, isAuthorized);
        } catch (failure) {
            setError(failure?.message || 'לא ניתן ליצור את קובץ Excel. יש לנסות שוב.');
        } finally {
            running.current = false;
            setBusy(false);
        }
    };
    return { exportWorkbook, exportDisabled: busy || !dashboard.exportReady, exportBusy: busy, exportError: error || dashboard.exportUnavailableReason || '' };
}
