const abortError = () => new DOMException('Ticket page request cancelled', 'AbortError');
const queryEntries = query => Object.entries(query || {}).filter(([, value]) => value != null && value !== '')
    .sort(([left], [right]) => left.localeCompare(right));

export function ticketPageKey(scope, roomId, table, query) {
    return JSON.stringify([scope, roomId, table, queryEntries(query)]);
}

export function ticketCacheScope(state) {
    if (state.authStatus !== 'authenticated' || state.authorizationStatus !== 'AUTHORIZED' || !state.currentUser?.id || state.roomAccessPending) return null;
    const principal = JSON.stringify([state.authRuntimeMode, state.currentUser.id, state.memberships, state.capabilities]);
    return JSON.stringify([principal,
        state.selectedEnvironment?.backendId || state.selectedEnvironment?.id || state.selectedRoom?.environmentId,
        state.selectedSubEnvironment?.backendId || state.selectedSubEnvironment?.id || state.selectedRoom?.subEnvironmentId || state.hierarchySubEnvironmentId]);
}

export const DEFAULT_TICKET_SORT = 'ticketNumber';
export const firstTicketPageQuery = limit => ({ page: 1, limit, sortBy: DEFAULT_TICKET_SORT, sortDirection: 'desc', categoryMode: 'ALL' });

export function createTicketPageCache({ now = Date.now, warmMs = 15000, lifetimeMs = 60000, maxEntries = 24, maxBytes = 3 * 1024 * 1024 } = {}) {
    const results = new Map();
    const pending = new Map();
    let bytes = 0;

    const remove = key => {
        const entry = results.get(key);
        if (!entry) return;
        results.delete(key);
        bytes -= entry.bytes;
    };
    const prune = () => {
        for (const [key, entry] of results) if (now() - entry.time >= lifetimeMs) remove(key);
        while (results.size > maxEntries || bytes > maxBytes) remove(results.keys().next().value);
    };
    const peek = key => {
        const entry = results.get(key);
        return entry && now() - entry.time < lifetimeMs ? entry.value : undefined;
    };
    const ready = key => Boolean(peek(key) && now() - results.get(key).time < warmMs);
    const invalidate = (matches = () => true) => {
        for (const key of results.keys()) if (matches(JSON.parse(key))) remove(key);
        for (const [key, entry] of pending) {
            if (!matches(JSON.parse(key))) continue;
            pending.delete(key);
            entry.controller.abort(abortError());
        }
    };
    const load = async (key, loader, { signal, fresh = false } = {}) => {
        signal?.throwIfAborted();
        if (!key) return loader(signal);
        prune();
        if (!fresh && ready(key)) {
            const hit = results.get(key);
            results.delete(key);
            results.set(key, hit);
            return hit.value;
        }
        let entry = pending.get(key);
        if (!entry) {
            const controller = new AbortController();
            entry = { controller, consumers: 0, promise: null };
            entry.promise = Promise.resolve().then(() => loader(controller.signal)).then(value => {
                controller.signal.throwIfAborted();
                if (pending.get(key) === entry) {
                    remove(key);
                    const size = JSON.stringify(value).length * 2;
                    results.set(key, { value, time: now(), bytes: size });
                    bytes += size;
                    prune();
                }
                return value;
            }).finally(() => { if (pending.get(key) === entry) pending.delete(key); });
            pending.set(key, entry);
        }
        entry.consumers += 1;
        let cancel;
        try {
            if (!signal) return await entry.promise;
            const aborted = new Promise((_, reject) => {
                cancel = () => reject(signal.reason || abortError());
                signal.addEventListener('abort', cancel, { once: true });
            });
            return await Promise.race([entry.promise, aborted]);
        } finally {
            signal?.removeEventListener('abort', cancel);
            if (--entry.consumers === 0 && pending.get(key) === entry) {
                pending.delete(key);
                entry.controller.abort(abortError());
            }
        }
    };
    return { load, peek, ready, invalidate };
}

export const ticketPageCache = createTicketPageCache();
export const invalidateTicketPages = (roomIds, table) => {
    const ids = new Set((roomIds || []).filter(Boolean).map(String));
    ticketPageCache.invalidate(([, room, type]) => (!ids.size || ids.has(String(room))
        && (!table || type === table || type === `${table}:categories`)));
};
