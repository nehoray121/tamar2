const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createCollector, expectDenied } = require('./event-collector.cjs');
const { captureNativeScreenshot } = require('./native-screenshot.cjs');

test('native viewport capture sends no clip and removes privacy overlays after success or failure', async () => {
    for (const fail of [false, true]) {
        const calls = [], rectangle = { x: 3, y: 4, width: 100, height: 20 };
        const overlay = { async evaluate(fn) { fn({ remove() { calls.push('remove'); } }); }, async dispose() { calls.push('dispose'); } };
        const session = { async send(method, parameters) {
            assert.equal(method, 'Page.captureScreenshot');
            assert.deepEqual(parameters, { format: 'png', fromSurface: true });
            if (fail) throw Error('capture failed');
            return { data: Buffer.from('synthetic PNG bytes').toString('base64') };
        }, async detach() { calls.push('detach'); } };
        const page = { async evaluateHandle(fn, rectangles) { assert.deepEqual(rectangles, [rectangle]); return overlay; }, context() { return { async newCDPSession() { return session; } }; } };
        const mask = [{ async evaluateAll(fn) { return fn([{ checkVisibility: () => true, getBoundingClientRect: () => rectangle }]); } }];
        const pending = captureNativeScreenshot(page, mask, { timeout: 1000 });
        if (fail) await assert.rejects(pending, /capture failed/);
        else assert.equal((await pending).toString(), 'synthetic PNG bytes');
        assert.deepEqual(calls, ['remove', 'dispose', 'detach']);
    }
});
class Page extends EventEmitter {
    constructor(context, url = 'about:blank') { super(); this.parent = context; this.address = url; this.closed = false; }
    url() { return this.address; } context() { return this.parent; } isClosed() { return this.closed; }
    mainFrame() { return this; }
}
class Context extends EventEmitter {
    constructor() { super(); this.allPages = []; this.bindings = {}; this.scripts = []; }
    pages() { return this.allPages; }
    async exposeBinding(name, fn) { this.bindings[name] = fn; }
    async addInitScript(fn) { this.scripts.push(fn); }
    async newPage(url) { const page = new Page(this, url); this.allPages.push(page); this.emit('page', page); return page; }
    async close() { if (this.failClose) throw Error('Injected close failure'); for (const page of this.allPages) { page.closed = true; page.emit('close'); } this.emit('close'); }
}
function browser() { return { allContexts: [], contexts() { return this.allContexts; }, async newContext() { const context = new Context(); this.allContexts.push(context); return context; } }; }
const request = (page, path, failure) => ({ method: () => 'GET', url: () => `http://127.0.0.1${path}`, resourceType: () => 'fetch', frame: () => ({ page: () => page }), failure: () => ({ errorText: failure }) });
test('new context has error/rejection/network observers before it is returned to a caller', async () => {
    const source = browser(), collector = createCollector({ scenarioId: 'UNIT-COLLECTOR' }); await collector.observeBrowser(source);
    const context = await source.newContext();
    assert.ok(context.listenerCount('console')); assert.ok(context.listenerCount('weberror')); assert.ok(context.listenerCount('requestfailed'));
    assert.equal(context.scripts.length, 1); assert.equal(typeof context.bindings.__tamarAuditObserve, 'function');
    const page = await context.newPage();
    await context.bindings.__tamarAuditObserve({ page }, { kind: 'unhandled-rejection', message: 'Synthetic rejection' });
    assert.equal(collector.snapshot().perPage[0].unhandledRejections.length, 1);
    await collector.closeContexts(); assert.equal(collector.snapshot().perPage[0].closed, true); collector.restore();
});
test('popup initial console errors captured by context before its page event, then labeled synthetic', async () => {
    const source = browser(), collector = createCollector(); await collector.observeBrowser(source); const context = await source.newContext();
    const popup = new Page(context, 'http://127.0.0.1/popup'); context.allPages.push(popup);
    context.emit('console', { type: () => 'error', page: () => popup, text: () => 'Synthetic popup error', location: () => ({ url: popup.url() }) });
    context.emit('page', popup); collector.markSynthetic(popup, 'Popup probe');
    const data = collector.snapshot(); assert.equal(data.perPage.length, 1); assert.equal(data.perPage[0].consoleErrors.length, 1);
    assert.equal(data.perPage[0].attachedBeforeNavigation, true); assert.equal(data.perPage[0].pageListenersBeforeNavigation, false);
    assert.equal(data.perPage[0].consoleErrors[0].evidenceType, 'SYNTHETIC_OBSERVER_SELF_TEST'); collector.restore();
});
test('one context close failure preserves all evidence, closes other contexts and restores every observer', async () => {
    const source = browser(), original = source.newContext, collector = createCollector(); await collector.observeBrowser(source);
    const first = await source.newContext(), second = await source.newContext(); first.failClose = true; await first.newPage(); await second.newPage();
    await collector.closeContexts(); const data = collector.snapshot();
    assert.equal(data.coverage.contexts[0].closed, false); assert.match(data.coverage.contexts[0].closeError, /Injected/);
    assert.equal(data.coverage.contexts[1].closed, true); assert.ok(data.coverage.exclusions.some(value => value.includes('teardown failed')));
    collector.restore(); assert.equal(source.newContext, original);
    for (const context of source.allContexts) for (const name of context.eventNames()) assert.equal(context.listenerCount(name), 0);
});
test('exact expected denials are separated and aborted requests remain visible with UNKNOWN cause', async () => {
    const source = browser(), collector = createCollector(); await collector.observeBrowser(source); const context = await source.newContext(), page = await context.newPage();
    expectDenied(page, 'GET', '/api/denied', 403, 'Explicit negative test');
    const denied = request(page, '/api/denied'); context.emit('response', { request: () => denied, status: () => 403 });
    const aborted = request(page, '/api/settings/rooms/synthetic', 'net::ERR_ABORTED'); context.emit('requestfailed', aborted);
    const data = collector.snapshot(); assert.equal(data.perPage[0].expectedDeniedRequests.length, 1); assert.equal(data.perPage[0].failedRequests.length, 1);
    assert.equal(data.perPage[0].failedRequests[0].cancellation.cause, 'UNKNOWN'); collector.restore();
});
test('native WebSocket observer preserves original calls, return values and errors without recording payloads', async () => {
    const source = browser(), collector = createCollector(); await collector.observeBrowser(source); const context = await source.newContext();
    const calls = [], observations = [];
    class NativeSocket {
        static OPEN = 1;
        constructor() { this.readyState = 1; }
        addEventListener() {}
        send(...args) { calls.push({ kind: 'send', self: this, args }); if (args[0] === 'throw') throw Error('native failure'); return 'native-return'; }
        close(...args) { calls.push({ kind: 'close', self: this, args }); return 'native-close-return'; }
    }
    const sandbox = { WebSocket: NativeSocket, addEventListener() {}, fetch() {}, URL, location: { href: 'http://127.0.0.1/', pathname: '/' }, __tamarAuditObserve: async value => { observations.push(value); } };
    require('node:vm').runInNewContext(`(${context.scripts[0].toString()})()`, sandbox);
    const socket = new NativeSocket(), payload = { secret: 'DO_NOT_RECORD_FRAME' };
    assert.equal(socket.send(payload), 'native-return'); socket.readyState = 2;
    assert.equal(socket.send(payload), 'native-return'); assert.equal(socket.close(1000, 'DO_NOT_RECORD_REASON'), 'native-close-return');
    assert.throws(() => socket.send('throw'), /native failure/);
    assert.equal(calls.length, 4); assert.ok(calls.every(call => call.self === socket)); assert.equal(calls[0].args[0], payload); assert.equal(calls[1].args[0], payload);
    assert.equal(observations.filter(event => event.kind === 'websocket-send-not-open').length, 2);
    assert.ok(observations.some(event => event.kind === 'websocket-close-request'));
    assert.doesNotMatch(JSON.stringify(observations), /DO_NOT_RECORD_FRAME|DO_NOT_RECORD_REASON/);
    collector.restore();
});


test('popup warning is retained before page event, scrubbed and classified for review', async () => {
 const source=browser(),collector=createCollector();await collector.observeBrowser(source);const context=await source.newContext();
 const popup=new Page(context,'http://127.0.0.1/popup');context.allPages.push(popup);
 context.emit('console',{type:()=> 'warning',page:()=>popup,text:()=> 'Warning Bearer secret-value',location:()=>({url:popup.url()})});context.emit('page',popup);
 const data=collector.snapshot();assert.equal(data.perPage.length,1);assert.equal(data.perPage[0].consoleWarnings.length,1);
 assert.equal(data.perPage[0].consoleWarnings[0].classification,'unexpected-or-unreviewed');assert.equal(data.perPage[0].consoleWarnings[0].message,'Warning Bearer [REDACTED]');
 assert.equal(data.perPage[0].consoleErrors.length,0);assert.ok(data.coverage.channels.includes('console-warning'));collector.restore();
});
test('unattributable context warning remains in sealed events with context identity', async () => {
 const source=browser(),collector=createCollector();await collector.observeBrowser(source);const context=await source.newContext();
 context.emit('console',{type:()=> 'warning',page:()=>null,text:()=> 'No page yet',location:()=>({url:'about:blank'})});
 const data=collector.snapshot(),warning=data.events.find(e=>e.kind==='console-warning');assert.ok(warning);assert.equal(warning.pageId,null);assert.equal(warning.contextId,'context-1');assert.equal(warning.classification,'unexpected-or-unreviewed');
 assert.ok(data.coverage.exclusions.some(e=>e.includes('no attributable Page')));collector.restore();
});
test('expected denial cannot excuse a warning even on the exact denied resource path', async () => {
 const source=browser(),collector=createCollector();await collector.observeBrowser(source);const context=await source.newContext(),page=await context.newPage();expectDenied(page,'GET','/api/denied',403,'Explicit denial');
 context.emit('console',{type:()=> 'warning',page:()=>page,text:()=> 'Failed to load resource: the server responded with a status of 403',location:()=>({url:'http://127.0.0.1/api/denied'})});
 const warning=collector.snapshot().perPage[0].consoleWarnings[0];assert.ok(warning);assert.equal(warning.classification,'unexpected-or-unreviewed');assert.equal(warning.reason,undefined);collector.restore();
});
test('warning observer detaches without suppressing browser console delivery', async () => {
 const source=browser(),collector=createCollector();await collector.observeBrowser(source);const context=await source.newContext(),page=await context.newPage();let other=0;const outside=()=>other++;context.on('console',outside);
 const message={type:()=> 'warning',page:()=>page,text:()=> 'native warning',location:()=>({url:'about:blank'})};context.emit('console',message);collector.restore();context.emit('console',message);
 assert.equal(other,2);assert.equal(context.listenerCount('console'),1);assert.equal(collector.snapshot().perPage[0].consoleWarnings.length,1);context.off('console',outside);
});
