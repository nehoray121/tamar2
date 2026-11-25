const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
process.env.TAMAR_RESPONSIVE_OUTPUT = process.env.TAMAR_LIVE_OUTPUT;
process.env.TAMAR_FIXTURE_ORIGIN = 'http://127.0.0.1:5197';
const { H, configure } = require('../responsive-viewport/fixtures.cjs');
const { expect } = require('@playwright/test');
const output = process.env.TAMAR_LIVE_OUTPUT;
const snapshot = require(path.resolve(output, 'approved-demo-snapshot.json')).snapshot;
const demoRows = snapshot.tickets.map(t => ({ id: t.id, ticketId: t.key, subject: t.subject, description: t.desc, currentRoomId: H.ids.room,
    status: t.isOpen ? 'open' : 'closed', priorityKey: t.urgency, priorityLabel: t.urgency, requester: t.reporter, assignee: t.tech || 'לא משויך',
    createdAt: new Date(t.created).toISOString(), closedAt: t.closed ? new Date(t.closed).toISOString() : null,
    exportValues: { phone: t.phone, customerName: t.reporter, description: t.desc }, sla: { status: t.breached ? 'breached' : 'within', remainingMs: t.breached ? -t.breachMinutes * 60000 : 100000 } }));
const report = { classification: 'SYNTHETIC_AUTHORIZED_HTTP_AND_SOCKET_CONTRACT', checks: [], requests: [], errors: [] };
const check = (name, detail) => { report.checks.push({ name, passed: true, detail }); console.log('PASS ' + name); };
const frameFor = page => page.frames().find(f => f.parentFrame());
const modeButton = (page, name) => (frameFor(page) || page).getByRole('button', { name, exact: true });
async function bounds(page) {
    return page.evaluate(() => {
        const e = document.querySelector('.tamar-live-board-frame'), r = e.getBoundingClientRect(), m = document.querySelector('.tamar-v22-app-main'), d = document.documentElement;
        return { x: r.x, width: r.width, bottom: r.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight, scrollWidth: d.scrollWidth, scrollHeight: d.scrollHeight, mainMargin: getComputedStyle(m).marginRight, htmlFont: getComputedStyle(d).fontSize, bodyClass: document.body.className };
    });
}
(async () => {
    fs.mkdirSync(output, { recursive: true });
    const browser = await H.chromium.launch({ channel: 'chrome', headless: true });
    let fixture;
    try {
        let rows = structuredClone(demoRows), fail = false, pendingAllowed = true;
        fixture = await H.setup(browser, { view: 'dashboard', width: 1366, configure(state) {
            configure(state, true);
            state.options.rooms[0].name = snapshot.room.name;
            state.overrides.unshift(async ({ url, reply }) => {
                if (url.pathname === '/api/dashboard') {
                    if (fail) { await reply({ code: fail === 403 ? 'FORBIDDEN' : 'UNAVAILABLE', message: 'הנתונים אינם זמינים' }, fail); return true; }
                    const data = { metrics: { total: rows.length, open: rows.filter(r => r.status === 'open').length, closed: rows.filter(r => r.status === 'closed').length, overdue: 2, urgentOpen: 2, unassigned: 2, recentlyHandled: 1, openedToday: 1, averageHandlingHours: 4 },
                        trend: [{ label: 'אוקטובר 2026', sortKey: '2026-10', total: rows.length, items: rows }], categoryTrend: [], priorityData: [], workload: [], attention: rows.slice(0, 3), inquiries: rows,
                        exportSchema: { version: 1, rooms: [{ id: H.ids.room, room: snapshot.room.name, environment: 'סביבת פיתוח', subEnvironment: 'תת־סביבה א׳', fields: ['phone', 'customerName', 'description'].map(id => ({ id })) }] } };
                    await reply(data); return true;
                }
                if (url.pathname.endsWith('/availability')) { await reply(pendingAllowed ? { enabled: true, pendingCount: 105 } : { code: 'FORBIDDEN' }, pendingAllowed ? 200 : 403); return true; }
                if (url.pathname.startsWith('/api/itzi/rooms/') && url.pathname.endsWith('/items')) {
                    const page = Number(url.searchParams.get('page'));
                    await reply({ items: Array.from({ length: page === 1 ? 100 : 5 }, (_, i) => ({ roomId: H.ids.room, intake: { id: 'pending-' + ((page - 1) * 100 + i), externalRequestId: 'REQ-' + ((page - 1) * 100 + i), roomId: H.ids.room, status: 'PENDING', rawPayload: { subject: 'בקשה סינתטית לבדיקת עימוד' }, receivedAt: '2026-10-29T08:00:00Z' } })), pagination: { totalPages: 2 } }); return true;
                }
                return false;
            });
        } });
        const { page, context, state } = fixture;
        await page.setViewportSize({ width: 1366, height: 768 });
        await page.evaluate(async () => { const s = (await import('/src/store/session.store.js')).useSessionStore; s.getState().selectRoom(s.getState().organizationHierarchy.rooms[0]); s.getState().navigate('dashboard'); });
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await expect(modeButton(page, 'תצוגת נתונים')).toHaveAttribute('aria-pressed', 'true');
        await page.screenshot({ path: path.join(output, 'data-mode.png') });
        const globalsBefore = await page.evaluate(() => ({ font: getComputedStyle(document.documentElement).fontSize, body: document.body.className }));
        check('Data is the default; existing dashboard and navigation render');
        await modeButton(page, 'תצוגה רצה').click();
        await expect(page.locator('iframe')).toBeVisible();
        let frame = frameFor(page);
        await expect(frame.locator('#cn')).toHaveText('● מחובר');
        await expect(frame.locator('#kpi .k').nth(1).locator('strong')).toHaveText('105');
        assert.equal(await page.locator('.tamar-v22-sidebar').count(), 0);
        assert.equal(await frame.locator('#bn, #bo').count(), 0);
        await expect(modeButton(page, 'תצוגת נתונים')).toBeVisible();
        check('Live loads real API contracts, both intake pages, shared Socket; no demo controls');
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(output, 'live-mode.png') });
        const b = await bounds(page);
        assert.equal(b.x, 0); assert.equal(b.width, b.viewportWidth); assert.equal(b.bottom, b.viewportHeight); assert.equal(b.mainMargin, '0px');
        assert.equal(b.scrollHeight, b.viewportHeight); assert.equal(b.scrollWidth, b.viewportWidth);
        assert.deepEqual({ font: b.htmlFont, body: b.bodyClass }, globalsBefore);
        check('No sidebar gap/outer scroll; host html/body unchanged', b);
        const roomBefore = await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().selectedRoom.id);
        const initialFocus = await frame.locator('.num').textContent();
        await page.clock.install();
        await page.clock.fastForward(14500); await page.waitForTimeout(350);
        assert.notEqual(await frame.locator('.num').textContent(), initialFocus);
        await frame.getByRole('button', { name: 'השהיית סבב' }).click();
        const pausedFocus = await frame.locator('.num').textContent();
        await page.clock.fastForward(16000);
        assert.equal(await frame.locator('.num').textContent(), pausedFocus);
        check('14-second rotation and pause');
        const added = { ...rows[0], ticketId: 'new-critical', id: 'TAMAR-NEW-1', status: 'open', closedAt: null, priorityKey: 'CRITICAL', subject: 'פנייה חדשה לבדיקה', createdAt: new Date().toISOString() };
        rows.push(added); state.emit('ticket:created', { roomId: H.ids.room, ticketId: added.ticketId });
        await expect(frame.locator('#toast.on .tn')).toHaveText(added.id);
        await expect(frame.locator('.num')).toHaveText(added.id);
        await modeButton(page, 'תצוגת נתונים').click({ trial: true });
        const alertGeometry = await frame.evaluate(() => {
            const read = () => ['#toast', '.th', '.tn', '.ts', '.tm'].map(selector => {
                const r = document.querySelector(selector).getBoundingClientRect(); return [selector, r.x, r.y, r.width, r.height];
            });
            const control = document.querySelector('.tamar-live-toast-mode'), before = read();
            control.style.display = 'none'; const after = read(); control.style.removeProperty('display');
            return { before, after };
        });
        assert.deepEqual(alertGeometry.before, alertGeometry.after);
        check('Mode control remains clickable during the alert without changing alert layout');
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(output, 'live-alert.png') });
        check('Authorized newly created critical inquiry alerts once and takes focus');
        const injected = '<img src=x onerror="window.__liveXss=true">';
        rows.push({ ...added, id: 'TAMAR-NEW-2', ticketId: 'new-second', subject: injected, exportValues: { customerName: injected, phone: '0500000000' } });
        state.emit('ticket:created', { roomId: H.ids.room });
        await frame.locator('#toast .tx').click();
        await expect(frame.locator('#toast.on .tn')).toHaveText('TAMAR-NEW-2');
        await expect(frame.locator('#toast .ts')).toHaveText(injected);
        assert.equal(await frame.locator('#toast img').count(), 0);
        assert.equal(await page.evaluate(() => window.__liveXss || false), false);
        check('Notification queue and inert HTML-looking ticket values');
        await frame.locator('#toast .tx').click();
        await expect(frame.locator('#toast')).not.toHaveClass(/on/);
        rows.push({ ...added, id: 'TAMAR-AUTO-CLOSE', ticketId: 'auto-close' });
        state.emit('ticket:created', { roomId: H.ids.room });
        await expect(frame.locator('#toast.on .tn')).toHaveText('TAMAR-AUTO-CLOSE');
        await page.clock.fastForward(5600);
        await expect(frame.locator('#toast')).not.toHaveClass(/on/);
        check('Notification dismisses automatically after the approved five-second display');
        const headerAnchor = await frame.locator('.tamar-dashboard-mode-switch').boundingBox();
        rows.push({ ...added, id: 'TAMAR-ALERT-RETURN', ticketId: 'alert-return' });
        state.emit('ticket:created', { roomId: H.ids.room });
        await expect(frame.locator('#toast.on .tn')).toHaveText('TAMAR-ALERT-RETURN');
        await modeButton(page, 'תצוגת נתונים').click();
        await expect(page.locator('.tamar-data-mode-placement')).toBeVisible();
        const returnedAnchor = await page.locator('.tamar-data-mode-placement').boundingBox();
        assert.deepEqual(returnedAnchor, headerAnchor, 'Alert position leaked into the data header');
        await modeButton(page, 'תצוגה רצה').click();
        frame = frameFor(page); await expect(frame.locator('#cn')).toHaveText('● מחובר');
        check('Returning through the alert preserves the shared header anchor');
        await frame.getByRole('button', { name: 'מסך מלא', exact: true }).click();
        assert.equal(await page.evaluate(() => document.fullscreenElement?.classList.contains('tamar-v22-app-viewport')), true);
        await expect(modeButton(page, 'תצוגת נתונים')).toBeVisible();
        await modeButton(page, 'תצוגת נתונים').click();
        await expect(page.locator('.tamar-v22-sidebar')).toBeVisible();
        assert.equal(await page.locator('.tamar-v22-sidebar').evaluate(e => document.fullscreenElement.contains(e)), true);
        await page.evaluate(() => document.exitFullscreen());
        await modeButton(page, 'תצוגה רצה').click();
        frame = frameFor(page); await expect(frame.locator('#cn')).toHaveText('● מחובר');
        check('Fullscreen retains the toggle and restores sidebar inside the fullscreen shell');
        for (let i = 0; i < 6; i++) {
            await modeButton(page, 'תצוגת נתונים').click();
            await expect(page.locator('.tamar-v22-sidebar')).toBeVisible();
            await modeButton(page, 'תצוגה רצה').click();
            frame = frameFor(page); await expect(frame.locator('#cn')).toHaveText('● מחובר');
        }
        assert.equal(await page.locator('iframe').count(), 1);
        assert.equal(state.socketMessages.filter(message => message === 'CONNECTED').length, 1);
        assert.equal(await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().selectedRoom.id), roomBefore);
        await page.waitForTimeout(400);
        const beforeRequests = state.requests.filter(r => r.path === '/api/dashboard').length;
        await page.clock.fastForward(16000); await page.waitForTimeout(400);
        const refreshes = state.requests.filter(r => r.path === '/api/dashboard').length - beforeRequests;
        assert.equal(refreshes, 1);
        check('Six mode cycles retain room; one socket and one live polling cycle', { refreshes, socketConnections: 1 });
        // Repeated socket messages coalesce while a request is already running.
        fail = 500; state.emit('ticket:updated', { roomId: H.ids.room });
        await expect(frame.locator('#cn')).toContainText('מתחבר מחדש');
        await page.clock.fastForward(61000);
        await expect(frame.locator('#cn')).toContainText('הנתונים אינם עדכניים');
        await page.clock.fastForward(241000);
        await expect(frame.locator('#cn')).toContainText('הנתונים אינם זמינים');
        check('Failed reads produce reconnecting, stale and unavailable states with actual elapsed time');
        fail = false;
        for (const socket of state.sockets) socket.close();
        await expect(frame.locator('#cn')).toHaveText('● מחובר', { timeout: 15000 });
        check('Socket disconnect/reconnect triggers an authorized refresh');
        fail = 403; state.emit('ticket:updated', { roomId: H.ids.room });
        await expect(frame.locator('#cn')).toContainText('הנתונים אינם זמינים');
        await expect(frame.locator('#fb')).toContainText('הנתונים אינם זמינים');
        assert.equal(await frame.locator('.sc').count(), 0);
        await expect(frame.locator('#toast')).not.toHaveClass(/on/);
        check('403 clears protected ticket data and notification content');
        fail = false; state.emit('ticket:updated', { roomId: H.ids.room });
        await expect(frame.locator('#cn')).toHaveText('● מחובר');
        assert.equal(await frame.locator('#toast.on').count(), 0);
        check('Recovery reloads without replaying the initial inventory as new');
        // Independent navigation while live is active must restore the sidebar.
        await H.navigate(page, 'open_complaints');
        await expect(page.locator('.tamar-v22-sidebar')).toBeVisible();
        assert.equal(await page.locator('.tamar-dashboard-mode-switch').count(), 0);
        assert.equal(await page.locator('iframe').count(), 0);
        await page.screenshot({ path: path.join(output, 'other-page.png') });
        await page.waitForTimeout(400);
        const dashboardRequestsAfterUnmount = state.requests.filter(request => request.path === '/api/dashboard').length;
        await page.clock.fastForward(16000); await page.waitForTimeout(400);
        assert.equal(state.requests.filter(request => request.path === '/api/dashboard').length, dashboardRequestsAfterUnmount);
        check('Unmount cancels the live polling timer');
        await H.navigate(page, 'dashboard');
        await expect(modeButton(page, 'תצוגת נתונים')).toHaveAttribute('aria-pressed', 'true');
        check('Other pages restore navigation and have no dashboard toggle; dashboard re-entry defaults to data');
        for (const [width, height] of [[1920, 1080], [1280, 720], [1208, 500], [768, 1024], [390, 844]]) {
            await page.setViewportSize({ width, height });
            await modeButton(page, 'תצוגה רצה').click();
            frame = frameFor(page); await expect(frame.locator('#cn')).toHaveText('● מחובר');
            const b = await bounds(page);
            assert.equal(b.x, 0); assert.equal(b.width, width); assert.equal(b.bottom, height);
            const geometry = await frame.evaluate(() => { const root = document.documentElement, app = document.getElementById('app'), r = app.getBoundingClientRect(), sections = [...app.children].map(e => ({ id: e.id, bottom: e.getBoundingClientRect().bottom })); return { w: innerWidth, h: innerHeight, scrollWidth: root.scrollWidth, scrollHeight: root.scrollHeight, appBottom: r.bottom, sections }; });
            assert.equal(geometry.scrollWidth, geometry.w); assert.equal(geometry.scrollHeight, geometry.h);
            assert.ok(geometry.sections.every(r => r.bottom <= geometry.h + 1));
            check(`Live viewport containment ${width}x${height}`, geometry);
            await modeButton(page, 'תצוגת נתונים').click();
        }
        report.requests = state.requests; report.errors = state.errors; report.writes = state.writes;
        assert.deepEqual(state.errors, []);
        // The existing inquiries page uses POST for a read-only summary lookup.
        assert.deepEqual(state.writes.filter(request => request.path !== '/api/itzi/operations/activity/summaries'), []);
        check('No browser exceptions and no data writes');
    } finally {
        if (fixture) { report.requests = fixture.state.requests; report.errors = fixture.state.errors; }
        fs.writeFileSync(path.join(output, 'integration-results.json'), JSON.stringify(report, null, 2));
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
