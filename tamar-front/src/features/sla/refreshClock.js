export const REFRESH_MS = 300000;
// Exactly one interval per browser document, not one per chart/row. Consumers are bounded and non-overlapping.
export function createRefreshClock(host, doc) {
    const consumers = new Map(); let timer = null;
    const run = () => {
        if (doc.visibilityState === 'hidden' || host.navigator?.onLine === false) return;
        for (const item of consumers.values()) {
            if (item.pending) continue;
            item.pending = true;
            Promise.resolve().then(item.callback).catch(() => {}).finally(() => { item.pending = false; });
        }
    };
    const resume = () => { if (doc.visibilityState !== 'hidden') run(); };
    return { subscribe(callback) {
        const token = Symbol('sla-refresh'); consumers.set(token, { callback, pending: false });
        if (timer === null) { timer = host.setInterval(run, REFRESH_MS); doc.addEventListener('visibilitychange', resume); host.addEventListener('online', resume); }
        return () => {
            consumers.delete(token);
            if (!consumers.size && timer !== null) { host.clearInterval(timer); timer = null; doc.removeEventListener('visibilitychange', resume); host.removeEventListener('online', resume); }
        };
    }, size: () => consumers.size };
}
let shared;
export function subscribeSlaRefresh(callback) {
    if (typeof window === 'undefined') return () => {};
    shared ||= createRefreshClock(window, document);
    return shared.subscribe(callback);
}
