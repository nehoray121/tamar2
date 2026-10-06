// Keep each pending payload bound to the context in which it was edited.
export function createDraftAutosaver(save, timers = globalThis) {
    let pending = null;
    let timer = null;
    const cancelTimer = () => { if (timer !== null) timers.clearTimeout(timer); timer = null; };
    const flush = (key) => {
        if (!pending || (key !== undefined && pending.key !== key)) return;
        cancelTimer();
        const next = pending;
        pending = null;
        try { save(next.key, next.payload, next.updatedAt); }
        catch (error) { next.onError?.(error); }
    };
    return {
        schedule(key, payload, onError) {
            if (pending && pending.key !== key) flush();
            cancelTimer();
            pending = { key, payload, onError, updatedAt: Date.now() };
            timer = timers.setTimeout(() => flush(), 450);
        },
        flush,
        discard(key) {
            if (pending?.key === key) { cancelTimer(); pending = null; }
        }
    };
}
