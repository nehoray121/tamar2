import { runSettingsGuardedTransition } from '../features/settings/services/settingsNavigationGuard.js';
import { create } from 'zustand';
import { getRuntimeAuthentication } from '../features/auth/runtimeAuthentication.js';
import { loadRuntimeOrganizationContext } from '../features/rooms/services/runtimeOrganizationApi.js';
import { closeBoardSocket, refreshSubscribedData } from '../features/tickets/boards/realtime/boardSocket.js';
import { suspendAccessTokenProvider } from '../features/tickets/boards/api/authenticatedHttpClient.js';
import { findValidatedSelection, resolveSingleChoiceEntry } from '../features/rooms/services/hierarchyAutoEntry.js';
import { hasApplicationAccess } from '../features/auth/applicationAccess.js';
import { runAuthenticationRetry } from '../features/auth/startupRetry.js';
import { tamarNavigation, routeView, routeUrl, viewUrl, parseRoute } from '../app/routing/tamarNavigation.js';

const isBrowser = typeof window !== 'undefined';
const selectionStorageKey = 'tamar:canonical-room-context:v1';
const navigationHistoryKey = 'tamarHierarchyNavigation';
const navigationIntents = new Set(['environments', 'directory', 'room']);
const directoryView = (value) => value === 'sub_envs' ? 'sub_envs' : 'rooms';
const getInitialView = () => routeView(tamarNavigation.read().pathname);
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
    'settings',
    'user_management'
]);

const readHistoryNavigation = () => {
    const location = tamarNavigation.read();
    if (routeView(location.pathname) === 'super_admin') return null;
    const snapshot = location.state?.[navigationHistoryKey];
    const params = new URLSearchParams(location.search);
    const view = routeView(location.pathname);
    if (params.has('roomId')) {
        const valid = params.getAll('roomId').length === 1 && Boolean(params.get('roomId'))
            && params.getAll('environmentId').length <= 1
            && (!params.has('environmentId') || Boolean(params.get('environmentId')))
            && params.getAll('subEnvironmentId').length <= 1;
        const automatic = valid && view === 'dashboard' && snapshot?.roomEntryOrigin === 'automatic'
            && snapshot.roomId === params.get('roomId') && snapshot.environmentId === params.get('environmentId');
        return {
            intent: view === 'hierarchy' ? 'directory' : 'room',
            roomId: valid ? params.get('roomId') : null,
            environmentId: params.get('environmentId') || null,
            subEnvironmentId: params.get('subEnvironmentId') || null,
            roomEntryOrigin: automatic ? 'automatic' : 'explicit',
            environmentEntryOrigin: automatic ? snapshot.environmentEntryOrigin || 'explicit' : 'explicit',
            view, directoryView: directoryView(params.get('directoryView'))
        };
    }
    if (params.has('intent') || params.has('environmentId')) return {
        intent: params.get('intent') === 'environments' ? 'environments' : 'directory',
        environmentId: params.get('environmentId'), subEnvironmentId: params.get('subEnvironmentId'),
        directoryRoomId: params.get('directoryRoomId'), directoryView: directoryView(params.get('directoryView')),
        environmentEntryOrigin: snapshot?.environmentEntryOrigin || 'explicit', view
    };
    // Legacy history is input only; never let a stale view override a hash route.
    return navigationIntents.has(snapshot?.intent) ? { ...snapshot, view } : null;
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
    view
});

const syncViewUrl = (id, navigation = null, { replace = false } = {}) => {
    const location = tamarNavigation.read();
    const { tamarRouteWrite, ...previous } = location.state || {};
    const next = { ...previous, view: id };
    if (navigation) next[navigationHistoryKey] = navigation;
    else delete next[navigationHistoryKey];
    tamarNavigation.navigate(viewUrl(id, navigation, location), { replace, state: next });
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
    roomAccessPending: false, accessRefreshing: false, accessRefreshError: '',
    ...entryState({ environment: null, subEnvironment: null, room: null }),
    hierarchyAutoEntryPaused: false,
    hierarchyNavigationIntent: null,
    hierarchyRoomEntryOrigin: null,
    hierarchyEnvironmentEntryOrigin: null,
    hierarchyDirectoryView: 'rooms'
});
const mayChooseHierarchy = (state) => hasApplicationAccess(state)
    && state.hierarchyStatus === 'ready' && !state.hierarchyError;

const localLoginError = (error) => {
    if (error?.code === 'LOCAL_PERSONAL_NUMBER_INVALID' || error?.code === 'PERSONAL_NUMBER_INVALID') return 'יש להזין מספר אישי בן 1–10 אותיות באנגלית או ספרות. אפסים מובילים נשמרים.';
    if (error?.code === 'TAMAR_CONFIG_INVALID') return error.message;
    if (error?.code === 'USER_DISABLED') return 'המשתמש אינו פעיל במערכת תמר.';
    if (error?.status === 401) return 'השרת דחה את הזיהוי. יש לוודא AUTH_MODE=personal_number ב־tamar-server/.env ולנסות שוב.';
    if (error?.status === 403) return 'למשתמש אין הרשאה פעילה בתמר, או שמקור הפרונט אינו מורשה ב־CLIENT_ORIGINS.';
    return 'לא ניתן להתחבר לשרת תמר. יש לבדוק שהשרת פועל, ש־VITE_API_BASE_URL נכון ושמקור הפרונט מופיע ב־CLIENT_ORIGINS, ולנסות שוב.';
};

const classifyAuthenticationFailure = (error, runtimeMode) => {
    if (error?.code === 'TAMAR_CONFIG_INVALID') return { status: 'unavailable', message: error.message };
    if (runtimeMode === 'local-personal-number') return { status: 'local-login-required', message: localLoginError(error) };
    const sharePointErrors = {
        SP_PERSONAL_NUMBER_MISSING: 'חסר מספר אישי בשדה UserName בפרופיל SharePoint. יש לפנות למנהל המערכת.',
        SP_PERSONAL_NUMBER_INVALID: 'המספר האישי בשדה UserName אינו תקין. נדרש ערך טקסט שאינו ריק.',
        SP_PROFILE_UNAVAILABLE: 'לא התקבל פרופיל משתמש מ־SharePoint. יש לפתוח את תמר מתוך SharePoint או לפנות למנהל המערכת.',
        SP_REQUEST_TIMEOUT: 'תם הזמן לקבלת פרופיל SharePoint. יש לבדוק את החיבור ולנסות שוב.',
        SP_USER_INVALID: 'פרופיל המשתמש שהתקבל מ־SharePoint אינו תקין.',
        SP_UNAVAILABLE: 'לא ניתן לקבל את פרופיל המשתמש מ־SharePoint. יש לבדוק את החיבור ולנסות שוב.',
        AUTHENTICATION_REQUIRED: 'השרת לא קיבל הוכחת זהות ארגונית. הכניסה לתמר חסומה. יש לפנות למנהל המערכת.',
        SP_REQUEST_SUPERSEDED: 'בדיקת פרופיל SharePoint הוחלפה. יש לנסות להתחבר מחדש.',
        IDENTITY_PERSONAL_NUMBER_MISMATCH: 'המספר האישי בפרופיל SharePoint אינו תואם לזהות שאומתה. הכניסה נחסמה.',
        PERSONAL_NUMBER_ASSERTION_MISMATCH: 'המספר האישי בכותרת הבקשה אינו תואם למספר שנשלח. הכניסה נחסמה.',
        PERSONAL_NUMBER_REQUIRED: 'לא נמצא מספר אישי פעיל מפרופיל SharePoint. יש לפתוח מחדש את תמר.',
        PERSONAL_NUMBER_INVALID: 'השרת דחה את המספר האישי שנשלח. יש לבדוק את שדה UserName בפרופיל SharePoint.',
        AUTH_REQUEST_TIMEOUT: 'תם הזמן לבדיקת הגישה מול שרת תמר. יש לבדוק את החיבור ולנסות שוב.'
    };
    if (sharePointErrors[error?.code]) return { status: 'unavailable', message: sharePointErrors[error.code] };
    if (error?.code === 'USER_NOT_PROVISIONED') {
        return { status: 'forbidden', message: 'המשתמש המחובר אינו רשום בתמר. יש לפנות למנהל המערכת לקבלת הרשאה.' };
    }
    if (error?.code === 'USER_DISABLED') {
        return { status: 'forbidden', message: 'המשתמש המחובר אינו פעיל במערכת תמר.' };
    }
    if (error?.code === 'AUTH_TOKEN_UNAVAILABLE') {
        return {
            status: runtimeMode === 'local-personal-number' ? 'local-login-required' : 'unavailable',
            message: runtimeMode === 'local-personal-number'
                ? ''
                : 'לא נמצא הקשר משתמש פעיל. יש לפתוח מחדש את תמר.'
        };
    }
    if (error?.status === 401) {
        return {
            status: 'expired',
            message: runtimeMode === 'local-personal-number'
                ? 'תוקף ההתחברות המקומית פג. יש להזין מחדש את מספר הפיתוח הסינתטי.'
                : 'לא ניתן לבדוק את הגישה למערכת. יש לפתוח מחדש את תמר.'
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

const unchanged = (previous, next) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
const transientAccessFailure = error => error?.status >= 500 || [408, 429].includes(error?.status)
    || ['BOARD_NETWORK_ERROR', 'API_INVALID_RESPONSE', 'AUTH_REQUEST_TIMEOUT', 'SP_UNAVAILABLE', 'SP_REQUEST_TIMEOUT'].includes(error?.code);
let approvedPersonalNumber = null;
let initializationPromise = null;
let initializationSequence = 0;
let initializationController = null;
const cancelInitialization = () => {
    initializationController?.abort();
    initializationController = null;
    organizationalRuntime?.cancelPendingProfile?.();
};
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
    authorizationStatus: 'CHECKING',
    accessRefreshing: false,
    roomAccessPending: false,
    accessRefreshError: '',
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
        cancelInitialization();
        const sequence = ++initializationSequence;
        const controller = new AbortController();
        initializationController = controller;
        let background = hasApplicationAccess(get()) && Boolean(approvedPersonalNumber);
        let confirmedCurrentIdentity = false;
        let preserveView = background || (preserveAuthenticatedView && get().authStatus === 'authenticated');
        set({
            authorizationStatus: background ? 'AUTHORIZED' : 'CHECKING',
            accessRefreshing: background,
            accessRefreshError: '',
            authStatus: preserveView ? 'authenticated' : get().authStatus === 'obtaining-token' ? 'obtaining-token' : 'initializing',
            authError: '',
            hierarchyStatus: background ? get().hierarchyStatus : 'loading',
            hierarchyError: '',
            ...(preserveView ? {} : { showEnvModal: false })
        });
        initializationPromise = runAuthenticationRetry(() => getRuntimeAuthentication().then(async (runtime) => {
            if (sequence !== initializationSequence) return;
            if (runtime.mode === 'organizational-sso') organizationalRuntime = runtime;
            set({ authRuntimeMode: runtime.mode });
            if (runtime.mode === 'local-personal-number' && !runtime.hasAccessToken()) {
                clearPendingBrowserNavigation();
                set({
                    ...clearedEntryState(),
                    authStatus: 'local-login-required',
                    authorizationStatus: 'DENIED',
                    hierarchyStatus: 'idle',
                    currentUser: null, memberships: [], capabilities: {}, isAdmin: false,
                    organizationHierarchy: emptyHierarchy
                });
                return;
            }

            let personalNumber = runtime.mode === 'local-personal-number' ? runtime.getPersonalNumber() : undefined;
            if (runtime.mode === 'organizational-sso') {
                const snapshot = await runtime.refreshProfile({ background });
                if (sequence !== initializationSequence) return;
                personalNumber = snapshot?.profile?.personalNumber;
                if (typeof personalNumber !== 'string' || !personalNumber.trim()) {
                    throw Object.assign(new Error('SharePoint personal number missing or invalid'), { code: personalNumber == null ? 'SP_PERSONAL_NUMBER_MISSING' : 'SP_PERSONAL_NUMBER_INVALID' });
                }
            }
            const forgetPreviousActor = () => {
                background = false;
                preserveView = false;
                approvedPersonalNumber = null;
                clearPendingBrowserNavigation();
                closeBoardSocket();
                persistSelection(null, null);
                syncViewUrl('hierarchy', null, { replace: true });
                set({ ...clearedEntryState(), authStatus: 'initializing', authorizationStatus: 'CHECKING',
                    currentUser: null, memberships: [], capabilities: {}, isAdmin: false, organizationHierarchy: emptyHierarchy,
                    currentView: 'hierarchy', hierarchyStatus: 'loading' });
            };
            if (background && personalNumber !== approvedPersonalNumber) forgetPreviousActor();
            const { authState, hierarchy } = await loadRuntimeOrganizationContext({
                signal: controller.signal, personalNumber,
                requireVerifiedIdentity: runtime.mode === 'organizational-sso',
                onAccessDecision: decision => {
                if (!background || sequence !== initializationSequence || decision.status !== 'AUTHORIZED') return;
                const current = get();
                if (decision.user?.id !== current.currentUser?.id) { forgetPreviousActor(); return; }
                confirmedCurrentIdentity = true;
                // Apply reduced authority before any subsequent hierarchy request can fail.
                const roomId = current.selectedRoom?.id;
                const access = decision.effectiveAccess;
                if ((roomId && access && !access.global && !access.roomIds?.includes(roomId))
                    || unchanged(current.memberships, decision.memberships || []) !== current.memberships
                    || unchanged(current.capabilities, decision.capabilities || {}) !== current.capabilities) {
                    set({ roomAccessPending: true, hierarchyStatus: 'loading', memberships: decision.memberships || [],
                        capabilities: decision.capabilities || {}, isAdmin: Boolean(decision.capabilities?.manageSystem) });
                }
                }
            });
            if (sequence !== initializationSequence) return;

            if (authState.status !== 'AUTHORIZED') {
                approvedPersonalNumber = null;
                closeBoardSocket();
                clearPendingBrowserNavigation();
                if (runtime.mode === 'local-personal-number') {
                    runtime.clear();
                    closeBoardSocket();
                    persistSelection(null, null);
                    set({
                        ...clearedEntryState(), authStatus: 'local-login-required', authorizationStatus: 'DENIED',
                        authError: authState.reason === 'USER_NOT_PROVISIONED'
                            ? 'לא נמצא משתמש תואם בתמר. יש לפנות למנהל המערכת.'
                            : 'למשתמש אין הרשאה פעילה בתמר. יש לפנות למנהל המערכת.',
                        hierarchyStatus: 'idle', organizationHierarchy: emptyHierarchy,
                        currentUser: null, memberships: [], capabilities: {}, isAdmin: false
                    });
                    return;
                }
                const mayRequestAccess = authState.status === 'ACCESS_REQUEST_PENDING'
                    || (authState.status === 'ACCESS_REQUIRED' && authState.reason === 'NO_ACTIVE_MEMBERSHIPS');
                if (mayRequestAccess) {
                    persistSelection(null, null);
                    set({
                        authStatus: 'authenticated',
                        authorizationStatus: authState.status,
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
                const message = authState.reason === 'USER_NOT_PROVISIONED'
                    ? 'המשתמש המחובר אינו רשום בתמר. יש לפנות למנהל המערכת לקבלת הרשאה.'
                    : 'למשתמש המחובר אין הרשאה פעילה במערכת תמר.';
                persistSelection(null, null);
                set({
                    ...clearedEntryState(),
                    authStatus: 'forbidden', authorizationStatus: 'DENIED',
                    authError: message,
                    currentView: 'hierarchy',
                    hierarchyStatus: 'ready',
                    organizationHierarchy: emptyHierarchy,
                    currentUser: null,
                    memberships: [],
                    capabilities: {},
                    isAdmin: false
                });
                return;
            }

            approvedPersonalNumber = personalNumber;
            runtime.confirmAuthorized?.(personalNumber);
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
                if (roomViews.has(requested?.view) && selection.room && !preserveView) {
                    nextView = requested.view;
                } else if (explicitNavigation && !preserveView) {
                    nextView = requested.intent === 'room' && selection.room ? safeReturnViews.has(requested.view) ? requested.view : 'dashboard' : ['access_requests', 'user_management'].includes(requested.view) ? requested.view : 'hierarchy';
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
            if (!pendingBrowserNavigation) syncViewUrl(nextView, navigationSnapshot(selection, nextView, hierarchyNavigationIntent, hierarchyDirectoryView, hierarchyRoomEntryOrigin, hierarchyEnvironmentEntryOrigin), { replace: true });
            set({
                authStatus: 'authenticated',
                authorizationStatus: 'AUTHORIZED',
                accessRefreshing: false, roomAccessPending: false, accessRefreshError: '',
                authError: '',
                hierarchyStatus: 'ready',
                hierarchyError: '',
                organizationHierarchy: unchanged(current.organizationHierarchy, hierarchy),
                currentUser: unchanged(current.currentUser, authState.user || authState.identity || null),
                memberships: unchanged(current.memberships, memberships),
                capabilities: unchanged(current.capabilities, capabilities),
                isAdmin: Boolean(capabilities.manageSystem),
                ...entryState(selection),
                selectedRoom: unchanged(current.selectedRoom, selection.room),
                selectedEnvironment: unchanged(current.selectedEnvironment, selection.environment),
                hierarchyPreviewRoomId: hierarchy.rooms.some(room => room.id === current.hierarchyPreviewRoomId) ? current.hierarchyPreviewRoomId : null,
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
            // A live transport does not prove that earlier API reads succeeded.
            // After renewed access approval, refresh the existing read-only
            // polling subscriptions even if the socket never disconnected.
            if (background) refreshSubscribedData({ periodic: true });
            if (pendingBrowserNavigation) {
                const pending = pendingBrowserNavigation;
                pendingBrowserNavigation = null;
                // Refresh validates authority; the queued user navigation still
                // goes through the editor's transition guard afterwards.
                get().restoreHierarchyNavigation(pending);
            }
        }), { signal: controller.signal, onRetry: detail => {
            if (sequence !== initializationSequence) return;
            if (background && hasApplicationAccess(get())) {
                set({ accessRefreshError: 'החיבור לשרת אינו זמין כרגע. מנסה להתחבר מחדש ברקע…' });
            } else {
                set({ authStatus: 'initializing', authorizationStatus: 'CHECKING', authError: '', hierarchyError: '' });
            }
            // Diagnostic event contains no personal number, token or URL.
            if (isBrowser && typeof window.CustomEvent === 'function') {
                window.dispatchEvent(new window.CustomEvent('tamar:auth-retry', { detail: { ...detail, background } }));
            }
        } }).catch(async (error) => {
            if (sequence !== initializationSequence || error?.name === 'AbortError') return;
            // A hierarchy endpoint can refuse this scope after /auth/me has explicitly
            // confirmed the person. Block scoped content until we can revalidate it.
            if (background && confirmedCurrentIdentity && error?.status === 403 && !error.applicationDenied) {
                set({ accessRefreshing: false, roomAccessPending: true, hierarchyStatus: 'loading',
                    accessRefreshError: 'אין גישה לתצוגה שנבחרה. ניתן לבדוק שוב את ההרשאות.' });
                return;
            }
            if (background && hasApplicationAccess(get()) && transientAccessFailure(error)) {
                set({ accessRefreshing: false, accessRefreshError: 'לא ניתן לרענן כעת את הרשאות הגישה. אפשר לנסות שוב.' });
                return;
            }
            approvedPersonalNumber = null;
            // A failed runtime import/provider setup must also leave loading.
            const runtime = await getRuntimeAuthentication().catch(() => null);
            if (sequence !== initializationSequence) return;
            const runtimeMode = runtime?.mode || get().authRuntimeMode;
            const failure = classifyAuthenticationFailure(error, runtimeMode);
            clearPendingBrowserNavigation();
            closeBoardSocket();
            if (runtimeMode === 'organizational-sso') runtime?.cancelProfile?.();
            persistSelection(null, null);
            if (runtimeMode === 'local-personal-number' && (error?.status === 401 || error?.status === 403)) {
                runtime?.clear();
            }
            set({
                ...clearedEntryState(),
                authRuntimeMode: runtimeMode,
                authStatus: failure.status,
                authorizationStatus: 'DENIED',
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
            if (sequence === initializationSequence) { initializationPromise = null; initializationController = null; if (get().accessRefreshing) set({ accessRefreshing: false }); }
        });
        return initializationPromise;
    },
    loginLocally: async (personalNumber) => {
        clearPendingBrowserNavigation();
        cancelInitialization();
        const loginSequence = ++initializationSequence;
        initializationPromise = null;
        closeBoardSocket();
        set({ authStatus: 'obtaining-token', authorizationStatus: 'CHECKING', authError: '', hierarchyError: '',
            currentUser: null, memberships: [], capabilities: {}, isAdmin: false,
            organizationHierarchy: emptyHierarchy, ...clearedEntryState() });
        try {
            const runtime = await getRuntimeAuthentication();
            if (loginSequence !== initializationSequence) return false;
            if (runtime.mode !== 'local-personal-number') throw Object.assign(new Error('VITE_TAMAR_LOGIN_MODE must be LOCAL for manual login'), { code: 'TAMAR_CONFIG_INVALID' });
            await runtime.login(personalNumber);
            if (loginSequence !== initializationSequence) return false;
            initializationPromise = null;
            await get().initializeRuntimeContext({ force: true });
            return get().authStatus === 'authenticated';
        } catch (error) {
            if (loginSequence !== initializationSequence) return false;
            set({
                authStatus: 'local-login-required',
                authorizationStatus: 'DENIED',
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
        approvedPersonalNumber = null;
        organizationalSessionGeneration += 1;
        cancelInitialization();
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
            authStatus: 'unavailable', authorizationStatus: 'DENIED', authError: 'החיבור לתמר הסתיים.',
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
            const logout = runtime.logout();
            const invalidation = get().invalidateOrganizationalSession();
            const sequence = initializationSequence;
            const [, result] = await Promise.all([invalidation, logout]);
            if (sequence !== initializationSequence) return false;
            return result;
        });
    },
    restoreOrganizationalSession: async () => {
        if (get().authRuntimeMode === 'local-personal-number') return;
        clearPendingBrowserNavigation();
        approvedPersonalNumber = null;
        organizationalSessionGeneration += 1;
        cancelInitialization();
        const sequence = ++initializationSequence;
        initializationPromise = null;
        // Remove previous authority before awaiting a new SharePoint profile.
        if (organizationalRuntime) organizationalRuntime.clear();
        else suspendAccessTokenProvider();
        closeBoardSocket();
        persistSelection(null, null);
        set({
            authStatus: 'initializing', authorizationStatus: 'CHECKING', authError: '',
            hierarchyStatus: 'idle', hierarchyError: '', currentUser: null,
            memberships: [], capabilities: {}, isAdmin: false,
            organizationHierarchy: emptyHierarchy, ...clearedEntryState(), showEnvModal: false
        });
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
        cancelInitialization();
        initializationSequence += 1;
        initializationPromise = null;
        closeBoardSocket();
        persistSelection(null, null);
        syncViewUrl('hierarchy');
        set({
            authRuntimeMode: runtime.mode,
            authStatus: 'local-login-required',
            authorizationStatus: 'DENIED',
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
        // Personal-number identification has no server token/session to revoke.
        if (typeof runtime.logout === 'function') await runtime.logout();
        else runtime.clear();
    }),
    confirmEnvironment: (environment) => runSettingsGuardedTransition(() => {
        const state = get();
        if (!mayChooseHierarchy(state)) return;
        const canonical = findValidatedSelection(state.organizationHierarchy, { environmentId: environment?.id, intent: 'directory' });
        if (!canonical.environment) return {};
        const selection = resolveSingleChoiceEntry(state.organizationHierarchy, { environmentId: canonical.environment.id }, state.capabilities?.organizationHierarchy);
        const entry = navigationEntry(selection, selection.room ? 'dashboard' : 'hierarchy', selection.room ? 'room' : 'directory', 'rooms', undefined, 'automatic');
        set({ ...entry, roomAccessPending: Boolean(selection.room) });
        if (selection.room) return get().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
    }),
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
    selectRoom: (room) => runSettingsGuardedTransition(() => {
        const state = get();
        if (!mayChooseHierarchy(state) || state.showEnvModal) return;
        const selection = findValidatedSelection(state.organizationHierarchy, { roomId: room?.id });
        if (!selection.room) return {};
        if (state.selectedEnvironment && state.selectedEnvironment.id !== selection.environment.id) return;
        if (room.environmentId && room.environmentId !== selection.environment.id) return {};
        if (room.subEnvironmentId && room.subEnvironmentId !== selection.subEnvironment.id) return {};
        set({ ...navigationEntry(selection, 'dashboard', 'room'), roomAccessPending: true });
        return get().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
    }),
    navigate: (id, { replace = false } = {}) => runSettingsGuardedTransition(() => set((state) => {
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
        syncViewUrl(id, navigationSnapshot(selection, id, state.hierarchyNavigationIntent, state.hierarchyDirectoryView,
            roomViews.has(id) ? 'explicit' : state.hierarchyRoomEntryOrigin, state.hierarchyEnvironmentEntryOrigin), { replace });
        const shouldStoreReturnView = id === 'super_admin' && safeReturnViews.has(state.currentView);
        return {
            currentView: id,
            hierarchyRoomEntryOrigin: roomViews.has(id) ? 'explicit' : state.hierarchyRoomEntryOrigin,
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
    markBrowserSessionStale: () => {
        cancelInitialization();
        initializationSequence += 1;
        initializationPromise = null;
        // Root teardown and BFCache suspension cancel profile work without
        // marking an explicit logout. StrictMode/remount may initialize again.
        organizationalRuntime?.cancelProfile?.();
        clearPendingBrowserNavigation();
        approvedPersonalNumber = null;
        set({ authorizationStatus: 'CHECKING', accessRefreshing: false, accessRefreshError: '' });
    },
    revalidateBrowserEntry: (options = {}) => {
        const refresh = get().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
        // Keep the actual browser destination while the server checks access.
        // Authorization failure clears this queue; success restores it once.
        get().restoreHierarchyNavigation({ ...options, requestedUrl: routeUrl(tamarNavigation.read()),
            administrative: routeView(tamarNavigation.read().pathname) === 'super_admin', selection: readHistoryNavigation() });
        return refresh;
    },
    restoreHierarchyNavigation: (pending = null) => {
        if (!isBrowser) return false;
        const generation = pending?.generation ?? hierarchyNavigationGeneration;
        const principalId = pending?.principalId ?? get().currentUser?.id ?? null;
        if (generation !== hierarchyNavigationGeneration || (principalId && principalId !== get().currentUser?.id)) return false;
        const administrative = pending?.administrative ?? (routeView(tamarNavigation.read().pathname) === 'super_admin');
        const requestedUrl = pending?.requestedUrl || routeUrl(tamarNavigation.read());
        const requested = pending?.selection || readHistoryNavigation() || { intent: 'environments', directoryView: 'rooms' };
        if ((!pending?.resuming && initializationPromise) || !mayChooseHierarchy(get())) {
            // A Back event during an authenticated hierarchy refresh is applied
            // against the refreshed, authorized objects when that load completes.
            pendingBrowserNavigation = { administrative, requestedUrl, selection: requested, generation, principalId, guarded: pending?.guarded, resuming: true };
            return false;
        }
        let applied = false;
        const transition = pending?.guarded ? action => action() : runSettingsGuardedTransition;
        const result = transition(() => {
            if (!mayChooseHierarchy(get()) || generation !== hierarchyNavigationGeneration
                || (principalId && principalId !== get().currentUser?.id)) return false;
            applied = true;
            pendingBrowserNavigation = null;
            set((state) => {
                if (administrative) {
                    clearPendingBrowserNavigation();
                    tamarNavigation.navigate(requestedUrl, { replace: true, state: { ...tamarNavigation.read().state, view: 'super_admin' } });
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
                const view = selection.room ? safeReturnViews.has(requested.view) ? requested.view : 'dashboard' : ['access_requests', 'user_management'].includes(requested.view) ? requested.view : 'hierarchy';
                tamarNavigation.accept({ ...tamarNavigation.read(), ...parseRoute(requestedUrl) });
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
    // HashRouter alone observes navigation. BFCache still revalidates authority.
    const pageKey = '__tamarAccessPageShowListener';
    if (window[pageKey]) window.removeEventListener('pageshow', window[pageKey]);
    window[pageKey] = event => { if (event.persisted) useSessionStore.getState().revalidateBrowserEntry(); };
    window.addEventListener('pageshow', window[pageKey]);
}
