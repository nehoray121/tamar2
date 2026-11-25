const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
process.env.TAMAR_RESPONSIVE_OUTPUT = process.env.TAMAR_LIVE_OUTPUT;
process.env.TAMAR_FIXTURE_ORIGIN = 'http://127.0.0.1:5197';
const { H, configure } = require('../responsive-viewport/fixtures.cjs');
const F = require('./pending-fixtures.cjs'), { expect } = require('@playwright/test');
const output = process.env.TAMAR_LIVE_OUTPUT;
const report = { classification: 'ISOLATED_SYNTHETIC_HTTP_SOCKET_CONTRACT', checks: [], errors: [] };
const check = name => { report.checks.push({ name, passed: true }); console.log('PASS ' + name); };
(async () => {
    const browser = await H.chromium.launch({ channel: 'chrome', headless: true });
    let fixture;
    try {
        let mode, transfers = [], intakes = [], rows = [F.ticket(1), F.ticket(2)], intakePermission = true, routeEnabled = true, transferPermission = true, fail = false, hold, release;
        fixture = await H.setup(browser, { view: 'hierarchy', width: 1920, configure(state) {
            configure(state, true);
            state.options.rooms[0].name = F.rooms[0].name;
            state.options.rooms.push({ ...state.options.rooms[0], ...F.rooms[1] });
            state.auth.effectiveAccess.roomIds.push(F.sourceId);
            state.overrides.unshift(async ({ url, reply }) => {
                if (url.pathname === '/api/dashboard') {
                    const selected = url.searchParams.get('roomId');
                    const payload = F.dashboard(mode, selected === F.sourceId ? [] : rows, selected);
                    if (hold && selected === F.roomId) { hold = false; await new Promise(resolve => { release = resolve; }); }
                    await reply(payload); return true;
                }
                if (url.pathname.endsWith('/availability')) { await reply(intakePermission ? { enabled: routeEnabled, pendingCount: intakes.length } : { code: 'FORBIDDEN' }, intakePermission ? 200 : 403); return true; }
                const isIntake = url.pathname.startsWith('/api/itzi/rooms/') && url.pathname.endsWith('/items');
                const isTransfer = url.pathname.endsWith('/boards/EXTERNAL_RECEIVED/items');
                if (!isIntake && !isTransfer) return false;
                // The shell also requests an unfiltered board count before live mounts.
                if (isTransfer && !url.searchParams.has('transferStatus')) { await reply({ items: [], pagination: { totalPages: 0, totalItems: 0 } }); return true; }
                if (!(isIntake ? intakePermission : transferPermission)) { await reply({ code: 'FORBIDDEN', message: 'תור אסור לצפייה' }, 403); return true; }
                if (fail) { await reply({ code: 'TEMPORARY_FAILURE', message: 'תקלה סינתטית' }, 503); return true; }
                assert.equal(url.searchParams.get(isIntake ? 'status' : 'transferStatus'), isIntake ? 'PENDING' : 'PENDING_ACCEPTANCE');
                assert.equal(url.searchParams.get('limit'), '100');
                const list = url.pathname.includes(F.sourceId) ? [] : isIntake ? intakes : transfers;
                const page = Number(url.searchParams.get('page'));
                await reply({ items: list.slice((page - 1) * 100, page * 100), pagination: { totalPages: Math.ceil(list.length / 100), totalItems: list.length } }); return true;
            });
        } });
        const { page, state } = fixture;
        await page.setViewportSize({ width: 1920, height: 1080 });
        const selectRoom = async id => page.evaluate(async id => { const s = (await import('/src/store/session.store.js')).useSessionStore; s.getState().selectRoom(s.getState().organizationHierarchy.rooms.find(r => r.id === id)); s.getState().navigate('dashboard'); }, id);
        const live = async () => { await page.getByRole('button', { name: 'תצוגה רצה', exact: true }).click(); await expect(page.locator('iframe')).toBeVisible(); return page.frames().find(f => f.parentFrame()); };
        await selectRoom(F.roomId); let frame = await live();
        const count = n => expect(frame.locator('#kpi .k').nth(1).locator('strong')).toHaveText(String(n));
        const reload = () => state.emit('itzi:changed', { roomId: F.roomId });
        await expect(frame.locator('#st .sc')).toHaveCount(2); await count(0);
        await expect(frame.locator('#app')).toHaveAttribute('data-live-content-mode', 'OPEN_ONLY');
        check('Missing ENV defaults to OPEN_ONLY; a room with only open tickets preserves its rotation');

        mode = 'PENDING_APPROVALS'; reload();
        await expect(frame.locator('#app')).toHaveAttribute('data-live-content-mode', mode);
        await expect(frame.locator('#fb')).toContainText('אין כרגע בקשות ממתינות'); await expect(frame.locator('#st .sc')).toHaveCount(0);
        await expect(frame.locator('#kpi .k').first().locator('strong')).toHaveText('2');
        check('Pending mode in an open-only room has an empty approval rotation without changing open metrics');

        transfers = Array.from({ length: 106 }, (_, i) => F.transfer(i + 1)); intakes = Array.from({ length: 105 }, (_, i) => F.intake(i + 1)); reload();
        await count(211); await expect(frame.locator('#st .sc')).toHaveCount(211);
        await expect(frame.locator('#fb')).not.toContainText('מדפסת המחלקה');
        assert.ok(state.requests.some(r => r.path.endsWith('/EXTERNAL_RECEIVED/items') && r.query.includes('page=2')));
        assert.ok(state.requests.some(r => r.path.includes('/itzi/rooms/') && r.path.endsWith('/items') && r.query.includes('page=2')));
        check('Both approval APIs load every page (106 transfers + 105 intakes), with no ordinary tickets mixed into any rotation');

        // Reloading establishes an existing inventory baseline, then test live arrivals.
        await frame.getByRole('button', { name: 'תצוגת נתונים', exact: true }).click(); frame = await live(); await count(211);
        await expect(frame.locator('#toast.on')).toHaveCount(0);
        await page.clock.install();
        const firstFocus = await frame.locator('.num').textContent();
        await page.clock.fastForward(14500); await page.waitForTimeout(350);
        assert.notEqual(await frame.locator('.num').textContent(), firstFocus);
        check('Approval cards rotate using the existing 14-second cycle');
        const incoming = F.transfer(999); incoming.ticket.priority = 'CRITICAL'; transfers.push(incoming); reload();
        await count(212); await expect(frame.locator('#toast.on')).toContainText('התקבלה בקשה חדשה לקליטה');
        await expect(frame.locator('#toast')).toContainText('מחדר אחר'); await expect(frame.locator('.num')).toContainText('TAMAR-QA-0999');
        const newer = F.intake(999); intakes.push(newer); reload(); await count(213);
        await frame.locator('#toast .tx').click(); await expect(frame.locator('#toast.on .tn')).toContainText('מספר בקשה: ITZI-QA-0999');
        await expect(frame.locator('#toast')).toContainText('IT‑Zi');
        await page.clock.fastForward(5600); await expect(frame.locator('#toast.on')).toHaveCount(0);
        reload(); await page.clock.fastForward(600); await page.waitForTimeout(400); await expect(frame.locator('#toast.on')).toHaveCount(0);
        check('New requests alert with their source and correct identity, queue, auto-dismiss and do not duplicate on refresh');

        incoming.transfer.status = 'ACCEPTED'; transfers = transfers.filter(t => t.transfer.status === 'PENDING_ACCEPTANCE');
        rows.push({ ...F.ticket(999), id: incoming.ticket.ticketNumber, ticketId: incoming.ticket.id });
        state.emit('transfer:accepted', { sourceRoomId: F.sourceId, destinationRoomId: F.roomId });
        await count(212); await expect(frame.locator('.num')).not.toContainText('TAMAR-QA-0999'); await expect(frame.locator('#st')).not.toContainText('TAMAR-QA-0999');
        intakes = intakes.filter(i => i.intake.id !== newer.intake.id); reload(); await count(211);
        transfers.shift(); state.emit('transfer:cancelled', { sourceRoomId: F.sourceId, destinationRoomId: F.roomId }); await count(210);
        check('Accepting the current transfer advances focus; rejection and cancellation remove entries from count, strip and queued alerts');

        mode = 'OPEN_ONLY'; reload(); await expect(frame.locator('#st .sc')).toHaveCount(3); await expect(frame.locator('#st')).toContainText('TAMAR-QA-0999');
        await expect(frame.locator('#st')).not.toContainText('ITZI-QA'); await count(210);
        check('After approval, OPEN_ONLY uses the saved target room and open ticket status');

        mode = 'PENDING_APPROVALS'; rows = []; transfers = [F.transfer(1)]; intakes = [F.intake(1)]; reload(); await count(2);
        await expect(frame.locator('#kpi .k').first().locator('strong')).toHaveText('0'); await expect(frame.locator('#st .sc')).toHaveCount(2);
        await expect(frame.locator('#fb .live-source-card')).toContainText('מקור הבקשה');
        await expect(frame.locator('#st .live-source-tag[data-approval-source="TRANSFER"]')).toContainText(F.rooms[1].name);
        await expect(frame.locator('#st .live-source-tag[data-approval-source="ITZI"]')).toContainText('מטאב קבלת בקשות');
        await expect(frame.locator('#ad .live-source-tag')).toHaveCount(2);
        check('Pending-only room shows both sources with zero ordinary open tickets');
        routeEnabled = false; reload(); await page.clock.fastForward(600); await page.waitForTimeout(400); await count(2);
        check('Existing room-bound pending items remain readable when IT-Zi routing is disabled');
        intakePermission = false; reload(); await count(1); await expect(frame.locator('#st')).not.toContainText('ITZI-QA');
        check('Loss of IT-Zi permission removes only that queue; authorized incoming transfers remain visible');
        intakePermission = true; routeEnabled = true; reload(); await count(2);
        transferPermission = false; reload(); await expect(frame.locator('#fb')).toContainText('הנתונים אינם זמינים'); await expect(frame.locator('#st .sc')).toHaveCount(0);
        transferPermission = true; reload(); await count(2);
        check('Loss of room/board permission clears all protected snapshot content and recovery establishes a fresh baseline');

        fail = true; reload(); await expect(frame.locator('#cn')).toContainText('מתחבר מחדש');
        await page.clock.fastForward(61000); await expect(frame.locator('#cn')).toContainText('הנתונים אינם עדכניים');
        fail = false; reload(); await expect(frame.locator('#cn')).toHaveText('● מחובר'); await expect(frame.locator('#toast.on')).toHaveCount(0);
        check('Temporary queue errors retain the existing freshness indicator and recover without replaying alerts');

        hold = true; reload(); await expect.poll(() => Boolean(release)).toBe(true);
        await selectRoom(F.sourceId); frame = await live(); await count(0); await expect(frame.locator('#st .sc')).toHaveCount(0);
        release(); await page.waitForTimeout(500); await count(0); await expect(frame.locator('#toast.on')).toHaveCount(0);
        await expect(frame.locator('#ttl')).toContainText(F.rooms[1].name);
        check('Room change clears records/alerts and ignores a late response from the previous destination');
        await selectRoom(F.roomId); frame = await live(); await count(2);
        await page.clock.setFixedTime(new Date('2026-11-01T08:00:00Z'));
        const sameRect = (actual, expected) => {
            // Chromium may quantize a rem/flex position by one 1/64 CSS px
            // when moving between the outer document and iframe.
            for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(actual[key] - expected[key]) <= 1 / 32, `${key}: ${actual[key]} vs ${expected[key]}`);
        };
        for (const [width, height] of [[1920, 1080], [1366, 768]]) {
            await page.setViewportSize({ width, height });
            const geometry = await frame.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight }));
            assert.equal(geometry.width, geometry.scrollWidth); assert.equal(geometry.height, geometry.scrollHeight);
            const rect = await frame.locator('.tamar-dashboard-mode-switch').boundingBox();
            for (let cycle = 0; cycle < 3; cycle++) {
                await frame.getByRole('button', { name: 'תצוגת נתונים', exact: true }).click();
                await expect(page.locator('.tamar-v22-sidebar')).toBeVisible();
                sameRect(await page.locator('.tamar-data-mode-placement').boundingBox(), rect);
                frame = await live(); await count(2); await expect(page.locator('.tamar-v22-sidebar')).toHaveCount(0);
                sameRect(await frame.locator('.tamar-dashboard-mode-switch').boundingBox(), rect);
            }
        }
        check('At 1920x1080 and 1366x768: no scroll, stable switch, sidebar restored across six view cycles');
        assert.deepEqual(state.errors, []); assert.deepEqual(state.writes, []);
        assert.equal(state.socketMessages.filter(message => message === 'CONNECTED').length, 1);
        check('No browser exceptions, data mutations or duplicate socket connection');
    } finally {
        if (fixture) { report.requests = fixture.state.requests; report.errors = fixture.state.errors; }
        fs.mkdirSync(output, { recursive: true }); fs.writeFileSync(path.join(output, 'pending-results.json'), JSON.stringify(report, null, 2));
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
