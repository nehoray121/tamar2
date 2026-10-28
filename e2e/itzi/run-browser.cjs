'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { pathToFileURL } = require('node:url');
const { chromium, expect } = require('@playwright/test');
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const { application, createFixture, body, request, ingest, configure, id, configPath } = require('./fixture.cjs');
const root = path.resolve(__dirname, '../..');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs only');
const report = { kind: 'real browser + Express HTTP + owned Mongo replica', tests: [], screenshots: [], consoleErrors: [], networkErrors: [], apiResponses: [], consoleMessages: [], failedRequests: [] };
let activeCase = '', expectedFailure = '';
let runtime, fixture, vite, browser, io, origin;
const assertOk = result => { if (![200, 201].includes(result.status)) throw Error(JSON.stringify(result.body)); return result.data || result.body; };

const freePort = () => new Promise((resolve, reject) => {
    const server = net.createServer(); server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
});
async function navigate(page, view) {
    await page.evaluate(async view => {
        const { useSessionStore } = await import('/src/store/session.store.js');
        useSessionStore.getState().navigate(view);
    }, view);
}
async function context(actor = 'manager', theme = 'dark', roomIndex = 0, { freshLogin = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL' });
    const user = fixture.users[actor].user;
    const accessToken = freshLogin ? await require('../../tamar-server/tests/helpers/authFixture.js').signToken({
        subject: user.externalIdentity.subject, personalNumber: user.personalNumber, displayName: user.displayName,
        expiresIn: '2h', extraClaims: { jti: require('node:crypto').randomUUID() }
    }) : fixture.users[actor].token;
    await context.addInitScript(({ token, theme }) => {
        window.__TAMAR_AUTH__ = { getAccessToken: async () => token };
        localStorage.setItem('tamar-theme-preference', theme);
    }, { token: accessToken, theme });
    const fonts = path.join(root, 'e2e/responsive-viewport/font-assets');
    if (fs.existsSync(path.join(fonts, 'fonts.css'))) {
        await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css',
            body: fs.readFileSync(path.join(fonts, 'fonts.css'), 'utf8').replaceAll('/__responsive-fonts/', origin + '/__responsive-fonts/') }));
        await context.route('**/__responsive-fonts/*.woff2', route => route.fulfill({ contentType: 'font/woff2', path: path.join(fonts, path.basename(new URL(route.request().url()).pathname)) }));
    }
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => report.consoleErrors.push(error.message));
    page.on('console', message => { if (['warning', 'error'].includes(message.type())) report.consoleMessages.push({ type: message.type(), text: message.text(), test: activeCase, expectedFailure }); });
    page.on('requestfailed', request => report.failedRequests.push({ url: new URL(request.url()).pathname, method: request.method(), reason: request.failure()?.errorText, test: activeCase, expectedFailure }));
    page.on('response', response => {
        if (response.url().includes('/api/')) {
            const record = { url: new URL(response.url()).pathname + new URL(response.url()).search, method: response.request().method(), status: response.status(), test: activeCase, expectedFailure };
            report.apiResponses.push(record);
            if (response.status() >= 500 && !expectedFailure) report.networkErrors.push(record);
        }
    });
    await page.goto(origin + '/?roomId=' + id(fixture.rooms[roomIndex]));
    await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
    return { context, page };
}
async function stable(page) {
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
}
async function screenshot(page, name) {
    await stable(page);
    const file = path.join(output, name + '.png');
    await page.screenshot({ path: file, fullPage: false });
    report.screenshots.push(file);
}
async function run(name, fn) {
    if (process.env.TAMAR_ITZI_BROWSER_FILTER && !name.includes(process.env.TAMAR_ITZI_BROWSER_FILTER)) {
        (report.skipped || (report.skipped = [])).push(name); return;
    }
    const started = Date.now();
    activeCase = name;
    try { await fn(); report.tests.push({ name, status: 'PASS', elapsedMs: Date.now() - started }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.message, stack: error.stack, elapsedMs: Date.now() - started }); console.error('FAIL ' + name + ': ' + error.message); }
    fs.writeFileSync(path.join(output, 'browser-report.json'), JSON.stringify(report, null, 2));
}
async function findRow(page, intakeId) {
    const row = page.locator(`[data-testid="board-item-row"][data-board-item-id="${intakeId}"]`);
    await expect(row).toBeVisible(); return row;
}
async function boardData(query = '') {
    return assertOk(await request(runtime, `/api/itzi/rooms/${id(fixture.rooms[0])}/items` + query, { token: fixture.users.manager.token }));
}

async function main() {
    await connectTestDatabase(); runtime = await application(); fixture = await createFixture(runtime);
    const webPort = await freePort(); origin = `http://127.0.0.1:${webPort}`;
    runtime.config.clientOrigins.push(origin);
    io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: runtime.server,
        config: runtime.config, logger: runtime.logger, services: runtime.services });
    for (const publisher of [runtime.services.realtimePublisher, runtime.services.organizationRealtimePublisher,
        ...Object.entries(runtime.services.tickets).filter(([key]) => /realtimePublisher$/i.test(key)).map(([, value]) => value)]) publisher?.setIo?.(io);
    const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')).href);
    const { default: react } = require('../../scripts/frontend-dependencies.cjs')('@vitejs/plugin-react');
    vite = await createServer({ configFile: false, root: path.join(root, 'tamar-front'), envFile: false, cacheDir: path.join(output, 'vite-cache'),
        plugins: [react()], define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"false"',
            'import.meta.env.VITE_API_BASE_URL': '""', 'import.meta.env.VITE_SOCKET_URL': '""' },
        server: { host: '127.0.0.1', port: webPort, strictPort: true, watch: { ignored: ['**/artifacts/**', '**/tamar-server/**'] },
            proxy: { '/api': runtime.baseUrl, '/socket.io': { target: runtime.baseUrl, ws: true } } } });
    await vite.listen(); browser = await chromium.launch({ headless: true, channel: 'msedge' });
    report.origin = origin; report.browserVersion = browser.version();
    const receipts = [];
    for (let index = 0; index < 11; index++) receipts.push(assertOk(await ingest(runtime, fixture, body(fixture, { subject: 'בדיקת דפדפן ' + index }))));

    await run('B01 B02 G04: super-admin destination selection uses explicit controls and migrates unresolved queue', async () => {
        const { context: ctx, page } = await context('super', 'light');
        try {
            await navigate(page, 'super_admin');
            await page.getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
            await page.getByRole('button').filter({ hasText: fixture.environment.name }).first().click();
            const panel = page.getByTestId('itzi-environment-settings'); await expect(panel).toBeVisible();
            await expect(panel.getByRole('heading', { name: 'ממתינות להגדרת יעד (11)', exact: true })).toBeVisible();
            receipts.push(assertOk(await ingest(runtime, fixture, body(fixture, { subject: 'בדיקת דפדפן 11' }))));
            await expect(panel.getByRole('heading', { name: 'ממתינות להגדרת יעד (12)', exact: true })).toBeVisible({ timeout: 40000 });
            await expect(panel.getByText('בדיקת דפדפן 11', { exact: true })).toBeVisible();
            const sub = panel.getByLabel('תת־סביבת קליטה IT-Zi'); const room = panel.getByLabel('חדר קליטה IT-Zi');
            await expect(sub).toHaveValue(''); await expect(room).toHaveValue('');
            await sub.selectOption(id(fixture.subEnvironment));
            await room.selectOption(id(fixture.rooms[0]));
            const saveResponse = page.waitForResponse(response => response.url().endsWith(configPath(fixture)) && response.request().method() === 'PUT');
            await panel.getByRole('button', { name: 'שמירת יעד קליטה', exact: true }).click();
            expect((await saveResponse).status()).toBe(200);
            await expect(panel.getByText('מוכן', { exact: true })).toBeVisible();
            const current = assertOk(await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
            expect(current.fields).toHaveLength(4); expect(current.pendingCount).toBe(12); expect(current.unresolvedCount).toBe(0);
            await screenshot(page, 'admin-routing-light');
        } catch (error) { await screenshot(page, 'admin-routing-failure'); throw error; }
        finally { await ctx.close(); }
    });
    // Independent test setup if the UI case above found a product defect.
    const route = assertOk(await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
    if (!route.roomId) assertOk(await configure(runtime, fixture, route.version));
    await run('re-login: destination and managed fields persist in a new verified session while external intake is disabled', async () => {
        const originalEnabled = runtime.services.itziService.config.enabled;
        runtime.services.itziService.config.enabled = false;
        const { context: ctx, page } = await context('super', 'light', 0, { freshLogin: true });
        try {
            await navigate(page, 'super_admin'); await page.getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
            await page.getByRole('button').filter({ hasText: fixture.environment.name }).first().click();
            let panel = page.getByTestId('itzi-environment-settings'); await expect(panel).toBeVisible();
            await expect(panel.getByLabel('חדר קליטה IT-Zi')).toHaveValue(id(fixture.rooms[0]));
            await expect(panel.getByText('מוכן', { exact: true })).toBeVisible();
            await page.reload();
            await navigate(page, 'super_admin'); await page.getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
            await page.getByRole('button').filter({ hasText: fixture.environment.name }).first().click();
            panel = page.getByTestId('itzi-environment-settings'); await expect(panel.getByLabel('חדר קליטה IT-Zi')).toHaveValue(id(fixture.rooms[0]));
            expect(assertOk(await request(runtime, configPath(fixture), { token: fixture.users.super.token })).fields).toHaveLength(4);
            const disabled = await ingest(runtime, fixture); expect(disabled.status).toBe(503); expect(disabled.body.error.code).toBe('ITZI_DISABLED');
            await screenshot(page, 'admin-relogin-external-disabled');
        } catch (error) { await screenshot(page, 'admin-relogin-failure'); throw error; }
        finally { runtime.services.itziService.config.enabled = originalEnabled; await ctx.close(); }
    });
    for (let index = 0; index < 4; index++) await runtime.services.tickets.ticketService.create(fixture.users.manager.id, {
        roomId: id(fixture.rooms[0]), subject: 'פנייה רגילה להשוואה ' + index, description: 'תוכן סינתטי להשוואת פריסת הרשימה', priority: 'LOW',
        fieldValues: { customerId: '0012345', customerName: 'לקוח סינתטי', phone: '0501234567' }
    });

    for (const theme of ['dark', 'light']) await run('G01 G09 G10: RTL layout and reference comparison across five viewports / ' + theme, async () => {
        const { context: ctx, page } = await context('manager', theme);
        try {
            for (const [width, height] of [[1440, 900], [1366, 768], [1208, 588], [768, 1024], [390, 844]]) {
                await page.setViewportSize({ width, height });
                for (const [view, label] of [['open_complaints', 'open'], ['intake_requests', 'intake']]) {
                    await navigate(page, view);
                    const surface = label === 'intake' ? page.getByTestId('itzi-inbox') : page.locator('.inquiry-page-surface').last();
                    await expect(surface).toBeVisible(); await expect(page.getByTestId('board-item-row').first()).toBeVisible();
                    const geometry = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
                        clientWidth: document.documentElement.clientWidth, scrollHeight: document.documentElement.scrollHeight, clientHeight: document.documentElement.clientHeight,
                        direction: getComputedStyle(document.querySelector('.inquiry-page-surface')).direction }));
                    expect(geometry.direction).toBe('rtl'); expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
                    if (width >= 1208) expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight + 1);
                    if (label === 'intake') {
                        await expect(page.getByLabel('חיפוש בקשות IT-Zi')).toBeVisible();
                        await expect(page.getByTestId('intake-status-filter')).toHaveValue('PENDING');
                        await expect(page.getByTestId('board-item-row').first()).toContainText('0501234567');
                        await expect(page.getByTestId('board-item-row').first()).toContainText('נמוכה');
                    }
                    await screenshot(page, `${label}-${theme}-${width}x${height}`);
                }
            }
        } catch (error) { await screenshot(page, 'layout-failure-' + theme); throw error; }
        finally { await ctx.close(); }
    });

    await run('G02 G03: global search, category creation, pin persistence and all-filtered selection', async () => {
        const { context: ctx, page } = await context();
        try {
            await navigate(page, 'intake_requests');
            const search = page.getByLabel('חיפוש בקשות IT-Zi');
            await search.fill('בדיקת דפדפן 0');
            await expect(page.getByTestId('board-item-row')).toHaveCount(1);
            const row = await findRow(page, receipts[0].intakeRequestId);
            await row.getByTestId('board-item-pin').click();
            await expect.poll(async () => (await boardData('?search=' + encodeURIComponent('בדיקת דפדפן 0'))).items[0]?.boardState.isPinned).toBe(true);
            await page.reload(); await expect(page.getByTestId('itzi-inbox')).toBeVisible();
            await page.goBack(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            await page.goForward(); await expect(page.getByTestId('itzi-inbox')).toBeVisible();
            await page.getByTestId('board-category-menu').click();
            await page.getByTestId('board-category-create').click();
            await page.getByTestId('board-category-name').fill('קטגוריית דפדפן');
            await page.getByTestId('board-category-submit').click();
            await expect(page.getByTestId('board-category-name')).not.toBeVisible();
            const categories = assertOk(await request(runtime, `/api/itzi/rooms/${id(fixture.rooms[0])}/categories`, { token: fixture.users.manager.token }));
            const category = categories.items.find(item => item.name === 'קטגוריית דפדפן'); expect(category).toBeTruthy();
            await search.fill('');
            await expect(page.getByTestId('board-item-row')).toHaveCount(7);
            await page.getByRole('button', { name: 'זמן קבלה', exact: true }).click();
            await page.getByRole('button', { name: 'ישן יותר', exact: true }).click();
            await expect(page.getByTestId('board-item-row').first()).toHaveAttribute('data-board-item-id', receipts[0].intakeRequestId);
            await page.getByRole('button', { name: 'הבא >', exact: true }).click();
            await expect(page.getByTestId('board-item-row')).toHaveCount(5);
            await page.getByRole('button', { name: '< קודם', exact: true }).click();
            await expect(page.getByTestId('board-item-row')).toHaveCount(7);
            await page.getByTestId('inquiry-priority-filter').click();
            await page.getByRole('button', { name: 'דחיפות גבוהה', exact: true }).click();
            await expect(page.getByTestId('board-item-row')).toHaveCount(0);
            await page.getByTestId('inquiry-priority-filter').click();
            await page.getByRole('button', { name: 'דחיפות נמוכה', exact: true }).click();
            await expect(page.getByTestId('board-item-row')).toHaveCount(7);
            await page.getByTestId('board-bulk-toggle').click();
            await page.getByRole('button', { name: /בחר את כל 12/ }).click();
            await expect(page.getByText('12 נבחרו', { exact: true })).toBeVisible();
            await page.getByTestId('board-bulk-category').selectOption(category.id);
            await expect.poll(async () => (await boardData('?categoryId=' + category.id)).pagination.totalItems, { timeout: 25000 }).toBe(12);
            await search.fill('בדיקת דפדפן 0');
            await expect(page.getByTestId('board-bulk-category')).not.toBeVisible();
            await screenshot(page, 'search-category-bulk');
        } catch (error) { await screenshot(page, 'search-category-bulk-failure'); throw error; }
        finally { await ctx.close(); }
    });

    await run('G04 G05 G07: real review form draft save, approval, linked Ticket and rejection', async () => {
        const { context: ctx, page } = await context();
        try {
            await navigate(page, 'intake_requests'); await page.getByLabel('חיפוש בקשות IT-Zi').fill('בדיקת דפדפן 0');
            await (await findRow(page, receipts[0].intakeRequestId)).getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
            const dialog = page.getByTestId('intake-review-dialog'); await expect(dialog).toBeVisible();
            await dialog.getByLabel('שם לקוח', { exact: true }).fill('לקוח לאחר בדיקה');
            await dialog.getByLabel('תיאור', { exact: true }).fill('תיאור שנערך דרך ממשק הבדיקה');
            await page.getByTestId('intake-save-draft').click();
            await expect.poll(async () => (await request(runtime, '/api/itzi/intake-requests/' + receipts[0].intakeRequestId,
                { token: fixture.users.manager.token })).data?.reviewDraft?.fieldValues?.customerName).toBe('לקוח לאחר בדיקה');
            await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible();
            await page.reload(); await expect(page.getByTestId('itzi-inbox')).toBeVisible();
            await page.getByLabel('חיפוש בקשות IT-Zi').fill('בדיקת דפדפן 0');
            await (await findRow(page, receipts[0].intakeRequestId)).getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
            await expect(dialog.getByLabel('שם לקוח', { exact: true })).toHaveValue('לקוח לאחר בדיקה');
            await page.keyboard.press('Tab');
            expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
            await screenshot(page, 'review-loaded-fields');
            await dialog.getByText('נתוני המקור המלאים', { exact: true }).click();
            await expect(dialog.locator('pre').filter({ hasText: 'NETWORK_CONNECTIVITY' })).toBeVisible();
            await screenshot(page, 'review-source-expanded');
            await page.getByTestId('intake-approve').click();
            await expect(page.getByTestId('intake-open-linked')).toBeVisible();
            await expect(dialog.getByText('טוען בקשה…', { exact: true })).not.toBeVisible();
            await expect(dialog.getByText('כותרת המקור:', { exact: false })).toBeVisible();
            await screenshot(page, 'approved-linked-ticket');
            await page.getByTestId('intake-open-linked').click();
            await expect(dialog).not.toBeVisible();
            await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
            await navigate(page, 'intake_requests');
            await page.getByLabel('חיפוש בקשות IT-Zi').fill('בדיקת דפדפן 1');
            await (await findRow(page, receipts[1].intakeRequestId)).getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
            await page.getByTestId('intake-reject').click();
            await page.getByTestId('intake-rejection-reason').fill('בקשת בדיקה נדחתה דרך הממשק');
            await page.getByTestId('intake-confirm-reject').click();
            await expect.poll(async () => (await request(runtime, '/api/itzi/intake-requests/' + receipts[1].intakeRequestId,
                { token: fixture.users.manager.token })).data?.status).toBe('REJECTED');
            await expect(dialog.getByText('טוען בקשה…', { exact: true })).not.toBeVisible();
            await expect(dialog.getByText('סיבת דחייה:', { exact: false })).toBeVisible();
            await screenshot(page, 'rejected-review');
        } catch (error) { await screenshot(page, 'review-flow-failure'); throw error; }
        finally { await ctx.close(); }
    });

    await run('re-login: terminal approval/rejection remain final and status filters persist real server results', async () => {
        const { context: ctx, page } = await context('manager', 'dark', 0, { freshLogin: true });
        try {
            await navigate(page, 'intake_requests');
            const status = page.getByTestId('intake-status-filter');
            await status.selectOption('APPROVED');
            await expect(page.getByTestId('board-item-row')).toHaveCount(1);
            await findRow(page, receipts[0].intakeRequestId);
            await status.selectOption('REJECTED');
            await expect(page.getByTestId('board-item-row')).toHaveCount(1);
            await findRow(page, receipts[1].intakeRequestId);
            await status.selectOption('PENDING');
            await expect(page.locator(`[data-board-item-id="${receipts[0].intakeRequestId}"]`)).toHaveCount(0);
            await expect(page.locator(`[data-board-item-id="${receipts[1].intakeRequestId}"]`)).toHaveCount(0);
            await screenshot(page, 'terminal-state-relogin');
        } catch (error) { await screenshot(page, 'terminal-relogin-failure'); throw error; }
        finally { await ctx.close(); }
    });

    await run('G06: managed fields cannot be deleted through real room-manager settings UI', async () => {
        const { context: ctx, page } = await context();
        try {
            await navigate(page, 'settings');
            await expect(page.getByRole('button', { name: 'פעולות עבור מחשב התקלה — IT‑Zi', exact: true })).toBeVisible();
            await page.getByRole('button', { name: 'פעולות עבור מחשב התקלה — IT‑Zi', exact: true }).click();
            await expect(page.getByRole('button', { name: 'מחיקה', exact: true })).toBeDisabled();
            await page.keyboard.press('Escape');
            await page.getByText('מחשב התקלה — IT‑Zi', { exact: true }).click();
            const protectedCard = page.locator('[role="button"][draggable]').filter({ has: page.getByRole('button', { name: 'פעולות עבור מחשב התקלה — IT‑Zi', exact: true }) });
            await expect(protectedCard).toHaveAttribute('draggable', 'false');
            await expect(protectedCard.getByRole('button', { name: 'העבר למעלה', exact: true })).toHaveCount(0);
            await expect(protectedCard.getByRole('button', { name: 'העבר למטה', exact: true })).toHaveCount(0);
            const editor = page.locator('.tamar-central-field-editor'); await expect(editor).toBeVisible();
            await expect(editor.getByText('שדה IT‑Zi מוגן ממחיקה', { exact: false })).toBeVisible();
            await expect(editor.getByRole('button', { name: 'מחיקת שדה', exact: true })).toBeDisabled();
            await screenshot(page, 'managed-field-protected');
        } catch (error) { await screenshot(page, 'managed-field-failure'); throw error; }
        finally { await ctx.close(); }
    });

    await run('E02 G04: priority-dependent required field is completed in real LOW review UI', async () => {
        const path = `/api/settings/rooms/${id(fixture.rooms[0])}`;
        const current = assertOk(await request(runtime, path, { token: fixture.users.super.token }));
        const field = { id: 'qa-low-dependent', name: 'סיווג נדרש בדחיפות נמוכה', type: 'select', parentId: 'priority',
            options: ['טיפול רגיל', 'טיפול דחוף'], dependencyMap: { 'נמוכה-3': ['טיפול רגיל'], 'גבוהה-1': ['טיפול דחוף'] },
            required: true, active: true, visible: true, showInNewInquiry: true, showInDetails: true, showInRow: false,
            width: 'חצי רוחב', scope: 'room', group: 'room' };
        assertOk(await request(runtime, path, { token: fixture.users.super.token, method: 'PUT',
            headers: { 'If-Match': String(current.version) }, body: { value: { ...current.value, fields: [...current.value.fields, field] } } }));
        const receipt = assertOk(await ingest(runtime, fixture, body(fixture, { subject: 'תלות דחיפות בדפדפן' })));
        const { context: ctx, page } = await context();
        try {
            await navigate(page, 'intake_requests'); await page.getByLabel('חיפוש בקשות IT-Zi').fill('תלות דחיפות בדפדפן');
            await (await findRow(page, receipt.intakeRequestId)).getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
            const dialog = page.getByTestId('intake-review-dialog'); await expect(dialog).toBeVisible();
            await page.getByTestId('intake-approve').click(); await expect(dialog.getByRole('alert')).toBeVisible();
            const choice = dialog.getByRole('combobox', { name: /סיווג נדרש בדחיפות נמוכה/ });
            await choice.selectOption('טיפול רגיל');
            await page.getByTestId('intake-approve').click(); await expect(page.getByTestId('intake-open-linked')).toBeVisible();
            await expect(dialog.getByText('טוען בקשה…', { exact: true })).not.toBeVisible();
            await expect(dialog.getByText('טיפול רגיל', { exact: true })).toBeVisible();
            await screenshot(page, 'low-dependent-approval');
        } catch (error) { await screenshot(page, 'low-dependent-failure'); throw error; }
        finally { await ctx.close(); }
    });

    await run('G07 G10: real network disconnect recovers and revoked membership removes retained rows', async () => {
        const Membership = require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js');
        await Membership.updateMany({ userId: fixture.users.ordinary.id }, { $set: { role: 'ROOM_MANAGER' } });
        const { context: ctx, page } = await context('ordinary');
        try {
            await navigate(page, 'intake_requests'); await expect(page.getByTestId('board-item-row').first()).toBeVisible();
            expectedFailure = 'intentional offline then membership revocation';
            await ctx.setOffline(true); await page.getByRole('button', { name: 'רענון', exact: true }).click();
            await expect(page.getByRole('alert').first()).toBeVisible();
            await ctx.setOffline(false);
            await page.getByRole('button', { name: 'נסה שוב', exact: true }).first().click();
            await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 20000 });
            await expect(page.getByTestId('board-item-row').first()).toBeVisible();
            await Membership.updateMany({ userId: fixture.users.ordinary.id }, { $set: { isActive: false } });
            await page.getByRole('button', { name: 'רענון', exact: true }).click();
            await expect(page.getByTestId('board-item-row')).toHaveCount(0);
            await expect(page.getByRole('alert').first()).toBeVisible();
            await screenshot(page, 'permission-revoked');
        } catch (error) { await screenshot(page, 'disconnect-revocation-failure'); throw error; }
        finally { await ctx.setOffline(false); await ctx.close(); expectedFailure = ''; }
    });

    await run('G07 G08: destination change invalidates open review and removes old-room pending visibility', async () => {
        const { context: ctx, page } = await context();
        try {
            await navigate(page, 'intake_requests'); await page.getByLabel('חיפוש בקשות IT-Zi').fill('בדיקת דפדפן 2');
            await (await findRow(page, receipts[2].intakeRequestId)).getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
            await expect(page.getByTestId('intake-review-dialog')).toBeVisible();
            const current = assertOk(await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
            assertOk(await configure(runtime, fixture, current.version, 1));
            await expect.poll(async () => {
                const approve = page.getByTestId('intake-approve');
                return (await approve.count()) === 0 || await approve.isDisabled();
            }, { timeout: 20000 }).toBe(true);
            await page.keyboard.press('Escape');
            await expect(page.getByTestId('board-item-row')).toHaveCount(0);
            const old = await request(runtime, `/api/itzi/rooms/${id(fixture.rooms[0])}/availability`, { token: fixture.users.manager.token });
            expect(old.data.enabled).toBe(false); expect(old.data.pendingCount).toBe(0);
            await screenshot(page, 'old-room-route-invalidated');
            const destination = await context('destinationManager', 'dark', 1);
            try { await navigate(destination.page, 'intake_requests'); await expect(destination.page.getByTestId('board-item-row').first()).toBeVisible(); }
            finally { await destination.context.close(); }
        } catch (error) { await screenshot(page, 'routing-invalidation-failure'); throw error; }
        finally { await ctx.close(); }
    });
    await run('failed destination save: actual transaction failure shows error without false success; UI retry persists', async () => {
        const before = assertOk(await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
        const target = before.roomId === id(fixture.rooms[0]) ? 1 : 0;
        const provisioner = require('../../tamar-server/src/modules/itzi/managedFields.js');
        const original = provisioner.ensureManagedFields;
        const { context: ctx, page } = await context('super', 'light', 0, { freshLogin: true });
        try {
            await navigate(page, 'super_admin'); await page.getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
            await page.getByRole('button').filter({ hasText: fixture.environment.name }).first().click();
            const panel = page.getByTestId('itzi-environment-settings'); await expect(panel).toBeVisible();
            await panel.getByLabel('חדר קליטה IT-Zi').selectOption(id(fixture.rooms[target]));
            provisioner.ensureManagedFields = async (...args) => { await original(...args); throw Error('Synthetic failed destination transaction'); };
            expectedFailure = 'injected destination transaction rollback';
            const failed = page.waitForResponse(response => response.url().endsWith(configPath(fixture)) && response.request().method() === 'PUT');
            await panel.getByRole('button', { name: 'שמירת יעד קליטה', exact: true }).click(); expect((await failed).status()).toBe(500);
            await expect(panel.getByRole('alert')).toBeVisible();
            await expect(panel.getByText('הגדרת הקליטה נשמרה והבקשות הממתינות עודכנו.', { exact: true })).toHaveCount(0);
            const unchanged = assertOk(await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
            expect(unchanged.version).toBe(before.version); expect(unchanged.roomId).toBe(before.roomId);
            await screenshot(page, 'destination-save-failure');
            provisioner.ensureManagedFields = original; expectedFailure = '';
            await panel.getByRole('button', { name: 'שמירת יעד קליטה', exact: true }).click();
            await expect(panel.getByText('הגדרת הקליטה נשמרה והבקשות הממתינות עודכנו.', { exact: true })).toBeVisible();
            const saved = assertOk(await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
            expect(saved.roomId).toBe(id(fixture.rooms[target])); expect(saved.version).toBe(before.version + 1);
            await screenshot(page, 'destination-save-retry');
        } catch (error) { await screenshot(page, 'destination-save-test-failure'); throw error; }
        finally { provisioner.ensureManagedFields = original; expectedFailure = ''; await ctx.close(); }
    });
    report.complete = true;
    report.pass = report.tests.filter(test => test.status === 'PASS').length;
    report.fail = report.tests.filter(test => test.status === 'FAIL').length;
    fs.writeFileSync(path.join(output, 'browser-report.json'), JSON.stringify(report, null, 2));
    if (report.fail || report.consoleErrors.length || report.networkErrors.length) process.exitCode = 1;
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
    fs.writeFileSync(path.join(output, 'browser-report.json'), JSON.stringify(report, null, 2));
    await browser?.close(); await vite?.close();
    if (io) await new Promise(resolve => io.close(resolve));
    else if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
    await dropAndDisconnectTestDatabase();
});
