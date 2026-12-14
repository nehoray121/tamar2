import { getApiBaseUrl } from '../../../../config/runtimeConfiguration.js';
import { isUserIdentifier, userIdentifierHeaders } from '../../../../utils/userIdentifier.js';
import { notifyError } from '../../../notifications/notificationBus.js';
import { BoardApiError, personalNumberErrorMessage, toBoardApiError } from './boardApiErrors.js';

let configuredTokenProvider = null;
let tokenProviderGeneration = 0;
export const getRequestContextVersion = () => tokenProviderGeneration;
let tokenProviderSuspended = false;
let lastAccessToken = null;
let authenticationMode = 'personal-number';
let actorPersonalNumber = null;
const credentialHeaderNames = new Set(['authorization', 'x-tamar-access-token', 'x-tamar-personal-number', 'x-tamar-personal-number-encoded', 'x-tamar-windows-proof', 'x-tamar-request']);

export const usesWindowsRequestContext = () => authenticationMode === 'windows';

// Only the server can issue this session. Keep it out of storage and the UI store.
let windowsToken = null;
let renewalTimer;
export const getWindowsSessionToken = () => windowsToken;
const clearWindowsSession = () => {
    clearTimeout(renewalTimer);
    windowsToken = null;
};
export const acceptWindowsSession = ({ accessToken, expiresIn, refreshable, actorId, user, status }, previousToken) => {
    if (!usesWindowsRequestContext() || tokenProviderSuspended || windowsToken !== previousToken
        || typeof accessToken !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(accessToken)
        || !Number.isSafeInteger(expiresIn) || expiresIn <= 0 || typeof refreshable !== 'boolean'
        || !actorId || (status !== 'ACCESS_REQUEST_PENDING' && actorId !== user?.id)) {
        throw new BoardApiError({ code: 'WINDOWS_AUTHENTICATION_REQUIRED', status: 401 });
    }
    clearWindowsSession();
    windowsToken = accessToken;
    if (typeof window !== 'undefined') {
        renewalTimer = setTimeout(() => window.dispatchEvent(new Event('tamar:socket-auth-expired')),
            expiresIn * (refreshable ? 800 : 1000));
    }
};

export const configureWindowsContext = active => {
    if (usesWindowsRequestContext() && tokenProviderSuspended === !active) return;
    clearWindowsSession();
    tokenProviderGeneration += 1;
    authenticationMode = 'windows';
    actorPersonalNumber = null;
    configuredTokenProvider = null;
    lastAccessToken = null;
    tokenProviderSuspended = !active;
};

export const configureAccessTokenProvider = (provider) => {
    if (provider !== null && typeof provider !== 'function') throw new TypeError('Access Token provider must be a function');
    clearWindowsSession();
    if (provider !== configuredTokenProvider || tokenProviderSuspended) { tokenProviderGeneration += 1; lastAccessToken = null; }
    configuredTokenProvider = provider;
    authenticationMode = 'bearer';
    actorPersonalNumber = null;
    tokenProviderSuspended = false;
};

// The SharePoint actor is always independent of any target user in a request body.
export const configurePersonalNumberContext = (personalNumber) => {
    if (personalNumber !== null && !isUserIdentifier(personalNumber)) {
        throw new BoardApiError({ code: 'PERSONAL_NUMBER_INVALID', message: personalNumberErrorMessage('PERSONAL_NUMBER_INVALID') });
    }
    if (authenticationMode === 'personal-number' && personalNumber !== null && actorPersonalNumber === personalNumber && !tokenProviderSuspended) return;
    clearWindowsSession();
    tokenProviderGeneration += 1;
    authenticationMode = 'personal-number';
    actorPersonalNumber = personalNumber;
    configuredTokenProvider = null;
    lastAccessToken = null;
    tokenProviderSuspended = false;
};

export const configureOrganizationalContext = (personalNumber) => {
    if (authenticationMode === 'organizational' && actorPersonalNumber === personalNumber && !tokenProviderSuspended) return;
    clearWindowsSession();
    tokenProviderGeneration += 1;
    authenticationMode = 'organizational';
    actorPersonalNumber = personalNumber;
    configuredTokenProvider = null;
    lastAccessToken = null;
    tokenProviderSuspended = personalNumber === null;
};

// Clearing the client context fences pending requests in either explicit mode.
export const suspendAccessTokenProvider = () => { clearWindowsSession(); tokenProviderGeneration += 1; tokenProviderSuspended = true; lastAccessToken = null; actorPersonalNumber = null; };
export const resumeAccessTokenProvider = () => { tokenProviderGeneration += 1; tokenProviderSuspended = false; };

const captureTokenContext = () => ({
    generation: tokenProviderGeneration,
    configured: configuredTokenProvider,
    mode: authenticationMode,
    personalNumber: actorPersonalNumber
});
const assertTokenContext = (context) => {
    if (context.generation !== tokenProviderGeneration || context.mode !== authenticationMode || context.personalNumber !== actorPersonalNumber) {
        throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'ההתחברות השתנתה במהלך אימות הבקשה. יש לנסות שוב.' });
    }
};

export const getAccessToken = async () => {
    const context = captureTokenContext();
    const configuredProvider = configuredTokenProvider;
    const provider = tokenProviderSuspended || authenticationMode !== 'bearer' ? null : configuredProvider;
    if (!provider) throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'ההתחברות המקומית אינה פעילה.' });
    const token = await provider();
    assertTokenContext(context);
    if (typeof token !== 'string' || !token.trim()) {
        throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'ההתחברות המקומית אינה פעילה.' });
    }
    lastAccessToken = token.trim();
    return lastAccessToken;
};

const currentPersonalNumber = () => {
    if (tokenProviderSuspended || !actorPersonalNumber) {
        throw new BoardApiError({ code: 'PERSONAL_NUMBER_REQUIRED', message: personalNumberErrorMessage('PERSONAL_NUMBER_REQUIRED') });
    }
    return actorPersonalNumber;
};

export const getSocketAuthentication = async () => {
    const context = captureTokenContext();
    if (context.mode === 'organizational' || context.mode === 'windows') {
        if (tokenProviderSuspended) throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'החיבור לתמר הסתיים.' });
        return windowsToken ? { accessToken: windowsToken } : {};
    }
    const credentials = authenticationMode === 'personal-number'
        ? { personalNumber: currentPersonalNumber() } : { accessToken: await getAccessToken() };
    assertTokenContext(context);
    return credentials;
};

export const createAuthenticatedHttpClient = ({
    baseUrl,
    fetchImpl = globalThis.fetch,
    tokenProvider = null
} = {}) => async (path, { method = 'GET', body, rawBody, headers = {}, signal, responseType = 'json', errorAdapter = toBoardApiError, notifyOnError = true } = {}) => {
    const assertNotAborted = () => {
        if (signal?.aborted) throw signal.reason || Object.assign(new Error('Request aborted'), { name: 'AbortError' });
    };
    assertNotAborted();
    if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
    if (body !== undefined && rawBody !== undefined) throw new TypeError('Use either JSON body or rawBody');
    const tokenContext = tokenProvider === null || tokenProvider === getAccessToken ? captureTokenContext() : null;
    const personalMode = tokenProvider === null && authenticationMode === 'personal-number';
    const organizationalMode = tokenProvider === null && authenticationMode === 'organizational';
    const windowsMode = tokenProvider === null && usesWindowsRequestContext();
    let credentialHeaders;
    try {
        if (personalMode) {
            credentialHeaders = userIdentifierHeaders(currentPersonalNumber());
        } else if ((organizationalMode || windowsMode) && !tokenProviderSuspended) {
            credentialHeaders = windowsMode && windowsToken && path !== '/api/auth/renew'
                ? { 'X-Tamar-Access-Token': windowsToken } : {};
        } else {
            const token = await (tokenProvider || getAccessToken)();
            if (typeof token !== 'string' || !token.trim()) {
                throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'ההתחברות המקומית אינה פעילה.' });
            }
            credentialHeaders = { Authorization: `Bearer ${token.trim()}` };
        }
    } catch (cause) {
        assertNotAborted();
        const error = personalMode && cause instanceof URIError
            ? new BoardApiError({ code: 'PERSONAL_NUMBER_INVALID', message: personalNumberErrorMessage('PERSONAL_NUMBER_INVALID') }) : cause;
        if (notifyOnError && error instanceof BoardApiError) notifyError(error.message);
        throw error;
    }
    assertNotAborted();
    if (tokenContext) assertTokenContext(tokenContext);
    // Header names are case-insensitive on the wire. Only the active context
    // supplies identity, even when a caller passes differently cased headers.
    const requestHeaders = Object.fromEntries(Object.entries(headers)
        .filter(([name]) => !credentialHeaderNames.has(name.toLowerCase())));
    let response;
    try {
        response = await fetchImpl(`${String(baseUrl ?? getApiBaseUrl()).replace(/\/$/u, '')}${path}`, {
            method,
            signal,
            ...(windowsMode ? { credentials: 'include', redirect: 'error', mode: 'same-origin' } : {}),
            headers: {
                Accept: responseType === 'html' ? 'text/html' : responseType === 'file' ? 'application/octet-stream' : 'application/json',
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                ...requestHeaders,
                ...credentialHeaders,
                ...(windowsMode && !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) ? { 'X-Tamar-Request': '1' } : {})
            },
            ...(rawBody !== undefined ? { body: rawBody } : body === undefined ? {} : { body: JSON.stringify(body) })
        });
    } catch (cause) {
        if (cause?.name === 'AbortError') throw cause;
        if (tokenContext) assertTokenContext(tokenContext);
        if (tokenContext && typeof window !== 'undefined') window.dispatchEvent(new Event('tamar:api-unreachable'));
        const error = errorAdapter({ cause, path });
        if (notifyOnError) notifyError(error?.message || 'לא ניתן להשלים את הבקשה');
        throw error;
    }

    let text, file;
    try {
        if (responseType === 'file') { file = new Uint8Array(await response.arrayBuffer()); text = new TextDecoder().decode(file); }
        else text = await response.text();
    }
    catch (cause) {
        if (cause?.name === 'AbortError') throw cause;
        if (tokenContext) assertTokenContext(tokenContext);
        if (tokenContext && typeof window !== 'undefined') window.dispatchEvent(new Event('tamar:api-unreachable'));
        const error = errorAdapter({ cause, path });
        if (notifyOnError) notifyError(error?.message || 'לא ניתן להשלים את הבקשה');
        throw error;
    }
    assertNotAborted();
    let payload = null;
    if (text) {
        try { payload = JSON.parse(text); }
        catch { payload = null; }
    }
    if (tokenContext) assertTokenContext(tokenContext);
    if (!response.ok || payload?.success === false) {
        // A request may discover expiry/revocation before the socket does.
        // Recheck centrally; a resource-specific 403 does not itself revoke
        // otherwise valid application access. Auth discovery must not recurse.
        const identityMessage = personalNumberErrorMessage(payload?.error?.code);
        const applicationDenied = Boolean(identityMessage) || response.status === 401 || (response.status === 403 && (
            ['USER_DISABLED', 'USER_NOT_PROVISIONED'].includes(payload?.error?.code)
            || payload?.error?.message === 'Effective Tamar access is required'
        ));
        const discoveringAccess = path.startsWith('/api/auth/') || path.split('?')[0] === '/api/access-request-options';
        if (tokenContext && applicationDenied && !discoveringAccess && typeof window !== 'undefined') {
            window.dispatchEvent(new Event('tamar:authorization-recheck'));
        }
        const error = errorAdapter({ response, body: payload, path });
        if (identityMessage) Object.assign(error, { message: identityMessage, conflict: false, retryable: false });
        if (applicationDenied) error.applicationDenied = true;
        if (notifyOnError) notifyError(error?.message || 'לא ניתן להשלים את הבקשה');
        throw error;
    }
    // An HTML fallback or truncated envelope is not an empty successful list.
    // Keep the actual HTTP status for diagnosis while treating the data as unknown.
    const validHtml = responseType === 'html' && /^text\/html(?:;|$)/iu.test(response.headers.get('content-type') || '');
    const validFile = responseType === 'file' && /^application\/octet-stream(?:;|$)/iu.test(response.headers.get('content-type') || '') && /^attachment(?:;|$)/iu.test(response.headers.get('content-disposition') || '');
    if (responseType === 'html' ? !validHtml : responseType === 'file' ? !validFile : response.status !== 204 && (payload?.success !== true || !Object.hasOwn(payload, 'data'))) {
        const error = errorAdapter({ response, body: { error: { code: 'API_INVALID_RESPONSE' } }, path });
        if (notifyOnError) notifyError(error?.message || 'השרת החזיר תשובה לא תקינה');
        throw error;
    }
    return {
        status: response.status,
        data: responseType === 'html' ? text : responseType === 'file' ? file : payload?.data,
        etag: response.headers.get('etag'),
        requestId: response.headers.get('x-request-id')
    };
};

export const authenticatedHttpClient = createAuthenticatedHttpClient();

// Capture only the already used credential before clearing local authority.
// The captured credential is exclusively sent to the revocation endpoint;
// stale ordinary requests still fail the generation checks above.
export const revokeCurrentAccessSession = () => {
    if (authenticationMode === 'personal-number') return Promise.resolve({ serverSessionEnded: false, identityAssurance: 'client-asserted' });
    if (authenticationMode === 'organizational' || usesWindowsRequestContext()) return Promise.resolve({ serverSessionEnded: false });
    const token = lastAccessToken;
    lastAccessToken = null;
    if (!token) return Promise.resolve({ serverSessionEnded: true });
    return createAuthenticatedHttpClient({ tokenProvider: async () => token })('/api/auth/logout', { method: 'POST', notifyOnError: false })
        .then(() => ({ serverSessionEnded: true }))
        .catch(error => ({ serverSessionEnded: error?.status === 401 }));
};
