// Test-only event observation. No request result, cancellation, or UI is changed.
const collectors = new WeakMap();
const fs = require('node:fs'), path = require('node:path');
const { within } = require('./supervision.cjs');
const { captureNativeScreenshot } = require('./native-screenshot.cjs');
const scrub = value => String(value).replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED_TOKEN]');
const pathname = url => { try { return new URL(url).pathname; } catch { return '[non-URL]'; } };
function expectDenied(page, method, path, status, reason) {
    const c = collectors.get(page.context());
    if (!c) throw Error('Page is not covered by the event collector');
    c.expected.push({ pageId: c.pages.get(page).id, method, path, status, reason });
}
function createCollector({ scenarioId = 'unspecified' } = {}) {
    const pages = new Map(), contexts = new Map(), events = [], expected = [], detach = [], requests = new WeakMap();
    let requestCount = 0, sequence = 0, teardownStartedAt = null;
    const listen = (target, kind, handler) => { target.on(kind, handler); detach.push(() => target.off(kind, handler)); };
    function add(page, kind, data) {
        events.push({ at: new Date().toISOString(), sequence: ++sequence, pageId: pages.get(page)?.id || null, scenarioId,
            evidenceType: pages.get(page)?.evidenceType || 'PRODUCT_OBSERVATION', kind, ...data });
    }
    function requestInfo(request) {
        if (!requests.has(request)) requests.set(request, { requestId: `request-${++requestCount}`, method: request.method(), path: pathname(request.url()), resourceType: request.resourceType(), startedAt: new Date().toISOString() });
        return requests.get(request);
    }
    function attachPage(page, contextId) {
        if (pages.has(page)) return;
        const contextMetadata = [...contexts.values()].find(context => context.id === contextId);
        const metadata = { id: `page-${pages.size + 1}`, contextId, scenarioId, role: 'auxiliary', evidenceType: 'PRODUCT_OBSERVATION', initialPath: pathname(page.url()),
            attachedBeforeNavigation: contextMetadata.attachedBeforeNavigation, pageListenersBeforeNavigation: page.url() === 'about:blank', attachedAt: new Date().toISOString(), closed: false };
        pages.set(page, metadata); add(page, 'page-attached', { initialPath: metadata.initialPath });
        if (process.env.TAMAR_FULL_ACCEPTANCE === '1') {
            const originalScreenshot = page.screenshot;
            page.screenshot = async function (options = {}) {
                const requestedPath = options.path;
                if (requestedPath && fs.existsSync(requestedPath)) {
                    const extension = path.extname(requestedPath), stem = requestedPath.slice(0, -extension.length);
                    let suffix = 1, destination;
                    do { destination = `${stem}-additional-${suffix++}${extension}`; } while (fs.existsSync(destination));
                    options = { ...options, path: destination };
                }
                const indices = await page.locator('input').evaluateAll(nodes => nodes.flatMap((node, index) => /\d{7,10}/.test(node.value) ? [index] : []));
                const mask = [...(options.mask || []), ...indices.map(index => page.locator('input').nth(index)), page.locator('bdi'), page.getByText(/(?:^|\D)\d{7,10}(?:\D|$)/)];
                add(page, 'privacy-masked-screenshot', { inputCount: indices.length, file: options.path ? String(options.path).split(/[\\/]/).at(-1) : null, requestedFile: requestedPath ? path.basename(requestedPath) : null });
                if (options.tamarNativeViewport) return captureNativeScreenshot(page, mask, options);
                return originalScreenshot.call(this, { ...options, mask });
            };
            detach.push(() => { page.screenshot = originalScreenshot; });
        }
        listen(page, 'framenavigated', frame => { if (frame === page.mainFrame()) add(page, 'navigation', { path: pathname(frame.url()) }); });
        listen(page, 'domcontentloaded', () => add(page, 'domcontentloaded', { path: pathname(page.url()) }));
        listen(page, 'close', () => { metadata.closed = true; metadata.closedAt = new Date().toISOString(); add(page, 'page-closed', {}); });
        listen(page, 'crash', () => add(page, 'page-crash', {}));
    }
    async function attachContext(context) {
        if (contexts.has(context)) return;
        if (collectors.has(context)) throw Error('A browser context is already owned by another event collector');
        const metadata = { id: `context-${contexts.size + 1}`, attachedAt: new Date().toISOString(), attachedBeforeNavigation: context.pages().every(page => page.url() === 'about:blank'), closed: false };
        contexts.set(context, metadata); collectors.set(context, { pages, expected });
        if (process.env.TAMAR_FULL_ACCEPTANCE === '1' && process.env.TAMAR_ACCEPTANCE_FONT_CACHE) {
            await require('../full-system-acceptance/font-cache.cjs').installFontCache(context, process.env.TAMAR_ACCEPTANCE_FONT_CACHE,
                event => add(null, event.kind, { contextId: metadata.id, ...event }));
        }
        const locatePage = page => { if (page && !pages.has(page)) attachPage(page, metadata.id); return page; };
        const requestPage = request => { try { return locatePage(request.frame().page()); } catch { return null; } };
        // Context events exist before a popup's Page object/first document event.
        // Keep unattributable context events visible rather than dropping them.
        listen(context, 'console', message => { if (['error', 'warning'].includes(message.type())) add(locatePage(message.page()), message.type() === 'warning' ? 'console-warning' : 'console-error', { contextId: metadata.id, message: scrub(message.text()), path: pathname(message.location().url) }); });
        listen(context, 'weberror', error => add(locatePage(error.page()), 'pageerror', { contextId: metadata.id, message: scrub(error.error().message) }));
        listen(context, 'request', request => { const info = requestInfo(request); if (info.path.startsWith('/api/')) add(requestPage(request), 'request', { contextId: metadata.id, ...info }); });
        listen(context, 'requestfailed', request => { const page = requestPage(request); add(page, 'requestfailed', { contextId: metadata.id, ...requestInfo(request), failure: request.failure()?.errorText, duringTeardown: teardownStartedAt !== null || !!metadata.closingAt, pageClosedAtFailure: page?.isClosed() ?? null }); });
        listen(context, 'response', response => { const info = requestInfo(response.request()); if (info.path.startsWith('/api/') || response.status() >= 400) add(requestPage(response.request()), 'response', { contextId: metadata.id, ...info, status: response.status() }); });
        const originalClose = context.close;
        context.close = async function (...args) {
            if (!metadata.closingAt) { metadata.closingAt = new Date().toISOString(); for (const page of context.pages()) add(page, 'context-close-request', { contextId: metadata.id }); }
            return originalClose.apply(this, args);
        };
        detach.push(() => { context.close = originalClose; });
        listen(context, 'page', page => attachPage(page, metadata.id));
        listen(context, 'close', () => { metadata.closed = true; metadata.closedAt = new Date().toISOString(); });
        context.pages().forEach(page => attachPage(page, metadata.id));
        await context.exposeBinding('__tamarAuditObserve', ({ page }, value) => {
            if (!pages.has(page)) attachPage(page, metadata.id);
            const { kind, ...details } = value; add(page, kind, JSON.parse(scrub(JSON.stringify(details))));
        });
        await context.addInitScript(() => {
            const observe = value => { try { void globalThis.__tamarAuditObserve(value).catch(() => {}); } catch {} };
            addEventListener('unhandledrejection', event => {
                const reason = event.reason;
                observe({ kind: 'unhandled-rejection', message: String(reason?.stack || reason?.message || reason) });
            });
            addEventListener('pagehide', event => observe({ kind: 'document-pagehide', persisted: event.persisted }));
            // Observe native transport state without suppressing sends, closes,
            // warnings or exceptions. Never retain frames, credentials or URLs.
            const socketIds = new WeakMap(), socketDocumentId = Math.random().toString(36).slice(2); let socketSequence = 0;
            const socketId = socket => {
                if (!socketIds.has(socket)) {
                    const id = `native-socket-${socketDocumentId}-${++socketSequence}`; socketIds.set(socket, id);
                    let socketPath = null; try { socketPath = new URL(socket.url).pathname; } catch {}
                    observe({ kind: 'websocket-observed', socketId: id, path: socketPath, readyState: socket.readyState });
                    socket.addEventListener('open', () => observe({ kind: 'websocket-open', socketId: id }));
                    socket.addEventListener('close', event => observe({ kind: 'websocket-closed', socketId: id, code: event.code, wasClean: event.wasClean }));
                }
                return socketIds.get(socket);
            };
            if (globalThis.WebSocket) {
                const send = WebSocket.prototype.send, close = WebSocket.prototype.close;
                WebSocket.prototype.send = function (...args) {
                    const id = socketId(this);
                    if (this.readyState !== WebSocket.OPEN) observe({ kind: 'websocket-send-not-open', socketId: id, readyState: this.readyState, stack: new Error('Observed native WebSocket send').stack });
                    return Reflect.apply(send, this, args);
                };
                WebSocket.prototype.close = function (...args) {
                    observe({ kind: 'websocket-close-request', socketId: socketId(this), readyState: this.readyState, stack: new Error('Observed native WebSocket close').stack });
                    return Reflect.apply(close, this, args);
                };
            }
            // Settings cancellations require evidence of the application's real
            // AbortSignal. The original fetch gets identical this/arguments and
            // its original promise is returned without fulfillment/rejection handlers.
            const originalFetch = globalThis.fetch;
            let fetchSequence = 0;
            globalThis.fetch = function (...args) {
                const input = args[0], init = args[1];
                let url; try { url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.href); } catch {}
                if (url?.pathname.startsWith('/api/')) {
                    const isSettings = url.pathname.startsWith('/api/settings/');
                    const fetchId = `settings-fetch-${++fetchSequence}`, signal = init?.signal || input?.signal;
                    const details = { fetchId, path: url.pathname, method: init?.method || input?.method || 'GET', documentPath: location.pathname };
                    observe({ kind: isSettings ? 'settings-fetch-observed' : 'api-fetch-observed', ...details, hasAbortSignal: !!signal, alreadyAborted: !!signal?.aborted });
                    if (signal && !signal.aborted) signal.addEventListener('abort', () => observe({ kind: isSettings ? 'settings-abort-signal' : 'api-abort-signal', ...details, stack: new Error('Observed application AbortSignal').stack }), { once: true });
                }
                return Reflect.apply(originalFetch, this, args);
            };
        });
    }
    async function observeBrowser(browser) {
        const original = browser.newContext;
        browser.newContext = async function (...args) { const context = await original.apply(this, args); await attachContext(context); return context; };
        detach.push(() => { browser.newContext = original; });
        for (const context of browser.contexts()) await attachContext(context);
    }
    function mark(page, label, data = {}) { if (!pages.has(page)) throw Error('Cannot mark an unobserved page'); add(page, 'scenario-marker', { label, ...data }); }
    function snapshot() {
        const classified = events.map(e => {
            const consoleStatus = e.kind === 'console-error' && e.message.match(/^Failed to load resource: the server responded with a status of (\d+)/)?.[1];
            const match = expected.find(x => x.pageId === e.pageId && x.path === e.path && ((x.method === e.method && x.status === e.status) || (consoleStatus && x.status === Number(consoleStatus))));
            let classification = match ? 'expected-denied' : e.kind === 'response' && e.status < 400 ? 'successful-response' : ['requestfailed', 'console-error', 'console-warning', 'pageerror', 'unhandled-rejection', 'page-crash'].includes(e.kind) || e.kind === 'response' && e.status >= 400 ? 'unexpected-or-unreviewed' : 'observation';
            let cancellation;
            if (e.kind === 'requestfailed' && e.failure?.includes('ERR_ABORTED')) {
                const related = events.filter(x => x.pageId === e.pageId && x.path === e.path && ['settings-abort-signal','api-abort-signal'].includes(x.kind) && Math.abs(Date.parse(x.at) - Date.parse(e.at)) <= 2000);
                const markers = events.filter(x => x.pageId === e.pageId && ['scenario-marker', 'navigation', 'document-pagehide', 'page-closed'].includes(x.kind) && Math.abs(Date.parse(x.at) - Date.parse(e.at)) <= 2000);
                cancellation = { cause: 'UNKNOWN', abortSignalObserved: related.length > 0, relatedAbortSignals: related, nearbyLifecycle: markers,
                    note: 'Temporal correlation is evidence, not automatic proof of causality or harmlessness; inspect caller stack and scenario UI/persistence assertions.' };
                classification = 'aborted-cause-unresolved';
            }
            return { ...e, classification, ...(match ? { reason: match.reason } : {}), ...(cancellation ? { cancellation } : {}) };
        });
        const excludedPages = [...pages.values()].filter(page => !page.attachedBeforeNavigation).map(page => page.id);
        return { scenarioId, coverage: { pages: [...pages.values()], contexts: [...contexts.values()], contextCount: contexts.size, teardownStartedAt,
            channels: ['console-error', 'console-warning', 'pageerror', 'unhandled-rejection', 'requestfailed', 'HTTP errors and API responses', 'page/context lifecycle', 'Application AbortSignal observation', 'Native WebSocket close/send state without frame contents'],
            exclusions: [...(excludedPages.length ? [`Events before collector attachment on: ${excludedPages.join(', ')}`] : []),
                ...[...contexts.values()].filter(context => context.closeError).map(context => `Context ${context.id} teardown failed: ${context.closeError}`),
                ...(classified.some(event => event.pageId === null) ? ['Some context-level events have no attributable Page object; retained with contextId and requestId'] : []),
                'Popup page lifecycle preceding creation of its Page object; context network/console/errors and init-script channels remain covered',
                'Separately launched browsers must explicitly call observeBrowser; no claim for unknown/unregistered browsers', 'Browser internals, service-worker console and server logs are outside page event coverage', 'No retroactive coverage of historical runs'],
            intendedBoundary: 'Final fixture snapshot follows bounded close attempts for every registered context; actual closed flags and teardown errors determine completeness',
            instrumentation: 'Test-only Settings fetch observer passes identical arguments/this, returns original promise, never prevents cancellation/errors, and records no payload/header/token' },
            expectedDenials: expected, events: classified,
            perPage: [...pages.values()].map(p => ({ ...p, consoleWarnings: classified.filter(e => e.pageId === p.id && e.kind === 'console-warning'), consoleErrors: classified.filter(e => e.pageId === p.id && e.kind === 'console-error'), pageErrors: classified.filter(e => e.pageId === p.id && e.kind === 'pageerror'), unhandledRejections: classified.filter(e => e.pageId === p.id && e.kind === 'unhandled-rejection'), failedRequests: classified.filter(e => e.pageId === p.id && e.kind === 'requestfailed'), expectedDeniedRequests: classified.filter(e => e.pageId === p.id && e.kind === 'response' && e.classification === 'expected-denied'), unexpectedHttpFailures: classified.filter(e => e.pageId === p.id && e.kind === 'response' && e.status >= 400 && e.classification !== 'expected-denied') })) };
    }
    async function closeContexts() {
        teardownStartedAt = new Date().toISOString();
        for (const [context, metadata] of [...contexts].reverse()) if (!metadata.closed) {
            for (const page of context.pages()) add(page, 'collector-teardown-start', {});
            try { await within(context.close({ reason: 'Audit fixture teardown; collect cancellation and close events' }), 5000, 'Collector context teardown'); }
            catch (error) { metadata.closeError = scrub(error.message); }
        }
    }
    function restore() { detach.reverse().forEach(fn => fn()); for (const context of contexts.keys()) collectors.delete(context); }
    return { observeBrowser, snapshot, mark, closeContexts, markPrimary: page => { if (!pages.has(page)) throw Error('Primary page unobserved'); pages.get(page).role = 'primary'; },
        markSynthetic: (page, label) => { const metadata = pages.get(page); metadata.evidenceType = 'SYNTHETIC_OBSERVER_SELF_TEST'; for (const event of events) if (event.pageId === metadata.id) event.evidenceType = metadata.evidenceType; mark(page, label); }, restore };
}
module.exports = { createCollector, expectDenied };
