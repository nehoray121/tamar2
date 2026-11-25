const aborted = () => Object.assign(new Error('Authentication attempt cancelled'), { name: 'AbortError' });
const randomJitter = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 0xffffffff;

export function isTransientAuthenticationError(error) {
    if (error?.name === 'AbortError' || [401, 403].includes(error?.status) || error?.applicationDenied) return false;
    return (error?.status >= 500 && error?.status <= 599) || [408, 429].includes(error?.status)
        || ['BOARD_NETWORK_ERROR', 'API_INVALID_RESPONSE', 'AUTH_REQUEST_TIMEOUT',
            'SP_UNAVAILABLE', 'SP_REQUEST_TIMEOUT'].includes(error?.code);
}

export function authenticationRetryDelay(failures, random = randomJitter) {
    if (failures <= 3) return [1000, 2000, 5000][Math.max(0, failures - 1)];
    // Bounded jitter: never spin quickly, never wait over ten seconds.
    return Math.floor(7500 + Math.max(0, Math.min(1, random())) * 2500);
}

export function waitForAuthenticationRetry(delay, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(aborted()); return; }
        const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
        const cancel = () => { cleanup(); reject(aborted()); };
        const timer = setTimeout(() => { cleanup(); resolve(); }, delay);
        signal?.addEventListener('abort', cancel, { once: true });
    });
}

export async function runAuthenticationRetry(operation, {
    signal, onRetry = () => {}, wait = waitForAuthenticationRetry, random = randomJitter, maxAttempts = 5
} = {}) {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new TypeError('maxAttempts must be a positive safe integer');
    let failures = 0;
    while (!signal?.aborted) {
        let cancel;
        try {
            const cancellation = new Promise((_, reject) => {
                cancel = () => reject(aborted());
                signal?.addEventListener('abort', cancel, { once: true });
            });
            return await Promise.race([Promise.resolve().then(() => {
                if (signal?.aborted) throw aborted();
                return operation(signal);
            }), cancellation]);
        } catch (error) {
            if (signal?.aborted) throw aborted();
            if (!isTransientAuthenticationError(error)) throw error;
            // Only read-only identity/access discovery belongs in this loop.
            // Surface the final failure so the existing retry UI remains usable.
            if (++failures >= maxAttempts) throw error;
            const delayMs = authenticationRetryDelay(failures, random);
            onRetry({ attempt: failures, delayMs, code: error.code || 'HTTP_ERROR', status: error.status || null });
            await wait(delayMs, signal);
        } finally {
            signal?.removeEventListener('abort', cancel);
        }
    }
    throw aborted();
}
