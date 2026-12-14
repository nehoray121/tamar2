'use strict';

// Run via tamar-server/scripts/verify-mongodb-4.2.0.js -- ../e2e/assignment-sounds.cjs
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { startAcceptanceBrowser, navigate, expect, ok, request, id } = require('./itzi/acceptance-browser-runtime.cjs');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');

// Observe the real destination-bound audio graph without replacing the audio device or policy.
function meter() {
    window.audioProbe = { notes: 0, peak: 0 };
    const connect = AudioNode.prototype.connect, start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
        const result = start.apply(this, args);
        window.audioProbe.notes++;
        return result;
    };
    AudioNode.prototype.connect = function (next, ...args) {
        if (this instanceof GainNode && next === this.context.destination) {
            const analyser = this.context.createAnalyser();
            connect.call(this, analyser);
            connect.call(analyser, next);
            const values = new Float32Array(analyser.fftSize);
            const timer = setInterval(() => {
                analyser.getFloatTimeDomainData(values);
                window.audioProbe.peak = Math.max(window.audioProbe.peak, ...values);
            }, 10);
            setTimeout(() => { clearInterval(timer); analyser.disconnect(); }, 2500);
            return next;
        }
        return connect.call(this, next, ...args);
    };
}

async function run() {
    // The isolated DB runner starts in tamar-server. Tailwind resolves the
    // project and its content globs from the frontend working directory.
    process.chdir(require('node:path').resolve(__dirname, '../tamar-front'));
    const report = {}, env = await startAcceptanceBrowser({ report });
    try {
        const { runtime, fixture: f } = env, [room, other] = f.rooms.map(id);
        const call = (path, method, body, version) => request(runtime, path, {
            token: f.users.super.token, method, body, headers: version == null ? {} : { 'If-Match': String(version) }
        }).then(ok);
        const sound = async value => {
            const path = '/api/settings/rooms/' + room, settings = await call(path, 'GET');
            settings.value.general.closeSound = value;
            await call(path, 'PUT', { value: settings.value }, settings.version);
        };
        const create = (subject, roomId = room) => call('/api/tickets', 'POST', { roomId, subject,
            description: subject, priority: 'LOW', fieldValues: customerFields() });
        await sound('bell');
        const { page, context } = await env.createPage({ actor: 'super', go: false });
        await context.addInitScript(meter);
        // A fresh origin document with no input. CDP avoids Playwright
        // evaluate's implicit user gesture. The actual sound module is loaded by Vite.
        const probe = await context.newPage();
        await probe.route('**/__sound_policy', route => route.fulfill({ contentType: 'text/html', body:
            '<button>Enable</button><script type="module">import {notificationSoundService as s} from "/src/features/tickets/services/notificationSoundService.js"; window.sound=s; document.querySelector("button").onclick=()=>{window.ready=s.prepare("bell")};</script>' }));
        await probe.goto(env.origin + '/__sound_policy');
        const protocol = await context.newCDPSession(probe);
        const evaluate = async expression => {
            const response = await protocol.send('Runtime.evaluate', { expression, userGesture: false, awaitPromise: true, returnByValue: true });
            assert.equal(response.exceptionDetails, undefined);
            return response.result.value;
        };
        assert.equal(await evaluate('navigator.userActivation.hasBeenActive'), false);
        assert.equal(await evaluate('sound.play("bell")'), false);
        assert.equal(await evaluate('audioProbe.notes'), 0);
        await probe.getByRole('button').click();
        await page.bringToFront();
        assert.equal(await evaluate('sound.play("bell", ready)'), true);
        await expect.poll(() => evaluate('audioProbe.peak')).toBeGreaterThan(0.001);
        console.log('PASS unactivated document silent, real signal after gesture in second-tab test; document.hidden =', await evaluate('document.hidden'));
        await probe.close();
        const events = [];
        page.on('websocket', socket => socket.on('framereceived', ({ payload }) => events.push(String(payload))));
        const notes = () => page.evaluate(() => window.audioProbe.notes);
        await page.goto(env.origin + '/?roomId=' + room);
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        assert.equal(await notes(), 0);
        const close = async ticket => {
            await navigate(page, 'open');
            const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
            await row.getByRole('button', { name: 'סגור פנייה' }).click();
            const dialog = page.getByTestId('close-inquiry-dialog');
            await dialog.locator('textarea').fill('סגירה מבוקרת בבדיקת הצליל');
            const response = page.waitForResponse(r => r.url().endsWith('/' + ticket.id + '/close') && r.request().method() === 'POST');
            await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
            assert.equal((await response).status(), 200);
            await expect(dialog).toHaveCount(0);
        };
        const first = await create('אימות שמע בסגירה');
        await close(first);
        await expect.poll(notes).toBe(2); // bell is one two-note pattern
        await expect.poll(() => page.evaluate(() => window.audioProbe.peak)).toBeGreaterThan(0.001);
        await expect.poll(() => events.some(frame => frame.includes('ticket:closed'))).toBe(true);
        await delay(800);
        assert.equal(await notes(), 2);
        await sound('off');
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        assert.equal(await notes(), 0);
        await close(await create('סגירה מושתקת'));
        assert.equal(await notes(), 0);
        await sound('bell');
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await close(await create('סגירה לאחר הפעלת שמע מחדש'));
        await expect.poll(notes).toBe(2);
        await navigate(page, 'dashboard');
        const live = () => page.getByRole('button', { name: 'תצוגה רצה', exact: true }).click();
        const board = page.frameLocator('.tamar-live-board-frame');
        await live(); await expect(board.locator('#cn')).toContainText('עדכונים חיים מחוברים');
        await expect(board.locator('#up')).toContainText('עודכן לאחרונה');
        await expect(board.locator('#toast.on')).toHaveCount(0);
        const background = await context.newPage();
        await background.bringToFront();
        const fresh = await create('בדיקת לוח חיה');
        await expect.poll(() => events.some(frame => frame.includes('ticket:created') && frame.includes(fresh.id))).toBe(true);
        await expect(board.locator('#st')).toContainText(fresh.ticketNumber);
        await page.bringToFront(); await background.close();
        const second = await create('עוד פנייה ברצף');
        await expect(board.locator('#st')).toContainText(second.ticketNumber);
        const outside = await create('פנייה של החדר השני', other);
        await expect(board.locator('#st')).not.toContainText(outside.ticketNumber);
        const shell = await page.locator('.tamar-v22-app-viewport').elementHandle();
        // Real wall time across several 15s data refreshes and board rotations.
        await delay(61000);
        await expect(board.locator('#cn')).toContainText('עדכונים חיים מחוברים');
        assert.equal(await shell.evaluate(el => el.isConnected), true);
        assert.equal(await notes(), 2);
        assert.equal(await board.locator('body').evaluate(() => window.audioProbe.notes), 0);
        await board.getByRole('button', { name: 'תצוגת נתונים' }).click();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await live(); await expect(board.locator('#st')).toContainText(second.ticketNumber);
        await expect(board.locator('#toast.on')).toHaveCount(0);
        await page.evaluate(async roomId => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            const s = useSessionStore.getState();
            await s.selectRoom(s.organizationHierarchy.rooms.find(r => r.id === roomId));
        }, other);
        if (await page.getByRole('button', { name: 'תצוגה רצה', exact: true }).isVisible()) await live();
        await expect(board.locator('#st')).toContainText(outside.ticketNumber);
        await expect(board.locator('#st')).not.toContainText(second.ticketNumber);
        assert.equal(await notes(), 2);
        const returning = await env.createPage({ actor: 'ordinary', go: false });
        await returning.context.addInitScript(meter);
        await returning.page.goto(env.origin + '/?roomId=' + room);
        await expect(returning.page.locator('.dashboard-page-v4b')).toBeVisible();
        assert.equal(await returning.page.evaluate(() => window.audioProbe.notes), 0);
        const denied = await request(runtime, '/api/rooms/' + other + '/boards/OPEN/items', { token: f.users.ordinary.token });
        assert.equal(denied.status, 403);
        assert.deepEqual(report.pageErrors || [], []);
        console.log('PASS real audio signal, closure/mute/re-enable, websocket, reload/re-entry, both views, two rooms, 61s idle and background page', report.browserVersion);
    } finally { await env.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
