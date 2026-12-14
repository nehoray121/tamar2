import React, { useEffect, useMemo, useState } from 'react';
import './controlCenterResponsive.css';
import ManagementCenter from '../../features/superAdmin/ManagementCenter.jsx';
import { superAdminService } from '../../features/superAdmin/services/superAdminService.js';
import { formatCalendarDate, israelToday } from '../../features/superAdmin/services/metricPresentation.js';
import { useSuperAdminScope } from '../../features/superAdmin/hooks/useSuperAdminScope.js';
import SuperAdminHeader from '../../features/superAdmin/components/SuperAdminHeader.jsx';
import SuperAdminTabs from '../../features/superAdmin/components/SuperAdminTabs.jsx';
import OrganizationalScopeSelector from '../../features/superAdmin/components/OrganizationalScopeSelector.jsx';
import OverviewTab from '../../features/superAdmin/components/OverviewTab.jsx';
import PerformanceTab from '../../features/superAdmin/components/PerformanceTab.jsx';
import OrganizationTab from '../../features/superAdmin/components/OrganizationTab.jsx';
import UsersPermissionsTab from '../../features/superAdmin/components/UsersPermissionsTab.jsx';
import SystemControlTab from '../../features/superAdmin/components/SystemControlTab.jsx';
import ChangeLogTab from '../../features/superAdmin/components/ChangeLogTab.jsx';
import { subscribeSystemRealtime } from '../../features/tickets/boards/realtime/boardSocket.js';
import { runSettingsGuardedTransition } from '../../features/settings/services/settingsNavigationGuard.js';

const DEFAULT_TREND_FILTER = {
    preset: '14d',
    appliedPreset: '14d',
    customRange: { from: '', to: '' },
    appliedCustomRange: null,
    validation: ''
};

const validateCustomRange = (customRange, maxDate) => {
    const { from, to } = customRange;
    if (!from || !to) {
        return 'יש לבחור תאריך התחלה ותאריך סיום.';
    }

    if (!formatCalendarDate(from) || !formatCalendarDate(to)) {
        return 'יש לבחור תאריכים תקינים.';
    }

    if (to < from) {
        return 'תאריך הסיום לא יכול להיות מוקדם מתאריך ההתחלה.';
    }

    if (maxDate && (from > maxDate || to > maxDate)) {
        return 'לא ניתן לבחור תאריך עתידי בטווח זה.';
    }

    return '';
};

const renderActiveTab = (activeTab, data, setActiveTab, overviewProps, onRefresh, scope) => {
    switch (activeTab) {
        case 'operations':
            return <PerformanceTab data={data} />;
        case 'organization':
            return <OrganizationTab data={data} onRefresh={onRefresh} />;
        case 'users':
            return <UsersPermissionsTab data={data} onRefresh={onRefresh} scope={scope} />;
        case 'control':
            return <SystemControlTab data={data} />;
        case 'audit':
            return <ChangeLogTab data={data} />;
        case 'overview':
        default:
            return <OverviewTab data={data} onOpenAttention={() => setActiveTab('control')} {...overviewProps} />;
    }
};

const SuperAdminPage = ({ guidedScope, guidedTab } = {}) => {
    const { activeTab, setActiveTab, scope, setScope } = useSuperAdminScope(guidedScope, guidedTab);
    const [trendFilter, setTrendFilter] = useState(DEFAULT_TREND_FILTER);
    const [runtime, setRuntime] = useState({ status: 'loading', data: null, error: '' });
    const [refreshRevision, setRefreshRevision] = useState(0);
    const scopeKey = JSON.stringify([scope.environmentId || '', scope.subEnvironmentId || '', scope.roomId || '']);

    const appliedTrendFilter = useMemo(() => ({
        preset: trendFilter.appliedPreset,
        customRange: trendFilter.appliedCustomRange
    }), [trendFilter.appliedCustomRange, trendFilter.appliedPreset]);
    useEffect(() => {
        const controller = new AbortController();
        let current = true;
        setRuntime((current) => ({ ...current, status: current.data ? 'refreshing' : 'loading', error: '' }));
        superAdminService.getAnalytics(scope, appliedTrendFilter, { signal: controller.signal })
            .then((data) => { if (current) setRuntime({ status: 'ready', data, scopeKey, error: '' }); })
            .catch((error) => {
                if (!current || error?.name === 'AbortError') return;
                const accessLost = error?.status === 401 || error?.status === 403;
                setRuntime((previous) => ({
                    ...previous, ...(accessLost ? { data: null, scopeKey: null } : {}),
                    status: 'error', error: error?.message || 'לא ניתן לטעון את מרכז השליטה.'
                }));
            });
        return () => { current = false; controller.abort(); };
    }, [scope.environmentId, scope.subEnvironmentId, scope.roomId, appliedTrendFilter, refreshRevision]);
    useEffect(() => subscribeSystemRealtime({
        onInvalidate: () => setRefreshRevision((value) => value + 1)
    }), []);

const data = runtime.data;
    const dataMatchesScope = runtime.scopeKey === scopeKey;
    const options = useMemo(() => superAdminService.getScopeOptions(scope, data?.organization), [scope, data?.organization]);

    const handleTrendPresetChange = (preset) => {
        if (preset === 'custom') {
            setTrendFilter((current) => ({
                ...current,
                preset,
                validation: ''
            }));
            return;
        }

        setTrendFilter((current) => ({
            ...current,
            preset,
            appliedPreset: preset,
            appliedCustomRange: null,
            validation: ''
        }));
    };

    const handleTrendCustomRangeChange = (field, value) => {
        setTrendFilter((current) => ({
            ...current,
            customRange: {
                ...current.customRange,
                [field]: value
            },
            validation: ''
        }));
    };

    const handleTrendApply = () => {
        const validation = validateCustomRange(trendFilter.customRange, israelToday());
        if (validation) {
            setTrendFilter((current) => ({
                ...current,
                validation
            }));
            return;
        }

        setTrendFilter((current) => ({
            ...current,
            preset: 'custom',
            appliedPreset: 'custom',
            appliedCustomRange: { ...current.customRange },
            validation: ''
        }));
    };

    const handleTrendReset = () => {
        setTrendFilter(DEFAULT_TREND_FILTER);
    };

    const overviewProps = {
        trendFilter,
        trendMaxDate: israelToday(),
        onTrendPresetChange: handleTrendPresetChange,
        onTrendCustomRangeChange: handleTrendCustomRangeChange,
        onTrendApply: handleTrendApply,
        onTrendReset: handleTrendReset
    };
    const changeTab = (tab) => runSettingsGuardedTransition(() => setActiveTab(tab));
    const refresh = () => setRefreshRevision((value) => value + 1);
    const retry = <button type="button" onClick={refresh} className="inquiry-control mt-2 rounded-lg px-3 py-1.5 text-sm font-bold">ניסיון נוסף</button>;

    if (!data && runtime.status === 'loading') {
        return <div dir="rtl" className="inquiry-page-surface flex h-full items-center justify-center text-sm font-black text-[var(--color-text-secondary)]">טוען נתוני מרכז שליטה...</div>;
    }
    if (!data && runtime.status === 'error') {
        return <div dir="rtl" className="inquiry-page-surface flex h-full items-center justify-center p-6"><div role="alert" className="rounded-2xl border border-red-300/40 bg-red-500/10 p-6 text-center"><h2 className="font-black text-[var(--color-text-primary)]">לא ניתן לטעון את מרכז השליטה</h2><p className="mt-2 text-sm text-[var(--color-text-secondary)]">{runtime.error}</p>{retry}</div></div>;
    }
    return (
        <div className="tamar-control-center-page inquiry-page-surface flex h-full min-h-0 flex-col overflow-hidden" dir="rtl">
            <SuperAdminHeader scopeLabel={dataMatchesScope ? data.scopeLabel : 'טוען את הטווח שנבחר…'} />
            <SuperAdminTabs activeTab={activeTab} onTabChange={changeTab} />
            <OrganizationalScopeSelector scope={scope} setScope={(updates) => runSettingsGuardedTransition(() => setScope(updates))}
                options={options} />
            <main className="min-h-0 flex-1 overflow-hidden p-2.5">
                {dataMatchesScope && runtime.status === 'error' && (
                    <div role="alert" className="mb-2 rounded-xl border border-red-300/40 bg-red-500/10 p-3 text-sm font-bold text-[var(--color-danger-text)] [overflow-wrap:anywhere]">{runtime.error}{retry}</div>
                )}
                {dataMatchesScope ? renderActiveTab(activeTab, data, changeTab, overviewProps, refresh, scope) : (
                    <div role={runtime.status === 'error' ? 'alert' : 'status'} className="flex h-full flex-col items-center justify-center text-sm font-bold text-[var(--color-text-secondary)]">
                        {runtime.status === 'error' ? <>{runtime.error}{retry}</> : 'טוען נתונים לטווח שנבחר…'}
                    </div>
                )}
            </main>
        </div>
    );
};

export default function ControlCenterPage(props = {}) {
    const navigation = useSuperAdminScope(props.guidedScope,props.guidedTab);
    if (props.guidedScope) return <SuperAdminPage {...props}/>;
    return <ManagementCenter navigation={navigation} admin={props.isSuperAdmin}
        legacy={<SuperAdminPage {...props}/>}/>;
}
