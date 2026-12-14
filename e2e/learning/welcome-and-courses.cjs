const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium, expect } = require('@playwright/test');

const output = path.resolve(process.env.TAMAR_LEARNING_OUTPUT || 'artifacts/learning-20261124/browser');
const mode = process.argv[2] === 'LOCAL' ? 'LOCAL' : 'PROD';
const report = { mode, checks: [], courses: [], errors: [], screenshots: [] };
const root = path.resolve(__dirname, '../..');
const wait = { timeout: 30000 };
let runtime, browser, staticServer, lastPage;
const contexts = new Set();

const check = name => { report.checks.push(name); console.log('PASS', name); };
const welcome = page => page.getByTestId('learning-welcome');
const center = page => page.getByTestId('learning-center');
const tour = page => page.getByTestId('learning-tour');
const step = (page, id) => expect(tour(page)).toHaveAttribute('data-step', id, wait);
const keyFor = user => 'tamar:learning:welcome:' + user._id;
const noOffer = page => expect(welcome(page)).toHaveCount(0);
const next = page => tour(page).getByRole('button', { name: 'הבא', exact: true });

async function shot(page, name) {
    const file = name + '.png';
    await page.screenshot({ path: path.join(output, file), animations: 'disabled' });
    report.screenshots.push(file);
}

async function openCenter(page) {
    if (page.viewportSize().width <= 900 && await page.getByRole('button', { name: 'פתיחת תפריט ניווט' }).isVisible()) {
        await page.getByRole('button', { name: 'פתיחת תפריט ניווט' }).click();
    }
    await page.getByRole('button', { name: 'הדרכה', exact: true }).click();
    await expect(center(page).locator('[data-course="intro"]')).toBeVisible(wait);
}

async function launch(page, course) {
    await openCenter(page);
    await center(page).locator('[data-course="' + course + '"]').click();
}

async function geometry(page, allowed) {
    const panel = page.locator('#guide-title');
    await expect(panel).toBeVisible(wait);
    if (allowed.length) await expect.poll(async () =>
        allowed.includes(await page.locator('.guide-highlight').getAttribute('data-guide-target', { timeout: 3000 })),
        wait).toBe(true);
    const result = await page.evaluate(() => {
        const panel = document.querySelector('.guide-overlay .guide-panel').getBoundingClientRect();
        const target = document.querySelector('.guide-highlight')?.getBoundingClientRect();
        return { rtl: getComputedStyle(document.querySelector('.guide-panel')).direction === 'rtl',
            inViewport: panel.left >= -1 && panel.top >= -1 && panel.right <= innerWidth + 1 && panel.bottom <= innerHeight + 1,
            clear: !target || panel.right <= target.left || panel.left >= target.right || panel.bottom <= target.top || panel.top >= target.bottom };
    });
    assert.deepEqual(result, { rtl: true, inViewport: true, clear: true });
    return page.locator('.guide-highlight').count().then(count => count ? page.locator('.guide-highlight').getAttribute('data-guide-target') : null);
}

async function serveBuild() {
    const build = path.join(runtime.temporary, 'browser-dist');
    fs.cpSync(path.join(root, 'tamar-front/dist'), build, { recursive: true });
    report.build = JSON.parse(fs.readFileSync(path.join(build, 'tamar-build.json'), 'utf8'));
    staticServer = http.createServer((req, res) => {
        const pathname = new URL(req.url, 'http://fixture').pathname.replace(/^\/tamar\//, '/').slice(1);
        const file = pathname || 'index.html';
        if (!/^(?:index\.html|assets\/[\w.-]+)$/.test(file)) { res.writeHead(404).end(); return; }
        const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }[path.extname(file)];
        try { res.setHeader('Content-Type', type || 'application/octet-stream'); res.end(fs.readFileSync(path.join(build, file))); }
        catch { res.writeHead(404).end(); }
    });
    await new Promise(resolve => staticServer.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + staticServer.address().port;
    runtime.config.clientOrigins.push(origin);
    return origin + '/tamar/';
}

async function main() {
    fs.mkdirSync(output, { recursive: true });
    runtime = await require('./runtime.cjs')(output, { mode });
    require('../../tamar-server/src/infrastructure/database/modelFactory.js').enterTestDatabaseContext();
    const fixture = await require('./fixture.cjs')(runtime);
    const origin = mode === 'PROD' ? await serveBuild() : runtime.origin + '/';
    const { room, other, secondRoom, users } = fixture;
    const roomId = String(room._id);
    const url = (view = 'dashboard', id = roomId, extra = '') => origin + '#/' + view + '?roomId=' + id + extra;
    browser = await chromium.launch({ channel: 'chrome', headless: true });

    async function createPage(role, options = {}) {
        const user = users[role].user;
        const context = await browser.newContext({ viewport: options.viewport || { width: 1440, height: 900 },
            locale: 'he-IL', colorScheme: options.dark ? 'dark' : 'light' });
        contexts.add(context);
        context.on('close', () => contexts.delete(context));
        if (mode === 'PROD') {
            await context.addInitScript(number => {
                const context = { load() {}, executeQueryAsync(done) { queueMicrotask(done); }, get_url: () => location.origin };
                window.SP = { ClientContext: { get_current: () => context }, UserProfiles: { PeopleManager: function () {
                    this.getMyProperties = () => ({ get_userProfileProperties: () => ({ UserName: number, USER_ID: number }) });
                } } };
            }, users[role].personalNumber);
            await context.route('https://tamar-test.invalid/**', async route => {
                const request = route.request();
                const url = new URL(request.url());
                await options.beforeRequest?.(url, request.method());
                const override = await options.responseFor?.(url, request.method());
                if (override) { await route.fulfill({ json: override }); return; }
                const payload = request.postDataBuffer();
                const response = await context.request.fetch(runtime.api + url.pathname + url.search, {
                    method: request.method(), headers: await request.allHeaders(), ...(payload === null ? {} : { data: payload })
                });
                await route.fulfill({ response });
            });
        } else if (options.responseFor) {
            await context.route(url => url.origin === runtime.api && url.pathname === '/api/learning/tour', async route => {
                const request = route.request();
                const override = await options.responseFor(new URL(request.url()), request.method());
                if (!override) return route.continue();
                const response = await route.fetch();
                await route.fulfill({ response, json: override });
            });
        }
        await context.addInitScript(({ storageBlocked, remembered }) => {
            if (storageBlocked) Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked by policy', 'SecurityError'); } });
            else if (remembered) localStorage.setItem(remembered, 'seen');
        }, { storageBlocked: options.noStorage, remembered: options.remembered ? keyFor(user) : null });
        const page = await context.newPage();
        page.setDefaultTimeout(30000);
        page.on('pageerror', error => report.errors.push(error.message));
        const writes = [];
        function collect(request) {
            const pathname = new URL(request.url()).pathname;
            if (pathname.startsWith('/api/') && !['GET','OPTIONS','HEAD'].includes(request.method())) {
                writes.push([request.method(), pathname]);
            }
        }
        page.on('request', collect);
        lastPage = page;
        return { page, context, writes };
    }

    async function localLogin(page, role) {
        await page.getByRole('textbox', { name: 'מספר אישי' }).fill(users[role].personalNumber);
        await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    }
    async function go(page, address, role) {
        await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 90000 });
        if (mode === 'LOCAL') await localLogin(page, role);
        await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible(wait);
    }
    function assertNoWrites(writes) {
        assert.deepEqual(writes.filter(([method, pathname]) => !(method === 'POST' && pathname === '/api/auth/me')
            && !(method === 'PUT' && pathname === '/api/learning/tour/progress')), []);
    }

    let user;
    let checkedGate = false;
    user = await createPage('ROOM_USER', { beforeRequest: async (url, method) => {
        if (!checkedGate && url.pathname === '/api/auth/me' && method === 'POST') {
            checkedGate = true;
            await noOffer(user.page);
        }
    } });
    const page = user.page;
    await go(page, url(), 'ROOM_USER');
    if (mode === 'PROD') assert(checkedGate);
    await expect(welcome(page)).toBeVisible(wait);
    await shot(page, '01-entry-welcome');
    await welcome(page).getByRole('button', { name: 'כן, התחל סיור' }).click();
    await step(page, 'welcome');
    await expect(tour(page).locator('.guide-meta')).toContainText('שלב 1 מתוך 4');
    await expect(tour(page)).toContainText('ניתן ללחוץ גם על רווח');
    const pageBefore = page.url();
    await page.keyboard.down('Space');
    await step(page, 'navigation');
    for (let repeat = 0; repeat < 5; repeat++) await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await step(page, 'navigation');
    await expect(tour(page).locator('.guide-meta')).toContainText('שלב 2 מתוך 4');
    await page.keyboard.press('Space');
    await step(page, 'directory');
    assert.equal(page.url(), pageBefore);
    await page.keyboard.press('Space');
    await step(page, 'finish');
    await page.keyboard.press('Space');
    await expect(tour(page)).toHaveCount(0);
    await noOffer(page);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), keyFor(users.ROOM_USER.user)), 'seen');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible(wait);
    await noOffer(page);
    await launch(page, 'intro');
    await step(page, 'welcome');
    await page.keyboard.press('Escape');
    await expect(tour(page)).toHaveCount(0);
    await page.locator('[data-learning-anchor="dashboard-title"]').click();
    await page.keyboard.press('Space');
    await expect(tour(page)).toHaveCount(0);
    await noOffer(page);
    check('First authorized entry, Yes, finish, repeat-key suppression, manual replay, Escape and reload');

    if (mode === 'LOCAL') {
        await page.getByRole('button', { name: 'איפוס התחברות מקומית' }).click();
        await localLogin(page, 'ROOM_USER');
        await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible(wait);
        await page.goto(url(), { waitUntil: 'domcontentloaded' });
        await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible(wait);
        await noOffer(page);
        await page.getByRole('button', { name: 'איפוס התחברות מקומית' }).click();
        await localLogin(page, 'MIXED');
        await expect(welcome(page)).toBeVisible(wait);
        await welcome(page).getByRole('button', { name: 'לא, תודה' }).click();
        await expect(tour(page)).toHaveCount(0);
        await page.goto(url(), { waitUntil: 'domcontentloaded' });
        await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible(wait);
        await noOffer(page);
        await page.evaluate(key => localStorage.removeItem(key), keyFor(users.MIXED.user));
        await page.reload();
        await expect(welcome(page)).toBeVisible(wait);
        await welcome(page).getByRole('button', { name: 'לא, תודה' }).click();
        for (const id of [other._id, secondRoom._id]) {
            const loaded = page.waitForResponse(response => {
                const address = new URL(response.url());
                return address.pathname === '/api/dashboard' && address.searchParams.get('roomId') === String(id) && response.ok();
            });
            await page.evaluate(hash => { location.hash = hash; }, new URL(url('dashboard', String(id))).hash);
            await loaded;
            await expect(page.locator('[data-learning-anchor="dashboard-title"]')).toBeVisible(wait);
            await expect(page.locator('[data-learning-anchor="nav-dashboard"]')).toHaveAttribute('data-active', 'true', wait);
            await noOffer(page);
            await openCenter(page);
            await expect(center(page).locator('[data-course="settings"]')).toHaveCount(0);
            await center(page).getByRole('button', { name: 'חזרה לעבודה' }).click();
        }
        check('LOCAL logout/login, second user, No, key deletion, room and environment switching with lower permissions');
    }
    assertNoWrites(user.writes);
    await user.context.unrouteAll({ behavior: 'ignoreErrors' });
    await user.context.close();

    const blocked = await createPage('ROOM_USER', { noStorage: true });
    await go(blocked.page, url(), 'ROOM_USER');
    await expect(welcome(blocked.page)).toBeVisible(wait);
    await welcome(blocked.page).getByRole('button', { name: 'לא, תודה' }).click();
    await noOffer(blocked.page);
    await launch(blocked.page, 'intro');
    await step(blocked.page, 'welcome');
    await blocked.page.keyboard.press('Escape');
    await noOffer(blocked.page);
    await blocked.page.reload();
    if (mode === 'LOCAL') await localLogin(blocked.page, 'ROOM_USER');
    await expect(welcome(blocked.page)).toBeVisible(wait);
    check('Blocked storage supports dismissal and replay in the page; fresh document can offer again');
    assertNoWrites(blocked.writes);
    await blocked.context.unrouteAll({ behavior: 'ignoreErrors' });
    await blocked.context.close();

    const tv = await createPage('ROOM_USER');
    await go(tv.page, url('dashboard', roomId, '&display=live'), 'ROOM_USER');
    await expect(tv.page.frameLocator('iframe.tamar-live-board-frame').locator('[data-learning-anchor="live-focus"]')).toBeVisible(wait);
    await noOffer(tv.page);
    assert.equal(await tv.page.evaluate(key => localStorage.getItem(key), keyFor(users.ROOM_USER.user)), null);
    check('Direct TV link suppresses the first-use invitation without acknowledging it');
    await tv.context.unrouteAll({ behavior: 'ignoreErrors' });
    await tv.context.close();

    const practice = await createPage('ROOM_USER', { dark: true, viewport: { width: 390, height: 844 } });
    await go(practice.page, url(), 'ROOM_USER');
    await expect(welcome(practice.page)).toBeVisible(wait);
    await shot(practice.page, '02-mobile-dark-welcome');
    await welcome(practice.page).getByRole('button', { name: 'לא, תודה' }).click();
    await launch(practice.page, 'creation');
    await step(practice.page, 'new');
    while (await tour(practice.page).getAttribute('data-step') !== 'description') {
        const previous = await tour(practice.page).getAttribute('data-step');
        await next(practice.page).click();
        await expect(tour(practice.page)).not.toHaveAttribute('data-step', previous, wait);
    }
    const input = tour(practice.page).getByRole('textbox', { name: /תרגול כתיבת תיאור/ });
    await input.pressSequentially('A B');
    await expect(input).toHaveValue('A B');
    await step(practice.page, 'description');
    await geometry(practice.page, ['form-description']);
    await shot(practice.page, '03-mobile-dark-practice');
    await practice.page.locator('.guide-overlay .guide-panel').focus();
    await practice.page.keyboard.press('Space');
    await step(practice.page, 'room');
    assertNoWrites(practice.writes);
    await practice.page.evaluate(hash => { location.hash = hash; }, new URL(url('history')).hash);
    await expect(tour(practice.page)).toHaveCount(0);
    await expect(practice.page.locator('[data-learning-anchor="list-heading"]')).toHaveText(/היסטוריית פניות/, wait);
    check('Space types into the exercise, advances outside it, and browser HashRouter navigation closes the tour');
    await practice.context.unrouteAll({ behavior: 'ignoreErrors' });
    await practice.context.close();

    if (mode === 'PROD' || process.argv.includes('--manager-courses')) {
        let testMissingAnchor = false;
        const manager = await createPage('SUPER_ADMIN', { remembered: true, responseFor: async (url, method) => {
            if (!testMissingAnchor || method !== 'GET' || url.pathname !== '/api/learning/tour' || url.searchParams.get('course') !== 'intro') return null;
            const data = await api('intro');
            data.steps[0].anchor = 'delayed-test-anchor';
            return { success: true, data };
        } });
        await go(manager.page, url(), 'SUPER_ADMIN');
        await openCenter(manager.page);
        await expect(center(manager.page).getByRole('button', { name: 'חזרה לעבודה' })).toBeInViewport();
        await shot(manager.page, '04-training-center');
        const api = async (course, id = roomId) => {
            const query = new URLSearchParams({ roomId: id, ...(course ? { course } : {}) });
            const response = await fetch(runtime.api + '/api/learning/tour?' + query, {
                headers: { 'X-Tamar-Personal-Number': users.SUPER_ADMIN.personalNumber }
            });
            assert.equal(response.status, 200);
            return (await response.json()).data;
        };
        const catalog = (await api()).courses;
        assert.deepEqual(await center(manager.page).locator('[data-course]').evaluateAll(nodes => nodes.map(node => node.dataset.course)),
            catalog.map(course => course.id));
        await center(manager.page).getByRole('button', { name: 'חזרה לעבודה' }).click();
        for (const course of catalog.filter(course => course.id !== 'full')) {
            const data = await api(course.id);
            await launch(manager.page, course.id);
            const walk = { id: course.id, title: course.title, steps: [] };
            report.courses.push(walk);
            for (const [index, item] of data.steps.entries()) {
                await step(manager.page, item.id);
                await expect(tour(manager.page).locator('.guide-meta')).toContainText('שלב ' + (index + 1) + ' מתוך ' + course.stepCount);
                if (['receive-transfer', 'reject-transfer', 'dashboard-filter', 'dashboard-export', 'intake-review', 'sla-field'].includes(item.id)) {
                    await expect(manager.page.locator('.guide-highlight')).toHaveAttribute('data-guide-target', item.anchor, wait);
                }
                if (['receive-transfer', 'reject-transfer'].includes(item.id)) {
                    await expect(manager.page.locator('[data-learning-anchor="' + item.anchor + '"]')).toBeDisabled();
                }
                const chosen = await geometry(manager.page, [item.anchor, item.mobileAnchor, item.fallbackAnchor, item.emptyAnchor].filter(Boolean));
                walk.steps.push({ step: item.id, target: chosen, primary: chosen === item.anchor });
                if (['settings','admin-control','receive-transfer','intake-review','live-attention','sla-field'].includes(item.id)) await shot(manager.page, item.id);
                await (item.id === 'finish' ? tour(manager.page).getByRole('button', { name: 'סיום הדרכה', exact: true }) : next(manager.page)).click();
            }
            await expect(tour(manager.page)).toHaveCount(0);
            assert.equal((await api(course.id)).progress.finished, true);
            check(mode + ' course finished with per-step anchor and geometry checks: ' + course.id);
        }

        testMissingAnchor = true;
        await launch(manager.page, 'intro');
        await step(manager.page, 'welcome');
        await expect(tour(manager.page)).toContainText('ממתינים לטעינת הרכיב');
        await manager.page.evaluate(() => {
            document.querySelector('[data-learning-anchor="dashboard-title"]').dataset.learningAnchor = 'delayed-test-anchor';
        });
        await expect(manager.page.locator('.guide-highlight')).toHaveAttribute('data-guide-target', 'delayed-test-anchor');
        await manager.page.keyboard.press('Escape');
        await manager.page.reload();
        await launch(manager.page, 'intro');
        await expect(tour(manager.page)).toContainText('הרכיב אינו זמין במסך הזה', wait);
        await next(manager.page).click();
        await step(manager.page, 'navigation');
        await manager.page.keyboard.press('Escape');
        check('Late target highlights automatically; missing target gives feedback and can be skipped');
        assertNoWrites(manager.writes);
        await manager.context.unrouteAll({ behavior: 'ignoreErrors' });
        await manager.context.close();
    }
    assert.deepEqual(report.errors, []);
    report.passed = true;
}

main().catch(async error => {
    report.failure = error.stack;
    console.error(error.stack);
    process.exitCode = 1;
    if (lastPage && !lastPage.isClosed()) await shot(lastPage, 'failure').catch(() => {});
}).finally(async () => {
    for (const context of contexts) await context.unrouteAll({ behavior: 'ignoreErrors' });
    await browser?.close();
    if (staticServer) await new Promise(resolve => { staticServer.close(resolve); staticServer.closeAllConnections(); });
    await runtime?.close();
    fs.writeFileSync(path.join(output, 'browser.json'), JSON.stringify(report, null, 2));
});
