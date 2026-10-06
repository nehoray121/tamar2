import { runSettingsGuardedTransition } from '../features/settings/services/settingsNavigationGuard.js';
import { create } from 'zustand';
import { getRuntimeAuthentication } from '../features/auth/runtimeAuthentication.js';
import { loadRuntimeOrganizationContext } from '../features/rooms/services/runtimeOrganizationApi.js';
import { closeBoardSocket } from '../features/tickets/boards/realtime/boardSocket.js';
import { findValidatedSelection, resolveSingleChoiceEntry } from '../features/rooms/services/hierarchyAutoEntry.js';

const isBrowser = typeof window !== 'undefined';
const selectionStorageKey = 'tamar:canonical-room-context:v1';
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
    'history',
    'external',
    'settings'
]);

const syncViewUrl = (id) => {
    if (!isBrowser) return;
    if (id === 'super_admin') {
        const target = window.location.pathname.startsWith('/super-admin') ? `${window.location.pathname}${window.location.search}` : '/super-admin/overview';
        window.history.pushState({ view: 'super_admin' }, '', target);
    } else if (window.location.pathname.startsWith('/super-admin')) {
        window.history.pushState({ view: id }, '', '/');
    }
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

const persistSelection = (environment, room, subEnvironmentId = null) => {
    if (!isBrowser) return;
    try {
        if (!environment && !room) {
            window.sessionStorage?.removeItem(selectionStorageKey);
            return;
        }
        window.sessionStorage?.setItem(selectionStorageKey, JSON.stringify({
            environmentId: environment?.id || null,
            roomId: room?.id || null,
            subEnvironmentId: room?.subEnvironmentId || subEnvironmentId || null
        }));
    } catch {
        // Browser storage may be disabled. It must not turn valid login into failure.
    }
};

const roomViews = new Set([
    'dashboard', 'new_complaint', 'my_tasks', 'open_complaints',
    'history', 'external', 'settings'
]);
const entryState = (selection) => ({
    selectedEnvironment: selection.environment,
    selectedRoom: selection.room,
    hierarchySubEnvironmentId: selection.subEnvironment?.id || null,
    hasSelectedEnv: Boolean(selection.environment),
    hasSelectedRoom: Boolean(selection.room)
});
const clearedEntryState = () => ({
    ...entryState({ environment: null, subEnvironment: null, room: null }),
    hierarchyAutoEntryPaused: false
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

export const useSessionStore = create((set, get) => ({
    hasSelectedEnv: initialView === 'super_admin',
    hasSelectedRoom: initialView === 'super_admin',
    selectedEnvironment: null,
    selectedRoom: null,
    hierarchySubEnvironmentId: null,
    hierarchyAutoEntryPaused: false,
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
            set({ authRuntimeMode: runtime.mode });
            if (runtime.mode === 'local-personal-number' && !runtime.hasAccessToken()) {
                set({
                    ...clearedEntryState(),
                    authStatus: 'local-login-required',
                    hierarchyStatus: 'idle',
                    organizationHierarchy: emptyHierarchy
                });
                return;
            }

            set({ hierarchyStatus: 'loading' });
            const { authState, hierarchy } = await loadRuntimeOrganizationContext();
            if (sequence !== initializationSequence) return;

            if (authState.status !== 'AUTHORIZED') {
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
            const preserveBrowsing = !enteringFromAccessGate && (preserveView || current.hierarchyAutoEntryPaused || isSuperAdminView);
            const currentSelection = {
                environmentId: current.selectedEnvironment?.id,
                roomId: current.selectedRoom?.id,
                subEnvironmentId: current.selectedRoom?.subEnvironmentId || current.hierarchySubEnvironmentId
            };
            const hasCurrentSelection = currentSelection.environmentId || currentSelection.roomId;
            const requested = hasCurrentSelection || preserveView || current.hierarchyAutoEntryPaused
                ? currentSelection : readStoredSelection();
            // Only a completed authenticated load may start the automatic chain.
            // Background refreshes and explicit back/switch actions do not navigate.
            const selection = preserveBrowsing
                ? findValidatedSelection(hierarchy, requested)
                : resolveSingleChoiceEntry(hierarchy, requested);
            const browsingSelection = preserveBrowsing
                ? findValidatedSelection(hierarchy, {
                    environmentId: selection.environment?.id,
                    subEnvironmentId: current.hierarchySubEnvironmentId
                })
                : selection;
            let nextView = current.currentView;
            if (!isSuperAdminView) {
                if (!preserveBrowsing && ['hierarchy', 'access_requests'].includes(nextView)) {
                    nextView = selection.room ? 'dashboard' : 'hierarchy';
                } else if (roomViews.has(nextView) && !selection.room) {
                    nextView = 'hierarchy';
                }
            }
            const hierarchySubEnvironmentId = browsingSelection.subEnvironment?.id || null;
            persistSelection(selection.environment, selection.room, hierarchySubEnvironmentId);
            const memberships = authState.memberships || [];
            const capabilities = authState.capabilities || {};
            const hierarchyAuthority = capabilities.organizationHierarchy || {};
            const canCreateFirstRoom = hierarchyAuthority.canCreateRoom || hierarchyAuthority.canCreateSubEnvironment || hierarchyAuthority.canCreateEnvironment;
            const needsRoomAccess = hierarchy.rooms.length === 0 && !canCreateFirstRoom;
            if (needsRoomAccess) nextView = 'access_requests';
            else if (current.currentView === 'access_requests' && current.organizationHierarchy.rooms.length === 0 && hierarchy.rooms.length > 0) nextView = selection.room ? 'dashboard' : 'hierarchy';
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
                currentView: nextView,
                hasSelectedEnv: Boolean(selection.environment) || isSuperAdminView,
                hasSelectedRoom: Boolean(selection.room) || isSuperAdminView,
                showEnvModal: !needsRoomAccess && !isSuperAdminView && (preserveBrowsing
                    ? current.showEnvModal || (nextView === 'hierarchy' && !selection.environment)
                    : !selection.environment)
            });
        }).catch(async (error) => {
            if (sequence !== initializationSequence || error?.name === 'AbortError') return;
            const runtime = await getRuntimeAuthentication();
            if (sequence !== initializationSequence) return;
            const failure = classifyAuthenticationFailure(error, runtime.mode);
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
    resetLocalSession: () => runSettingsGuardedTransition(async () => {
        const runtime = await getRuntimeAuthentication();
        if (runtime.mode !== 'local-personal-number') return;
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
        const canonical = findValidatedSelection(state.organizationHierarchy, { environmentId: environment?.id });
        if (!canonical.environment) return {};
        const selection = resolveSingleChoiceEntry(state.organizationHierarchy, { environmentId: canonical.environment.id });
        persistSelection(selection.environment, selection.room, selection.subEnvironment?.id);
        syncViewUrl(selection.room ? 'dashboard' : 'hierarchy');
        return {
            ...entryState(selection),
            hierarchyAutoEntryPaused: false,
            showEnvModal: false,
            currentView: selection.room ? 'dashboard' : 'hierarchy'
        };
    })),
    openSubEnvironment: (subEnvironment) => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state) || state.showEnvModal) return {};
        const requested = { environmentId: state.selectedEnvironment?.id, subEnvironmentId: subEnvironment?.id };
        const canonical = findValidatedSelection(state.organizationHierarchy, requested);
        if (!canonical.subEnvironment) return {};
        const selection = resolveSingleChoiceEntry(state.organizationHierarchy, requested);
        persistSelection(selection.environment, selection.room, selection.subEnvironment?.id);
        return {
            ...entryState(selection),
            hierarchyAutoEntryPaused: false,
            currentView: selection.room ? 'dashboard' : 'hierarchy'
        };
    })),
    browseSubEnvironments: () => set({
        hierarchySubEnvironmentId: null,
        hierarchyAutoEntryPaused: true
    }),
    selectRoom: (room) => runSettingsGuardedTransition(() => set((state) => {
        if (!mayChooseHierarchy(state) || state.showEnvModal) return {};
        const selection = findValidatedSelection(state.organizationHierarchy, { roomId: room?.id });
        if (!selection.room) return {};
        persistSelection(selection.environment, selection.room, selection.subEnvironment?.id);
        return {
            ...entryState(selection),
            hierarchyAutoEntryPaused: false,
            showEnvModal: false,
            currentView: 'dashboard'
        };
    })),
    navigate: (id) => runSettingsGuardedTransition(() => set((state) => {
        syncViewUrl(id);
        const shouldStoreReturnView = id === 'super_admin' && safeReturnViews.has(state.currentView);
        return {
            currentView: id,
            ...(id === 'hierarchy' ? {
                hierarchyAutoEntryPaused: true,
                hierarchySubEnvironmentId: state.selectedRoom?.subEnvironmentId || state.hierarchySubEnvironmentId
            } : {}),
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
            subEnvironmentId: state.selectedRoom?.subEnvironmentId || state.hierarchySubEnvironmentId
        };
        const selection = state.hierarchyAutoEntryPaused || !mayChooseHierarchy(state)
            ? findValidatedSelection(state.organizationHierarchy, requested)
            : resolveSingleChoiceEntry(state.organizationHierarchy, requested);
        let nextView = safeReturnViews.has(state.superAdminReturnView)
            ? state.superAdminReturnView : (selection.room ? 'dashboard' : 'hierarchy');
        if (roomViews.has(nextView) && !selection.room) nextView = 'hierarchy';
        syncViewUrl(nextView);
        persistSelection(selection.environment, selection.room, selection.subEnvironment?.id);
        return {
            ...entryState(selection),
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
    openEnvironmentModal: () => runSettingsGuardedTransition(() => set({ showEnvModal: true, hierarchyAutoEntryPaused: true })),
    closeEnvironmentModal: () => set((state) => state.hasSelectedEnv ? { showEnvModal: false } : {})
}));
