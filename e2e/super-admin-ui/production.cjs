const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync, mkdirSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { chromium, expect } = require('@playwright/test');

const output = process.env.TAMAR_UI_EVIDENCE || 'artifacts/super-admin-ui-production/screenshots';
const alignmentBaseline = Boolean(process.env.TAMAR_ALIGNMENT_BASELINE);
const longNames = Boolean(process.env.TAMAR_ALIGNMENT_LONG_NAMES);
const legacyPath = 'תמר / ראשית / כללי / חדר ראשי';
const id = number => String(number).padStart(24, '0');
const system = { id: id(1), name: 'מערכת תמר' };
const environment = { id: id(2), systemId: system.id, name: longNames ? 'סביבת תמיכה ותפעול למערכות הארגון' : 'תמר' };
const sub = { id: id(3), systemId: system.id, environmentId: environment.id, name: longNames ? 'תתסביבהלבדיקתשבירתשםעבריוקים'.repeat(2) : 'ראשית' };
const room = { id: id(4), systemId: system.id, environmentId: environment.id, subEnvironmentId: sub.id, name: longNames ? 'Service Desk / חדר תמיכה ארגוני' : 'חדר ראשי' };
const general = { ...sub, id: id(5), name: 'כללי' };
const managedRoom = { ...room, id: id(6), subEnvironmentId: general.id, name: 'חדר נוסף / Service Desk' };
const organization = { systems: [system], environments: [environment], subEnvironments: [sub, general], rooms: [room, managedRoom] };
const scope = { systemId: system.id, environmentId: environment.id, subEnvironmentId: sub.id, roomId: room.id };
const memberships = [
    { ...scope, id: id(10), role: 'ROOM_MANAGER', scopeType: 'ROOM', scopeId: room.id, scopeLabel: legacyPath },
    { systemId: system.id, environmentId: environment.id, id: id(11), role: 'ENVIRONMENT_ADMIN', scopeType: 'ENVIRONMENT', scopeId: environment.id, scopeLabel: 'מערכת תמר / תמר' },
    { systemId: system.id, environmentId: environment.id, subEnvironmentId: sub.id, id: id(12), role: 'SYSTEM_ADMIN', scopeType: 'SUB_ENVIRONMENT', scopeId: sub.id, scopeLabel: 'מערכת תמר / תמר / ראשית' },
    { ...scope, id: id(13), roomId: managedRoom.id, subEnvironmentId: general.id, role: 'ROOM_MANAGER', scopeType: 'ROOM', scopeId: managedRoom.id, scopeLabel: 'Legacy label' }
];
const permissions = { canCreateUsers: true, canManageMemberships: true, canEditUserProfile: true };
const user = { id: id(50), displayName: 'משתמש בדיקת הרשאות', personalNumberMasked: '***0050', primaryScope: memberships[0],
    primaryRole: memberships[0].role, memberships, version: 1, isActive: true, permissions };
const options = { ...organization, permissions, roles: [
    { key: 'ROOM_MANAGER', label: 'מנהל חדר', scopeType: 'ROOM' },
    { key: 'ENVIRONMENT_ADMIN', label: 'מנהל סביבה', scopeType: 'ENVIRONMENT' },
    { key: 'SYSTEM_ADMIN', label: 'מנהל תת־סביבה', scopeType: 'SUB_ENVIRONMENT' }
] };

async function serve(directory) {
    const manifest = JSON.parse(readFileSync(join(directory, 'tamar-build.json'), 'utf8'));
    const paths = new Set(manifest.assets.map(asset => '/' + asset.path).concat('/index.html', '/tamar-build.json'));
    const entry = manifest.assets.find(asset => /^assets\/index-.*\.js$/u.test(asset.path));
    assert.equal(createHash('sha256').update(readFileSync(join(directory, entry.path))).digest('hex'), entry.sha256);
    const server = createServer((request, response) => {
        const path = request.url.split('?')[0].replace(/^\/$/u, '/index.html');
        if (!paths.has(path)) return response.writeHead(404).end();
        const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.woff2') ? 'font/woff2' : path.endsWith('.json') ? 'application/json' : 'text/html';
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(readFileSync(join(directory, path)));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { server, origin: 'http://127.0.0.1:' + server.address().port, manifest: manifest.sourceHash, entry: '/' + entry.path };
}

async function fixture(browser, origin, size) {
    const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, locale: 'he-IL', serviceWorkers: 'block' });
    const evidence = { reads: [], writes: [], errors: [] };
    await context.addInitScript(() => {
        localStorage.setItem('tamar-theme-preference', 'light');
        const ctx = { load() {}, executeQueryAsync(done) { done(); } };
        window.SP = {
            ClientContext: { get_current: () => ctx },
            UserProfiles: { PeopleManager: class {
                getMyProperties() { return { get_userProfileProperties: () => ({ UserName: '9900005', PreferredName: 'מנהל בדיקה' }) }; }
            } }
        };
    });
    await context.routeWebSocket('**/socket.io/**', socket => {
        socket.send('0' + JSON.stringify({ sid: 'isolated-engine', upgrades: [], pingInterval: 60000, pingTimeout: 60000, maxPayload: 1000000 }));
        socket.onMessage(value => { if (String(value).startsWith('40')) socket.send('40{"sid":"isolated-socket"}'); });
    });
    await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url()), method = request.method();
        if (url.pathname.startsWith('/socket.io/')) return route.fulfill({ status: 200, body: '1:1' });
        if (!url.pathname.startsWith('/api/')) {
            return url.origin === origin && method === 'GET' ? route.continue() : route.abort('blockedbyclient');
        }
        let data;
        switch (url.pathname) {
            case '/api/health/ready': data = { status: 'ready' }; break;
            case '/api/auth/me':
                data = { status: 'AUTHORIZED', user: { id: id(90), displayName: 'מנהל בדיקה', personalNumber: '9900005' },
                    memberships: [{ id: id(91), systemId: system.id, role: 'SUPER_ADMIN', scopeType: 'SYSTEM', scopeId: system.id }],
                    effectiveAccess: { systemIds: [system.id], environmentIds: [environment.id], subEnvironmentIds: [sub.id, general.id], roomIds: [room.id, managedRoom.id], global: true },
                    capabilities: { manageUsers: true, manageRoom: true, reviewAccessRequests: true } };
                break;
            case '/api/access-request-options':
                data = { ...organization, rooms: organization.rooms.filter(item => !url.searchParams.has('subEnvironmentId') || item.subEnvironmentId === url.searchParams.get('subEnvironmentId')) };
                break;
            case '/api/control-center':
                data = { organization, scopeLabel: 'כל המערכת', overview: { kpis: [], trend: [], attention: [] }, users: { kpis: [] }, auditEvents: [] };
                break;
            case '/api/users/options': data = options; break;
            case '/api/users': data = { items: [user], pagination: { page: 1, totalPages: 1, totalItems: 1 } }; break;
            case `/api/users/${user.id}`:
                evidence.reads.push(structuredClone(memberships));
                data = user;
                break;
            default:
                if (/^\/api\/rooms\/[^/]+\/boards\/EXTERNAL_RECEIVED\/items$/u.test(url.pathname)) { data = { items: [], total: 0, counts: {} }; break; }
                if (/^\/api\/itzi\/rooms\/[^/]+\/availability$/u.test(url.pathname)) { data = { available: false }; break; }
                evidence.errors.push(`Unexpected API request ${method} ${url.pathname}`);
                return route.fulfill({ status: 404, json: { success: false } });
        }
        if (method !== 'GET' && url.pathname !== '/api/auth/me') evidence.writes.push(url.pathname);
        return route.fulfill({ json: { success: true, data } });
    });
    const page = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    return { context, page, evidence };
}

async function openUser(page, origin, route, local) {
    await page.goto(origin + (route === 'center' ? '/#/super-admin/overview' : '/#/user_management?roomId=' + room.id));
    if (local) {
        const input = page.locator('input[name="local-development-personal-number"]');
        await input.fill('9900005');
        await input.locator('xpath=ancestor::form').locator('button[type="submit"]').click();
    }
    await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible();
    if (route === 'center') {
        await page.getByRole('button', { name: 'משתמשים והרשאות', exact: true }).click();
        await expect(page).toHaveURL(/#\/super-admin\/users/u);
        await page.getByText(user.displayName, { exact: true }).click();
    } else {
        await expect(page).toHaveURL(/#\/user_management/u);
        await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
    }
    await expect(page.getByText('שיוכים קיימים', { exact: true })).toBeVisible();
}

async function inspectCards(page, state, screenshot) {
    const section = page.getByText('שיוכים קיימים', { exact: true }).locator('xpath=../..');
    const cards = section.locator('article');
    await expect(cards).toHaveCount(4);
    if (state === 'legacy') await expect(cards.first()).toContainText(legacyPath);
    else {
        await expect(section.getByText(legacyPath, { exact: true })).toHaveCount(0);
        await expect(section.getByText('תחום הרשאה', { exact: true })).toHaveCount(0);
        const levels = [
            ['מנהל חדר', ['סביבה', 'תת־סביבה', 'חדר'], [environment.name, sub.name, room.name]],
            ['מנהל סביבה', ['סביבה'], [environment.name]],
            ['מנהל תת־סביבה', ['סביבה', 'תת־סביבה'], [environment.name, sub.name]],
            ['מנהל חדר', ['סביבה', 'תת־סביבה', 'חדר'], [environment.name, general.name, managedRoom.name]]
        ];
        for (const [i, [role, labels, values]] of levels.entries()) {
            const card = cards.nth(i), hierarchy = card.locator('.permission-hierarchy');
            await expect(card).toContainText(role);
            await expect(card.getByRole('button', { name: 'הסר שיוך', exact: true })).toBeEnabled();
            await expect(hierarchy.locator('.permission-hierarchy-badge')).toHaveText(labels);
            await expect(hierarchy.locator('bdi')).toHaveText(values);
            for (const label of labels) await expect(card.getByText(label, { exact: true })).toHaveCount(1);
            expect(await hierarchy.evaluate(node => {
                const bounds = node.getBoundingClientRect();
                const pairs = [...node.children].map(item => {
                    const badge = item.firstElementChild, value = item.lastElementChild.getBoundingClientRect(), label = badge.getBoundingClientRect();
                    return { label, value, fill: getComputedStyle(badge).backgroundColor, inner: item.clientWidth, scroll: item.scrollWidth };
                });
                const firstRow = pairs[0].label.top;
                return pairs.every((entry, index) => entry.fill !== 'rgba(0, 0, 0, 0)' && entry.label.top === firstRow
                    && entry.label.bottom <= entry.value.top + 1 && entry.value.left >= bounds.left - 1 &&
                    entry.value.right <= bounds.right + 1 && entry.scroll <= entry.inner + 1 &&
                    (index === 0 || entry.label.right < pairs[index - 1].label.right));
            })).toBe(true);
            const coordinates = await hierarchy.evaluate(node => {
                const textRight = element => {
                    const range = document.createRange();
                    range.selectNodeContents(element);
                    const rects = [...range.getClientRects()].filter(rect => rect.width > 0);
                    const firstTop = Math.min(...rects.map(rect => rect.top));
                    return Math.max(...rects.filter(rect => rect.top <= firstTop + 2).map(rect => rect.right));
                };
                return [...node.children].map(column => {
                    const [badge, value] = column.children;
                    const badgeBox = badge.getBoundingClientRect();
                    const valueBox = value.getBoundingClientRect();
                    return {
                        width: column.getBoundingClientRect().width,
                        columnRight: column.getBoundingClientRect().right,
                        badgeRight: badgeBox.right,
                        valueRight: valueBox.right,
                        textOffset: textRight(value) - textRight(badge),
                        gap: valueBox.top - badgeBox.bottom
                    };
                });
            });
            for (const pair of coordinates) {
                expect(pair.badgeRight).toBeCloseTo(pair.columnRight, 1);
                expect(pair.valueRight).toBeCloseTo(pair.columnRight, 1);
                expect(pair.gap).toBeCloseTo(2, 1);
                expect(pair.width).toBeCloseTo(coordinates[0].width, 1);
                if (state === 'unaligned') expect(pair.textOffset).toBeCloseTo(6, 1);
                else expect(pair.textOffset).toBeCloseTo(0, 1);
            }
        }
    }
    if (screenshot) {
        await section.evaluate(node => node.scrollIntoView({ block: 'center' }));
        await page.screenshot({ path: join(output, screenshot + '.png'), animations: 'disabled' });
    }
    return cards.evaluateAll(items => items.map(item => item.getBoundingClientRect().width));
}

async function run() {
    mkdirSync(output, { recursive: true });
    const old = await serve(process.env.TAMAR_STALE_DIST);
    const fresh = await serve('tamar-front/dist');
    const browser = await chromium.launch({ channel: 'chrome' });
    const baselineWidths = new Map();
    try {
        for (const [kind, build] of [['before', old], ['after', fresh]]) {
            const cases = kind === 'before' ? [['center', [1366, 768]], ['standalone', [1366, 768]]]
                : [['center', [1366, 768]], ['standalone', [1366, 768]], ['center', [390, 844]], ['standalone', [390, 844]]];
            for (const [route, size] of cases) {
                const { page, context, evidence } = await fixture(browser, build.origin, size);
                try {
                    const asset = page.waitForResponse(response => new URL(response.url()).pathname === build.entry);
                    await openUser(page, build.origin, route);
                    expect((await asset).status()).toBe(200);
                    await expect(page.locator('meta[name="tamar-build-id"]')).toHaveAttribute('content', build.manifest);
                    const state = kind === 'after' ? 'aligned' : alignmentBaseline ? 'unaligned' : 'legacy';
                    const widths = await inspectCards(page, state, `${kind}-${route}-${size[0]}`);
                    const key = `${route}-${size[0]}`;
                    if (state === 'unaligned') baselineWidths.set(key, widths);
                    else if (baselineWidths.has(key)) expect(widths).toEqual(baselineWidths.get(key));
                    if (kind === 'after') {
                        await page.reload();
                        if (route === 'center') await page.getByText(user.displayName, { exact: true }).click();
                        else await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
                        await inspectCards(page, 'aligned');
                        expect(evidence.reads).toEqual([memberships, memberships]);
                    }
                    expect(evidence.writes).toEqual([]);
                    expect(evidence.errors).toEqual([]);
                    console.log(`PASS ${kind} ${route} ${size.join('x')}, build ${build.manifest}, bundle ${build.entry}`);
                } finally { await context.close(); }
            }
        }
        if (process.env.TAMAR_DEV_ORIGIN) {
            const dev = process.env.TAMAR_DEV_ORIGIN;
            const { page, context, evidence } = await fixture(browser, dev, [1366, 768]);
            try {
                const component = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/UserManagementPage/UserManagementPage.jsx'));
                await openUser(page, dev, 'center', true);
                expect(await (await component).text()).toContain('permission-hierarchy-badge');
                await inspectCards(page, 'aligned', 'after-running-dev-1366');
                expect(evidence.writes).toEqual([]);
                expect(evidence.errors).toEqual([]);
                console.log('PASS running Vite app rendered the updated source through Control Center');
            } finally { await context.close(); }
        }
    } finally {
        await browser.close();
        old.server.close();
        fresh.server.close();
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
