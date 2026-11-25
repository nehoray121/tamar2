// URL translation only. HashRouter owns browser history; the session store owns
// server-approved room/identity state and continues to enforce its existing policy.
export const VIEW_PATHS = Object.freeze({
    hierarchy: '/', dashboard: '/dashboard', new_complaint: '/new_complaint',
    my_tasks: '/my_tasks', open_complaints: '/open_complaints',
    intake_requests: '/intake_requests', history: '/history', external: '/external',
    settings: '/settings', user_management: '/user_management',
    access_requests: '/access_requests', super_admin: '/super-admin/overview'
});
export const routeView = pathname => /^\/super-admin(?:\/|$)/.test(pathname)
    ? 'super_admin' : Object.keys(VIEW_PATHS).find(view => VIEW_PATHS[view] === pathname) || 'hierarchy';
// Preserve nested routes and query state only for the view the session has
// approved. Pending/denied transitions must not render the requested view.
export const approvedRouteLocation = (view, location) => routeView(location.pathname) === view
    ? location : { pathname: VIEW_PATHS[view] || '/', search: '', hash: '' };
export const routeUrl = location => `${location.pathname}${location.search || ''}${location.hash || ''}`;
export const parseRoute = value => {
    const url = new URL(value.startsWith('#') ? value.slice(1) : value, 'http://tamar.invalid');
    return { pathname: url.pathname, search: url.search, hash: url.hash };
};

export function createNavigationRuntime(browser) {
    let current = null, navigator = null, queued = null, sequence = 0;
    const writes = new Set();
    const read = () => {
        if (current) return current;
        const location = browser?.location;
        if (!location) return { ...parseRoute('/'), state: null };
        // Read-only compatibility for old entry links. All subsequent writes use
        // useNavigate. Host search (SharePoint/auth) is never removed or rewritten.
        const value = location.hash?.startsWith('#/') ? location.hash.slice(1)
            : /^\/super-admin(?:\/|$)/.test(location.pathname) ? location.pathname + (location.search || '')
                : (new URLSearchParams(location.search).has('roomId') ? '/dashboard' : '/') + (location.search || '');
        return { ...parseRoute(value), state: browser.history?.state?.usr || browser.history?.state || null };
    };
    const navigate = (to, { replace = false, state = read().state, force = false } = {}) => {
        const next = { ...parseRoute(to), state };
        const { tamarRouteWrite: previousToken, ...previousState } = read().state || {};
        const { tamarRouteWrite: nextToken, ...nextState } = state || {};
        if (!force && routeUrl(read()) === routeUrl(next) && JSON.stringify(previousState) === JSON.stringify(nextState)) return;
        const token = ++sequence;
        const options = { replace, state: { ...state, tamarRouteWrite: token } };
        current = { ...next, state: options.state };
        writes.add(token);
        if (navigator) navigator(to, options); else queued = [to, options];
    };
    return {
        read, navigate,
        accept(location) { current = location; },
        consumeWrite(location, action) {
            const token = location.state?.tamarRouteWrite;
            if (action === 'POP' || !writes.has(token)) return false;
            writes.delete(token); return true;
        },
        bind(next) {
            navigator = next;
            if (queued) { const args = queued; queued = null; navigator(...args); }
            return () => { if (navigator === next) navigator = null; };
        }
    };
}
export const tamarNavigation = createNavigationRuntime(typeof window === 'undefined' ? null : window);

export function viewUrl(view, snapshot, location = tamarNavigation.read()) {
    const administrative = routeView(location.pathname) === 'super_admin';
    const pathname = view === 'super_admin' && administrative ? location.pathname : VIEW_PATHS[view] || '/';
    const params = new URLSearchParams(location.search);
    if (routeView(location.pathname) !== view ||
        (params.get('roomId') || '') !== (snapshot?.roomId || '')) {
        for (const key of ['ticketId', 'intakeId', 'listSearch', 'listSort', 'listPriority', 'listSla', 'listPin', 'listPage', 'listToggle', 'listIntakeStatus', 'listCategory']) params.delete(key);
    }
    const keys = ['roomId', 'environmentId', 'subEnvironmentId', 'directoryRoomId', 'directoryView', 'intent'];
    for (const key of keys) params.delete(key);
    if (view !== 'super_admin') {
        for (const key of ['environment', 'subEnvironment', 'room']) params.delete(key);
        if (snapshot?.intent) params.set('intent', snapshot.intent);
        for (const key of ['roomId', 'environmentId', 'subEnvironmentId', 'directoryRoomId']) {
            if (snapshot?.[key]) params.set(key, snapshot[key]);
        }
        if (snapshot?.directoryView === 'sub_envs') params.set('directoryView', 'sub_envs');
    }
    if (view !== 'dashboard') params.delete('display');
    return pathname + (params.size ? `?${params}` : '');
}

// Only recognized UI links are converted. API/file/external URLs retain native
// anchor semantics, even if a field was accidentally labelled "internal".
export function internalRouteTarget(href, browserLocation = typeof window === 'undefined' ? null : window.location) {
    if (!href || !browserLocation) return null;
    try {
        const url = new URL(href, browserLocation.href);
        if (url.origin !== browserLocation.origin || !/^https?:$/.test(url.protocol)) return null;
        const route = parseRoute(url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname + url.search);
        if (!Object.values(VIEW_PATHS).includes(route.pathname) && !/^\/super-admin(?:\/|$)/.test(route.pathname)) return null;
        // Preserve room scope for links without an explicit destination scope.
        const params = new URLSearchParams(route.search);
        if (!url.hash.startsWith('#/') && route.pathname === '/' && params.has('roomId')) route.pathname = '/dashboard';
        const current = new URLSearchParams(tamarNavigation.read().search);
        if (route.pathname !== '/' && !route.pathname.startsWith('/super-admin') && !params.has('roomId')) {
            for (const key of ['roomId', 'environmentId', 'subEnvironmentId']) if (current.has(key)) params.set(key, current.get(key));
        }
        return route.pathname + (params.size ? `?${params}` : '') + route.hash;
    } catch { return null; }
}
