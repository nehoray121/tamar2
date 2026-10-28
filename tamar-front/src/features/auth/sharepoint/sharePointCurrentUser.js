// SharePoint supplies profile data here, never a Tamar identity or permission.
const failure = (code, status) => Object.assign(new Error(code), { code, ...(status ? { status } : {}) });
const optionalText = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;

const parseSite = (value, origin) => {
    if (typeof value !== 'string' || !value.trim() || /[\\\s?#]/u.test(value)) throw failure('SP_SITE_INVALID');
    if (value.startsWith('//') || (!value.startsWith('/') && !/^https?:\/\//u.test(value))) throw failure('SP_SITE_INVALID');
    // Reject path normalization tricks before URL canonicalization erases them.
    if (/%(?:2e|2f|5c|25)/iu.test(value) || /(?:^|\/)\.{1,2}(?:\/|$)/u.test(value)) throw failure('SP_SITE_INVALID');
    let url;
    try { url = new URL(value, origin); } catch { throw failure('SP_SITE_INVALID'); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw failure('SP_SITE_INVALID');
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw failure('SP_SITE_INVALID');
    return url;
};

export const resolveSharePointRequest = ({ windowObject = globalThis.window, siteUrl, allowedOrigins = [], allowCrossOriginCredentials = false } = {}) => {
    let origin;
    try { origin = new URL(windowObject.location.href).origin; } catch { throw failure('SP_CONTEXT_MISSING'); }
    if (origin === 'null') throw failure('SP_SITE_INVALID');
    if (!Array.isArray(allowedOrigins)) throw failure('SP_CONFIG_INVALID');
    for (const value of allowedOrigins) {
        let url;
        try { url = new URL(value); } catch { throw failure('SP_CONFIG_INVALID'); }
        if (typeof value !== 'string' || value !== url.origin || url.protocol !== 'https:' || url.username || url.password) throw failure('SP_CONFIG_INVALID');
    }
    let context = windowObject._spPageContextInfo;
    // A same-origin iframe may inherit its parent's site context. Cross-origin
    // frames require a separately approved host integration; never bypass SOP.
    if (!siteUrl && windowObject.parent && windowObject.parent !== windowObject) {
        try {
            if (windowObject.parent.location.origin !== origin) throw failure('SP_CROSS_ORIGIN_CONTEXT');
            context ||= windowObject.parent._spPageContextInfo;
        } catch { throw failure('SP_CROSS_ORIGIN_CONTEXT'); }
    }
    const value = siteUrl || context?.webAbsoluteUrl || context?.webServerRelativeUrl;
    if (!value) throw failure('SP_CONTEXT_MISSING');
    const site = parseSite(value, origin);
    const crossOrigin = site.origin !== origin;
    if (crossOrigin && (!siteUrl || allowCrossOriginCredentials !== true || !allowedOrigins.includes(site.origin) || site.protocol !== 'https:')) throw failure('SP_ORIGIN_NOT_ALLOWED');
    site.pathname = `${site.pathname.replace(/\/+$/u, '')}/_api/web/currentuser`;
    site.search = '?$select=Id,LoginName,Title,Email';
    return Object.freeze({ url: site.toString(), credentials: crossOrigin ? 'include' : 'same-origin', mode: crossOrigin ? 'cors' : 'same-origin' });
};

export const resolveSharePointCurrentUserUrl = (options) => resolveSharePointRequest(options).url;

export const normalizeSharePointCurrentUser = (payload) => {
    const user = payload?.d ?? payload;
    if (!user || typeof user !== 'object' || Array.isArray(user)
        || !Number.isSafeInteger(user.Id) || user.Id <= 0
        || !optionalText(user.LoginName)) throw failure('SP_USER_INVALID');
    return Object.freeze({
        id: user.Id,
        loginName: user.LoginName.trim(),
        displayName: optionalText(user.Title),
        email: optionalText(user.Email)
    });
};

export const createSharePointCurrentUserAdapter = ({
    windowObject = globalThis.window,
    siteUrl,
    allowedOrigins = [],
    allowCrossOriginCredentials = false,
    fetchImpl = globalThis.fetch,
    timeoutMs = 10000
} = {}) => {
    let generation = 0;
    let controller;
    let state = Object.freeze({ status: 'idle', profile: null, errorCode: null });
    const clear = () => {
        generation += 1;
        controller?.abort();
        controller = null;
        state = Object.freeze({ status: 'idle', profile: null, errorCode: null });
    };
    const load = async () => {
        const sequence = ++generation;
        controller?.abort();
        const requestController = new AbortController();
        controller = requestController;
        state = Object.freeze({ status: 'loading', profile: null, errorCode: null });
        let timer;
        try {
            const { url, credentials, mode } = resolveSharePointRequest({ windowObject, siteUrl, allowedOrigins, allowCrossOriginCredentials });
            const assertCurrentContext = () => {
                // Same-origin SharePoint navigation can change the web while a
                // request is pending, without replacing this adapter instance.
                let current;
                try { current = resolveSharePointRequest({ windowObject, siteUrl, allowedOrigins, allowCrossOriginCredentials }); }
                catch { throw failure('SP_CONTEXT_CHANGED'); }
                if (current.url !== url || current.credentials !== credentials || current.mode !== mode) throw failure('SP_CONTEXT_CHANGED');
            };
            timer = setTimeout(() => requestController.abort(), timeoutMs);
            const response = await fetchImpl(url, {
                method: 'GET', credentials, mode, redirect: 'manual', cache: 'no-store',
                headers: { Accept: 'application/json;odata=verbose' }, signal: requestController.signal
            });
            if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
            assertCurrentContext();
            if (response.type === 'opaqueredirect' || response.redirected || (response.status >= 300 && response.status < 400)) throw failure('SP_AUTH_REDIRECT');
            if (response.status === 401) throw failure('SP_SESSION_MISSING', 401);
            if (response.status === 403) throw failure('SP_FORBIDDEN', 403);
            if (!response.ok) throw failure('SP_UNAVAILABLE', response.status);
            if (response.url && response.url !== url) throw failure('SP_AUTH_REDIRECT');
            if (!/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') || '')) throw failure('SP_RESPONSE_INVALID');
            let payload;
            try { payload = await response.json(); } catch { throw failure('SP_RESPONSE_INVALID'); }
            if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
            if (requestController.signal.aborted) throw failure('SP_REQUEST_TIMEOUT');
            assertCurrentContext();
            const profile = normalizeSharePointCurrentUser(payload);
            state = Object.freeze({ status: 'ready', profile, errorCode: null });
            return profile;
        } catch (error) {
            if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
            const safeError = typeof error?.code === 'string' && error.code.startsWith('SP_') ? error
                : failure(requestController.signal.aborted ? 'SP_REQUEST_TIMEOUT' : 'SP_NETWORK_FAILURE');
            state = Object.freeze({ status: 'unavailable', profile: null, errorCode: safeError.code });
            throw safeError;
        } finally {
            clearTimeout(timer);
            if (sequence === generation) controller = null;
        }
    };
    return Object.freeze({ load, clear, getState: () => state });
};
