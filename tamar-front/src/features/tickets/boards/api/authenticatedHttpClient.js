import { notifyError } from '../../../notifications/notificationBus.js';
import { BoardApiError, toBoardApiError } from './boardApiErrors.js';

let configuredTokenProvider = null;
let tokenProviderGeneration = 0;
let tokenProviderSuspended = false;

export const configureAccessTokenProvider = (provider) => {
    if (provider !== null && typeof provider !== 'function') throw new TypeError('Access Token provider must be a function');
    if (provider !== configuredTokenProvider || tokenProviderSuspended) tokenProviderGeneration += 1;
    configuredTokenProvider = provider;
    tokenProviderSuspended = false;
};

// Clearing a Tamar session must also block the host fallback until explicitly restored.
export const suspendAccessTokenProvider = () => { tokenProviderGeneration += 1; tokenProviderSuspended = true; };
export const resumeAccessTokenProvider = () => { tokenProviderGeneration += 1; tokenProviderSuspended = false; };

const captureTokenContext = () => ({
    generation: tokenProviderGeneration,
    configured: configuredTokenProvider,
    host: globalThis.__TAMAR_AUTH__,
    method: globalThis.__TAMAR_AUTH__?.getAccessToken
});
const assertTokenContext = (context) => {
    if (context.generation !== tokenProviderGeneration || (!context.configured
        && (context.host !== globalThis.__TAMAR_AUTH__ || context.method !== globalThis.__TAMAR_AUTH__?.getAccessToken))) {
        throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'ההתחברות השתנתה במהלך אימות הבקשה. יש לנסות שוב.' });
    }
};

export const getAccessToken = async () => {
    const context = captureTokenContext();
    const configuredProvider = configuredTokenProvider;
    const runtimeHost = globalThis.__TAMAR_AUTH__;
    const runtimeProvider = runtimeHost?.getAccessToken;
    const provider = tokenProviderSuspended ? null : configuredProvider || (typeof runtimeProvider === 'function' ? runtimeProvider.bind(runtimeHost) : null);
    if (!provider) throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'לא נמצא Access Token ארגוני פעיל. יש להתחבר מחדש למערכת.' });
    const token = await provider();
    assertTokenContext(context);
    if (typeof token !== 'string' || !token.trim()) {
        throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'לא נמצא Access Token ארגוני פעיל. יש להתחבר מחדש למערכת.' });
    }
    return token.trim();
};

const defaultBaseUrl = String(import.meta.env?.VITE_API_BASE_URL || '').replace(/\/$/u, '');

export const createAuthenticatedHttpClient = ({
    baseUrl = defaultBaseUrl,
    fetchImpl = globalThis.fetch,
    tokenProvider = getAccessToken
} = {}) => async (path, { method = 'GET', body, rawBody, headers = {}, signal, responseType = 'json', errorAdapter = toBoardApiError, notifyOnError = true } = {}) => {
    if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
    if (body !== undefined && rawBody !== undefined) throw new TypeError('Use either JSON body or rawBody');
    const tokenContext = tokenProvider === getAccessToken ? captureTokenContext() : null;
    const token = await tokenProvider();
    if (typeof token !== 'string' || !token.trim()) {
        throw new BoardApiError({ code: 'AUTH_TOKEN_UNAVAILABLE', message: 'לא נמצא Access Token ארגוני פעיל. יש להתחבר מחדש למערכת.' });
    }
    if (tokenContext) assertTokenContext(tokenContext);
    let response;
    try {
        response = await fetchImpl(`${String(baseUrl).replace(/\/$/u, '')}${path}`, {
            method,
            signal,
            headers: {
                Accept: responseType === 'html' ? 'text/html' : responseType === 'file' ? 'application/octet-stream' : 'application/json',
                Authorization: `Bearer ${token.trim()}`,
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                ...headers
            },
            ...(rawBody !== undefined ? { body: rawBody } : body === undefined ? {} : { body: JSON.stringify(body) })
        });
    } catch (cause) {
        if (cause?.name === 'AbortError') throw cause;
        const error = errorAdapter({ cause });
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
        const error = errorAdapter({ cause });
        if (notifyOnError) notifyError(error?.message || 'לא ניתן להשלים את הבקשה');
        throw error;
    }
    let payload = null;
    if (text) {
        try { payload = JSON.parse(text); }
        catch { payload = null; }
    }
    if (tokenContext) assertTokenContext(tokenContext);
    if (!response.ok || payload?.success === false) {
        const error = errorAdapter({ response, body: payload });
        if (notifyOnError) notifyError(error?.message || 'לא ניתן להשלים את הבקשה');
        throw error;
    }
    // An HTML fallback or truncated envelope is not an empty successful list.
    // Keep the actual HTTP status for diagnosis while treating the data as unknown.
    const validHtml = responseType === 'html' && /^text\/html(?:;|$)/iu.test(response.headers.get('content-type') || '');
    const validFile = responseType === 'file' && /^application\/octet-stream(?:;|$)/iu.test(response.headers.get('content-type') || '') && /^attachment(?:;|$)/iu.test(response.headers.get('content-disposition') || '');
    if (responseType === 'html' ? !validHtml : responseType === 'file' ? !validFile : response.status !== 204 && (payload?.success !== true || !Object.hasOwn(payload, 'data'))) {
        const error = errorAdapter({ response, body: { error: { code: 'API_INVALID_RESPONSE' } } });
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
