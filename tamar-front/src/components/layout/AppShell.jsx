import React, { useEffect, useMemo, useState } from 'react';
import AppRoutes from '../../app/AppRoutes.jsx';
import {
    loadLocalAuthenticationUi
} from '../../features/auth/runtimeAuthentication.js';
import {
    EnvironmentSelectionModal
} from '../../pages/HierarchyPage/index.js';
import { useSessionStore } from '../../store/session.store.js';
import ThemeControl from '../../features/theme/ThemeControl.jsx';
import {
    closeBoardSocket,
    refreshBoardSocketAccess,
    subscribeAccessRequestRealtime,
    subscribeOrganizationRealtime
} from '../../features/tickets/boards/realtime/boardSocket.js';
import {
    useExternalReceivedBadge
} from '../../features/tickets/hooks/useExternalReceivedBadge.js';
import ResponsiveNavigation from './ResponsiveNavigation.jsx';
import GlobalToastViewport from '../../features/notifications/GlobalToastViewport.jsx';
import useHierarchyDropdownPolish from '../../features/inquiries/hooks/useHierarchyDropdownPolish.js';
import { useItziAvailability } from '../../features/itzi/hooks/useItziAvailability.js';

const navItemsBase = [
    {
        id: 'super_admin',
        icon: 'shield',
        label: 'מרכז שליטה',
        superAdminOnly: true
    },
    { id: 'hierarchy', icon: 'pie', label: 'בחירת חדרים' },
    { id: 'dashboard', icon: 'barChart', label: 'דשבורד' },
    { id: 'new_complaint', icon: 'filePlus', label: 'פנייה חדשה' },
    { id: 'my_tasks', icon: 'checkCircle', label: 'המשימות שלי' },
    { id: 'open_complaints', icon: 'inbox', label: 'פניות פתוחות' },
    { id: 'intake_requests', icon: 'inbox', label: 'קבלת בקשות', intakeOnly: true },
    { id: 'history', icon: 'clock', label: 'היסטוריית פניות' },
    { id: 'external', icon: 'users', label: 'פניות חיצוניות' },
    {
        id: 'settings',
        icon: 'edit',
        label: 'הגדרות מערכת',
        managerOnly: true
    }
];

const managerRoles = new Set([
    'SUPER_ADMIN',
    'ENVIRONMENT_ADMIN',
    'SYSTEM_ADMIN',
    'ROOM_MANAGER'
]);

const LoadingGate = () => (
    <div
        className="flex min-h-screen w-full items-center justify-center bg-slate-50 text-slate-500 dark:bg-slate-950 dark:text-slate-300"
        dir="rtl"
    >
        <div className="rounded-2xl border border-slate-200 bg-white px-8 py-6 font-bold shadow-sm dark:border-slate-800 dark:bg-slate-900">
            מאמת את ההתחברות למערכת…
        </div>
    </div>
);

const ErrorGate = ({ message, onRetry }) => (
    <div
        className="flex min-h-screen w-full items-center justify-center bg-slate-50 px-5 dark:bg-slate-950"
        dir="rtl"
    >
        <section className="w-full max-w-lg rounded-3xl border border-red-100 bg-white p-8 text-slate-900 shadow-xl dark:border-red-900/40 dark:bg-slate-900 dark:text-slate-50">
            <h1 className="text-2xl font-black">לא ניתן לפתוח את תמר</h1>
            <p className="mt-3 leading-7 text-slate-500 dark:text-slate-300">
                {message}
            </p>
            <button
                type="button"
                onClick={onRetry}
                className="mt-6 h-11 rounded-xl bg-blue-600 px-6 font-bold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/30"
            >
                ניסיון נוסף
            </button>
        </section>
    </div>
);

function AppShell() {
    const currentUser = useSessionStore((state) => state.currentUser);
    const initializeRuntimeContext = useSessionStore((state) => state.initializeRuntimeContext);

    useEffect(() => {
        initializeRuntimeContext();
    }, [initializeRuntimeContext]);

    // Remount every session-owned hook (including Room subscriptions) when the
    // authenticated identity changes, even when its selected Room is unchanged.
    const identityKey = JSON.stringify([
        currentUser?.id || null,
        currentUser?.provider || null,
        currentUser?.subject || null
    ]);
    return <SessionShell key={identityKey} />;
}

function SessionShell() {
    useHierarchyDropdownPolish();
    const [localUi, setLocalUi] = useState(null);
    const hasSelectedRoom = useSessionStore(
        (state) => state.hasSelectedRoom
    );
    const currentView = useSessionStore((state) => state.currentView);
    const showEnvModal = useSessionStore((state) => state.showEnvModal);
    const organizationHierarchy = useSessionStore(
        (state) => state.organizationHierarchy
    );
    const authRuntimeMode = useSessionStore(
        (state) => state.authRuntimeMode
    );
    const authStatus = useSessionStore((state) => state.authStatus);
    const authError = useSessionStore((state) => state.authError);
    const hierarchyStatus = useSessionStore(
        (state) => state.hierarchyStatus
    );
    const hierarchyError = useSessionStore(
        (state) => state.hierarchyError
    );
    const memberships = useSessionStore((state) => state.memberships);
    const currentUser = useSessionStore((state) => state.currentUser);
    const capabilities = useSessionStore((state) => state.capabilities);
    const initializeRuntimeContext = useSessionStore(
        (state) => state.initializeRuntimeContext
    );
    const loginLocally = useSessionStore((state) => state.loginLocally);
    const resetLocalSession = useSessionStore(
        (state) => state.resetLocalSession
    );
    const confirmEnvironment = useSessionStore(
        (state) => state.confirmEnvironment
    );
    const selectRoom = useSessionStore((state) => state.selectRoom);
    const navigate = useSessionStore((state) => state.navigate);
    const browseEnvironmentRooms = useSessionStore((state) => state.browseEnvironmentRooms);
    const returnFromSuperAdmin = useSessionStore(
        (state) => state.returnFromSuperAdmin
    );
    const openEnvironmentModal = useSessionStore(
        (state) => state.openEnvironmentModal
    );
    const closeEnvironmentModal = useSessionStore(
        (state) => state.closeEnvironmentModal
    );
    const externalReceivedCount = useExternalReceivedBadge();
    const intakeAvailability = useItziAvailability();


    const isSuperAdmin = capabilities.manageSystem || memberships.some(
        (membership) => membership.role === 'SUPER_ADMIN'
    );
    const canManageUsers = capabilities.manageSystem || memberships.some(
        (membership) => managerRoles.has(membership.role)
    );
    const canManageSettings = canManageUsers;

    const navItems = useMemo(() => navItemsBase
        .filter((item) => (
            (!item.superAdminOnly || isSuperAdmin)
            && (!item.intakeOnly || intakeAvailability.enabled)
            && (
                !item.reviewerOnly
                || capabilities.reviewAccessRequests
            )
            && (!item.managerOnly || canManageSettings)
        ))
        .map((item) => (
            item.id === 'external'
                ? {
                    ...item,
                    badge: String(externalReceivedCount)
                }
                : item.id === 'intake_requests' ? { ...item, badge: intakeAvailability.error ? '!' : String(intakeAvailability.pendingCount ?? 0) } : item
        )), [
        canManageSettings,
        capabilities.reviewAccessRequests,
        externalReceivedCount,
        intakeAvailability.enabled,
        intakeAvailability.pendingCount,
        intakeAvailability.error,
        isSuperAdmin
    ]);

    useEffect(() => () => closeBoardSocket(), []);

    useEffect(() => {
        let active = true;
        const handleSocketAuthExpired = async () => {
            await initializeRuntimeContext({
                force: true,
                preserveAuthenticatedView: true
            });

            if (
                active && useSessionStore.getState().authStatus
                === 'authenticated'
            ) {
                refreshBoardSocketAccess();
            }
        };

        window.addEventListener(
            'tamar:socket-auth-expired',
            handleSocketAuthExpired
        );

        return () => {
            active = false;
            window.removeEventListener(
                'tamar:socket-auth-expired',
                handleSocketAuthExpired
            );
        };
    }, [initializeRuntimeContext]);

    useEffect(() => {
        let active = true;
        loadLocalAuthenticationUi().then((module) => {
            if (active && module) setLocalUi(module);
        });
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (authStatus !== 'authenticated') return undefined;
        let active = true;

        const refreshPermissions = async (payload = {}) => {
            if (
                payload?.userId
                && currentUser?.id
                && String(payload.userId)
                    !== String(currentUser.id)
            ) {
                return;
            }

            await initializeRuntimeContext({
                force: true,
                preserveAuthenticatedView: true
            });

            if (
                active && useSessionStore.getState().authStatus
                === 'authenticated'
            ) {
                refreshBoardSocketAccess();
            }
        };

        const unsubscribeAccess = subscribeAccessRequestRealtime({
            onPermissionsUpdated: refreshPermissions,
            onInvalidate: (payload) => {
                if (payload?.eventType === 'socket:reconnect') {
                    initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
                }
            }
        });
        const unsubscribeOrganization = subscribeOrganizationRealtime({
            onInvalidate: () => initializeRuntimeContext({
                force: true,
                preserveAuthenticatedView: true
            })
        });

        return () => {
            active = false;
            unsubscribeAccess?.();
            unsubscribeOrganization?.();
        };
    }, [authStatus, initializeRuntimeContext]);

    const localLoginVisible = (
        authRuntimeMode === 'local-personal-number'
        && [
            'local-login-required',
            'obtaining-token',
            'expired'
        ].includes(authStatus)
    );

    if (localLoginVisible) {
        if (!localUi?.LocalDevelopmentLogin) return <LoadingGate />;
        return (
            <localUi.LocalDevelopmentLogin
                busy={authStatus === 'obtaining-token'}
                error={authError}
                onLogin={loginLocally}
            />
        );
    }

    if (authStatus === 'initializing') return <LoadingGate />;
    if (authStatus !== 'authenticated') {
        return (
            <ErrorGate
                message={authError || 'ההתחברות אינה זמינה.'}
                onRetry={() => initializeRuntimeContext({ force: true })}
            />
        );
    }

    const showSidebar = hasSelectedRoom && ![
        'hierarchy',
        'user_management',
        'access_requests'
    ].includes(currentView);
    const isSuperAdminView = currentView === 'super_admin';
    const contextLoading = hierarchyStatus === 'loading';
    const LocalSessionResetButton = localUi?.LocalSessionResetButton;

    return (
        <div
            className={`tamar-v22-app-viewport inquiry-page-surface flex h-screen w-full overflow-hidden font-sans`}
            dir="rtl"
        >
            {showEnvModal && (
                <EnvironmentSelectionModal
                    environments={organizationHierarchy.environments}
                    rooms={organizationHierarchy.rooms}
                    loading={contextLoading}
                    error={authError || hierarchyError}
                    onRetry={() => initializeRuntimeContext({
                        force: true
                    })}
                    onConfirm={confirmEnvironment}
                    onClose={closeEnvironmentModal}
                />
            )}

            {showSidebar && (
                <ResponsiveNavigation
                    currentView={currentView}
                    navItems={navItems}
                    onNavigate={(view) => view === 'hierarchy' ? browseEnvironmentRooms({ preserveRoomScope: true }) : navigate(view)}
                    variant={isSuperAdminView ? 'superAdmin' : 'default'}
                    onReturnToEnvironment={returnFromSuperAdmin}
                    currentUser={currentUser}
                />
            )}

            {!showSidebar && currentView !== 'hierarchy' && (
                <div className="app-shell-theme-control">
                    <ThemeControl />
                </div>
            )}

            <main className={`tamar-v22-app-main flex-1 flex h-full min-w-0 flex-col overflow-hidden bg-transparent relative ${showSidebar ? 'tamar-v22-shell-main' : ''}`}>
                {hasSelectedRoom && intakeAvailability.error && intakeAvailability.error.status !== 403 && (
                    <div role="alert" data-testid="itzi-availability-error" className="m-2 flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-[var(--color-surface-raised)] px-3 py-2 text-xs text-[var(--color-text-primary)]">
                        <span>לא ניתן לבדוק את זמינות קבלת בקשות IT‑Zi. {intakeAvailability.error.message}</span>
                        <button type="button" className="font-bold underline" onClick={intakeAvailability.retry}>נסה שוב</button>
                    </div>
                )}
                {authRuntimeMode === 'local-personal-number'
                    && LocalSessionResetButton
                    && (
                        <LocalSessionResetButton
                            onReset={resetLocalSession}
                        />
                    )}
                <AppRoutes
                    currentView={currentView}
                    isSuperAdmin={isSuperAdmin}
                    canManageUsers={canManageUsers}
                    canManageSettings={canManageSettings}
                    onOpenAccessRequests={capabilities.reviewAccessRequests ? () => navigate('access_requests') : undefined}
                    onOpenEnvModal={openEnvironmentModal}
                    onOpenUserManagement={() => navigate(
                        'user_management'
                    )}
                    onRoomSelect={selectRoom}
                />
            </main>

            <GlobalToastViewport />
        </div>
    );
}

export default AppShell;
