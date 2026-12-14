import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { flushSync } from 'react-dom';
import { hasApplicationAccess, mayRequestApplicationAccess } from '../../features/auth/applicationAccess.js';
import AccessRequestsPage from '../../pages/AccessRequestsPage/AccessRequestsPage.jsx';
import AppRoutes from '../../app/AppRoutes.jsx';
import {
    loadLocalAuthenticationUi
} from '../../features/auth/runtimeAuthentication.js';
import {
    EnvironmentSelectionModal
} from '../../pages/HierarchyPage/index.js';
import { useSessionStore } from '../../store/session.store.js';
import { useServerConnection } from '../../features/tickets/boards/realtime/useServerConnection.js';
import { invalidateTicketPages } from '../../features/tickets/boards/api/ticketPageCache.js';
import ThemeControl from '../../features/theme/ThemeControl.jsx';
import {
    closeBoardSocket,
    refreshBoardSocketAccess,
    subscribeAccessRequestRealtime,
    subscribeOrganizationRealtime,
    subscribeTicketPageInvalidation
} from '../../features/tickets/boards/realtime/boardSocket.js';
import {
    useExternalReceivedBadge
} from '../../features/tickets/hooks/useExternalReceivedBadge.js';
import ResponsiveNavigation from './ResponsiveNavigation.jsx';
import useHierarchyDropdownPolish from '../../features/inquiries/hooks/useHierarchyDropdownPolish.js';
import { useItziAvailability } from '../../features/itzi/hooks/useItziAvailability.js';
import LiveDashboard from '../../features/dashboard/live/LiveDashboard.jsx';
import DashboardModeSwitch from '../../features/dashboard/live/DashboardModeSwitch.jsx';
import DataModePlacement from '../../features/dashboard/live/DataModePlacement.jsx';
import '../../features/dashboard/live/dashboardViewMode.css';
import LearningTour from '../../features/learning/LearningTour.jsx';
import LearningRequest, { WelcomeOffer } from '../../features/learning/LearningPage.jsx';
import { clearGuidance, openLearningCenter, useLearningStore } from '../../features/learning/learning.store.js';

const navItemsBase = [
    {
        id: 'super_admin',
        icon: 'shield',
        label: 'מרכז שליטה',
        managerOnly: true
    },
    { id: 'hierarchy', icon: 'pie', label: 'בחירת חדרים' },
    { id: 'dashboard', icon: 'barChart', label: 'דשבורד' },
    { id: 'new_complaint', icon: 'filePlus', label: 'פנייה חדשה' },
    { id: 'my_tasks', icon: 'checkCircle', label: 'המשימות שלי' },
    { id: 'open_complaints', icon: 'inbox', label: 'פניות פתוחות' },
    { id: 'intake_requests', icon: 'inbox', label: 'קבלת בקשות', intakeOnly: true },
    { id: 'history', icon: 'clock', label: 'היסטוריית פניות' },
    { id: 'external', icon: 'users', label: 'פניות חיצוניות' },
    { id: 'learning', icon: 'info', label: 'הדרכה' },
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

const roomSettingsScopeFields = {
    SUPER_ADMIN: 'systemId',
    ENVIRONMENT_ADMIN: 'environmentId',
    SYSTEM_ADMIN: 'subEnvironmentId',
    ROOM_MANAGER: 'id'
};

const LoadingGate = () => (
    <div
        className="flex min-h-screen w-full items-center justify-center bg-slate-50 text-slate-500 dark:bg-slate-950 dark:text-slate-300"
        dir="rtl"
    >
        <div className="rounded-2xl border border-slate-200 bg-white px-8 py-6 font-bold shadow-sm dark:border-slate-800 dark:bg-slate-900">
            בודק גישה לתמר…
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
        return () => useSessionStore.getState().markBrowserSessionStale();
    }, [initializeRuntimeContext]);
    useEffect(() => {
        const hide = event => {
            if (event.persisted) flushSync(() => useSessionStore.getState().markBrowserSessionStale());
        };
        window.addEventListener('pagehide', hide);
        return () => window.removeEventListener('pagehide', hide);
    }, []);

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
    const workingView = useSessionStore((state) => state.currentView);
    const showEnvModal = useSessionStore((state) => state.showEnvModal);
    const organizationHierarchy = useSessionStore(
        (state) => state.organizationHierarchy
    );
    const authRuntimeMode = useSessionStore(
        (state) => state.authRuntimeMode
    );
    const authStatus = useSessionStore((state) => state.authStatus);
    const authorizationStatus = useSessionStore(state => state.authorizationStatus);
    const connection = useServerConnection(hasApplicationAccess({ authStatus, authorizationStatus }));
    const accessRefreshError = useSessionStore(state => state.accessRefreshError);
    const roomAccessPending = useSessionStore(state => state.roomAccessPending);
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
    const guideRoom = useSessionStore(state => state.selectedRoom);
    const selectedRoomId = guideRoom?.id;
    useEffect(() => clearGuidance, []);
    const [routeParams, setRouteParams] = useSearchParams();
    const dashboardMode = routeParams.get('display') === 'live' ? 'live' : 'data';
    const setDashboardMode = mode => setRouteParams(previous => {
        const next = new URLSearchParams(previous);
        if (mode === 'live') next.set('display', 'live'); else next.delete('display');
        return next;
    });
    const [modeInitialPosition, setModeInitialPosition] = useState(null);
    useEffect(() => {
        const resetPosition = () => setModeInitialPosition(null);
        window.addEventListener('resize', resetPosition);
        return () => window.removeEventListener('resize', resetPosition);
    }, []);
    const guidedStep = useLearningStore(state => state.tour?.step);
    const currentView = guidedStep?.view || workingView;
    const learningRequest = useLearningStore(state => state.request);
    const activeDashboardMode = guidedStep ? (guidedStep.tab === 'live' ? 'live' : 'data') : dashboardMode;
    const liveDashboard = currentView === 'dashboard' && activeDashboardMode === 'live';
    useEffect(() => { setModeInitialPosition(null); }, [currentView, selectedRoomId]);


    const isSuperAdmin = capabilities.manageSystem || memberships.some(
        (membership) => membership.role === 'SUPER_ADMIN'
    );
    const canManageUsers = capabilities.manageSystem || memberships.some(
        (membership) => managerRoles.has(membership.role)
    );
    const canManageSettings = Boolean(guideRoom && (capabilities.globalAdministration || memberships.some((membership) => {
        const selectedScopeId = guideRoom[roomSettingsScopeFields[membership.role]];
        return selectedScopeId && selectedScopeId === membership.scopeId;
    })));

    const navItems = useMemo(() => navItemsBase
        .filter((item) => (
            (selectedRoomId || ['hierarchy', 'learning', 'super_admin'].includes(item.id))
            &&
            (!item.superAdminOnly || isSuperAdmin)
            && (!item.intakeOnly || intakeAvailability.enabled)
            && (
                !item.reviewerOnly
                || capabilities.reviewAccessRequests
            )
            && (!item.managerOnly || canManageUsers)
            && (item.id !== 'settings' || canManageSettings)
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
        canManageUsers,
        capabilities.reviewAccessRequests,
        externalReceivedCount,
        intakeAvailability.enabled,
        intakeAvailability.pendingCount,
        intakeAvailability.error,
        isSuperAdmin
        , selectedRoomId
    ]);

    useEffect(() => () => closeBoardSocket(), []);
    useEffect(() => useSessionStore.subscribe((next, previous) => {
        if (next.authorizationStatus !== previous.authorizationStatus || next.authStatus !== previous.authStatus
            || next.currentUser?.id !== previous.currentUser?.id || next.memberships !== previous.memberships
            || next.capabilities !== previous.capabilities) invalidateTicketPages();
    }), []);

    useEffect(() => {
        let active = true;
        const handleSocketAuthExpired = async () => {
            invalidateTicketPages();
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

        const localSessionChanged = () => {
            useSessionStore.getState().markBrowserSessionStale();
            closeBoardSocket();
            initializeRuntimeContext({ force: true });
        };
        const recheckAuthorization = () => {
            const session = useSessionStore.getState();
            if (session.authorizationStatus !== 'CHECKING') {
                // Only an explicit session-wide refusal emits this event. A pending
                // successful check from before that refusal cannot restore access.
                session.markBrowserSessionStale();
                initializeRuntimeContext({ force: true });
            }
        };
        window.addEventListener('tamar:authorization-recheck', recheckAuthorization);
        window.addEventListener('tamar:local-session-changed', localSessionChanged);
        window.addEventListener(
            'tamar:socket-auth-expired',
            handleSocketAuthExpired
        );

        return () => {
            active = false;
            window.removeEventListener('tamar:authorization-recheck', recheckAuthorization);
            window.removeEventListener('tamar:local-session-changed', localSessionChanged);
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
        }).catch(() => { /* The session store displays the configuration error. */ });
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

            invalidateTicketPages();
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

        const refreshVisible = () => {
            if (document.visibilityState === 'visible') initializeRuntimeContext({ preserveAuthenticatedView: true });
        };
        window.addEventListener('focus', refreshVisible);
        document.addEventListener('visibilitychange', refreshVisible);
        const timer = window.setInterval(() => initializeRuntimeContext({ preserveAuthenticatedView: true }), 60000);
        const unsubscribeAccess = subscribeAccessRequestRealtime({
            onPermissionsUpdated: refreshPermissions
        });
        const unsubscribeOrganization = subscribeOrganizationRealtime({
            onInvalidate: (payload) => initializeRuntimeContext({
                force: payload?.eventType !== 'socket:reconnect',
                preserveAuthenticatedView: true
            })
        });
        const unsubscribeTicketPages = subscribeTicketPageInvalidation(invalidateTicketPages);

        return () => {
            active = false;
            window.clearInterval(timer);
            window.removeEventListener('focus', refreshVisible);
            document.removeEventListener('visibilitychange', refreshVisible);
            unsubscribeAccess?.();
            unsubscribeOrganization?.();
            unsubscribeTicketPages();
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
                onRetry={() => authRuntimeMode === 'organizational-sso'
                    ? useSessionStore.getState().restoreOrganizationalSession()
                    : initializeRuntimeContext({ force: true })}
            />
        );
    }
    // Independent of the current route, history state, room selection or UI
    // navigation. Only the server's effective access decision admits the shell.
    const access = { authStatus, authorizationStatus };
    if (authorizationStatus === 'CHECKING') return <LoadingGate />;
    if (mayRequestApplicationAccess(access)) return (
        <div data-testid="application-access-gate" className="inquiry-page-surface h-screen overflow-hidden" dir="rtl">
            <AccessRequestsPage />
            {localUi?.LocalSessionResetButton && <localUi.LocalSessionResetButton onReset={resetLocalSession} />}
        </div>
    );
    if (!hasApplicationAccess(access)) return <ErrorGate message="למשתמש המחובר אין הרשאה פעילה במערכת תמר." onRetry={() => initializeRuntimeContext({ force: true })} />;

    const showSidebar = hasSelectedRoom && !liveDashboard && ![
        'hierarchy',
        'user_management',
        'access_requests'
    ].includes(currentView);
    const isSuperAdminView = currentView === 'super_admin';
    const contextLoading = hierarchyStatus === 'loading';
    const LocalSessionResetButton = localUi?.LocalSessionResetButton;
    const modeSwitch = <DashboardModeSwitch mode={activeDashboardMode} initialPosition={modeInitialPosition} onChange={(mode, position) => { if (position) setModeInitialPosition(position); setDashboardMode(mode); }} />;
    const dashboardModeControl = liveDashboard ? modeSwitch : <DataModePlacement initialPosition={modeInitialPosition}>{modeSwitch}</DataModePlacement>;

    return (
        <div
            className={`tamar-v22-app-viewport inquiry-page-surface flex h-screen w-full overflow-hidden font-sans`}
            dir="rtl"
        >
            {showEnvModal && !guidedStep && (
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
                    onNavigate={(view) => view === 'learning' ? openLearningCenter() : view === 'hierarchy' ? browseEnvironmentRooms({ preserveRoomScope: true }) : navigate(view)}
                    variant={isSuperAdminView ? 'superAdmin' : 'default'}
                    onReturnToEnvironment={returnFromSuperAdmin}
                    currentUser={currentUser}
                    selectedRoomId={selectedRoomId}
                />
            )}

            {!showSidebar && !liveDashboard && currentView !== 'hierarchy' && (
                <div className="app-shell-theme-control">
                    <ThemeControl />
                </div>
            )}

            <main data-tamar-working-surface className={`tamar-v22-app-main flex-1 flex h-full min-w-0 flex-col overflow-hidden bg-transparent relative ${showSidebar ? 'tamar-v22-shell-main' : ''} ${liveDashboard ? 'tamar-live-dashboard-main' : ''}`}>
                {hasSelectedRoom && (intakeAvailability.enabled || currentView === 'intake_requests') && intakeAvailability.error && intakeAvailability.error.status !== 403 && (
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
                {accessRefreshError && connection.api === 'ready' && !accessRefreshError.startsWith('החיבור לשרת אינו זמין') && <div role="status" className="p-2 text-sm">{accessRefreshError} <button type="button" className="underline" onClick={() => initializeRuntimeContext({ preserveAuthenticatedView: true })}>ניסיון נוסף</button></div>}
                {roomAccessPending ? <p role="status" className="p-4">מאמת את הגישה לתצוגה שנבחרה…</p> : liveDashboard ? <LiveDashboard apiDown={connection.api === 'down'} availability={intakeAvailability} modeControl={dashboardModeControl} /> : <AppRoutes key={selectedRoomId || 'directory'}
                    dashboardModeControl={dashboardModeControl}
                    intakeAvailability={intakeAvailability}
                    guidedStep={guidedStep}
                    guideRoom={guideRoom}
                    currentView={currentView}
                    isSuperAdmin={isSuperAdmin}
                    canManageUsers={canManageUsers}
                    canManageSettings={canManageSettings}
                    onOpenAccessRequests={capabilities.reviewAccessRequests ? () => navigate('access_requests') : undefined}
                    onOpenLearning={openLearningCenter}
                    onOpenEnvModal={openEnvironmentModal}
                    onOpenUserManagement={() => navigate(
                        'user_management'
                    )}
                    onRoomSelect={selectRoom}
                />}
            </main>

            <LearningTour />
            <LearningRequest />
            {hierarchyStatus === 'ready' && !roomAccessPending && currentUser?.id && !liveDashboard
                && !guidedStep && !learningRequest && <WelcomeOffer key={JSON.stringify([currentUser.id, workingView, selectedRoomId])}
                    userId={currentUser.id} view={workingView} />}
        </div>
    );
}

export default AppShell;
