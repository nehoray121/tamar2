import { createDashboardApi } from '../api/dashboardApi.js';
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
            let full=data;
            let groups=distribution ? distributionGroups : groupedBarData;
            if(data.paged){
                // The detailed representation is requested only on explicit export.
                const detail=await createDashboardApi(undefined,{timeoutMs:120000}).getDashboard({
                    roomId:session.selectedRoom.id,includeExportDetails:true,dateFrom:filters.dateFrom,dateTo:filters.dateTo,
                    grouping:filters.grouping,source:filters.source,slaStatus:filters.slaStatus,
                    groupField:filters.category==='period'?undefined:filters.category
                });
                const all=detail.data.trend.flatMap(row=>row.items);
                full={...detail.data,inquiries:all};
                groups=groups.map(group=>{
                    const items=filters.category!=='period'
                        ?full.categoryTrend.find(g=>g.key===group.key)?.items
                        :distribution?all.filter(t=>t.priorityKey===group.key)
                        :full.trend.find(g=>g.label===group.label)?.items;
                    return {...group,items:items||[]};
                });
            }
            const snapshot = createDashboardExportSnapshot({
                source: { type, title: distribution ? 'התפלגות פניות' : 'פניות לפי תקופה',
                    orderLabel: distribution && filters.category === 'period' ? 'סדר רמות הדחיפות במקור' : undefined,
                    categoryLabel: selectedCategoryField?.name || (distribution ? 'רמת דחיפות' : 'תקופה'),
                    groupingLabel: selectedCategoryField?.name || (distribution ? 'רמת דחיפות' : { daily: 'יומי', weekly: 'שבועי', monthly: 'חודשי' }[filters.grouping]) },
                groups,
                inquiries: full.inquiries, metrics: full.metrics, filters,
                exportSchema: full.exportSchema, periodGroups: full.trend,
                scope: { environment: session.selectedEnvironment?.name, room: session.selectedRoom?.name },
                evaluatedAt: full.evaluatedAt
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
