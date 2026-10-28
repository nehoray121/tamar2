import { runSettingsGuardedTransition } from '../features/settings/services/settingsNavigationGuard.js';
import { create } from 'zustand';
import { getRuntimeAuthentication } from '../features/auth/runtimeAuthentication.js';
import { loadRuntimeOrganizationContext } from '../features/rooms/services/runtimeOrganizationApi.js';
import { closeBoardSocket } from '../features/tickets/boards/realtime/boardSocket.js';
import { suspendAccessTokenProvider } from '../features/tickets/boards/api/authenticatedHttpClient.js';
import { findValidatedSelection, resolveSingleChoiceEntry } from '../features/rooms/services/hierarchyAutoEntry.js';

const isBrowser = typeof window !== 'undefined';
const selectionStorageKey = 'tamar:canonical-room-context:v1';
const navigationHistoryKey = 'tamarHierarchyNavigation';
const navigationIntents = new Set(['environments', 'directory', 'room']);
const directoryView = (value) => value === 'sub_envs' ? 'sub_envs' : 'rooms';
const getInitialView = () => (isBrowser && window.location.pathname.startsWith('/super-admin') ? 'super_admin' : 'hierarchy');
const initialView = getInitialView();
const defaultReturnView = initialView === 'super_admin' ? 'dashboard' : initialView;
const safeReturnViews = new Set([
    'hierarchy',
    'access_requests',
    'dashboard',
    'new_complaint',
    'my_tasks',
    'open_complaints',
    'intake_requests',
    'history',
    'external',
    'settings'
]);

const readHistoryNavigation = () => {
    if (!isBrowser || window.location.pathname.startsWith('/super-admin')) return null;
    const snapshot = window.history.state?.[navigationHistoryKey];
    // A room query is an explicit request, including an empty or stale ID. It
    // must never fall through to the single-room shortcut or stored context.
    if (window.location.search) {
        const params = new URLSearchParams(window.location.search);
        if (params.has('roomId')) {
            const validQuery = params.getAll('roomId').length === 1
                && params.getAll('environmentId').length <= 1
                && (!params.has('environmentId') || params.get('environmentId'));
            // Only this history entry's unchanged generated query represents an
            // automatic choice. A new/changed direct link is an explicit request.
            const generatedAutomaticQuery = validQuery && snapshot?.intent === 'room'
                && snapshot.roomEntryOrigin === 'automatic'
                && snapshot.roomId === params.get('roomId')
                && snapshot.environmentId === params.get('environmentId');
            return {
                intent: 'room', roomId: validQuery ? params.get('roomId') : null,
                environmentId: params.get('environmentId') || null,
                roomEntryOrigin: generatedAutomaticQuery ? 'automatic' : 'explicit',
                environmentEntryOrigin: generatedAutomaticQuery ? snapshot.environmentEntryOrigin || 'explicit' : 'explicit',
                view: validQuery && snapshot?.roomId === params.get('roomId') && snapshot?.view === 'intake_requests' ? 'intake_requests' : 'dashboard', directoryView: 'rooms'
            };
        }
    }
    return navigationIntents.has(snapshot?.intent) ? snapshot : null;
};

const navigationSnapshot = (selection, view, intent, hierarchyDirectoryView = 'rooms', roomEntryOrigin = 'explicit', environmentEntryOrigin = 'explicit') => ({
    intent,
    environmentId: selection.environment?.id || null,
    subEnvironmentId: selection.subEnvironment?.id || null,
    roomId: selection.room?.id || null,
    directoryRoomId: selection.directoryRoom?.id || null,
    roomEntryOrigin: intent === 'room' ? roomEntryOrigin : null,
    environmentEntryOrigin,
    directoryView: directoryView(hierarchyDirectoryView),
    // Room history restores its landing page, never a form with mount effects
    // such as reserving an inquiry number. In-session tabs remain in the store.
    view: intent === 'room' && view !== 'intake_requests' ? 'dashboard' : view
});

const syncViewUrl = (id, navigation = null, { replace = false } = {}) => {
    if (!isBrowser) return;
    let target;
    if (id === 'super_admin') {
        target = window.location.pathname.startsWith('/super-admin') ? `${window.location.pathname}${window.location.search}` : '/super-admin/overview';
    } else {
        const leavingAdministration = window.location.pathname.startsWith('/super-admin');
        const search = leavingAdministration ? '' : window.location.search;
        let query = '';
        if (search || navigation?.roomId) {
            const params = new URLSearchParams(search);
            params.delete('roomId');
            params.delete('environmentId');
            if (navigation?.intent === 'room' && navigation.roomId) {
                params.set('roomId', navigation.roomId);
                if (navigation.environmentId) params.set('environmentId', navigation.environmentId);
            }
            query = params.toString();
        }
        target = `${leavingAdministration ? '/' : window.location.pathname}${query ? `?${query}` : ''}${window.location.hash || ''}`;
    }
    const previous = window.history.state || {};
    const next = { ...previous, view: navigation?.intent === 'room' && !['super_admin', 'intake_requests'].includes(id) ? 'dashboard' : id };
    if (navigation) next[navigationHistoryKey] = navigation;
    else delete next[navigationHistoryKey];
    const unchanged = JSON.stringify(previous) === JSON.stringify(next)
        && `${window.location.pathname}${window.location.search}${window.location.hash || ''}` === target;
    if (unchanged) return;
    if (replace && window.history.replaceState) window.history.replaceState(next, '', target);
    else window.history.pushState(next, '', target);
};

const emptyHierarchy = Object.freeze({
    systems: [],
    environments: [],
    subEnvironments: [],
    rooms: []
});

const readStoredSelection = () => {
    if (!isBrowser) return null;
    try {
        const value = JSON.parse(window.sessionStorage?.getItem(selectionStorageKey) || 'null');
        return value && typeof value === 'object' ? value : null;
    } catch {
        return null;
    }
};

const persistSelection = (environment, room, subEnvironmentId = null, intent = null, hierarchyDirectoryView = 'rooms', environmentEntryOrigin = 'explicit', directoryRoomId = null) => {
    if (!isBrowser) return;
    try {
        if (!environment && !room && !intent) {
            window.sessionStorage?.removeItem(selectionStorageKey);
            return;
        }
        window.sessionStorage?.setItem(selectionStorageKey, JSON.stringify({
            environmentId: environment?.id || null,
            roomId: room?.id || null,
            directoryRoomId,
            subEnvironmentId: room?.subEnvironmentId || subEnvironmentId || null,
            ...(intent ? { intent, directoryView: directoryView(hierarchyDirectoryView), environmentEntryOrigin } : {})
        }));
    } catch {
        // Browser storage may be disabled. It must not turn valid login into failure.
    }
};

const roomViews = new Set([
    'dashboard', 'new_complaint', 'my_tasks', 'open_complaints',
    'history', 'external', 'settings', 'intake_requests'
]);
const entryState = (selection) => ({
    selectedEnvironment: selection.environment,
    selectedRoom: selection.room,
    // Directory preview is an explicit, transient choice, never restored history.
    hierarchyPreviewRoomId: null,
    hierarchyDirectoryRoomId: selection.directoryRoom?.id || null,
    hierarchySubEnvironmentId: selection.subEnvironment?.id || null,
    hasSelectedEnv: Boolean(selection.environment),
    hasSelectedRoom: Boolean(selection.room)
});
const navigationEntry = (selection, view, intent, hierarchyDirectoryView = 'rooms', options, roomEntryOrigin = 'explicit', environmentEntryOrigin = 'explicit') => {
    clearPendingBrowserNavigation();
    persistSelection(selection.environment, selection.room, selection.subEnvironment?.id, intent, hierarchyDirectoryView, environmentEntryOrigin, selection.directoryRoom?.id);
    syncViewUrl(view, navigationSnapshot(selection, view, intent, hierarchyDirectoryView, roomEntryOrigin, environmentEntryOrigin), options);
    return {
        ...entryState(selection),
        hierarchyNavigationIntent: intent,
        hierarchyRoomEntryOrigin: intent === 'room' ? roomEntryOrigin : null,
        hierarchyEnvironmentEntryOrigin: environmentEntryOrigin,
        hierarchyDirectoryView: directoryView(hierarchyDirectoryView),
        hierarchyAutoEntryPaused: intent !== 'room',
        currentView: view,
        showEnvModal: view === 'hierarchy' && !selection.environment
    };
};
const clearedEntryState = () => ({
    ...entryState({ environment: null, subEnvironment: null, room: null }),
    hierarchyAutoEntryPaused: false,
    hierarchyNavigationIntent: null,
    hierarchyRoomEntryOrigin: null,
    hierarchyEnvironmentEntryOrigin: null,
    hierarchyDirectoryView: 'rooms'
});
const mayChooseHierarchy = (state) => state.authStatus === 'authenticated'
    && state.hierarchyStatus === 'ready' && !state.hierarchyError;

const localLoginError = (error) => {
    if (error?.code === 'LOCAL_PERSONAL_NUMBER_INVALID') return 'המספר האישי המקומי אינו בפורמט תקין.';
    if (error?.code === 'LOCAL_IDP_UNAVAILABLE') return 'שירות ההזדהות המקומי אינו זמין.';
    if (error?.code === 'LOCAL_RATE_LIMITED') return 'בוצעו ניסיונות רבים מדי. יש להמתין דקה ולנסות שוב.';
    return 'לא ניתן להפיק אסימון פיתוח מקומי מאובטח.';
};

const classifyAuthenticationFailure = (error, runtimeMode) => {
    if (error?.code === 'USER_DISABLED') {
        return { status: 'forbidden', message: 'המשתמש המחובר אינו פעיל במערכת תמר.' };
    }
    if (error?.code === 'AUTH_TOKEN_UNAVAILABLE') {
        return {
            status: runtimeMode === 'local-personal-number' ? 'local-login-required' : 'unavailable',
            message: runtimeMode === 'local-personal-number'
                ? ''
                : 'לא נמצא חיבור SSO ארגוני פעיל. יש להתחבר מחדש למערכת.'
        };
    }
    if (error?.status === 401) {
        return {
            status: 'expired',
            message: runtimeMode === 'local-personal-number'
                ? 'תוקף ההתחברות המקומית פג. יש להזין מחדש את מספר הפיתוח הסינתטי.'
                : 'תוקף ההתחברות הארגונית פג. יש להתחבר מחדש למערכת.'
        };
    }
    if (error?.status === 403) {
        return { status: 'forbidden', message: 'למשתמש המחובר אין הרשאה לפעולה זו.' };
    }
    return {
        status: 'failed',
        message: 'לא ניתן לאמת את ההתחברות כעת. יש לבדוק את החיבור ולנסות שוב.'
    };
};

let initializationPromise = null;
let initializationSequence = 0;
let organizationalRuntime = null;
let organizationalSessionGeneration = 0;
let pendingBrowserNavigation = null;
let hierarchyNavigationGeneration = 0;
const clearPendingBrowserNavigation = () => {
    hierarchyNavigationGeneration += 1;
    pendingBrowserNavigation = null;
};

export const useSessionStore = create((set, get) => ({
    hasSelectedEnv: initialView === 'super_admin',
    hasSelectedRoom: initialView === 'super_admin',
    selectedEnvironment: null,
    selectedRoom: null,
    hierarchyPreviewRoomId: null,
    hierarchyDirectoryRoomId: null,
    hierarchySubEnvironmentId: null,
    hierarchyAutoEntryPaused: false,
    hierarchyNavigationIntent: null,
    hierarchyRoomEntryOrigin: null,
    hierarchyEnvironmentEntryOrigin: null,
    hierarchyDirectoryView: 'rooms',
    organizationHierarchy: emptyHierarchy,
    authRuntimeMode: 'unknown',
    authStatus: 'initializing',
    authError: '',
    hierarchyStatus: 'idle',
    hierarchyError: '',
    currentView: initialView,
    superAdminReturnView: defaultReturnView,
    showEnvModal: false,
    isAdmin: false,
    currentUser: null,
    memberships: [],
    capabilities: {},
    initializeRuntimeContext: ({ force = false, preserveAuthenticatedView = false } = {}) => {
        if (initializationPromise && !force) return initializationPromise;
        const sequence = ++initializationSequence;
        const preserveView = preserveAuthenticatedView && get().authStatus === 'authenticated';
        set({
            authStatus: preserveView ? 'authenticated' : 'initializing',
            authError: '',
            hierarchyStatus: preserveView ? 'loading' : 'idle',
            hierarchyError: '',
            ...(preserveView ? {} : { showEnvModal: false })
        });
        initializationPromise = getRuntimeAuthentication().then(async (runtime) => {
            if (sequence !== initializationSequence) return;
            if (runtime.mode === 'organizational-sso') organizationalRuntime = runtime;
            set({ authRuntimeMode: runtime.mode });
            if (runtime.mode === 'local-personal-number' && !runtime.hasAccessToken()) {
                clearPendingBrowserNavigation();
                set({
                    ...clearedEntryState(),
                    authStatus: 'local-login-required',
                    hierarchyStatus: 'idle',
                    organizationHierarchy: emptyHierarchy
                });
                return;
            }

            set({ hierarchyStatus: 'loading' });
            // Start independent profile discovery on initialization and session refresh.
            // Its result is never merged into currentUser, memberships or capabilities.
            void runtime.refreshProfile?.();
            const { authState, hierarchy } = await loadRuntimeOrganizationContext();
            if (sequence !== initializationSequence) return;

            if (authState.status !== 'AUTHORIZED') {
                clearPendingBrowserNavigation();
                const mayRequestAccess = authState.status === 'ACCESS_REQUEST_PENDING'
                    || (authState.status === 'ACCESS_REQUIRED' && ['NO_ACTIVE_MEMBERSHIPS', 'USER_NOT_PROVISIONED'].includes(authState.reason));
                if (mayRequestAccess) {
                    persistSelection(null, null);
                    set({
                        authStatus: 'authenticated',
                        authError: '',
                        hierarchyStatus: 'ready',
                        organizationHierarchy: emptyHierarchy,
                        currentUser: authState.user || authState.identity || null,
                        memberships: [],
                        capabilities: {},
                        isAdmin: false,
                        ...clearedEntryState(),
                        currentView: 'access_requests',
                        showEnvModal: false
                    });
                    return;
                }
                if (runtime.mode === 'local-personal-number' && authState.reason === 'USER_NOT_PROVISIONED') {
                    runtime.clear();
                    set({
                        ...clearedEntryState(),
                        authStatus: 'local-login-required',
                        authError: 'לא נמצא משתמש מקומי תואם בתמר.',
                        hierarchyStatus: 'idle',
                        organizationHierarchy: emptyHierarchy,
                        currentUser: null,
                        memberships: [],
                        capabilities: {},
                        isAdmin: false
                    });
                    return;
                }
                const message = 'למשתמש המחובר אין הרשאה פעילה במערכת תמר.';
                set({
                    ...clearedEntryState(),
                    authStatus: 'forbidden',
                    authError: message,
                    hierarchyStatus: 'ready',
                    organizationHierarchy: emptyHierarchy,
                    currentUser: authState.user || authState.identity || null,
                    memberships: [],
                    capabilities: {},
                    isAdmin: false
                });
                return;
            }

            const current = get();
            const isSuperAdminView = current.currentView === 'super_admin';
            const enteringFromAccessGate = current.currentView === 'access_requests' && current.memberships.length === 0;
            const currentSelection = {
                environmentId: current.selectedEnvironment?.id,
                roomId: current.selectedRoom?.id,
                directoryRoomId: current.hierarchyDirectoryRoomId,
                subEnvironmentId: current.selectedRoom?.subEnvironmentId || current.hierarchySubEnvironmentId,
                intent: current.hierarchyNavigationIntent,
                roomEntryOrigin: current.hierarchyRoomEntryOrigin,
                environmentEntryOrigin: current.hierarchyEnvironmentEntryOrigin,
                directoryView: current.hierarchyDirectoryView,
                view: current.currentView
            };
            const hasCurrentSelection = currentSelection.environmentId || currentSelection.roomId;
            const stored = readStoredSelection();
            const requested = hasCurrentSelection || preserveView || current.hierarchyAutoEntryPaused || current.hierarchyNavigationIntent
                ? currentSelection : readHistoryNavigation() || (['environments', 'directory'].includes(stored?.intent) ? stored : null);
            const automaticRoomRequest = requested?.intent === 'room' && requested.roomEntryOrigin === 'automatic';
            const automaticEnvironmentRequest = requested?.environmentEntryOrigin === 'automatic';
            const automaticRequest = automaticRoomRequest || automaticEnvironmentRequest;
            const explicitNavigation = navigationIntents.has(requested?.intent) && !automaticRequest;
            const preserveBrowsing = !enteringFromAccessGate && (preserveView || (current.hierarchyAutoEntryPaused && !automaticRequest) || isSuperAdminView || explicitNavigation);
            // Only a completed authenticated load may start the automatic chain.
            // Background refreshes and explicit back/switch actions do not navigate.
            const selection = preserveBrowsing
                ? findValidatedSelection(hierarchy, requested)
                : resolveSingleChoiceEntry(hierarchy, automaticEnvironmentRequest ? {} : automaticRoomRequest ? { environmentId: requested.environmentId } : requested, authState.capabilities?.organizationHierarchy);
            let nextView = current.currentView;
            if (!isSuperAdminView) {
                if (requested?.view === 'intake_requests' && selection.room && !preserveView) {
                    // The intake page is read-only on mount. Restore its validated
                    // room even when initial single-room entry was automatic.
                    nextView = 'intake_requests';
                } else if (explicitNavigation && !preserveView) {
                    nextView = requested.intent === 'room' && selection.room ? requested.view === 'intake_requests' ? 'intake_requests' : 'dashboard' : 'hierarchy';
                } else if (!preserveBrowsing && ['hierarchy', 'access_requests'].includes(nextView)) {
                    nextView = selection.room ? 'dashboard' : 'hierarchy';
                } else if (roomViews.has(nextView) && !selection.room) {
                    nextView = 'hierarchy';
                }
            }
            const hierarchySubEnvironmentId = selection.subEnvironment?.id || null;
            const hierarchyNavigationIntent = selection.room ? 'room' : selection.environment ? 'directory' : 'environments';
            const hierarchyRoomEntryOrigin = selection.room
                ? (preserveBrowsing ? (automaticRoomRequest ? 'automatic' : 'explicit') : 'automatic')
                : null;
            const hierarchyEnvironmentEntryOrigin = preserveBrowsing
                ? requested?.environmentEntryOrigin || 'explicit'
                : automaticEnvironmentRequest || !requested?.environmentId ? 'automatic' : 'explicit';
            const hierarchyDirectoryView = directoryView(requested?.directoryView);
            persistSelection(selection.environment, selection.room, hierarchySubEnvironmentId, hierarchyNavigationIntent, hierarchyDirectoryView, hierarchyEnvironmentEntryOrigin, selection.directoryRoom?.id);
            const memberships = authState.memberships || [];
            const capabilities = authState.capabilities || {};
            const hierarchyAuthority = capabilities.organizationHierarchy || {};
            const canCreateFirstRoom = hierarchyAuthority.canCreateRoom || hierarchyAuthority.canCreateSubEnvironment || hierarchyAuthority.canCreateEnvironment;
            const needsRoomAccess = hierarchy.rooms.length === 0 && !selection.environment && hierarchy.environments.length === 0 && !canCreateFirstRoom;
            if (needsRoomAccess) nextView = 'access_requests';
            else if (current.currentView === 'access_requests' && current.organizationHierarchy.rooms.length === 0 && hierarchy.rooms.length > 0) nextView = selection.room ? 'dashboard' : 'hierarchy';
            syncViewUrl(nextView, navigationSnapshot(selection, nextView, hierarchyNavigationIntent, hierarchyDirectoryView, hierarchyRoomEntryOrigin, hierarchyEnvironmentEntryOrigin), { replace: true });
            set({
                authStatus: 'authenticated',
                authError: '',
                hierarchyStatus: 'ready',
                hierarchyError: '',
                organizationHierarchy: hierarchy,
                currentUser: authState.user || authState.identity || null,
                memberships,
                capabilities,
                isAdmin: Boolean(capabilities.manageSystem),
                ...entryState(selection),
                hierarchySubEnvironmentId,
                hierarchyNavigationIntent,
                hierarchyRoomEntryOrigin,
                hierarchyEnvironmentEntryOrigin,
                hierarchyDirectoryView,
                hierarchyAutoEntryPaused: hierarchyNavigationIntent !== 'room',
                currentView: nextView,
                hasSelectedEnv: Boolean(selection.environment) || isSuperAdminView,
                hasSelectedRoom: Boolean(selection.room) || isSuperAdminView,
                showEnvModal: !needsRoomAccess && !isSuperAdminView && (
                    (preserveBrowsing && current.showEnvModal)
                    || (nextView === 'hierarchy' && !selection.environment)
                )
            });
            if (pendingBrowserNavigation) {
                const pending = pendingBrowserNavigation;
                pendingBrowserNavigation = null;
                // Refresh validates authority; the queued user navigation still
                // goes through the editor's transition guard afterwards.
                get().restoreHierarchyNavigation(pending);
            }
        }).catch(async (error) => {
            if (sequence !== initializationSequence || error?.name === 'AbortError') return;
            const runtime = await getRuntimeAuthentication();
            if (sequence !== initializationSequence) return;
            const failure = classifyAuthenticationFailure(error, runtime.mode);
            clearPendingBrowserNavigation();
            if (runtime.mode === 'local-personal-number' && ['expired', 'local-login-required'].includes(failure.status)) {
                runtime.clear();
            }
            set({
                ...clearedEntryState(),
                authRuntimeMode: runtime.mode,
                authStatus: failure.status,
                authError: failure.message,
                hierarchyStatus: 'error',
                hierarchyError: failure.message,
                organizationHierarchy: emptyHierarchy,
                currentUser: null,
                memberships: [],
                capabilities: {},
                isAdmin: false,
                showEnvModal: false
            });
        }).finally(() => {
            if (sequence === initializationSequence) initializationPromise = null;
        });
        return initializationPromise;
    },
    loginLocally: async (personalNumber) => {
        clearPendingBrowserNavigation();
        set({ authStatus: 'obtaining-token', authError: '', hierarchyError: '', hierarchyAutoEntryPaused: false });
        try {
            const runtime = await getRuntimeAuthentication();
            if (runtime.mode !== 'local-personal-number') throw Object.assign(new Error('Local mode is disabled'), { code: 'LOCAL_IDP_UNAVAILABLE' });
            await runtime.login(personalNumber);
            initializationPromise = null;
            await get().initializeRuntimeContext({ force: true });
            return get().authStatus === 'authenticated';
        } catch (error) {
            set({
                authStatus: 'local-login-required',
                authError: localLoginError(error),
                hierarchyStatus: 'idle',
                hierarchyError: ''
            });
            return false;
        }
    },
    // Provider account/session loss has already happened. Block authority before
    // any await and independently of user navigation or unsaved-settings guards.
    invalidateOrganizationalSession: () => {
        if (get().authRuntimeMode === 'local-personal-number') return false;
        clearPendingBrowserNavigation();
        organizationalSessionGeneration += 1;
        const sequence = ++initializationSequence;
        initializationPromise = null;
        if (organizationalRuntime) organizationalRuntime.clear();
        else suspendAccessTokenProvider();
        closeBoardSocket();
        const completion = getRuntimeAuthentication().then((runtime) => {
            if (sequence !== initializationSequence) return false;
            if (runtime.mode !== 'organizational-sso') return false;
            organizationalRuntime = runtime;
            runtime.clear();
            return { invalidated: true };
        });
        persistSelection(null, null);
        syncViewUrl('hierarchy');
        set({
            authStatus: 'unavailable', authError: 'החיבור לתמר הסתיים.',
            hierarchyStatus: 'idle', hierarchyError: '',
            organizationHierarchy: emptyHierarchy, currentUser: null,
            memberships: [], capabilities: {}, isAdmin: false,
            ...clearedEntryState(), showEnvModal: false, currentView: 'hierarchy'
        });
        return completion;
    },
    logoutOrganizationalSession: () => {
        const requestedGeneration = organizationalSessionGeneration;
        return runSettingsGuardedTransition(async () => {
            const runtime = await getRuntimeAuthentication();
            if (requestedGeneration !== organizationalSessionGeneration || runtime.mode !== 'organizational-sso') return false;
            organizationalRuntime = runtime;
            const invalidation = get().invalidateOrganizationalSession();
            const sequence = initializationSequence;
            await invalidation;
            if (sequence !== initializationSequence) return false;
            return runtime.logout();
        });
    },
    restoreOrganizationalSession: async () => {
        if (get().authRuntimeMode === 'local-personal-number') return;
        clearPendingBrowserNavigation();
        organizationalSessionGeneration += 1;
        const sequence = ++initializationSequence;
        initializationPromise = null;
        const runtime = await getRuntimeAuthentication();
        if (sequence !== initializationSequence) return false;
        if (runtime.mode !== 'organizational-sso') return;
        organizationalRuntime = runtime;
        const restored = await runtime.restore();
        if (sequence !== initializationSequence || restored === false) return false;
        return get().initializeRuntimeContext({ force: true });
    },
    resetLocalSession: () => runSettingsGuardedTransition(async () => {
        const runtime = await getRuntimeAuthentication();
        if (runtime.mode !== 'local-personal-number') return;
        clearPendingBrowserNavigation();
        initializationSequence += 1;
        initializationPromise = null;
        if (typeof runtime.logout === 'function') {
            await runtime.logout();
        } else {
            runtime.clear();
        }
        closeBoardSocket();
        persistSelection(null, null);
        syncViewUrl('hierarchy');
        set({
            authRuntimeMode: runtime.mode,
            authStatus: 'local-login-required',
            authError: '',
            hierarchyStatus: 'idle',
            hierarchyError: '',
            organizationHierarchy: emptyHierarchy,
            currentUser: null,
            memberships: [],
            capabilities: {},
            isAdmin: false,
            ...clearedEntryState(),
            showEnvModal: false,
            currentView: 'hierarchy'
        });
    }),
    confirmEnvironment: (environment) => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state)) return {};
        const canonical = findValidatedSelection(state.organizationHierarchy, { environmentId: environment?.id, intent: 'directory' });
        if (!canonical.environment) return {};
        const selection = resolveSingleChoiceEntry(state.organizationHierarchy, { environmentId: canonical.environment.id }, state.capabilities?.organizationHierarchy);
        return navigationEntry(selection, selection.room ? 'dashboard' : 'hierarchy', selection.room ? 'room' : 'directory', 'rooms', undefined, 'automatic');
    })),
    openSubEnvironment: (subEnvironment) => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state) || state.showEnvModal) return {};
        const requested = { environmentId: state.selectedEnvironment?.id, subEnvironmentId: subEnvironment?.id, intent: 'directory' };
        const selection = findValidatedSelection(state.organizationHierarchy, requested);
        if (!selection.subEnvironment) return {};
        return navigationEntry(selection, 'hierarchy', 'directory');
    })),
    browseSubEnvironments: () => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state) || state.showEnvModal) return {};
        const selection = findValidatedSelection(state.organizationHierarchy, { environmentId: state.selectedEnvironment?.id, intent: 'directory' });
        if (!selection.environment) return {};
        return navigationEntry(selection, 'hierarchy', 'directory', 'sub_envs');
    })),
    browseEnvironmentRooms: ({ preserveRoomScope = false } = {}) => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state) || state.showEnvModal) return {};
        const selection = findValidatedSelection(state.organizationHierarchy, {
            environmentId: state.selectedEnvironment?.id,
            subEnvironmentId: preserveRoomScope ? state.selectedRoom?.subEnvironmentId || state.hierarchySubEnvironmentId : null,
            intent: 'directory', directoryRoomId: state.selectedRoom?.id || state.hierarchyDirectoryRoomId
        });
        if (!selection.environment) return {};
        return navigationEntry(selection, 'hierarchy', 'directory');
    })),
    selectDirectoryRoom: (roomId) => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state) || state.currentView !== 'hierarchy' || state.showEnvModal || state.hierarchyDirectoryView !== 'rooms') return {};
        const selection = findValidatedSelection(state.organizationHierarchy, {
            environmentId: state.selectedEnvironment?.id, subEnvironmentId: state.hierarchySubEnvironmentId,
            intent: 'directory', directoryRoomId: roomId
        });
        if (!selection.directoryRoom) return {};
        return { hierarchyPreviewRoomId: selection.directoryRoom.id };
    })),
    selectRoom: (room) => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state) || state.showEnvModal) return {};
        const selection = findValidatedSelection(state.organizationHierarchy, { roomId: room?.id });
        if (!selection.room) return {};
        if (state.selectedEnvironment && state.selectedEnvironment.id !== selection.environment.id) return {};
        if (room.environmentId && room.environmentId !== selection.environment.id) return {};
        if (room.subEnvironmentId && room.subEnvironmentId !== selection.subEnvironment.id) return {};
        return navigationEntry(selection, 'dashboard', 'room');
    })),
    navigate: (id) => runSettingsGuardedTransition(() => set((state) => {
        if (id === 'hierarchy') {
            return navigationEntry({ environment: null, subEnvironment: null, room: null }, 'hierarchy', 'environments');
        }
        clearPendingBrowserNavigation();
        const selection = findValidatedSelection(state.organizationHierarchy, {
            environmentId: state.selectedEnvironment?.id, roomId: state.selectedRoom?.id,
            directoryRoomId: state.hierarchyDirectoryRoomId,
            subEnvironmentId: state.selectedRoom?.subEnvironmentId || state.hierarchySubEnvironmentId,
            intent: state.hierarchyNavigationIntent
        });
        if (id === 'super_admin' || id === 'intake_requests' || state.currentView === 'intake_requests'
            || (isBrowser && window.location.pathname.startsWith('/super-admin'))) {
            syncViewUrl(id, navigationSnapshot(selection, id, state.hierarchyNavigationIntent, state.hierarchyDirectoryView, state.hierarchyRoomEntryOrigin, state.hierarchyEnvironmentEntryOrigin));
        }
        const shouldStoreReturnView = id === 'super_admin' && safeReturnViews.has(state.currentView);
        return {
            currentView: id,
            superAdminReturnView: shouldStoreReturnView ? state.currentView : state.superAdminReturnView,
            hasSelectedRoom: id === 'super_admin' ? true : (id === 'hierarchy' ? Boolean(state.selectedRoom) : state.hasSelectedRoom),
            selectedRoom: state.selectedRoom,
            hasSelectedEnv: id === 'super_admin' ? true : (id === 'hierarchy' ? Boolean(state.selectedEnvironment) : state.hasSelectedEnv),
            showEnvModal: id === 'super_admin' ? false : (id === 'hierarchy' ? !state.selectedEnvironment : state.showEnvModal)
        };
    })),
    returnFromSuperAdmin: () => set((state) => {
        const requested = {
            environmentId: state.selectedEnvironment?.id,
            roomId: state.selectedRoom?.id,
            directoryRoomId: state.hierarchyDirectoryRoomId,
            subEnvironmentId: state.selectedRoom?.subEnvironmentId || state.hierarchySubEnvironmentId,
            intent: state.hierarchyNavigationIntent
        };
        const selection = state.hierarchyAutoEntryPaused || !mayChooseHierarchy(state)
            ? findValidatedSelection(state.organizationHierarchy, requested)
            : resolveSingleChoiceEntry(state.organizationHierarchy, requested, state.capabilities?.organizationHierarchy);
        let nextView = safeReturnViews.has(state.superAdminReturnView)
            ? state.superAdminReturnView : (selection.room ? 'dashboard' : 'hierarchy');
        if (roomViews.has(nextView) && !selection.room) nextView = 'hierarchy';
        const intent = selection.room ? 'room' : selection.environment ? 'directory' : 'environments';
        return {
            ...navigationEntry(selection, nextView, intent, state.hierarchyDirectoryView, undefined, state.hierarchyRoomEntryOrigin || 'automatic', state.hierarchyEnvironmentEntryOrigin || 'automatic'),
            hierarchySubEnvironmentId: state.hierarchyAutoEntryPaused
                ? findValidatedSelection(state.organizationHierarchy, {
                    environmentId: selection.environment?.id,
                    subEnvironmentId: state.hierarchySubEnvironmentId
                }).subEnvironment?.id || null
                : selection.subEnvironment?.id || null,
            currentView: nextView,
            showEnvModal: nextView === 'hierarchy' && !selection.environment
        };
    }),
    restoreHierarchyNavigation: (pending = null) => {
        if (!isBrowser) return false;
        const generation = pending?.generation ?? hierarchyNavigationGeneration;
        const principalId = pending?.principalId ?? get().currentUser?.id ?? null;
        if (generation !== hierarchyNavigationGeneration || (principalId && principalId !== get().currentUser?.id)) return false;
        const administrative = pending?.administrative ?? window.location.pathname.startsWith('/super-admin');
        const requestedUrl = pending?.requestedUrl || `${window.location.pathname}${window.location.search}${window.location.hash || ''}`;
        const requested = pending?.selection || readHistoryNavigation() || { intent: 'environments', directoryView: 'rooms' };
        if (!mayChooseHierarchy(get())) {
            // A Back event during an authenticated hierarchy refresh is applied
            // against the refreshed, authorized objects when that load completes.
            pendingBrowserNavigation = { administrative, requestedUrl, selection: requested, generation, principalId };
            return false;
        }
        let applied = false;
        const result = runSettingsGuardedTransition(() => {
            if (!mayChooseHierarchy(get()) || generation !== hierarchyNavigationGeneration
                || (principalId && principalId !== get().currentUser?.id)) return false;
            applied = true;
            pendingBrowserNavigation = null;
            set((state) => {
                if (administrative) {
                    clearPendingBrowserNavigation();
                    window.history.replaceState?.({ ...window.history.state, view: 'super_admin' }, '', requestedUrl);
                    return {
                        currentView: 'super_admin', showEnvModal: false,
                        hasSelectedEnv: true, hasSelectedRoom: true,
                        superAdminReturnView: safeReturnViews.has(state.currentView) ? state.currentView : state.superAdminReturnView
                    };
                }
                const automaticRoomRequest = requested.intent === 'room' && requested.roomEntryOrigin === 'automatic';
                const automaticEnvironmentRequest = requested.environmentEntryOrigin === 'automatic';
                const selection = automaticRoomRequest || automaticEnvironmentRequest
                    ? resolveSingleChoiceEntry(state.organizationHierarchy, automaticEnvironmentRequest ? {} : { environmentId: requested.environmentId }, state.capabilities?.organizationHierarchy)
                    : findValidatedSelection(state.organizationHierarchy, requested);
                const intent = selection.room ? 'room' : selection.environment ? 'directory' : 'environments';
                const view = selection.room ? requested.view === 'intake_requests' ? 'intake_requests' : 'dashboard' : 'hierarchy';
                window.history.replaceState?.(window.history.state, '', requestedUrl);
                return navigationEntry(selection, view, intent, requested.directoryView, { replace: true }, automaticRoomRequest || automaticEnvironmentRequest ? 'automatic' : 'explicit', automaticEnvironmentRequest ? 'automatic' : 'explicit');
            });
            return true;
        });
        if (!applied) {
            // The browser has already moved before popstate. A rejected/deferred
            // editor transition must not leave a different room in the URL.
            const state = get();
            const selection = findValidatedSelection(state.organizationHierarchy, {
                environmentId: state.selectedEnvironment?.id, roomId: state.selectedRoom?.id,
                directoryRoomId: state.hierarchyDirectoryRoomId,
                subEnvironmentId: state.selectedRoom?.subEnvironmentId || state.hierarchySubEnvironmentId,
                intent: state.hierarchyNavigationIntent
            });
            syncViewUrl(state.currentView, navigationSnapshot(selection, state.currentView, state.hierarchyNavigationIntent, state.hierarchyDirectoryView, state.hierarchyRoomEntryOrigin, state.hierarchyEnvironmentEntryOrigin), { replace: true });
        }
        return result;
    },
    openEnvironmentModal: () => runSettingsGuardedTransition(() => {
        clearPendingBrowserNavigation();
        set({ showEnvModal: true, hierarchyAutoEntryPaused: true });
    }),
    closeEnvironmentModal: () => set((state) => {
        clearPendingBrowserNavigation();
        return state.hasSelectedEnv ? { showEnvModal: false } : {};
    })
}));

if (isBrowser && window.addEventListener) {
    // Store modules can be replaced by development HMR. Keep exactly one owned
    // listener, without replacing other application's history listeners.
    const listenerKey = '__tamarHierarchyPopStateListener';
    if (window[listenerKey]) window.removeEventListener('popstate', window[listenerKey]);
    const listener = () => useSessionStore.getState().restoreHierarchyNavigation();
    window[listenerKey] = listener;
    window.addEventListener('popstate', listener);
}
