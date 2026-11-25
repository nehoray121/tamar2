import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DEFAULT_SUPER_ADMIN_TAB, SUPER_ADMIN_TABS } from '../constants.js';
import { runSettingsGuardedTransition } from '../../settings/services/settingsNavigationGuard.js';

const tabIds = new Set(SUPER_ADMIN_TABS.map(tab => tab.id));

export function useSuperAdminScope(guidedScope, guidedTab) {
    const location = useLocation(), navigate = useNavigate();
    const tab = location.pathname.split('/')[2];
    const activeTab = tabIds.has(tab) ? tab : DEFAULT_SUPER_ADMIN_TAB;
    const scope = useMemo(() => {
        const params = new URLSearchParams(location.search);
        return { environmentId: params.get('environment') || '',
            subEnvironmentId: params.get('subEnvironment') || '', roomId: params.get('room') || '' };
    }, [location.search]);
    const change = useCallback((nextTab, nextScope) => runSettingsGuardedTransition(() => {
        if (guidedScope) return;
        const params = new URLSearchParams(location.search);
        for (const [key, value] of Object.entries({ environment: nextScope.environmentId,
            subEnvironment: nextScope.subEnvironmentId, room: nextScope.roomId })) {
            if (value) params.set(key, value); else params.delete(key);
        }
        const url = `/super-admin/${tabIds.has(nextTab) ? nextTab : DEFAULT_SUPER_ADMIN_TAB}${params.size ? `?${params}` : ''}`;
        if (url !== location.pathname + location.search) navigate(url, { state: location.state });
    }), [guidedScope, location, navigate]);
    const setActiveTab = useCallback(next => change(next, scope), [change, scope]);
    const setScope = useCallback(updates => change(activeTab,
        typeof updates === 'function' ? updates(scope) : { ...scope, ...updates }), [activeTab, change, scope]);
    return { activeTab: guidedTab || (guidedScope ? DEFAULT_SUPER_ADMIN_TAB : activeTab), setActiveTab,
        scope: guidedScope || scope, setScope };
}
