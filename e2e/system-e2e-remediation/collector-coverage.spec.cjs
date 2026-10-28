const { test, expect, login, api, runtime, expectDenied, record } = require('./helpers.cjs');
test('[RES-03-auxiliary] auxiliary pages collect all channels and separate authorized denial probes', async ({ browser, eventCollector }) => {
    const context = await browser.newContext(), other = await context.newPage();
    try {
        await login(other, '990000001');
        const deniedPath = `/api/rooms/${runtime.ids.roomB}/boards/OPEN/items`;
        expectDenied(other, 'GET', deniedPath, 403, 'Explicit negative authorization probe: Room A user requesting Room B');
        expect(await api(other, deniedPath)).toMatchObject({ ok: false, status: 403 });
        // Collector self-test is labeled synthetic and kept separate from product observations.
        const probe = await context.newPage();
        eventCollector.markSynthetic(probe, 'Controlled observer probe before navigation');
        await probe.goto(runtime.origin);
        await probe.route('**/collector-self-test', route => route.abort('failed'));
        await probe.evaluate(() => {
            console.error('RES03_SYNTHETIC_CONSOLE');
            console.warn('RES03_SYNTHETIC_WARNING');
            setTimeout(() => Promise.reject(new Error('RES03_SYNTHETIC_REJECTION')), 0);
            fetch('/collector-self-test').catch(() => {});
        });
        await expect.poll(() => eventCollector.snapshot().events.filter(e => e.kind === 'unhandled-rejection').length).toBe(1);
        const result = eventCollector.snapshot();
        expect(result.perPage).toHaveLength(2);
        expect(result.perPage.every(p => p.attachedBeforeNavigation)).toBe(true);
        expect(result.perPage[0].expectedDeniedRequests).toHaveLength(1);
        expect(result.perPage[1].consoleErrors.some(e => e.message.includes('RES03_SYNTHETIC_CONSOLE'))).toBe(true);
        expect(result.perPage[1].consoleWarnings.some(e => e.message.includes('RES03_SYNTHETIC_WARNING'))).toBe(true);
        expect(result.perPage[1].failedRequests.some(e => e.path === '/collector-self-test')).toBe(true);
        await context.route('**/collector-popup-self-test', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Collector synthetic popup</title><script>console.error("RES03_POPUP_INITIAL_CONSOLE");Promise.reject(new Error("RES03_POPUP_INITIAL_REJECTION"));</script>' }));
        const popupEvent = context.waitForEvent('page');
        await probe.evaluate(() => { window.open('/collector-popup-self-test', '_blank'); });
        const popup = await popupEvent;
        eventCollector.markSynthetic(popup, 'Controlled initial-document popup probe');
        await expect.poll(() => eventCollector.snapshot().events.filter(e => e.kind === 'unhandled-rejection' && e.message.includes('RES03_POPUP_INITIAL_REJECTION')).length).toBe(1);
        expect(eventCollector.snapshot().events.some(e => e.kind === 'console-error' && e.message.includes('RES03_POPUP_INITIAL_CONSOLE'))).toBe(true);
        await eventCollector.closeContexts();
        const complete = eventCollector.snapshot();
        expect(complete.perPage).toHaveLength(3);
        expect(complete.perPage.every(page => page.closed)).toBe(true);
        expect(complete.coverage.contexts.every(context => context.closed)).toBe(true);
        expect(complete.events.filter(event => event.message?.includes('RES03_POPUP_INITIAL')).every(event => event.evidenceType === 'SYNTHETIC_OBSERVER_SELF_TEST')).toBe(true);
        record('RES-03-collector-self-test', { evidenceType: 'SYNTHETIC_OBSERVER_SELF_TEST', result });
        record('RES-03-popup-teardown-self-test', { evidenceType: 'SYNTHETIC_OBSERVER_SELF_TEST', result: complete });
    } finally { await context.close(); }
});
