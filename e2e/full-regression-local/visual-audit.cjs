'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { startAcceptanceBrowser, navigate, expect, request, id } = require('../itzi/acceptance-browser-runtime.cjs');
const { inspect } = require('../responsive-viewport/surface-audit.cjs');
const { selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');

const phase = process.argv[2];
assert.ok(['before', 'after'].includes(phase));
const sizes = [[1920,1080], [2560,1440], [1366,768], [1280,720], [768,1024], [390,844]];
const root = process.env.TAMAR_ITZI_TEST_OUTPUT;
const axePath = process.env.TAMAR_AXE_PATH;
const only = process.env.TAMAR_VISUAL_SECTIONS?.split(',');
const results = { phase, cases: [], sections: [], externalRequests: [] };
const record = () => fs.writeFileSync(path.join(root, 'visual-audit.json'), JSON.stringify(results, null, 2));
const columns = ['customerName','treatment','description','phone','createdBy'];
const short = 'לקוח QA';
const long = 'International IT Service Desk — מנהלת מוקד תשתיות וטכנולוגיה ירושלים והדרום';
const columnsUnderAudit = [
    'h1','h2','h3','label','button:not(:empty)','input:not([type="hidden"])','select','[role="alert"]',
    '.inquiry-primary-text','.inquiry-secondary-text','.tamar-v22-sidebar-item',
    '.tamar-claude-kpi__value','.tamar-claude-card-title','[data-testid="ticket-workflow-badge"]'
];
const visible = locator => expect(locator.first()).toBeVisible({ timeout: 9500 });
const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
const pageMain = page => page.locator('main').last();
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).first();
const hash = (page, name) => expect(page).toHaveURL(new RegExp('#/' + name + '(?:[/?]|$)'));

async function fixtureData(env) {
    const [source, target] = env.fixture.rooms.map(id);
    const call = async (actor, route, { method = 'GET', body, version } = {}) => {
        const response = await request(env.runtime, route, { personalNumber: env.fixture.users[actor].personalNumber,
            method, body, headers: version === undefined ? {} : { 'If-Match': String(version) } });
        assert.ok([200,201].includes(response.status), JSON.stringify({ route, status: response.status, error: response.body?.error }));
        return response.data;
    };
    for (const room of [source, target]) {
        const route = '/api/settings/rooms/' + room;
        const settings = await call('super', route);
        await call('super', route, { method: 'PUT', version: settings.version, body: { value: { ...settings.value, tableFields: columns } } });
    }
    const create = (room, label, customerName, closed) => call('super', '/api/tickets', { method: 'POST', body: {
        roomId: room, subject: label, description: label, priority: 'LOW', clientRequestId: randomUUID(),
        fieldValues: { customerId: '0012345678', customerName, phone: '0500000000' },
        ...(closed ? { publishAndClose: true, closureSummary: 'סגירה לצורך בדיקה ויזואלית' } : {})
    } });
    for (const [index, name] of [short, long].entries()) {
        await create(source, 'פתוחה ' + index + ' — ' + name, name, false);
        await create(source, 'סגורה ' + index + ' — ' + name, name, true);
    }
    for (const [from, to] of [[source,target],[target,source]]) {
        for (const [index, name] of [short, long, 'Mixed עברית English 00123'].entries()) {
            const ticket = await create(from, 'העברה ' + index + ' — ' + name, name, false);
            const transfer = await call('super', '/api/tickets/' + ticket.id + '/transfers', {
                method: 'POST', version: ticket.version, body: { destinationRoomId: to, reason: 'סיבת העברה לצורך ביקורת עיצוב' }
            });
            const operation = [null,'accept','cancel'][index];
            if (operation) await call('super', '/api/ticket-transfers/' + transfer.transfer.id + '/' + operation, {
                method: 'POST', version: transfer.ticket.version, body: operation === 'cancel' ? { reason: 'ביטול העברה לצורך בדיקה' } : {}
            });
        }
    }
    return { source, target };
}

async function describe(page) {
    await page.evaluate(() => document.fonts.ready.then(() => true));
    return page.evaluate(selectors => {
        const visible = node => node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        const round = x => Math.round(x * 100) / 100;
        const dimensions = node => {
            const box = node.getBoundingClientRect();
            return Object.fromEntries(['left','top','width','height','right','bottom'].map(key => [key, round(box[key])]));
        };
        const styleFields = ['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','textAlign','direction','color','backgroundColor',
            'paddingInlineStart','paddingBlockStart','marginInlineStart','gap','borderRadius','borderWidth','boxShadow'];
        const typography = Object.fromEntries(selectors.map(selector => [selector, [...document.querySelectorAll(selector)]
            .filter(visible).slice(0, 8).map(node => {
                const computed = getComputedStyle(node);
                return { text: (node.innerText || node.getAttribute('aria-label') || '').trim().slice(0, 70), rect: dimensions(node),
                    ...Object.fromEntries(styleFields.map(field => [field, computed[field]])) };
            })]));
        const rows = [...document.querySelectorAll('[data-testid="board-item-row"]')].filter(visible).map(row => {
            const cells = {};
            for (const cell of row.querySelectorAll('[data-column-id]')) {
                const chip = cell.querySelector('.inquiry-icon-chip, svg');
                cells[cell.dataset.columnId] = { box: dimensions(cell), icon: chip ? dimensions(chip) : null };
            }
            const actions = {};
            for (const action of row.querySelectorAll('.tamar-row-actions button')) {
                actions[action.title || action.getAttribute('aria-label')] = dimensions(action);
            }
            return { box: dimensions(row), grid: getComputedStyle(row).gridTemplateColumns, cells, actions,
                badges: [...row.querySelectorAll('[data-workflow-status]')].map(badge => badge.dataset.workflowStatus) };
        });
        const byKey = {};
        const add = (key, left) => (byKey[key] ||= []).push(left);
        for (const row of rows) {
            for (const [key, cell] of Object.entries(row.cells)) {
                add('column:' + key, cell.box.left);
                if (cell.icon) add('icon:' + key, cell.icon.left);
            }
            for (const [key, rect] of Object.entries(row.actions)) add('action:' + key, rect.left);
        }
        const spreads = Object.fromEntries(Object.entries(byKey).filter(([, values]) => values.length > 1)
            .map(([key, values]) => [key, round(Math.max(...values) - Math.min(...values))]));
        const doc = document.documentElement;
        return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scrollWidth: doc.scrollWidth,
            rootDir: getComputedStyle(doc).direction, theme: doc.dataset.theme, typography, rows, spreads,
            fonts: [...document.fonts].map(font => ({ family: font.family, weight: font.weight, status: font.status })),
            fontResources: performance.getEntriesByType('resource').filter(r => /\.woff2/i.test(r.name))
                .map(r => ({ origin: new URL(r.name).origin === location.origin ? 'LOCAL' : 'EXTERNAL', name: new URL(r.name).pathname })) };
    }, columnsUnderAudit);
}

async function checkAxe(page) {
    if (!axePath) return null;
    if (!await page.evaluate(() => Boolean(window.axe))) await page.addScriptTag({ path: axePath });
    return page.evaluate(async () => {
        const result = await window.axe.run({ runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] } });
        const summarize = list => list.map(({ id, impact, nodes }) => ({ id, impact, count: nodes.length,
            nodes: nodes.slice(0, 22).map(node => ({ target: node.target, html: node.html, detail: node.failureSummary })) }));
        return { version: result.testEngine.version, violations: summarize(result.violations), review: summarize(result.incomplete),
            passed: result.passes.map(rule => rule.id) };
    });
}

async function capture(page, theme, name, target, viewports = sizes) {
    await visible(target);
    for (const [width,height] of viewports) {
        await page.setViewportSize({ width,height });
        await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const image = `${name}-${theme}-${width}x${height}.png`;
        const data = await describe(page);
        assert.equal(data.theme, theme);
        assert.equal(data.rootDir, 'rtl');
        if (['open','history','received','sent'].includes(name)) assert.ok(data.rows.length >= 2, name + ' needs comparable rows');
        if (phase === 'after' && ['open','history','received','sent'].includes(name)) {
            assert.ok(Object.values(data.spreads).every(spread => spread <= 1), JSON.stringify(data.spreads));
        }
        const audited = (width === 1366 || width === 390) ? await inspect(target.first()) : null;
        const accessibility = width === 1366 ? await checkAxe(page) : null;
        await page.screenshot({ path: path.join(root, image), animations: 'disabled', caret: 'hide' });
        results.cases.push({ name, ...data, image, geometry: audited?.failures, accessibility });
        record();
    }
}

function baselinePlugin() {
    const backup = path.resolve('.tamar-backups/full-regression-20261125/tamar-front');
    const front = path.resolve('tamar-front');
    const files = new Set([
        'src/responsiveTypography.css', 'src/features/tickets/components/InquiryListRow.jsx',
        'src/features/tickets/components/inquiryTableColumns.css', 'src/pages/TicketListPage/TicketListPage.jsx',
        'src/components/common/PageHeader.jsx', 'src/pages/SettingsPage/SettingsPage.jsx', 'src/pages/SettingsPage/generalSettings.css',
        'src/features/settings/styles/centralFieldEditor.css', 'src/features/notifications/GlobalToastViewport.jsx',
        'src/pages/TicketListPage/TicketModal.jsx', 'src/features/tickets/chat/components/TicketChatDrawer.jsx',
        'src/features/superAdmin/components/SystemControlTab.jsx', 'src/features/superAdmin/components/SuperAdminHeader.jsx',
        'src/features/auth/local/LocalDevelopmentAuthUi.jsx', 'src/components/common/PageLoadingState.jsx',
        'src/assets/fonts/fonts.css', 'src/features/superAdmin/components/OrganizationTab.jsx'
    ]);
    return { name: 'tamar-visual-baseline', enforce: 'pre', transform(_, moduleId) {
        const relative = path.relative(front, moduleId.split('?')[0]).replaceAll('\\', '/');
        if (files.has(relative)) return fs.readFileSync(path.join(backup, relative), 'utf8');
    } };
}

async function platformFonts(page) {
    await page.evaluate(async () => {
        const container = document.createElement('div');
        container.hidden = false;
        container.style.cssText = 'position:absolute;inset-inline-start:-2000px;pointer-events:none';
        container.id = 'audit-font-specimens';
        for (const family of ['Assistant','Rubik']) {
            for (const weight of [400,500,600,700,800]) {
                const node = document.createElement('span');
                node.dataset.font = family + '-' + weight;
                node.style.font = `${weight} 16px "${family}"`;
                node.textContent = 'טקסט בעברית English 000123';
                container.append(node);
                await document.fonts.load(node.style.font, node.textContent);
            }
        }
        document.body.append(container);
        await document.fonts.ready;
    });
    const client = await page.context().newCDPSession(page);
    try {
        await client.send('DOM.enable');
        await client.send('CSS.enable');
        const { root } = await client.send('DOM.getDocument');
        const { nodeIds } = await client.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '#audit-font-specimens span' });
        const specimens = await page.locator('#audit-font-specimens span').evaluateAll(nodes => nodes.map(node => node.dataset.font));
        return await Promise.all(nodeIds.map(async (nodeId, index) => ({
            specimen: specimens[index], ...(await client.send('CSS.getPlatformFontsForNode', { nodeId }))
        })));
    } finally {
        await client.detach();
        await page.locator('#audit-font-specimens').evaluate(node => node.remove());
    }
}

async function run() {
    const transport = {};
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false,
        fixtureOptions: { foreign: true, roomFields: 'none', legacyActorTokens: false }, report: transport,
        browserPlugins: phase === 'before' && process.argv.includes('--backups') ? [baselinePlugin()] : [] });
    try {
        results.browser = transport.browserVersion;
        const { source, target } = await fixtureData(env);
        const themes = process.env.TAMAR_VISUAL_THEME ? [process.env.TAMAR_VISUAL_THEME] : ['light','dark'];
        for (const theme of themes) {
            const { page, context } = await env.createPage({ actor: 'super', roomId: source, go: false, theme });
            await page.route(url => url.origin !== env.origin && /^https?:/.test(url.protocol), async route => {
                results.externalRequests.push(new URL(route.request().url()).origin);
                await route.abort();
            });
            const section = async (name, callback) => {
                if (only && !only.includes(name)) return;
                try { await page.setViewportSize({ width: 1366, height: 768 }); await callback(); results.sections.push({ name, theme, passed: true }); }
                catch (error) {
                    results.sections.push({ name, theme, passed: false, error: error.message.slice(0, 1700) });
                    await page.screenshot({ path: path.join(root, `error-${name}-${theme}.png`) }).catch(() => {});
                }
                console.log(theme, name, results.sections.at(-1).passed);
                record();
            };
            const go = async (view, route = view) => { await navigate(page, view); await hash(page, route); };
            const rows = page.getByTestId('board-item-row');
            const showDetails = async () => {
                if (await page.getByTestId('ticket-details-modal').isVisible()) return page.getByTestId('ticket-details-modal');
                await go('open','open_complaints');
                await rows.first().getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
                const modal = page.getByTestId('ticket-details-modal');
                await visible(modal);
                return modal;
            };
            try {
                await page.goto(env.origin + '/#/dashboard?roomId=' + source, { waitUntil: 'domcontentloaded' });
                const input = page.locator('[name="local-development-personal-number"]');
                await section('login', () => capture(page, theme, 'login', page.locator('#root')));
                await section('login-error', async () => {
                    await input.fill('00000987654321'); await button(page, 'כניסה').click();
                    await visible(page.getByText(/לא נמצא משתמש תואם בתמר/));
                    await capture(page, theme, 'login-error', page.locator('#root'), [[1366,768],[390,844]]);
                });
                await input.fill(env.fixture.users.super.personalNumber); await button(page, 'כניסה').click();
                await visible(page.locator('.dashboard-page-v4b'));
                if (await button(page, 'לא, תודה').isVisible()) await button(page, 'לא, תודה').click();
                results.platformFonts ||= await platformFonts(page);
                await section('dashboard', () => capture(page, theme, 'dashboard', page.locator('.dashboard-page-v4b')));
                await section('learning', async () => {
                    const entry = button(page, 'הדרכה');
                    await entry.click();
                    const dialog = page.getByTestId('learning-center');
                    await capture(page, theme, 'learning', dialog);
                    await page.keyboard.press('Escape');
                    await expect(dialog).not.toBeVisible();
                });
                await section('tv', async () => {
                    await button(page, 'תצוגה רצה').click();
                    await visible(page.frameLocator('iframe').locator('#app'));
                    await capture(page, theme, 'tv', page.locator('iframe'), [[1920,1080],[3840,2160]]);
                    await page.frameLocator('iframe').getByRole('button', { name: 'תצוגת נתונים', exact: true }).click();
                });
                await section('new', async () => { await go('new','new_complaint'); await visible(button(page, 'פרסם פנייה')); await capture(page, theme, 'new', pageMain(page)); });
                await section('tasks', async () => { await go('my_tasks'); await capture(page, theme, 'tasks', pageMain(page)); });
                await section('open', async () => { await go('open','open_complaints'); await visible(rows.nth(1)); await capture(page, theme, 'open', pageMain(page)); });
                await section('details', async () => {
                    const modal = await showDetails(); await capture(page, theme, 'details', modal);
                    await modal.getByRole('button', { name: 'צ׳אט הפנייה', exact: true }).click();
                    await capture(page, theme, 'chat', page.getByTestId('ticket-chat-drawer'), [[1366,768],[390,844]]);
                });
                await section('transfer', async () => {
                    await go('dashboard'); await visible(page.locator('.dashboard-page-v4b'));
                    const modal = await showDetails();
                    await selectTransferDestination(modal, target);
                    await capture(page, theme, 'transfer', modal);
                });
                await section('history', async () => { await go('history'); await visible(rows.nth(1)); await capture(page, theme, 'history', pageMain(page)); });
                await section('received', async () => {
                    await go('external'); await button(page, 'פניות שהתקבלו').click();
                    await visible(rows.filter({ has: page.locator('[data-workflow-status="pending"]') }));
                    await visible(rows.nth(1)); await capture(page, theme, 'received', pageMain(page));
                });
                await section('sent', async () => {
                    await button(page, 'פניות שנשלחו').click(); await visible(page.locator('[data-board-type="EXTERNAL_SENT"]').nth(1));
                    await capture(page, theme, 'sent', pageMain(page));
                });
                await section('settings', async () => { await go('settings'); await visible(heading(page, 'בחרו תבנית')); await capture(page, theme, 'settings', pageMain(page)); });
                await section('field-editor', async () => {
                    await page.locator('[data-template-type="text"]').click();
                    const editor = page.locator('.tamar-central-field-editor');
                    await capture(page, theme, 'field-editor', editor);
                    await editor.getByRole('textbox', { name: 'שם השדה', exact: true }).fill('טיוטת בדיקה זמנית');
                    await page.getByRole('button', { name: 'ביטול יצירת שדה', exact: true }).click();
                    await page.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click();
                    await go('dashboard');
                });
                await section('settings-general', async () => {
                    await go('settings'); await button(page, 'הגדרות כלליות').click();
                    await capture(page, theme, 'settings-general', pageMain(page));
                    if (phase === 'after') {
                        await page.setViewportSize({ width: 1366, height: 768 });
                        const summaries = page.locator('.tamar-incident-template__summary');
                        const second = await summaries.nth(1).innerText();
                        const move = page.getByRole('button', { name: 'הזזת תבנית למעלה', exact: true }).nth(1);
                        await move.focus();
                        await page.keyboard.press('Tab');
                        await page.keyboard.press('Shift+Tab');
                        await expect(move).toBeFocused();
                        assert.ok(await move.evaluate(element => element.matches(':focus-visible') && getComputedStyle(element).outlineStyle !== 'none'));
                        const saved = page.waitForResponse(response => response.request().method() === 'PUT'
                            && new URL(response.url()).pathname.startsWith('/api/settings/rooms/'));
                        await move.press('Enter');
                        await expect(summaries.first()).toContainText(second.split('\n')[0]);
                        assert.equal((await saved).status(), 200);
                    }
                });
                await section('ticket-configuration', async () => {
                    await go('settings'); await button(page, 'הגדרות תצוגה').click();
                    await capture(page, theme, 'ticket-configuration', page.locator('[data-settings-tab="display"]'));
                });
                await section('users', async () => {
                    await go('user_management'); await visible(button(page, 'צור משתמש חדש'));
                    await capture(page, theme, 'users', pageMain(page));
                    await button(page, 'צור משתמש חדש').click();
                    await capture(page, theme, 'new-user', page.getByRole('dialog'));
                    await page.keyboard.press('Escape');
                });
                await section('access', async () => { await go('access_requests'); await visible(heading(page, 'ניהול בקשות גישה')); await capture(page, theme, 'access', pageMain(page)); });
                await section('control', async () => {
                    await go('super_admin','super-admin'); await visible(heading(page, 'מרכז שליטה מערכתי'));
                    for (const [index, tab] of ['סקירה כללית','ביצועים ותפעול','מבנה ארגוני','משתמשים והרשאות','בקרת מערכת','יומן שינויים'].entries()) {
                        if (tab === 'מבנה ארגוני') await button(page, 'ניהול והגדרות').click();
                        await page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name: tab, exact: true }).click();
                        await capture(page, theme, 'control-' + index, page.locator('.tamar-control-center-page'), [[1920,1080],[1366,768],[390,844]]);
                    }
                });
                await section('organization-forms', async () => {
                    await go('super_admin','super-admin');
                    await button(page, 'ניהול והגדרות').click();
                    await button(page, 'מבנה ארגוני').click();
                    const search = page.getByPlaceholder('חיפוש בעץ...');
                    const modal = page.getByRole('dialog').filter({ has: page.getByTestId('organization-create-name') });
                    const dialogs = [
                        ['create-environment', null, page.getByTestId('super-admin-create-environment')],
                        ['create-sub-environment', env.fixture.environment.name, button(page, 'יצירת תת-סביבה')],
                        ['create-room', env.fixture.subEnvironment.name, button(page, 'יצירת חדר')]
                    ];
                    for (const [name, filter, trigger] of dialogs) {
                        if (filter) await search.fill(filter);
                        await trigger.click();
                        if (name === 'create-environment') {
                            await modal.getByTestId('organization-create-submit').click();
                            await visible(modal.getByRole('alert'));
                        }
                        await capture(page, theme, name, modal, [[1366,768],[390,844]]);
                        await button(modal, 'ביטול').click();
                        await expect(modal).not.toBeVisible();
                        await page.setViewportSize({ width: 1366, height: 768 });
                    }
                });
                await section('hierarchy', async () => {
                    await navigate(page, 'hierarchy');
                    await visible(page.locator('.tamar-hierarchy-brandbar-v4'));
                    await capture(page, theme, 'hierarchy', page.locator('.tamar-hierarchy-brandbar-v4').locator('..'));
                    const modal = page.getByRole('dialog').filter({ has: page.locator('#environment-selection-title') });
                    if (await modal.isVisible()) {
                        await capture(page, theme, 'environment-picker', modal, [[1920,1080],[1366,768],[390,844]]);
                        await page.keyboard.press('Escape');
                    }
                });
                await section('intake', async () => { await go('intake','intake_requests'); await capture(page, theme, 'intake', pageMain(page)); });
            } finally { await context.close(); }
        }
        results.pageErrors = transport.pageErrors || [];
        record();
        console.log('visual cases:', results.cases.length, 'sections failed:', results.sections.filter(item => !item.passed).length);
        if (results.sections.some(item => !item.passed) || results.pageErrors.length) process.exitCode = 1;
    } finally { await env.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
