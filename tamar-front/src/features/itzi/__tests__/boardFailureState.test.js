import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { BoardApiError } from '../../tickets/boards/api/boardApiErrors.js';
import { deriveInquiryRuntimeState } from '../../tickets/boards/domain/inquiryRuntimeState.js';
import { createTicketPageCache, ticketPageKey } from '../../tickets/boards/api/ticketPageCache.js';

function harness() {
    const slots = []; let cursor = 0, dirty = false, effects = [], current, failure = null;
    const props = { roomId: 'a'.repeat(24), boardType: 'INTAKE', query: {}, enabled: true };
    const scope = {
        AbortController, BoardApiError, queueMicrotask,
        ticketPageCache: createTicketPageCache(), ticketPageKey, invalidateTicketPages() {},
        useState(initial) { const at = cursor++; slots[at] ||= { value: initial }; return [slots[at].value, value => { slots[at].value = typeof value === 'function' ? value(slots[at].value) : value; dirty = true; }]; },
        useRef(initial) { return slots[cursor++] ||= { current: initial }; },
        useMemo(compute, deps) { const at = cursor++, previous = slots[at]; if (!previous || deps.some((value, index) => value !== previous.deps[index])) slots[at] = { value: compute(), deps }; return slots[at].value; },
        useEffect(effect, deps) { const at = cursor++, previous = slots[at]; if (!previous || deps.some((value, index) => value !== previous.deps[index])) { slots[at] = { deps, cleanup: previous?.cleanup }; effects.push(() => { previous?.cleanup?.(); slots[at].cleanup = effect(); }); } },
        ticketBoardsApi: {
            async getBoardItems() {
                if (failure) throw failure;
                return { data: { items: [{ boardItemId: 'intake-one' }], pagination: { page: 1, totalItems: 1, totalPages: 1 }, counts: { PENDING: 1, all: 1 }, capabilities: { canChangePin: true } } };
            },
            async getBoardCategories() { return { data: { items: [{ id: 'category-one' }] } }; }
        },
        adaptBoardItem: item => item, adaptCategory: item => item, replaceBoardItemState: item => item,
        subscribeItziRealtime: () => () => {}, subscribeBoardRealtime: () => () => {}, module: { exports: {} }
    };
    const original = fs.readFileSync(new URL('../../tickets/boards/hooks/useTicketBoard.js', import.meta.url), 'utf8');
    assert.equal((original.match(/^import /gm) || []).length, 6, 'Explicit React/API/socket/cache adapter boundaries');
    const source = original.replace(/^import .*;\r?\n/gm, '').replaceAll('export const ', 'const ');
    vm.runInNewContext(`${source}\nmodule.exports = useTicketBoard;`, scope);
    const render = () => { let passes = 0; do { assert(passes++ < 12); cursor = 0; dirty = false; current = scope.module.exports(props); const queued = effects; effects = []; queued.forEach(run => run()); } while (dirty); return current; };
    return { render, get current() { return current; }, fail: error => { failure = error; },
        async settle() { await new Promise(resolve => setImmediate(resolve)); return render(); },
        unmount() { slots.forEach(slot => slot?.cleanup?.()); }
    };
}

test('Intake access loss or missing endpoint during refresh clears cached rows/counts and renders blocking error, never empty zero', async () => {
    for (const status of [401, 403, 404]) {
        const h = harness(); h.render(); await h.settle();
        assert.equal(h.current.loaded, true); assert.equal(h.current.counts.PENDING, 1); assert.equal(h.current.items.length, 1);
        h.fail(new BoardApiError({ status, code: status === 404 ? 'NOT_FOUND' : 'ITZI_REVIEW_FORBIDDEN' }));
        await h.current.refresh(); h.render();
        assert.equal(h.current.loaded, false); assert.equal(h.current.items.length, 0); assert.equal(h.current.categories.length, 0);
        assert.equal(Object.keys(h.current.counts).length, 0); assert.equal(h.current.capabilities.canChangePin, false);
        const view = deriveInquiryRuntimeState({ boardType: 'INTAKE', authStatus: 'authenticated', roomId: 'room', loaded: h.current.loaded, loading: h.current.loading, itemCount: h.current.items.length, error: h.current.error });
        assert.equal(view.blocking, true); assert.equal(view.kind, status === 404 ? 'api_error' : 'auth_error');
        h.fail(null); await h.current.refresh(); h.render(); assert.equal(h.current.loaded, true); assert.equal(h.current.counts.PENDING, 1);
        h.unmount();
    }
});
