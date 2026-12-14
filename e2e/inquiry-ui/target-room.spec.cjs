const { pickTime } = require('../time-picker.cjs');
const path = require('node:path');
const { readFile, writeFile } = require('node:fs/promises');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const H = require('../responsive-viewport/mock-harness.cjs');
const { configure } = require('./fixtures.cjs');
const { dismissTamarWelcome, selectTransferDestination } = require('./transfer-destination.cjs');

const { ids } = H;
const source = { ...H.room, name: 'Source room' };
const sameSub = { ...source, id: 'b'.repeat(24), name: 'Same sub-environment room' };
const otherSub = { id: 'c'.repeat(24), environmentId: ids.environment, name: 'Other sub-environment' };
const crossSub = { ...source, id: 'd'.repeat(24), subEnvironmentId: otherSub.id, name: 'Cross-sub-environment room' };
const otherEnv = { id: 'e'.repeat(24), systemId: ids.system, name: 'Other environment' };
const remoteSub = { id: 'f'.repeat(24), environmentId: otherEnv.id, name: 'Remote sub-environment' };
const remote = { ...source, id: '9'.repeat(24), environmentId: otherEnv.id, subEnvironmentId: remoteSub.id, name: 'חדר היעד לטיפול בתקלות תשתית ושירותים משותפים' };
const denied = { ...remote, id: '8'.repeat(24), name: 'Inactive room' };
const roomOptions = [source, sameSub, crossSub, remote, denied];
const componentRoot = process.env.TAMAR_TARGET_ROOM_FRONTEND || path.join(H.candidate, 'tamar-front');
const mode = process.env.TAMAR_DESTINATION_MODE || 'PROD';
const built = process.env.TAMAR_DESTINATION_BUILD;
const productionApi = 'https://tamar-destination-fixture.invalid';
let vite, staticServer, origin;

test.beforeAll(async () => {
    if (built) {
        staticServer = http.createServer(async (request, response) => {
            const { pathname } = new URL(request.url, 'http://127.0.0.1');
            if (pathname !== '/' && !/^\/assets\/[\w.-]+$/.test(pathname)) {
                response.writeHead(404).end();
                return;
            }
            const name = pathname === '/' ? 'index.html' : pathname.slice(1);
            const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
            try {
                const body = await readFile(path.join(built, name));
                response.writeHead(200, { 'Content-Type': mime[path.extname(name)] ?? 'application/octet-stream' }).end(body);
            } catch {
                response.writeHead(404).end();
            }
        });
        await new Promise(resolve => staticServer.listen(0, '127.0.0.1', resolve));
        origin = 'http://127.0.0.1:' + staticServer.address().port;
        return;
    }
    const moduleUrl = relative => pathToFileURL(path.join(componentRoot, 'node_modules', relative));
    const { createServer } = await import(moduleUrl('vite/dist/node/index.js'));
    const { default: react } = await import(moduleUrl('@vitejs/plugin-react/dist/index.js'));
    vite = await createServer({
        root: componentRoot, configFile: false, envFile: false, plugins: [react()],
        cacheDir: path.join(process.env.TAMAR_RESPONSIVE_OUTPUT, 'vite-cache'),
        define: {
            'import.meta.env.VITE_TAMAR_LOGIN_MODE': JSON.stringify(mode),
            'import.meta.env.VITE_API_BASE_URL': 'window.location.origin'
        },
        server: { host: '127.0.0.1', port: 0, watch: null, hmr: false }
    });
    await vite.listen();
    origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
});

test.afterAll(async () => {
    await vite?.close();
    if (staticServer) await new Promise(resolve => staticServer.close(resolve));
});

async function openRoom(page, room) {
    const card = id => page.locator('[data-testid="organization-entity-card"][data-entity-id="' + id + '"]');
    const roomAction = card(room.id).getByTestId('organization-entity-open');
    const subAction = card(room.subEnvironmentId).getByTestId('organization-entity-open');
    await expect(roomAction.or(subAction).first()).toBeVisible();
    if (await subAction.isVisible()) await subAction.click();
    await roomAction.click();
    await expect.poll(async () => new URLSearchParams((await navigation(page)).hash.split('?')[1]).get('roomId')).toBe(room.id);
}

async function fixture(page, { reject = false, existing = false, role = 'ENVIRONMENT_ADMIN', theme = 'light', duplicateRoomName = false } = {}) {
    const { state, handleRoute } = await H.setup(null, {
        prepareOnly: true, role,
        configure(state) {
            configure(state, existing);
            for (const item of state.qaTickets) {
                Object.assign(item.fieldValues, { sharedKey: 'source-only answer', originalOnly: 'preserve this' });
            }
            state.settingsByRoom = Object.fromEntries(roomOptions.map(room => [room.id, structuredClone(state.settings)]));
            const settingsFor = room => state.settingsByRoom[room.id];
            settingsFor(source).fields = [
                { id: 'sharedKey', name: 'הערת מקור', type: 'text', width: 'חצי רוחב' }
            ];
            settingsFor(sameSub).fields = [
                { id: 'sharedKey', name: 'סיווג יעד', type: 'select', options: ['נמוך', 'גבוה'], defaultValue: 'נמוך' },
                { id: 'detailLevel', name: 'פירוט סיווג', type: 'select', parentId: 'sharedKey', options: ['דרוש פירוט'],
                    dependencyMap: { גבוה: ['דרוש פירוט'], נמוך: [] }, required: true },
                { id: 'hiddenData', name: 'שדה מוסתר', type: 'text', visible: false, defaultValue: 'secret' }
            ];
            settingsFor(crossSub).fields = [
                { id: 'sharedKey', name: 'שעת הגעה', type: 'time', defaultValue: '09:30', required: true }
            ];
            settingsFor(remote).fields = [
                { id: 'remoteCode', name: 'קוד יעד', type: 'text', minLength: 4, required: true, width: 'רוחב מלא' },
                { id: 'remoteFlags', name: 'סימון יעד', type: 'checkboxes', options: ['רשת', 'טלפוניה'], defaultValue: ['רשת'] },
                { id: 'remoteDate', name: 'תאריך יעד', type: 'date', minDate: '2026-01-01', defaultValue: '2026-11-20' },
                { id: 'omitted', name: 'מחוץ לטופס', type: 'text', showInNewInquiry: false }
            ];
            settingsFor(remote).general.defaultPriority = 'גבוהה-1';
            settingsFor(remote).general.incidentDescriptionTemplates = [
                { id: 'remote-template', title: 'תבנית יעד', content: 'תיאור מתאים לחדר היעד' }
            ];
            state.options.rooms = roomOptions.map(room => duplicateRoomName && room.id === sameSub.id ? { ...room, name: source.name } : room);
            state.options.environments.push(otherEnv);
            state.options.subEnvironments.push(otherSub, remoteSub);
            const activeRooms = state.options.rooms.filter(room => room.id !== denied.id);
            state.auth.effectiveAccess = {
                systemIds: [ids.system],
                environmentIds: role === 'ROOM_USER' ? [ids.environment] : [ids.environment, otherEnv.id],
                subEnvironmentIds: role === 'ROOM_USER' ? [ids.sub] : [ids.sub, otherSub.id, remoteSub.id],
                roomIds: role === 'ROOM_USER' ? [source.id] : activeRooms.map(room => room.id)
            };
            state.overrides.unshift(async ({ url, method, reply, request }) => {
                if (url.pathname === '/api/tickets/creation-targets') {
                    await reply({ environments: state.options.environments, subEnvironments: state.options.subEnvironments, rooms: activeRooms });
                    return true;
                }
                if (url.pathname === '/api/access-request-options') {
                    const query = url.searchParams;
                    await reply({
                        systems: state.options.systems,
                        environments: state.options.environments.filter(env => state.auth.effectiveAccess.environmentIds.includes(env.id)
                            && (!query.has('systemId') || env.systemId === query.get('systemId'))),
                        subEnvironments: state.options.subEnvironments.filter(sub => state.auth.effectiveAccess.subEnvironmentIds.includes(sub.id)
                            && sub.environmentId === query.get('environmentId')),
                        rooms: activeRooms.filter(room => state.auth.effectiveAccess.roomIds.includes(room.id)
                            && room.subEnvironmentId === query.get('subEnvironmentId'))
                    });
                    return true;
                }
                if (url.pathname.startsWith('/api/itzi/rooms/') && url.pathname.endsWith('/availability')) {
                    await reply({ enabled: false, pendingCount: 0 });
                    return true;
                }
                if (url.pathname === '/api/health') {
                    await reply({ status: 'ok' });
                    return true;
                }
                const roomSettings = url.pathname.match(/^\/api\/(?:settings\/rooms\/([a-f0-9]+)|tickets\/creation-targets\/([a-f0-9]+)\/settings)$/);
                if (!existing && roomSettings) {
                    const id = roomSettings[1] || roomSettings[2];
                    await state.waitSettings?.(id);
                    const settings = state.settingsByRoom[id];
                    const allowed = settings && id !== denied.id && (roomSettings[2] || state.auth.effectiveAccess.roomIds.includes(id));
                    await reply(allowed ? { value: { ...settings, roomId: id }, version: 1 } : { code: 'SETTINGS_SCOPE_FORBIDDEN' },
                        allowed ? 200 : 403);
                    return true;
                }
                if (url.pathname.endsWith('/transfer-targets')) {
                    const secondPage = url.searchParams.get('page') === '2';
                    await reply({ items: (secondPage ? [remote] : [sameSub, crossSub]).map(room => ({
                        ...room,
                        environment: state.options.environments.find(env => env.id === room.environmentId),
                        subEnvironment: state.options.subEnvironments.find(sub => sub.id === room.subEnvironmentId)
                    })), pagination: { hasNextPage: !secondPage } });
                    return true;
                }
                const transferForm = url.pathname.match(/^\/api\/tickets\/([a-f0-9]+)\/transfer-targets\/([a-f0-9]+)\/settings$/);
                if (transferForm) {
                    await state.waitSettings?.(transferForm[2]);
                    const settings = state.settingsByRoom[transferForm[2]];
                    await reply({ value: { ...settings, roomId: transferForm[2] }, version: 1 });
                    return true;
                }
                if (reject && method === 'POST' && url.pathname === '/api/tickets') {
                    await reply({ code: 'TRANSFER_DESTINATION_FORBIDDEN', message: 'Transfer rejected by fixture' }, 403);
                    return true;
                }
                if (method === 'POST' && url.pathname.endsWith('/transfers')) {
                    const ticket = state.qaTickets.find(item => item.id === url.pathname.split('/')[3]);
                    const { destinationRoomId, fieldValues } = request.postDataJSON();
                    await state.waitTransfer?.();
                    const transfer = {
                        id: '6'.repeat(24), ticketId: ticket.id, sourceRoomId: source.id,
                        destinationRoomId, status: 'PENDING_ACCEPTANCE'
                    };
                    Object.assign(ticket, {
                        currentRoomId: destinationRoomId, activeTransferId: transfer.id, latestTransfer: transfer,
                        fieldValues: { ...ticket.fieldValues, ...fieldValues },
                        version: ticket.version + 1, capabilities: { canView: true }
                    });
                    state.qaTransfers.push(transfer);
                    await reply({ ticket, transfer }, 201);
                    return true;
                }
                if (method === 'POST' && url.pathname === '/api/tickets' && request.postDataJSON().destinationRoomId) {
                    const input = request.postDataJSON();
                    const ticket = { id: '7'.repeat(24), ticketNumber: 'SYNTHETIC-SEND', ...input };
                    await reply(ticket, 201);
                    return true;
                }
                return false;
            });
        }
    });
    await page.addInitScript(theme => {
        localStorage.setItem('tamar-theme-preference', theme);
        const context = { load() {}, executeQueryAsync(success) { success(); } };
        window.SP = {
            ClientContext: { get_current: () => context },
            UserProfiles: { PeopleManager: class {
                getMyProperties() { return { get_userProfileProperties: () => ({ UserName: '9090909' }) }; }
            } }
        };
    }, theme);
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin && !(built && url.origin === productionApi)) return route.abort('blockedbyclient');
        return url.pathname.startsWith('/api/') ? handleRoute(route) : route.continue();
    });
    await page.routeWebSocket('**/socket.io/**', ws => {
        ws.send('0{"sid":"synthetic","upgrades":[],"pingInterval":60000,"pingTimeout":60000}');
        ws.onMessage(message => { if (String(message).startsWith('40')) ws.send('40{"sid":"synthetic"}'); });
    });
    await page.goto(origin);
    if (mode === 'LOCAL') {
        const input = page.locator('input[name="local-development-personal-number"]');
        await input.fill('9090909');
        await page.locator('form button[type="submit"]').click();
        await expect(page.getByTestId('local-development-toolbar')).toBeVisible();
    }
    const environmentOption = page.locator('[data-testid="organization-environment-option"][data-environment-id="' + ids.environment + '"]');
    const roomAction = page.locator('[data-testid="organization-entity-card"][data-entity-id="' + source.id + '"]');
    await expect(environmentOption.or(newInquiry(page)).or(roomAction).first()).toBeVisible();
    await dismissTamarWelcome(page);
    if (await environmentOption.isVisible()) {
        await environmentOption.click();
        await page.getByTestId('organization-environment-confirm').click();
    }
    if (role !== 'ROOM_USER') await openRoom(page, source);
    else await expect.poll(async () => (await navigation(page)).room).toBe(source.id);
    await dismissTamarWelcome(page);
    return state;
}

async function navigation(page) {
    if (built) return page.evaluate(() => {
        const [route, query] = location.hash.split('?');
        const params = new URLSearchParams(query);
        return {
            hash: location.hash, href: location.href, length: history.length, view: route.slice(2),
            room: params.get('roomId'), environment: params.get('environmentId'), subEnvironment: params.get('subEnvironmentId'),
            stored: sessionStorage.getItem('tamar:canonical-room-context:v1')
        };
    });
    return page.evaluate(async () => {
        const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
        return {
            view: s.currentView, environment: s.selectedEnvironment?.id, room: s.selectedRoom?.id,
            subEnvironment: s.hierarchySubEnvironmentId, directory: s.hierarchyDirectoryView,
            href: location.href, hash: location.hash, history: history.state, length: history.length,
            stored: sessionStorage.getItem('tamar:canonical-room-context:v1')
        };
    });
}

async function choose(page, label, option) {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
}

const activeTitle = page => page.getByRole('heading', { name: 'פנייה חדשה - ' + source.name });
const newInquiry = page => page.getByRole('button', { name: 'פנייה חדשה', exact: true });
const roomControl = page => page.getByRole('combobox', { name: 'חדר', exact: true });
const sendButton = page => page.getByRole('button', { name: 'שלח פנייה', exact: true });

const destinationDrawer = page => page.getByRole('dialog', { name: 'שליחת פנייה', exact: true });
const destinationSummary = page => page.locator('.inquiry-room-destination__summary');
const required = page => page.locator('[data-learning-anchor="form-required"]');
const destinationTab = page => page.getByRole('button', { name: 'שליחת פנייה', exact: true });
const openDestination = page => page.getByRole('button', { name: /^(שליחת פנייה לחדר אחר|שינוי חדר יעד)$/ }).click();
const confirm = page => destinationDrawer(page).getByRole('button', { name: 'אישור בחירת יעד' }).click();
const returnToSource = page => page.getByRole('button', { name: 'חזרה לחדר הנוכחי' });

async function fillShared(page) {
    await page.getByLabel('מספר אישי של הלקוח', { exact: true }).fill('9090999');
    await page.getByLabel('שם הלקוח', { exact: true }).fill('Synthetic customer');
    await page.getByLabel('טלפון ליצירת קשר', { exact: true }).fill('0500000000');
    await page.locator('.system-fields-card__description textarea').fill('Synthetic inquiry');
}

test('drawer uses one hierarchy, supports cancel and Escape, and preserves room and hash', async ({ page }) => {
    const state = await fixture(page, { role: 'ROOM_USER' });
    await newInquiry(page).click();
    await expect(activeTitle(page)).toBeVisible();
    const before = await navigation(page);
    expect(before.hash).toMatch(/^#\/new_complaint\?/);
    await expect(roomControl(page)).toHaveCount(0);
    await expect(returnToSource(page)).toHaveCount(0);
    await destinationTab(page).click();
    await expect(returnToSource(page)).toHaveCount(0);
    await expect(destinationDrawer(page)).toBeVisible();
    await choose(page, 'חדר', sameSub.name);
    await destinationDrawer(page).getByRole('button', { name: 'ביטול' }).click();
    await expect(destinationSummary(page)).toHaveText('הפנייה עוברת לחדר הנוכחי');
    await expect(returnToSource(page)).toHaveCount(0);
    await expect(destinationTab(page)).toBeFocused();

    await openDestination(page);
    await choose(page, 'תת-סביבה', otherSub.name);
    await expect(roomControl(page)).toHaveText(crossSub.name);
    await choose(page, 'סביבה', otherEnv.name);
    await expect(roomControl(page)).toHaveText(remote.name);
    await roomControl(page).click();
    await expect(page.getByRole('option', { name: denied.name })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(destinationDrawer(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(destinationDrawer(page)).toHaveCount(0);
    await expect(destinationSummary(page)).toHaveText('הפנייה עוברת לחדר הנוכחי');
    await expect(activeTitle(page)).toBeVisible();
    expect(await navigation(page)).toEqual(before);
    expect(state.writes.filter(write => write.path === '/api/tickets')).toHaveLength(0);
});

test('room definitions, defaults, validation, chat and distinct drafts follow the confirmed destination', async ({ page }) => {
    await fixture(page);
    await newInquiry(page).click();
    await expect(page.getByLabel('הערת מקור')).toBeVisible();
    const before = await navigation(page);
    await fillShared(page);
    await page.getByLabel('הערת מקור').fill('source note');
    await page.getByRole('button', { name: 'צ׳אט', exact: true }).click();
    const chat = page.getByRole('dialog', { name: 'צ׳אט פנימי ולוג' });
    await chat.getByLabel('כתיבת הודעה פנימית').fill('saved chat draft');
    await chat.getByRole('button', { name: 'סגור חלונית' }).click();
    await openDestination(page);
    await choose(page, 'חדר', sameSub.name);
    await confirm(page);
    await expect(destinationSummary(page)).toContainText(sameSub.name);
    await expect(page.getByLabel('הערת מקור')).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'סיווג יעד' })).toHaveText('נמוך');
    await expect(page.getByRole('combobox', { name: 'פירוט סיווג' })).toBeDisabled();
    await expect(required(page)).toHaveText('שדות חובה5 / 5');
    await choose(page, 'סיווג יעד', 'גבוה');
    await expect(required(page)).toHaveText('שדות חובה5 / 6');
    await choose(page, 'פירוט סיווג', 'דרוש פירוט');
    await expect(required(page)).toHaveText('שדות חובה6 / 6');
    await expect(page.getByText('שדה מוסתר')).toHaveCount(0);

    await openDestination(page);
    await choose(page, 'תת-סביבה', otherSub.name);
    await confirm(page);
    await expect(page.getByLabel('שעת הגעה')).toHaveValue('09:30');
    await pickTime(page, 'שעת הגעה', '10:25');
    await returnToSource(page).click();
    await expect(page.getByLabel('הערת מקור')).toHaveValue('source note');
    await expect(returnToSource(page)).toHaveCount(0);
    await expect(page.getByLabel('שם הלקוח', { exact: true })).toHaveValue('Synthetic customer');

    await openDestination(page);
    await choose(page, 'חדר', sameSub.name);
    await confirm(page);
    await expect(page.getByRole('combobox', { name: 'סיווג יעד' })).toHaveText('גבוה');
    await expect(page.getByRole('combobox', { name: 'פירוט סיווג' })).toHaveText('דרוש פירוט');
    await page.getByRole('button', { name: /שיוך משתמשים/ }).click();
    await expect(page.getByRole('heading', { name: 'שיוך משתמשים', exact: true })).toBeVisible();
    await page.getByRole('dialog', { name: 'שיוך משתמשים', exact: true }).getByRole('button', { name: 'סגור חלונית' }).click();
    await page.getByRole('button', { name: 'צ׳אט', exact: true }).click();
    await expect(chat.getByLabel('כתיבת הודעה פנימית')).toHaveValue('saved chat draft');
    await chat.getByRole('button', { name: 'סגור חלונית' }).click();
    await openDestination(page);
    await choose(page, 'תת-סביבה', otherSub.name);
    await confirm(page);
    await expect(page.getByLabel('שעת הגעה')).toHaveValue('10:25');
    expect(await navigation(page)).toEqual(before);
});

test('return is absent for the active room and hides immediately during a return from a same-name destination', async ({ page }) => {
    const state = await fixture(page, { duplicateRoomName: true });
    await newInquiry(page).click();
    await expect(page.getByLabel('הערת מקור')).toBeVisible();
    await page.getByLabel('הערת מקור').fill('original draft');
    await expect(returnToSource(page)).toHaveCount(0);
    await openDestination(page);
    await roomControl(page).click();
    const options = page.getByRole('option', { name: source.name, exact: true });
    await expect(options).toHaveCount(2);
    await options.last().click();
    await expect(returnToSource(page)).toHaveCount(0);
    await confirm(page);
    await expect(returnToSource(page)).toBeVisible();
    await expect(destinationSummary(page)).toContainText('הפנייה עוברת לחדר אחר');
    let release;
    state.waitSettings = id => id === source.id ? new Promise(resolve => { release = resolve; }) : undefined;
    await returnToSource(page).click();
    await expect(returnToSource(page)).toHaveCount(0);
    await expect(page.getByText('טוען את הגדרות החדר')).toBeVisible();
    await expect(page.getByLabel('הערת מקור')).toHaveCount(0);
    await expect.poll(() => typeof release).toBe('function');
    release();
    await expect(destinationSummary(page)).toHaveText('הפנייה עוברת לחדר הנוכחי');
    await expect(page.getByLabel('הערת מקור')).toHaveValue('original draft');
    await expect(returnToSource(page)).toHaveCount(0);
});

test('a failed load retains the committed destination and a superseded response cannot replace it', async ({ page }) => {
    const state = await fixture(page);
    await newInquiry(page).click();
    await expect(page.getByLabel('הערת מקור')).toBeVisible();
    await page.getByLabel('הערת מקור').fill('safe');
    let release;
    state.waitSettings = id => id === sameSub.id ? new Promise(resolve => { release = resolve; }) : undefined;
    await openDestination(page);
    await choose(page, 'חדר', sameSub.name);
    await confirm(page);
    await expect(page.getByText('טוען את הגדרות החדר')).toBeVisible();
    await expect(page.getByLabel('הערת מקור')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'פרסם פנייה', exact: true })).toBeDisabled();
    await page.getByLabel('שם הלקוח', { exact: true }).fill('Edited while loading');
    await expect.poll(() => typeof release).toBe('function');

    await openDestination(page);
    await choose(page, 'תת-סביבה', otherSub.name);
    await confirm(page);
    await expect(page.getByLabel('שעת הגעה')).toHaveValue('09:30');
    release();
    await expect(destinationSummary(page)).toContainText(crossSub.name);
    await expect(page.getByRole('combobox', { name: 'סיווג יעד' })).toHaveCount(0);
    await expect(page.getByLabel('שם הלקוח', { exact: true })).toHaveValue('Edited while loading');
    const fail = async route => route.abort('failed');
    const settingsUrl = '**/api/tickets/creation-targets/' + remote.id + '/settings?*';
    await page.route(settingsUrl, fail);
    await openDestination(page);
    await choose(page, 'סביבה', otherEnv.name);
    await confirm(page);
    await expect(page.getByText(/לא ניתן לטעון את הגדרות חדר היעד/)).toBeVisible();
    await expect(destinationSummary(page)).toContainText(crossSub.name);
    await expect(page.getByLabel('שעת הגעה')).toHaveValue('09:30');
    await page.unroute(settingsUrl, fail);
    await returnToSource(page).click();
    await expect(page.getByLabel('הערת מקור')).toHaveValue('safe');
});

test('a narrow touch screen keeps the drawer and long names within the viewport', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    try {
        const page = await context.newPage();
        await fixture(page);
        await page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true }).click();
        await newInquiry(page).click();
        await destinationTab(page).click();
        const drawer = destinationDrawer(page);
        await expect(drawer).toBeVisible();
        await drawer.getByRole('combobox', { name: 'סביבה', exact: true }).selectOption(otherEnv.id);
        await expect(drawer.getByRole('combobox', { name: 'חדר', exact: true })).toHaveValue(remote.id);
        await expect.poll(async () => (await drawer.boundingBox()).x).toBeGreaterThanOrEqual(0);
        const rect = await drawer.boundingBox();
        expect(rect.x + rect.width).toBeLessThanOrEqual(360);
        await confirm(page);
        await expect(destinationSummary(page)).toContainText(remote.name);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    } finally {
        await context.close();
    }
});

for (const theme of ['light', 'dark']) {
    test('captures the form and drawer in ' + theme, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await fixture(page, { theme });
        await newInquiry(page).click();
        await expect(destinationSummary(page)).toHaveText('הפנייה עוברת לחדר הנוכחי');
        await page.screenshot({ path: path.join(process.env.TAMAR_RESPONSIVE_OUTPUT, 'current-' + theme + '.png'), animations: 'disabled' });
        await destinationTab(page).click();
        await choose(page, 'סביבה', otherEnv.name);
        await expect(roomControl(page)).toHaveText(remote.name);
        await page.screenshot({ path: path.join(process.env.TAMAR_RESPONSIVE_OUTPUT, 'drawer-' + theme + '.png'), animations: 'disabled' });
        await confirm(page);
        await expect(page.getByLabel('קוד יעד')).toBeVisible();
        await page.screenshot({ path: path.join(process.env.TAMAR_RESPONSIVE_OUTPUT, 'after-' + theme + '.png'), animations: 'disabled' });
    });
}

test('measures the compact header and shared send icon in both themes', async ({ page }) => {
    test.setTimeout(120000);
    await fixture(page);
    await newInquiry(page).click();
    const rows = [];
    const metrics = () => page.locator('.inquiry-room-card').evaluate(card => {
        const header = card.querySelector('.inquiry-room-card__header');
        const parts = [...header.children].map(element => {
            const rect = element.getBoundingClientRect();
            return { x: rect.x, y: rect.y, height: rect.height, width: rect.width };
        });
        const summary = header.querySelector('.inquiry-room-destination__summary');
        const path = summary.querySelector('.inquiry-room-destination__path');
        const line = summary.querySelector('.inquiry-room-destination__label');
        const range = document.createRange();
        range.selectNodeContents(line);
        const summaryStyle = getComputedStyle(summary);
        return {
            parts, fieldY: card.querySelector('.inquiry-room-fields').getBoundingClientRect().y - card.getBoundingClientRect().y,
            headerHeight: header.getBoundingClientRect().height,
            cardOverflow: card.scrollWidth - card.clientWidth,
            pageOverflow: document.documentElement.scrollWidth - innerWidth,
            pathTitle: path?.closest('[title]')?.title,
            homePadding: [parseFloat(summaryStyle.paddingLeft), parseFloat(summaryStyle.paddingRight)],
            homeGap: parseFloat(summaryStyle.columnGap),
            homeExtraWidth: summary.getBoundingClientRect().width - range.getBoundingClientRect().width - 48,
            labelFits: line.scrollWidth <= line.clientWidth + 1
        };
    });
    const icon = locator => locator.locator('svg').first().evaluate(svg => {
        const rect = svg.getBoundingClientRect();
        const outline = svg.querySelector('path');
        return { width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100, stroke: svg.getAttribute('stroke-width'),
            vectorEffect: outline.getAttribute('vector-effect'), data: outline.getAttribute('d') };
    });
    for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => {
            document.documentElement.dataset.theme = theme;
            document.documentElement.classList.toggle('dark', theme === 'dark');
        }, theme);
        const viewports = [[1920, 1080], [1600, 900], [1366, 768], [1280, 720], [820, 1180], [390, 844]];
        for (const [width, height] of viewports) {
            await page.setViewportSize({ width, height });
            await expect(returnToSource(page)).toHaveCount(0);
            const before = await metrics();
            const trigger = page.getByRole('button', { name: 'שליחת פנייה לחדר אחר', exact: true });
            const sharedIcon = await icon(trigger);
            expect(sharedIcon).toMatchObject({ width: 16, height: 16, stroke: '2', vectorEffect: 'non-scaling-stroke' });
            expect(await icon(destinationTab(page))).toEqual(sharedIcon);
            await trigger.click();
            const panel = destinationDrawer(page);
            await expect(panel).toBeVisible();
            await expect(panel.getByRole('combobox', { name: 'סביבה', exact: true })).toHaveCSS('justify-content', 'space-between');
            expect(await icon(panel.locator('.inquiry-icon-chip'))).toEqual(sharedIcon);
            await choose(page, 'סביבה', otherEnv.name);
            await confirm(page);
            await expect(destinationSummary(page)).toContainText(remote.name);
            expect(await icon(destinationSummary(page))).toEqual(sharedIcon);
            expect(await icon(page.getByRole('button', { name: 'שינוי חדר יעד', exact: true }))).toEqual(sharedIcon);
            await expect(returnToSource(page)).toBeEnabled();
            const after = await metrics();
            rows.push({ theme, width, height, before, after, icon: sharedIcon });
            for (const data of [before, after]) {
                expect(data.parts.slice(1).map(item => item.height)).toEqual(Array(data === before ? 3 : 4).fill(40));
                expect(data.cardOverflow).toBeLessThanOrEqual(1);
                expect(data.pageOverflow).toBeLessThanOrEqual(1);
                expect(data.labelFits).toBe(true);
                if (width >= 1280) {
                    expect(new Set(data.parts.slice(1).map(item => item.y)).size).toBe(1);
                    expect(data.parts.every((item, index) => !index || item.x < data.parts[index - 1].x)).toBe(true);
                }
            }
            expect(after.pathTitle).toBe(`${otherEnv.name} / ${remoteSub.name} / ${remote.name}`);
            expect(before.parts.at(-1).width).toBe(after.parts.at(-1).width);
            expect(before.parts.at(-1).x).toBe(after.parts.at(-1).x);
            expect(before.homeExtraWidth).toBeLessThanOrEqual(1);
            expect(before.homeGap).toBe(6);
            expect(before.homePadding).toEqual([12, 12]);
            expect(before.headerHeight).toBe(after.headerHeight);
            expect(before.fieldY).toBe(after.fieldY);
            await returnToSource(page).click();
            await expect(destinationSummary(page)).toHaveText('הפנייה עוברת לחדר הנוכחי');
        }
    }
    await writeFile(path.join(process.env.TAMAR_RESPONSIVE_OUTPUT, 'header-measurements.json'), JSON.stringify(rows, null, 2));
});

for (const reject of [false, true]) {
    test('cross-environment send keeps source and hash on ' + (reject ? 'failure' : 'success'), async ({ page }) => {
        const state = await fixture(page, { reject });
        await newInquiry(page).click();
        await expect(activeTitle(page)).toBeVisible();
        const before = await navigation(page);
        await fillShared(page);
        await page.getByLabel('הערת מקור').fill('must not be sent');
        await openDestination(page);
        await choose(page, 'סביבה', otherEnv.name);
        await confirm(page);
        await expect(sendButton(page)).toBeVisible();
        await expect(destinationSummary(page)).toContainText(remote.name);
        await expect(page.locator('[data-inquiry-system-field="priority"] select')).toHaveValue('גבוהה-1');
        await expect(page.getByLabel('תאריך יעד')).toHaveValue('2026-11-20');
        await page.getByRole('button', { name: /תבנית/ }).click();
        await expect(page.getByText('תיאור מתאים לחדר היעד').last()).toBeVisible();
        await page.keyboard.press('Escape');
        await page.getByLabel('קוד יעד').fill('A');
        await sendButton(page).click();
        await expect(page.getByText(/ערך הטקסט אינו תואם לאורך המותר/).first()).toBeVisible();
        expect(state.writes.filter(write => write.path === '/api/tickets')).toHaveLength(0);
        await page.getByLabel('קוד יעד').fill('NET-81');
        const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'POST');
        await sendButton(page).click();
        expect((await response).status()).toBe(reject ? 403 : 201);
        await expect(page.getByText(reject ? 'אין הרשאה לבצע את הפעולה.' : 'הפנייה נשלחה בהצלחה', { exact: true }).first()).toBeVisible();
        if (reject) await expect(destinationSummary(page)).toContainText(remote.name);
        else await expect(destinationSummary(page)).toHaveText('הפנייה עוברת לחדר הנוכחי');
        await expect(activeTitle(page)).toBeVisible();
        expect(await navigation(page)).toEqual(before);
        const writes = state.writes.filter(write => write.path === '/api/tickets');
        expect(writes).toHaveLength(1);
        expect(writes[0].body).toMatchObject({ roomId: source.id, destinationRoomId: remote.id });
        expect(writes[0].body).not.toHaveProperty('publishAndClose');
        expect(writes[0].body).toMatchObject({ priority: 'HIGH', fieldValues: {
            remoteCode: 'NET-81', remoteFlags: ['רשת'], remoteDate: '2026-11-20'
        } });
        for (const absent of ['sharedKey', 'hiddenData', 'omitted']) expect(writes[0].body.fieldValues).not.toHaveProperty(absent);
    });
}

async function existingInquiry(page) {
    await page.getByRole('button', { name: 'פניות פתוחות', exact: true }).click();
    const openTicket = page.getByRole('button', { name: 'צפה בפנייה', exact: true }).first();
    await expect(openTicket).toBeVisible();
    const listRoute = await navigation(page);
    await openTicket.click();
    const dialog = page.getByTestId('ticket-details-modal');
    await dialog.getByRole('button', { name: 'שליחת פנייה', exact: true }).click();
    return { dialog, listRoute };
}

async function selectExistingDestination(page, room, options) {
    const environment = options.environments.find(item => item.id === room.environmentId);
    const sub = options.subEnvironments.find(item => item.id === room.subEnvironmentId);
    await choose(page, 'סביבה', environment.name);
    await choose(page, 'תת-סביבה', sub.name);
    await choose(page, 'חדר', room.name);
}

test('closing the send dialog keeps the source and an explicit room-menu action changes it', async ({ page }) => {
    const state = await fixture(page, { existing: true });
    const { dialog, listRoute } = await existingInquiry(page);
    const before = await navigation(page);
    await selectExistingDestination(page, remote, state.options);
    expect(await navigation(page)).toEqual(before);
    await dialog.getByTestId('ticket-details-close').click();
    await expect(dialog).toHaveCount(0);
    expect(await navigation(page)).toMatchObject({
        view: before.view, room: before.room, environment: before.environment,
        subEnvironment: before.subEnvironment, stored: before.stored, hash: listRoute.hash
    });
    expect(state.writes.filter(write => write.path.endsWith('/transfers'))).toHaveLength(0);
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    await openRoom(page, sameSub);
    const after = await navigation(page);
    expect(after.view).toBe('dashboard');
    expect(new URLSearchParams(after.hash.split('?')[1]).get('roomId')).toBe(sameSub.id);
    expect(after.hash).not.toBe(before.hash);
});

if (process.env.TAMAR_DESTINATION_REAL_API === '1') {
    test('sends new and existing inquiries through the real HTTP API as a source-only user', async ({ page }) => {
        test.setTimeout(90000);
        await page.setViewportSize({ width: 1440, height: 1050 });
        const backend = path.join(H.candidate, 'tamar-server');
        const { connectTestDatabase, dropAndDisconnectTestDatabase } = require(path.join(backend, 'tests/helpers/testDatabase.js'));
        const { createTestConfig, createAuthConfig } = require(path.join(backend, 'tests/helpers/authFixture.js'));
        const createServices = require(path.join(backend, 'src/infrastructure/bootstrap/createServiceContainer.js'));
        const createApp = require(path.join(backend, 'src/app.js'));
        const { createDefaultRoomSettings } = require(path.join(backend, 'src/modules/settings/services/defaultRoomSettings.js'));
        const config = createTestConfig(createAuthConfig({ mode: 'personal_number' }));
        config.clientOrigins = [origin];
        const logger = { info() {}, warn() {}, debug() {}, error() {} };
        let server;
        try {
            await connectTestDatabase();
            const services = createServices({ config, logger });
            const management = services.organization.managementService;
            const system = await management.createSystem({ key: 'DRAWERQA', name: 'מערכת בדיקת יעדים' });
            async function graph(key, envName, roomName) {
                const environment = await management.createEnvironment({ systemId: system._id, key: key + '-e', name: envName });
                const sub = await management.createSubEnvironment({
                    systemId: system._id, environmentId: environment._id, key: key + '-s', name: 'תת סביבה ' + key
                });
                const room = await management.createRoom({
                    systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id, key: key + '-r', name: roomName
                });
                return { id: String(room._id), subEnvironmentId: String(sub._id), environment, sub, room };
            }
            const current = await graph('source', 'סביבת מקור', 'חדר פתיחת פנייה');
            const destination = await graph('target', 'סביבת יעד', 'חדר רשת ותקשורת');
            const otherSourceSub = await management.createSubEnvironment({
                systemId: system._id, environmentId: current.environment._id, key: 'source-next-s', name: 'תת סביבה נוספת'
            });
            async function sourceSibling(sub, key, name) {
                const room = await management.createRoom({ systemId: system._id, environmentId: current.environment._id,
                    subEnvironmentId: sub._id, key, name });
                return { id: String(room._id), environment: current.environment, sub, room };
            }
            const sibling = await sourceSibling(current.sub, 'source-sibling', 'חדר מקביל');
            const otherSubRoom = await sourceSibling(otherSourceSub, 'source-other-sub', 'חדר בתת סביבה אחרת');
            const sender = await services.userRepository.create({ personalNumber: '9090909', displayName: 'שולח בדיקת יעד', isActive: true });
            const recipient = await services.userRepository.create({ personalNumber: '9090910', displayName: 'מקבל בדיקת יעד', isActive: true });
            const manager = await services.userRepository.create({ personalNumber: '9090911', displayName: 'מנהל בדיקת יעד', isActive: true });
            for (const [user, role, { environment, sub, room }] of [[sender, 'ROOM_USER', current], [recipient, 'ROOM_USER', destination],
                [manager, 'ROOM_MANAGER', current], [manager, 'ROOM_MANAGER', destination]]) {
                await services.membershipRepository.create({
                    userId: user._id, role, scopeType: 'ROOM', scopeId: room._id,
                    systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id,
                    roomId: room._id, isActive: true, assignedBy: manager._id
                });
            }
            for (const [item, id, name] of [[current, 'sourceReference', 'אסמכתת מקור'], [destination, 'targetReference', 'אסמכתת יעד']]) {
                const value = createDefaultRoomSettings(item.id);
                value.fields = [{ id, name, type: 'text', required: true, minLength: 4 }];
                await services.settingsService.save(manager._id, item.id, 0, value);
            }

            server = createApp({ config, services, logger }).listen(0, '127.0.0.1');
            await new Promise(resolve => server.once('listening', resolve));
            const apiOrigin = 'http://127.0.0.1:' + server.address().port;
            await page.addInitScript(() => {
                const ctx = { load() {}, executeQueryAsync(success) { success(); } };
                window.SP = {
                    ClientContext: { get_current: () => ctx },
                    UserProfiles: { PeopleManager: class {
                        getMyProperties() { return { get_userProfileProperties: () => ({ UserName: '9090909' }) }; }
                    } }
                };
            });
            await page.route('**/*', async route => {
                const url = new URL(route.request().url());
                if (![origin, productionApi].includes(url.origin)) return route.abort('blockedbyclient');
                if (!url.pathname.startsWith('/api/')) return route.continue();
                const response = await route.fetch({ url: apiOrigin + url.pathname + url.search });
                await route.fulfill({ response });
            });
            await page.routeWebSocket('**/socket.io/**', ws => {
                ws.send('0{"sid":"browser-qa","upgrades":[],"pingInterval":60000,"pingTimeout":60000}');
                ws.onMessage(value => { if (String(value).startsWith('40')) ws.send('40{"sid":"browser-qa"}'); });
            });
            await page.goto(origin);
            if (mode === 'LOCAL') {
                await page.locator('input[name="local-development-personal-number"]').fill('9090909');
                await page.locator('form button[type="submit"]').click();
            }
            const entry = page.locator('[data-testid="organization-environment-option"][data-environment-id="' + current.environment._id + '"]');
            await expect(entry.or(newInquiry(page)).first()).toBeVisible();
            await dismissTamarWelcome(page);
            if (await entry.isVisible()) { await entry.click(); await page.getByTestId('organization-environment-confirm').click(); }
            await expect.poll(async () => (await navigation(page)).room).toBe(current.id);
            await dismissTamarWelcome(page);
            await newInquiry(page).click();
            await fillShared(page);
            await page.getByLabel('אסמכתת מקור').fill('origin draft');
            const before = await navigation(page);
            await destinationTab(page).click();
            await choose(page, 'סביבה', destination.environment.name);
            await confirm(page);
            await expect(destinationSummary(page)).toContainText(destination.room.name);
            await page.getByLabel('אסמכתת יעד').fill('target value');
            const submitted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/tickets'
                && response.request().method() === 'POST', { timeout: 15000 });
            await sendButton(page).click();
            const response = await submitted;
            const { data: ticket } = await response.json();
            expect(response.status()).toBe(201);
            expect(response.request().postDataJSON()).toMatchObject({ roomId: current.id, destinationRoomId: destination.id });
            expect(ticket).toMatchObject({ currentRoomId: destination.id, originalRoomId: current.id,
                fieldValues: { targetReference: 'target value' } });
            expect(ticket.fieldValues).not.toHaveProperty('sourceReference');
            const incoming = await fetch(apiOrigin + '/api/ticket-transfers?direction=INCOMING',
                { headers: { 'x-tamar-personal-number': '9090910' } });
            expect(incoming.status).toBe(200);
            expect((await incoming.json()).data.items.some(row => row.transfer.ticketId === ticket.id
                && row.transfer.destinationRoomId === destination.id)).toBe(true);
            await expect(destinationSummary(page)).toHaveText('הפנייה עוברת לחדר הנוכחי');
            expect(await navigation(page)).toEqual(before);
            const denied = await fetch(apiOrigin + '/api/settings/rooms/' + destination.id,
                { headers: { 'x-tamar-personal-number': '9090909' } });
            expect([403, 404]).toContain(denied.status);

            // Seed through the same real API. The browser performs each actual transfer.
            const api = (pathname, { number = '9090909', method = 'GET', body, version } = {}) =>
                fetch(apiOrigin + pathname, { method, headers: { 'x-tamar-personal-number': number,
                    ...(body && { 'Content-Type': 'application/json' }), ...(version && { 'If-Match': String(version) }) },
                body: body && JSON.stringify(body) });
            await page.getByRole('button', { name: 'פניות פתוחות', exact: true }).click();
            for (const [index, target] of [sibling, otherSubRoom, destination].entries()) {
                const seeded = await api('/api/tickets', { method: 'POST', body: {
                    roomId: current.id, subject: 'בדיקת שליחה קיימת ' + index, description: 'תיאור מקור שמור', priority: 'LOW',
                    fieldValues: { customerId: '00012345', customerName: 'לקוח בדיקה', phone: '0500000000', sourceReference: 'source value' }
                } });
                expect(seeded.status).toBe(201);
                const original = (await seeded.json()).data;
                const search = page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...');
                await search.fill(original.ticketNumber);
                await expect.poll(async () => new URLSearchParams((await navigation(page)).hash.split('?')[1]).get('listSearch'))
                    .toBe(original.ticketNumber);
                const list = await navigation(page);
                await page.getByTestId('board-item-row').filter({ hasText: original.ticketNumber })
                    .getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
                const modal = page.getByTestId('ticket-details-modal');
                const during = await navigation(page);
                const formResponse = page.waitForResponse(response => new URL(response.url()).pathname
                    === `/api/tickets/${original.id}/transfer-targets/${target.id}/settings`);
                await selectTransferDestination(modal, target.id);
                expect((await formResponse).status()).toBe(200);
                const expectedFields = { sourceReference: 'source value' };
                if (target === destination) {
                    await modal.getByLabel('אסמכתת יעד').fill('existing destination answer');
                    expectedFields.targetReference = 'existing destination answer';
                }
                await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('סיבת העברה לבדיקת דפדפן');
                await expect(modal.getByLabel('תיאור תקלה')).toHaveValue(original.description);
                if (target === destination) await modal.screenshot({
                    path: path.join(process.env.TAMAR_RESPONSIVE_OUTPUT, 'transfer-after-light.png'), animations: 'disabled'
                });
                const sent = page.waitForResponse(response => new URL(response.url()).pathname === `/api/tickets/${original.id}/transfers`
                    && response.request().method() === 'POST');
                await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
                const reply = await sent;
                const result = await reply.json();
                expect(reply.status(), JSON.stringify(result)).toBe(201);
                expect(result.data.ticket).toMatchObject({ currentRoomId: target.id, originalRoomId: current.id,
                    description: original.description, fieldValues: expectedFields });
                expect(await navigation(page)).toEqual(during);
                await modal.getByTestId('ticket-details-close').click();
                expect(await navigation(page)).toMatchObject({ hash: list.hash, room: current.id });
            }
        } finally {
            if (server) await new Promise(resolve => server.close(resolve));
            await dropAndDisconnectTestDatabase();
        }
    });
}

test('existing send switches form definitions, handles races and keeps source navigation', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    const state = await fixture(page, { existing: true, role: 'ROOM_USER', theme: 'dark' });
    const { dialog } = await existingInquiry(page);
    const before = await navigation(page);
    const send = dialog.getByRole('button', { name: 'שליחת הפנייה', exact: true });
    await expect(dialog.getByRole('combobox', { name: 'סביבה', exact: true })).toHaveCSS('justify-content', 'space-between');
    await expect(roomControl(page)).toBeDisabled();
    await selectExistingDestination(page, sameSub, state.options);
    await expect(page.getByRole('combobox', { name: 'סיווג יעד' })).toHaveText('נמוך');
    await expect(page.getByRole('combobox', { name: 'פירוט סיווג' })).toBeDisabled();
    await choose(page, 'סיווג יעד', 'גבוה');
    await expect(page.getByRole('combobox', { name: 'פירוט סיווג' })).toBeEnabled();
    await expect(page.getByLabel('שדה מוסתר')).toHaveCount(0);
    await choose(page, 'תת-סביבה', otherSub.name);
    await expect(roomControl(page)).toHaveText('בחר חדר');
    await expect(page.getByRole('combobox', { name: 'סיווג יעד' })).toHaveCount(0);
    await choose(page, 'חדר', crossSub.name);
    await expect(dialog.getByLabel('שעת הגעה')).toHaveValue('09:30');
    await choose(page, 'תת-סביבה', state.options.subEnvironments.find(sub => sub.id === sameSub.subEnvironmentId).name);
    await choose(page, 'חדר', sameSub.name);
    await expect(page.getByRole('combobox', { name: 'סיווג יעד' })).toHaveText('נמוך');
    let release;
    state.waitSettings = id => id === crossSub.id ? new Promise(resolve => { release = resolve; }) : undefined;
    await choose(page, 'תת-סביבה', otherSub.name);
    await choose(page, 'חדר', crossSub.name);
    await expect(dialog.getByText('טוען את שדות חדר היעד…')).toBeVisible();
    await expect(send).toBeDisabled();
    await choose(page, 'סביבה', otherEnv.name);
    await expect(page.getByRole('combobox', { name: 'תת-סביבה', exact: true })).toHaveText('בחר תת-סביבה');
    await expect(roomControl(page)).toBeDisabled();
    await choose(page, 'תת-סביבה', remoteSub.name);
    await choose(page, 'חדר', remote.name);
    await expect(dialog.getByLabel('קוד יעד')).toBeVisible();
    await expect.poll(() => Boolean(release)).toBe(true);
    release();
    await expect(dialog.getByLabel('שעת הגעה')).toHaveCount(0);
    await expect(dialog.getByLabel('תאריך יעד')).toHaveValue('2026-11-20');
    await expect(dialog.getByLabel('מחוץ לטופס')).toHaveCount(0);
    await expect(dialog.getByLabel('מספר אישי של הלקוח')).toHaveValue('9090011');
    expect(await navigation(page)).toEqual(before);
    await dialog.getByPlaceholder('הסיבה להעברת הפנייה').fill('Synthetic handoff');
    await send.click();
    await expect(dialog.getByRole('alert')).toHaveText('יש למלא קוד יעד.');
    await dialog.getByLabel('קוד יעד').fill('NET-81');
    await page.screenshot({ path: path.join(process.env.TAMAR_RESPONSIVE_OUTPUT, 'transfer-after-dark.png'), animations: 'disabled' });
    let releaseTransfer;
    state.waitTransfer = () => new Promise(resolve => { releaseTransfer = resolve; });
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/transfers') && r.request().method() === 'POST');
    await send.dblclick();
    await expect(dialog.getByRole('button', { name: 'שולח…' })).toBeDisabled();
    await expect.poll(() => Boolean(releaseTransfer)).toBe(true);
    releaseTransfer();
    const posted = await response;
    expect(posted.status()).toBe(201);
    expect((await posted.json()).data.ticket.fieldValues).toMatchObject({ originalOnly: 'preserve this', sharedKey: 'source-only answer' });
    await expect(dialog).toBeVisible();
    await expect(roomControl(page)).toHaveCount(0);
    expect(await navigation(page)).toEqual(before);
    const sends = state.writes.filter(write => write.path.endsWith('/transfers'));
    expect(sends).toHaveLength(1);
    expect(sends[0].body).toMatchObject({ destinationRoomId: remote.id, reason: 'Synthetic handoff',
        fieldValues: { remoteCode: 'NET-81', remoteFlags: ['רשת'], remoteDate: '2026-11-20' } });
    expect(sends[0].body.fieldValues).not.toHaveProperty('sharedKey');
});

test('existing transfer recovers from settings and write errors and can cancel its draft', async ({ page }) => {
    const state = await fixture(page, { existing: true });
    const { dialog } = await existingInquiry(page);
    const before = await navigation(page);
    const formPath = '**/api/tickets/*/transfer-targets/' + remote.id + '/settings';
    const writePath = '**/api/tickets/*/transfers';
    const unavailable = route => route.fulfill({ status: 503, json: { success: false, error: { code: 'QA_UNAVAILABLE' } } });
    await page.route(formPath, unavailable);
    await selectExistingDestination(page, remote, state.options);
    const send = dialog.getByRole('button', { name: 'שליחת הפנייה', exact: true });
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(send).toBeDisabled();
    await page.unroute(formPath, unavailable);
    await dialog.getByRole('button', { name: 'טעינה מחדש' }).click();
    await dialog.getByLabel('קוד יעד').fill('NET-82');
    await dialog.getByPlaceholder('הסיבה להעברת הפנייה').fill('Synthetic failure and cancel');
    await page.route(writePath, route => route.request().method() === 'POST' ? unavailable(route) : route.fallback());
    await send.click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(dialog.getByLabel('קוד יעד')).toHaveValue('NET-82');
    await expect(send).toBeEnabled();
    expect(await navigation(page)).toEqual(before);
    await dialog.getByRole('button', { name: 'ביטול', exact: true }).click();
    await expect(roomControl(page)).toHaveCount(0);
    expect(await navigation(page)).toEqual(before);
    expect(state.writes.filter(write => write.path.endsWith('/transfers'))).toHaveLength(0);
});
