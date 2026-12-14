'use strict';
const { selectTransferDestination } = require('./inquiry-ui/transfer-destination.cjs');

// node e2e/itzi/run-isolated.cjs -- e2e/continuous-session.cjs [--soak]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, navigate, ok, request, id } = require('./itzi/acceptance-browser-runtime.cjs');
const { startIsolatedServer } = require('../tamar-server/tests/helpers/isolatedServer.cjs');
const { modelForEnvironment } = require('../tamar-server/src/infrastructure/database/modelFactory.js');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const record = (event, detail = {}) => {
    const line = JSON.stringify({ at: new Date().toISOString(), event, ...detail });
    fs.appendFileSync(path.join(output, 'continuity.jsonl'), line + '\n');
    console.log(line);
};
async function run() {
    const portFinder = net.createServer().listen(0, '127.0.0.1');
    await once(portFinder, 'listening');
    const port = portFinder.address().port, api = 'http://127.0.0.1:' + port;
    await new Promise(resolve => portFinder.close(resolve));
    const report = {}, env = await startAcceptanceBrowser({ browserApiOrigin: api, report, configure: false });
    const f = env.fixture, [src, dest] = f.rooms.map(id);
    const call = (url, options = {}, actor = 'manager') => request({ ...env.runtime, baseUrl: api }, url, { personalNumber: f.users[actor].personalNumber, ...options });
    let child, exited, log, restarts = 0, connectedSockets = 0, maxSockets = 0;
    async function start() {
        child = startIsolatedServer({
            NODE_ENV: 'test', PORT: String(port), MONGODB_DATABASE: 'tamar_management', MONGODB_URI: process.env.TEST_MONGODB_URI,
            LOG_LEVEL: 'info', CLIENT_ORIGINS: env.origin, AUTH_MODE: 'personal_number',
            IDENTITY_SIGNING_KEY: env.runtime.config.auth.identitySigningKey, ITZI_ENABLED: 'true'
        });
        const pid = child.pid;
        log = fs.createWriteStream(path.join(output, 'api-' + pid + '.log'));
        child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
        const lines = require('node:readline').createInterface({ input: child.stdout });
        lines.on('line', line => {
            if (line.includes('"socket.connected"')) { connectedSockets++; maxSockets = Math.max(maxSockets, connectedSockets); }
            if (line.includes('"socket.disconnected"')) connectedSockets--;
        });
        exited = once(child, 'close');
        await expect.poll(async () => {
            if (child.exitCode !== null) throw Error('Server exited: ' + child.exitCode);
            try { return (await fetch(api + '/api/health/ready')).status; } catch { return 0; }
        }).toBe(200);
        record('listener.ready', { port, pid, starts: ++restarts });
    }
    async function stop() {
        if (!child) return;
        if (child.exitCode === null && child.connected) child.send({ type: 'system:smoke-shutdown' });
        const [code] = await exited;
        await new Promise(resolve => log.end(resolve));
        record('listener.stopped', { pid: child.pid, code }); child = null;
        assert.equal(code, 0);
        connectedSockets = 0;
    }
    try {
        await start();
        const { page, context } = await env.createPage({ go: false });
        const failures = [];
        page.on('requestfailed', req => {
            if (req.url().startsWith(api)) failures.push(req.failure()?.errorText);
        });
        let blockSocket = false, currentWire;
        await page.routeWebSocket('**/socket.io/**', client => {
            if (blockSocket) { client.close(); return; }
            currentWire = client;
            client.connectToServer();
        });
        await page.route('**/socket.io/**', route => blockSocket ? route.abort() : route.continue());
        await page.goto(env.origin + '/?roomId=' + src);
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        const startAt = Date.now();
        await page.evaluate(() => {
            const shell = document.querySelector('.tamar-v22-app-viewport');
            window.soakInterruptions = 0;
            new MutationObserver(() => {
                if (!shell.isConnected || document.body.textContent.includes('בודק גישה לתמר…')) window.soakInterruptions++;
            }).observe(document.body, { subtree: true, childList: true });
        });
        const state = () => page.evaluate(async () => {
            const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
            return [s.currentUser?.id, s.selectedEnvironment?.id, s.selectedRoom?.subEnvironmentId, s.selectedRoom?.id, s.currentView, s.authorizationStatus];
        });
        const status = page.getByTestId('server-connection');
        const draft = page.locator('[data-learning-anchor="form-description"]');
        await navigate(page, 'new');
        const fill = (name, val) => page.locator('[data-inquiry-system-field="' + name + '"] input').fill(val);
        await fill('customerName', 'בדיקת רציפות');
        await fill('customerId', '000431');
        await fill('phone', '0501234567');
        await draft.fill('טיוטה בזמן ניתוק השרת');
        const formState = await state(), publish = page.getByRole('button', { name: 'פרסם פנייה', exact: true });
        await expect(publish).toBeEnabled();
        const other = await context.newPage(); await other.bringToFront();
        const tabLeft = Date.now();
        await sleep(process.argv.includes('--soak') ? 65000 : 3000);
        await page.bringToFront(); await other.close(); await expect(draft).toHaveValue('טיוטה בזמן ניתוק השרת');
        assert.deepEqual(await state(), formState);
        record('tab.returned', { awayMs: Date.now()-tabLeft, stableIdentityAndRoom: true });

        const malformed = page.waitForResponse(r => r.url().endsWith('/api/auth/me') && r.headers()['content-type']?.includes('text/html'), { timeout: 85000 });
        await page.route('**/api/auth/me', r => r.fulfill({status:200,contentType:'text/html',body:'<html>Gateway</html>'}), {times:1});
        await malformed;
        await expect(page.getByText(/לא ניתן לרענן כעת את הרשאות הגישה/)).toBeVisible();
        assert.deepEqual(await state(),formState); await expect(draft).toHaveValue('טיוטה בזמן ניתוק השרת');
        record('periodic.invalid_response', { authorized:true, intactDraft:true });

        // A browser may have a speculative TCP connection without an HTTP request.
        const preconnect = net.connect(port, '127.0.0.1');
        preconnect.on('error', () => {});
        await once(preconnect, 'connect');
        try { await stop(); } finally { preconnect.destroy(); }
        await assert.rejects(fetch(api + '/api/health'), err => err.cause?.code === 'ECONNREFUSED');
        await expect(status).toContainText('החיבור לשרת נותק', { timeout: 40000 });
        await publish.click(); await expect(draft).toHaveValue('טיוטה בזמן ניתוק השרת');
        assert.deepEqual(await state(), formState);
        record('refused', { error: 'ECONNREFUSED', browserErrors: [...new Set(failures)], draftPreserved: true });
        await start();
        await expect(status).toHaveCount(0, { timeout: 65000 });
        await expect(draft).toHaveValue('טיוטה בזמן ניתוק השרת');
        assert.deepEqual(await state(), formState);

        let committed, requestId, replays = 0;
        await page.route('**/api/tickets', async route => {
            if (route.request().method() !== 'POST') return route.continue();
            const sent = route.request().postDataJSON();
            if (committed) { assert.equal(sent.clientRequestId, requestId); replays++; return route.continue(); }
            const response = await route.fetch();
            assert.equal(response.status(), 201);
            committed = (await response.json()).data;
            requestId = sent.clientRequestId;
            await route.abort('connectionreset');
        });
        await publish.click();
        await expect.poll(() => Boolean(committed)).toBe(true);
        await expect(draft).toHaveValue('טיוטה בזמן ניתוק השרת');
        await expect(publish).toBeEnabled();
        await publish.click();
        await expect(draft).toHaveValue('');
        assert.equal(replays, 1);
        const Ticket = await modelForEnvironment('Ticket', f.environment._id);
        const History = await modelForEnvironment('TicketHistory', f.environment._id);
        assert.equal(await Ticket.countDocuments({ subject: committed.subject }), 1);
        assert.equal(await History.countDocuments({ ticketId: committed.id, eventType: 'TICKET_CREATED' }), 1);
        record('save.acknowledged_after_retry', { sameRequestId: true, tickets: 1, creationActions: 1 });

        await navigate(page, 'open');
        const filter = page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...');
        await filter.fill(committed.ticketNumber);
        const row = page.getByTestId('board-item-row').filter({ hasText: committed.ticketNumber });
        await expect(row).toHaveCount(1);
        await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        const modal = page.getByTestId('ticket-details-modal');
        await expect(modal).toBeVisible();
        await selectTransferDestination(modal, dest);
        await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('בדיקת קליטה');
        const forwarding = page.waitForResponse(r => r.url().endsWith('/transfers') && r.request().method() === 'POST');
        await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
        const transfer = await forwarding;
        assert.equal(transfer.status(), 201);
        const {page: receiver, context: receiverContext} = await env.createPage({ actor: 'destinationManager', roomId: dest });
        await navigate(receiver, 'external');
        const received = receiver.getByTestId('board-item-row').filter({ hasText: committed.ticketNumber });
        await received.getByRole('button', { name: 'צפה בפנייה' }).click();
        const accepting = receiver.waitForResponse(r => r.url().endsWith('/accept') && r.request().method() === 'POST');
        await receiver.getByRole('button', { name: 'קבלת פנייה', exact:true }).click(); assert.equal((await accepting).status(),200);
        await navigate(receiver,'open'); await expect(received).toHaveCount(1);
        await receiverContext.close();
        record('transfer.received', { sent: 201, accepted: 200, rows: 1 });

        await navigate(page,'open'); await filter.fill('השלמת נתונים');
        blockSocket = true; currentWire.close();
        await expect(status).toContainText('העדכונים בזמן אמת מנותקים', {timeout: 45000});
        await sleep(4000);
        const missed = ok(await call('/api/tickets',{method:'POST',body:{roomId:src,subject:'השלמת נתונים',description:'פריט שנוצר בזמן ניתוק',priority:'LOW',fieldValues:customerFields()}}));
        const missedRow = page.getByTestId('board-item-row').filter({hasText:missed.ticketNumber});
        await expect(missedRow).toHaveCount(1,{timeout:45000});
        await expect(filter).toHaveValue('השלמת נתונים');
        blockSocket = false;
        await expect(status).toHaveCount(0,{timeout:70000});
        await expect(missedRow).toHaveCount(1);
        record('socket_only.recovered', { api: 200, missedRows: 1, searchPreserved: true });

        await context.setOffline(true);
        await expect(status).toContainText('החיבור לשרת נותק', {timeout:40000});
        await context.setOffline(false);
        await expect(status).toHaveCount(0,{timeout:70000}); await expect(missedRow).toHaveCount(1);
        record('browser.network_recovered', { searchPreserved: await filter.inputValue() === 'השלמת נתונים' });
        await navigate(page,'dashboard');
        await page.getByRole('button',{name:'תצוגה רצה',exact:true}).click();
        const board = page.frameLocator('.tamar-live-board-frame');
        await expect(board.locator('#cn')).toContainText('עדכונים חיים מחוברים');
        let idleStart = Date.now();
        const soak = process.argv.includes('--soak');
        // The browser receives no input or synthetic clock advances throughout this interval.
        let until = idleStart + (soak ? 3601000 : 2000);
        const normalPid = child.pid, responsesAtStart = report.apiResponses.length;
        record('idle.begin', { pid: normalPid, until: new Date(until) });
        let sample = 0, previousSample = idleStart;
        while (Date.now() < until) {
            await sleep(Math.min(60000, until - Date.now()));
            const elapsed = Date.now() - previousSample;
            if (soak && elapsed > 90000) {
                // Wall time while the host sleeps is never credited as unattended operation.
                record('observation.interrupted', { elapsedMs: elapsed });
                await expect(board.locator('#cn')).toContainText('עדכונים חיים מחוברים', { timeout: 90000 });
                idleStart = Date.now();
                until = idleStart + 3601000;
                sample = 0;
            }
            previousSample = Date.now();
            const alive = await (await fetch(api + '/api/health')).json();
            assert.equal(child.exitCode, null); assert.equal(child.pid, normalPid);
            await expect(board.locator('#cn')).toContainText('עדכונים חיים מחוברים');
            const latest = report.apiResponses.slice(responsesAtStart);
            assert.equal(latest.filter(r => r.status >= 400).length,0);
            assert.equal(await page.evaluate(() => window.soakInterruptions),0);
            record('idle.sample', { sample: ++sample, pid: normalPid, uptime: alive.data.uptimeSeconds,
                lastUpdated: await board.locator('#up').textContent(), accessChecks: latest.filter(r=>r.path==='/api/auth/me').length,
                dashboardReads: latest.filter(r=>r.path==='/api/dashboard').length, connectedSockets });
            if (sample === 2) {
                const peer = ok(await call('/api/tickets',{method:'POST',body:{roomId:src,subject:'עדכון ללא קלט',description:'בדיקת מסך רץ',priority:'CRITICAL',fieldValues:customerFields()}}));
                await expect(board.locator('#app')).toContainText('עדכון ללא קלט', { timeout: 35000 });
                record('idle.peer_update', { ticketNumber:peer.ticketNumber });
            }
        }
        const idleMs = Date.now()-idleStart;
        if (soak) {
            assert.ok(idleMs >= 1800000 && Date.now()-startAt >= 3600000);
            assert.ok(report.apiResponses.slice(responsesAtStart).filter(r=>r.path==='/api/auth/me').length >= 25);
        }
        assert.equal(connectedSockets,1); assert.ok(maxSockets <= 2);
        const member = (await env.runtime.services.membershipRepository.findActiveByUserId(f.users.manager.id))[0];
        await env.runtime.services.membershipRepository.revoke(member._id,{revokedBy:f.users.super.id,revocationReason:'בדיקה מבודדת'});
        await expect(page.getByTestId('application-access-gate')).toBeVisible({timeout:85000});
        const admin = (await env.createPage({actor:'super'})).page;
        await admin.evaluate(async()=>(await import('/src/store/session.store.js')).useSessionStore.getState().logoutOrganizationalSession());
        await admin.reload(); await expect(admin.locator('.tamar-v22-app-viewport')).toHaveCount(0);
        await expect(admin.getByRole('button',{name:'ניסיון נוסף',exact:true})).toBeVisible();
        assert.deepEqual(report.pageErrors || [], []);
        record('passed', { elapsedMs: Date.now()-startAt, idleMs, maxSockets, starts:restarts, revoked:true, logout:true, browser: report.browserVersion });
    } finally { try { await stop(); } finally { await env.close(); } }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
