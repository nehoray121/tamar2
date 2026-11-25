import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Execute the production hook body; only React, API and scoped socket wiring
// are replaced so pending requests and scope changes can be controlled exactly.
function harness() {
    const slots = [], requests = [], intervals = new Map(), subscriptions = new Set();
    const session = { selectedRoom: { id: 'a'.repeat(24) }, authStatus: 'authenticated' };
    let cursor = 0, dirty = false, effects = [], current, timerId = 0;
    const scope = {
        AbortController,
        document: { visibilityState: 'visible' },
        useSessionStore: selector => selector(session),
        useState(initial) {
            const at = cursor++;
            slots[at] ||= { value: typeof initial === 'function' ? initial() : initial };
            return [slots[at].value, value => { slots[at].value = typeof value === 'function' ? value(slots[at].value) : value; dirty = true; }];
        },
        useEffect(effect, deps) {
            const at = cursor++, previous = slots[at];
            if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
                slots[at] = { deps, cleanup: previous?.cleanup };
                effects.push(() => { previous?.cleanup?.(); slots[at].cleanup = effect(); });
            }
        },
        itziApi: { getAvailability(options) { return new Promise((resolve, reject) => requests.push({ ...options, resolve, reject })); } },
        subscribeItziRealtime(options) { subscriptions.add(options); return () => subscriptions.delete(options); },
        setInterval(callback) { intervals.set(++timerId, callback); return timerId; },
        clearInterval(id) { intervals.delete(id); },
        module: { exports: {} }
    };
    const original = fs.readFileSync(new URL('../hooks/useItziAvailability.js', import.meta.url), 'utf8');
    assert.equal((original.match(/^import /gm) || []).length, 4, 'Explicit production dependency boundary');
    const source = original.replace(/^import .*;\r?\n/gm, '').replace('export const useItziAvailability', 'const useItziAvailability');
    vm.runInNewContext(`${source}\nmodule.exports = useItziAvailability;`, scope);
    const render = () => {
        let passes = 0;
        do {
            assert(passes++ < 10); cursor = 0; dirty = false; current = scope.module.exports();
            const pending = effects; effects = []; pending.forEach(run => run());
        } while (dirty);
        return current;
    };
    return { session, requests, intervals, subscriptions, render, get current() { return current; },
        async settle() { await new Promise(resolve => setImmediate(resolve)); return render(); },
        unmount() { slots.forEach(slot => slot?.cleanup?.()); }
    };
}

test('availability has unknown count while loading and explicit ready zero only after successful disabled response', async () => {
    const h = harness();
    assert.equal(h.render().status, 'loading'); assert.equal(h.current.pendingCount, null);
    h.requests[0].resolve({ data: { enabled: false, pendingCount: 0 } }); await h.settle();
    assert.equal(h.current.status, 'ready'); assert.equal(h.current.enabled, false);
    assert.equal(h.current.pendingCount, 0); assert.equal(h.current.error, null);
    h.unmount(); assert.equal(h.intervals.size, 0); assert.equal(h.subscriptions.size, 0);
});

test('missing route and network failures remain errors with unknown counts; explicit retry recovers', async () => {
    const h = harness(); h.render();
    const missing = Object.assign(Error('route unavailable'), { code: 'NOT_FOUND', status: 404 });
    h.requests[0].reject(missing); await h.settle();
    assert.equal(h.current.status, 'error'); assert.equal(h.current.pendingCount, null); assert.equal(h.current.error, missing);
    h.current.retry(); h.render();
    assert.equal(h.requests.length, 2); assert.equal(h.intervals.size, 1); assert.equal(h.subscriptions.size, 1);
    h.requests[1].resolve({ data: { enabled: true, pendingCount: 7 } }); await h.settle();
    assert.equal(h.current.status, 'ready'); assert.equal(h.current.pendingCount, 7);
    [...h.subscriptions][0].onInvalidate();
    h.requests[2].reject(Object.assign(Error('network unavailable'), { status: 0 })); await h.settle();
    assert.equal(h.current.status, 'error'); assert.equal(h.current.enabled, true); assert.equal(h.current.pendingCount, null);
    assert.equal(h.current.lastVerified, true);
    h.unmount();
});

test('permission revocation removes availability and its previous count without converting failure to ready empty', async () => {
    const h = harness(); h.render();
    h.requests[0].resolve({ data: { enabled: true, pendingCount: 5 } }); await h.settle();
    [...h.subscriptions][0].onInvalidate();
    h.requests[1].reject(Object.assign(Error('not authorized'), { status: 403, code: 'ITZI_REVIEW_FORBIDDEN' })); await h.settle();
    assert.equal(h.current.enabled, false); assert.equal(h.current.pendingCount, null); assert.equal(h.current.status, 'error');
    assert.equal(h.current.lastVerified, false);
    assert.equal(h.current.error.status, 403); h.unmount();
});

test('room switch and logout abort old availability requests and cannot restore stale counts', async () => {
    const h = harness(); h.render();
    h.session.selectedRoom = { id: 'b'.repeat(24) }; h.render();
    assert.equal(h.requests[0].signal.aborted, true); assert.equal(h.current.pendingCount, null);
    h.requests[0].resolve({ data: { enabled: true, pendingCount: 99 } }); await h.settle();
    assert.equal(h.current.status, 'loading'); assert.equal(h.current.pendingCount, null);
    h.requests[1].resolve({ data: { enabled: true, pendingCount: 2 } }); await h.settle();
    assert.equal(h.current.pendingCount, 2);
    h.session.authStatus = 'anonymous'; h.render();
    assert.equal(h.current.status, 'idle'); assert.equal(h.current.pendingCount, null); assert.equal(h.current.enabled, false);
    assert.equal(h.intervals.size, 0); assert.equal(h.subscriptions.size, 0); h.unmount();
});
