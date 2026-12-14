'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { startAcceptanceBrowser, navigate, request, ok, id, expect } = require('../itzi/acceptance-browser-runtime.cjs');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Use e2e/itzi/run-isolated.cjs');
const report = { tests: [], matrix: [], screenshots: [], pageErrors: [], consoleErrors: [], failedRequests: [], geometry: [], mutations: [] };
let env, page, context, fixture, baseline, selectedData;
const tabs = [
    ['overview', 'סקירה כללית'], ['operations', 'ביצועים ותפעול'], ['organization', 'מבנה ארגוני'],
    ['users', 'משתמשים והרשאות'], ['control', 'בקרת מערכת'], ['audit', 'יומן שינויים']
];
const save = () => fs.writeFileSync(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2));
const combobox = label => page.getByRole('combobox', { name: label, exact: true });
const scopeRow = () => combobox('מערכת').locator('..').locator('..');
const tabButton = label => page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name: label, exact: true });
const api = (query = {}, actor = 'super') => request(env.runtime, '/api/control-center?' + new URLSearchParams(query), { token: fixture.users[actor].token });
const openCount = data => data.overview.kpis.find(kpi => kpi.id === 'open').value;

async function screenshot(name, target = page) {
    const file = path.join(output, name + '.png');
    await target.screenshot({ path: file, animations: 'disabled' });
    report.screenshots.push(file);
}
async function step(name, action) {
    try { await action(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) {
        report.tests.push({ name, status: 'FAIL', error: error.stack });
        console.error('FAIL ' + name + ': ' + error.message);
        if (page && !page.isClosed()) {
            await screenshot('failure-' + report.tests.length).catch(() => {});
            fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => ''));
        }
        throw error;
    } finally { save(); }
}
function observe(target) {
    target.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
    target.on('requestfailed', req => { if (req.failure()?.errorText !== 'net::ERR_ABORTED') report.failedRequests.push({ path: new URL(req.url()).pathname, error: req.failure()?.errorText }); });
    target.on('request', req => {
        const pathname = new URL(req.url()).pathname;
        if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) report.mutations.push({ method: req.method(), path: pathname });
    });
}
async function assertRemoved(target = page) {
    await expect(target.getByText('איפוס לכל המערכת', { exact: true })).toHaveCount(0);
    await expect(target.getByRole('button', { name: 'איפוס סינונים', exact: true })).toHaveCount(0);
    await expect(target.locator('a,button,[role="button"]').filter({ hasText: 'איפוס לכל המערכת' })).toHaveCount(0);
    if (await target.locator('.tamar-control-center-page').count()) {
        const row = target.getByRole('combobox', { name: 'מערכת', exact: true }).locator('..').locator('..');
        await expect(row.locator('select')).toHaveCount(3);
        await expect(row.locator('button,a,[role="button"]')).toHaveCount(0);
        assert.equal(await row.locator(':scope > *').count(), 4);
    }
}
async function choose(label, value) {
    const current = await combobox(label).inputValue();
    if (current === value) return selectedData;
    const scope = { environmentId: await combobox('מערכת').inputValue(), subEnvironmentId: await combobox('תת-סביבה').inputValue(), roomId: await combobox('חדר').inputValue() };
    if (label === 'מערכת') Object.assign(scope, { environmentId: value, subEnvironmentId: '', roomId: '' });
    else if (label === 'תת-סביבה') Object.assign(scope, { subEnvironmentId: value, roomId: '' });
    else scope.roomId = value;
    const response = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/control-center' && response.ok() && Object.entries(scope).every(([key, expected]) => (url.searchParams.get(key) || '') === expected);
    });
    await combobox(label).selectOption(value);
    selectedData = (await (await response).json()).data;
    await expect(page.getByText('טוען נתונים לטווח שנבחר…', { exact: true })).toHaveCount(0);
    await expect(combobox(label)).toHaveValue(value);
    await assertRemoved();
    return selectedData;
}
async function goTab(tab, label) {
    await tabButton(label).click();
    await expect(page).toHaveURL(new RegExp('/super-admin/' + tab));
    await expect(page.locator('.tamar-control-center-page')).toBeVisible();
    await assertRemoved();
}
function selectWithOption(label) { return page.locator('select').filter({ has: page.locator('option', { hasText: label }) }); }

async function main() {
    env = await startAcceptanceBrowser({ output, fixtureOptions: { foreign: true }, configure: false, retainDatabase: true, report });
    fixture = env.fixture;
    const [first, second, foreign] = fixture.graphs;
    const management = env.runtime.services.organization.managementService;
    const extraSub = await management.createSubEnvironment({ systemId: first.system._id, environmentId: first.environment._id, key: 'reset-removal-extra-sub', name: 'תת סביבה נוספת לבדיקת סינון' });
    const extraRoom = await management.createRoom({ systemId: first.system._id, environmentId: first.environment._id, subEnvironmentId: extraSub._id, key: 'reset-removal-extra-room', name: 'חדר נוסף לבדיקת סינון' });
    const emptyRoom = await management.createRoom({ systemId: first.system._id, environmentId: first.environment._id, subEnvironmentId: extraSub._id, key: 'reset-removal-empty-room', name: 'חדר ללא פניות לבדיקת סינון' });
    const counts = new Map([[id(first.rooms[0]), 3], [id(first.rooms[1]), 2], [id(second.rooms[0]), 1], [id(extraRoom), 1]]);
    for (const [roomId, count] of counts) for (let index = 0; index < count; index++) {
        await env.runtime.services.tickets.ticketService.create(fixture.users.super.id, { roomId,
            subject: 'בדיקת מרכז שליטה ' + roomId.slice(-4) + ' ' + index,
            description: 'נתוני בדיקה מבודדים בלבד', priority: index % 2 ? 'HIGH' : 'LOW',
            fieldValues: require('../../tamar-server/tests/helpers/ticketCustomerFields.js')() });
    }
    report.fixtures = { environments: [id(first.environment), id(second.environment)], subEnvironments: [id(first.subEnvironment), id(extraSub)], counts: Object.fromEntries(counts), emptyRoom: id(emptyRoom), foreignEnvironment: id(foreign.environment) };
    baseline = ok(await api());
    ({ page, context } = await env.createPage({ actor: 'super' }));
    observe(page);
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
    await navigate(page, 'super_admin');
    await expect(page.locator('.tamar-control-center-page')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await step('הסרה מלאה בכל שש הלשוניות למנהל־על', async () => {
        assert.equal(openCount(baseline), 7);
        assert.equal(baseline.organization.environments.length, 2);
        assert.ok(!baseline.organization.environments.some(item => item.id === id(foreign.environment)));
        for (const [tab, label] of tabs) {
            await goTab(tab, label);
            await screenshot('super-' + tab);
            report.matrix.push({ role: 'SUPER_ADMIN', tab, scope: 'SYSTEM', action: 'היעדר כפתור וטעינת לשונית', status: 'PASS' });
        }
    });
    await step('סביבה, תת־סביבה וחדר מסננים נתונים ושומרים על הבחירה בכל שש הלשוניות', async () => {
        assert.equal(openCount(await choose('מערכת', id(first.environment))), 6);
        assert.equal(openCount(await choose('תת-סביבה', id(first.subEnvironment))), 5);
        assert.equal(openCount(await choose('חדר', id(first.rooms[0]))), 3);
        for (const [tab, label] of tabs) {
            await goTab(tab, label);
            await expect(combobox('מערכת')).toHaveValue(id(first.environment));
            await expect(combobox('תת-סביבה')).toHaveValue(id(first.subEnvironment));
            await expect(combobox('חדר')).toHaveValue(id(first.rooms[0]));
            const url = new URL((await page.url()).split('#')[1], env.origin);
            assert.equal(url.searchParams.get('room'), id(first.rooms[0]));
            report.matrix.push({ role: 'SUPER_ADMIN', tab, scope: id(first.rooms[0]), action: 'שמירת היקף מסונן', status: 'PASS' });
        }
        const fresh = page.waitForResponse(r => new URL(r.url()).pathname === '/api/control-center' && r.ok());
        await page.reload();
        assert.equal(openCount((await (await fresh).json()).data), 3);
        await expect(combobox('חדר')).toHaveValue(id(first.rooms[0]));
        await assertRemoved();
    });
    await step('שינוי סביבה ותת־סביבה מנקה בחירות תלויות והמסננים מתרחבים בבחירה רגילה', async () => {
        assert.equal(openCount(await choose('תת-סביבה', id(extraSub))), 1);
        await expect(combobox('חדר')).toHaveValue('');
        await expect(combobox('חדר').locator(`option[value="${id(first.rooms[0])}"]`)).toHaveCount(0);
        assert.equal(openCount(await choose('חדר', id(extraRoom))), 1);
        assert.equal(openCount(await choose('מערכת', id(second.environment))), 1);
        await expect(combobox('תת-סביבה')).toHaveValue('');
        await expect(combobox('חדר')).toHaveValue('');
        await expect(combobox('חדר').locator(`option[value="${id(extraRoom)}"]`)).toHaveCount(0);
        assert.equal(openCount(await choose('מערכת', '')), 7);
        await expect(combobox('תת-סביבה')).toBeDisabled();
        await expect(combobox('חדר')).toBeDisabled();
    });
    await step('מסנני זמן ומדדי הסקירה נשארים תקינים', async () => {
        await goTab('overview', 'סקירה כללית');
        for (const label of ['7 ימים', '30 ימים', '14 ימים']) {
            const pending = page.waitForResponse(r => new URL(r.url()).pathname === '/api/control-center' && r.ok());
            await page.getByRole('button', { name: label, exact: true }).click();
            assert.equal(openCount((await (await pending).json()).data), 7);
            await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
        }
        await page.getByRole('button', { name: 'טווח מותאם', exact: true }).click();
        await page.getByRole('button', { name: 'החל', exact: true }).click();
        await expect(page.getByText('יש לבחור תאריך התחלה ותאריך סיום.', { exact: true })).toBeVisible();
        const to = new Date().toISOString().slice(0, 10);
        const from = new Date(Date.now() - 86400000 * 6).toISOString().slice(0, 10);
        await page.getByLabel('מתאריך', { exact: true }).fill(from);
        await page.getByLabel('עד תאריך', { exact: true }).fill(to);
        const pending = page.waitForResponse(r => {
            const url = new URL(r.url()); return url.pathname === '/api/control-center' && url.searchParams.get('dateFrom') === from && url.searchParams.get('dateTo') === to && r.ok();
        });
        await page.getByRole('button', { name: 'החל', exact: true }).click();
        assert.equal(openCount((await (await pending).json()).data), 7);
        await assertRemoved();
    });
    await step('כל תתי־הלשוניות בביצועים ותפעול נטענות', async () => {
        await goTab('operations', 'ביצועים ותפעול');
        for (const [label, content] of [['עומסים', 'עומס לפי חדר'], ['זמני טיפול ו-SLA', 'פתוחות מול סגורות'], ['שיוכים', 'שיוכים אוטומטיים מול ידניים'], ['דחיפות', 'נפח לפי דחיפות']]) {
            await page.getByRole('button', { name: label, exact: true }).click();
            await expect(page.getByText(content, { exact: true })).toBeVisible();
        }
    });
    await step('חיפוש ובחירת ישות במבנה הארגוני', async () => {
        await goTab('organization', 'מבנה ארגוני');
        const search = page.getByPlaceholder('חיפוש בעץ...');
        await search.fill('NO_SUCH_CONTROL_ENTITY');
        await expect(page.getByText('לא נמצאו ישויות התואמות לסינון או לחיפוש.', { exact: true })).toBeVisible();
        await search.fill(extraRoom.name);
        await page.getByRole('button', { name: new RegExp('^חדר ' + extraRoom.name) }).click();
        await expect(page.getByText('אין פעולות נוספות הנתמכות בישות זו.', { exact: true })).toBeVisible();
        await search.clear();
    });
    await step('חיפוש משתמשים וסינון תפקיד וסטטוס ממשיכים לפעול מול השרת', async () => {
        await goTab('users', 'משתמשים והרשאות');
        const search = page.getByPlaceholder('חיפוש משתמש...');
        const absent = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && new URL(r.url()).searchParams.get('search') === 'NO_SUCH_CONTROL_USER' && r.ok());
        await search.fill('NO_SUCH_CONTROL_USER');
        assert.equal((await (await absent).json()).data.pagination.totalItems, 0);
        const found = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && new URL(r.url()).searchParams.get('search') === 'בודק manager' && r.ok());
        await search.fill('בודק manager');
        assert.equal((await (await found).json()).data.pagination.totalItems, 1);
        await expect(page.getByText('בודק manager', { exact: true })).toBeVisible();
        await selectWithOption('כל התפקידים').selectOption('ROOM_MANAGER');
        await selectWithOption('כל הסטטוסים').selectOption('inactive');
        await expect(page.getByText('בודק manager', { exact: true })).toHaveCount(0);
        await selectWithOption('כל הסטטוסים').selectOption('active');
        await expect(page.getByText('בודק manager', { exact: true })).toBeVisible();
    });
    await step('סינון חומרה וקטגוריה בבקרת מערכת ללא פעולות שינוי', async () => {
        await goTab('control', 'בקרת מערכת');
        const severity = selectWithOption('כל החומרות');
        await severity.selectOption('success');
        await expect(page.getByRole('button', { name: /^קריטי פניות ללא מטפל / })).toHaveCount(0);
        await severity.selectOption('critical');
        await selectWithOption('כל הקטגוריות').selectOption({ label: 'תפעול' });
        await expect(page.getByRole('button', { name: /^קריטי פניות ללא מטפל / })).toBeVisible();
    });
    await step('חיפוש משתמש, תאריך, פעולה ועימוד ביומן השינויים', async () => {
        await goTab('audit', 'יומן שינויים');
        const search = page.getByPlaceholder('חיפוש לפי משתמש, חדר או פנייה...');
        await expect(page.getByRole('button', { name: 'הבא', exact: true })).toBeEnabled();
        await page.getByRole('button', { name: 'הבא', exact: true }).click();
        await expect(page.getByText(/עמוד 2 מתוך/)).toBeVisible();
        await search.fill('NO_SUCH_CONTROL_EVENT');
        await expect(page.getByText('לא נמצאו אירועים בטווח שנבחר', { exact: true })).toBeVisible();
        await search.fill('בודק super');
        await expect(page.getByText('לא נמצאו אירועים בטווח שנבחר', { exact: true })).toHaveCount(0);
        const date = baseline.auditEvents.find(event => event.type === 'TICKET_CREATED').timestamp.slice(0, 10);
        await selectWithOption('כל התאריכים').selectOption(date);
        await selectWithOption('כל הפעולות').selectOption('TICKET_CREATED');
        await expect(page.getByText('עמוד 1 מתוך 2', { exact: true })).toBeVisible();
        await expect(page.getByRole('button').filter({ hasText: 'TICKET_CREATED' }).first()).toBeVisible();
        await assertRemoved();
    });
    await step('חדר ללא נתונים אינו שובר אף אחת משש הלשוניות', async () => {
        await choose('מערכת', id(first.environment));
        await choose('תת-סביבה', id(extraSub));
        assert.equal(openCount(await choose('חדר', id(emptyRoom))), 0);
        for (const [tab, label] of tabs) {
            await goTab(tab, label);
            report.matrix.push({ role: 'SUPER_ADMIN', tab, scope: id(emptyRoom), action: 'היקף ללא פניות', status: 'PASS' });
        }
        await screenshot('empty-room');
    });
    await step('הסרת הכפתור אינה משאירה תא ריק או שורת רווח ברוחבי מסך שונים', async () => {
        for (const viewport of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 768, height: 900 }]) {
            await page.setViewportSize(viewport);
            await assertRemoved();
            const geometry = await scopeRow().evaluate(row => {
                const box = row.getBoundingClientRect();
                return { height: box.height, childCount: row.children.length,
                    children: [...row.children].map(child => ({ tag: child.tagName, height: child.getBoundingClientRect().height, width: child.getBoundingClientRect().width })),
                    overflow: document.documentElement.scrollWidth > innerWidth + 1 };
            });
            assert.equal(geometry.childCount, 4);
            assert.ok(geometry.height < 110);
            assert.ok(geometry.children.every(child => child.width > 0 && child.height > 0));
            assert.equal(geometry.overflow, false);
            report.geometry.push({ viewport, ...geometry });
            await screenshot('scope-' + viewport.width);
        }
        await page.setViewportSize({ width: 1440, height: 1000 });
    });
    await step('הרשאות השרת הקיימות ומניעת היקף זר נשמרות', async () => {
        for (const actor of ['manager', 'destinationManager', 'subAdmin', 'environmentAdmin', 'ordinary']) {
            assert.equal((await api({}, actor)).status, 403, actor);
            assert.equal((await api({ roomId: id(first.rooms[0]) }, actor)).status, 403, actor);
        }
        assert.equal((await api({ environmentId: id(foreign.environment) })).status, 403);
        assert.equal((await api({ environmentId: id(second.environment), roomId: id(first.rooms[0]) })).status, 400);
        const anonymous = await request(env.runtime, '/api/control-center');
        assert.equal(anonymous.status, 401);
        assert.equal(openCount(ok(await api({ roomId: id(first.rooms[0]) }))), 3);
    });
    await step('משתמשים ללא הרשאת מרכז שליטה אינם רואים את הכפתור גם בכתובות ישירות', async () => {
        for (const actor of ['manager', 'subAdmin', 'environmentAdmin', 'ordinary']) {
            const other = await env.createPage({ actor });
            observe(other.page);
            for (const [tab] of tabs) {
                await other.page.goto(env.origin + '/?roomId=' + id(first.rooms[0]) + '#/super-admin/' + tab);
                await expect(other.page.getByText('מרכז השליטה זמין למנהלי־על בלבד.', { exact: true })).toBeVisible();
                await expect(other.page.locator('.tamar-control-center-page')).toHaveCount(0);
                await assertRemoved(other.page);
                report.matrix.push({ role: actor, tab, action: 'כתובת ישירה ללא הרשאה', status: 'PASS' });
            }
            await other.context.close();
        }
    });
    await step('לא בוצע שינוי נתונים ממרכז השליטה ולא נרשמו שגיאות JavaScript או רשת', async () => {
        assert.deepEqual(report.pageErrors, []);
        assert.deepEqual(report.consoleErrors, []);
        assert.deepEqual(report.failedRequests, []);
        const writes = report.mutations.filter(item => item.path !== '/api/auth/me');
        assert.deepEqual(writes, []);
        assert.equal(openCount(ok(await api())), openCount(baseline));
        assert.equal(ok(await api()).auditEvents.length, baseline.auditEvents.length);
    });
}

main().catch(error => { console.error(error.stack); process.exitCode = 1; })
    .finally(async () => {
        await context?.tracing.stop({ path: path.join(output, 'browser-trace.zip') }).catch(() => {});
        await env?.close();
        report.dataRetained = true;
        save();
    });
