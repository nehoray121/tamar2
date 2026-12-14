const { prepareLocalBrowserSession, roomMemberships, dismissLearningOffer, openLoopbackFixture } = require('../support/local-browser-session.cjs');
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('../../node_modules/playwright-core/lib/utilsBundle.js');
const roomId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ids = { system: '111111111111111111111111', environment: '222222222222222222222222', sub: '333333333333333333333333', room: roomId };
const output = path.resolve('artifacts/field-editor');
fs.mkdirSync(output, { recursive: true });

async function setup(page, { large = false, theme = 'dark', baseline = false, manager = true, types = false, chain = false, parentCount, longParentNames = false } = {}) {
    const { createDefaultSettings, legacyInquiryFields, createDefaultSections } = await import('../../tamar-front/src/features/settings/constants/settingsDefaults.js');
    const state = { value: createDefaultSettings(), version: 4, writes: [], fail: false, delay: 0, requests: [], errors: [] };
    state.value.fields = structuredClone(legacyInquiryFields);
    state.value.sections = createDefaultSections(state.value.fields);
    if (chain) {
        Object.assign(state.value.fields.find((field) => field.id === 'city'), { type: 'multiselect', parentId: 'network', dependencyMap: { 'סודי': ['תל אביב', 'חיפה'], 'גלוי': ['ירושלים'] } });
        state.value.fields.find((field) => field.id === 'neighborhood').type = 'multiselect';
    }
    if (types) for (const type of ['text', 'longtext', 'select', 'multiselect', 'time', 'checkboxes', 'date', 'link', 'phone', 'user']) {
        state.value.fields.push({ id: `fixture-${type}`, name: `בדיקה ${type}`, type, required: false, active: false, visible: false,
            options: ['select', 'multiselect', 'checkboxes'].includes(type) ? ['אפשרות א', 'אפשרות ב'] : [],
            linkConfig: type === 'link' ? { targetType: 'external', url: 'https://example.com', displayStyle: 'button', openInNewTab: true } : {} });
    }
    // Definitions come only from isolated test data, not a mutation of a room.
    if (large) {
        const parent = state.value.fields.find((field) => field.id === 'city');
        parent.options = Array.from({ length: 30 }, (_, index) => `עיר ${String(index + 1).padStart(2, '0')}`);
        const child = state.value.fields.find((field) => field.id === 'neighborhood');
        child.options = Array.from({ length: 50 }, (_, index) => `שכונה ${String(index + 1).padStart(2, '0')}`);
        child.dependencyMap = { [parent.options[0]]: [child.options[0], child.options[49]], [parent.options[29]]: [child.options[7]] };
    }
    if (parentCount !== undefined) {
        const parent = state.value.fields.find(field => field.id === 'city');
        const child = state.value.fields.find(field => field.id === 'neighborhood');
        parent.options = Array.from({ length: parentCount }, (_, i) => `ערך ${String(i + 1).padStart(2, '0')}${longParentNames ? ' עם שם ארוך במיוחד לבדיקת תצוגה נגישה' : ''}`);
        child.dependencyMap = Object.fromEntries(parent.options.map((option, i) => [option, [child.options[i % child.options.length]]]));
    }
    await prepareLocalBrowserSession(page, { theme });
    await dismissLearningOffer(page);
    if (baseline) await page.route('**/src/app/AppRoutes.jsx', async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('/src/pages/SettingsPage/SettingsPage.jsx', '/src/pages/SettingsPage/SettingsPage.jsx?editor-baseline') });
    });
    await page.route('**/socket.io/**', (route) => route.abort());
    await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
        const request = route.request(); const url = new URL(request.url());
        state.requests.push({ method: request.method(), path: url.pathname });
        if (url.pathname.includes('/analytics/')) return route.fulfill({ status: 503, json: { success: false, error: { code: 'FIXTURE_OUT_OF_SCOPE' } } });
        let data = {};
        if (url.pathname === '/api/dashboard') return route.fulfill({ json: { success: true, data: {
            metrics: { total: 0, open: 0, closed: 0, overdue: 0, urgentOpen: 0, unassigned: 0, recentlyHandled: 0, openedToday: 0, averageHandlingHours: 0 },
            trend: [], categoryTrend: [], priorityData: [], workload: [], attention: [], inquiries: []
        } } });
        if (url.pathname === '/api/auth/me') data = {
            status: 'AUTHORIZED', user: { id: '444444444444444444444444', name: 'משתמש בדיקה', personalNumber: '1234567' },
            effectiveAccess: { systemIds: [ids.system], environmentIds: [ids.environment], subEnvironmentIds: [ids.sub], roomIds: [roomId] },
            memberships: roomMemberships(ids, [roomId], manager), capabilities: { manageRoom: manager }
        };
        else if (url.pathname === '/api/access-request-options') data = {
            systems: [{ id: ids.system, name: 'מערכת בדיקה' }], environments: [{ id: ids.environment, name: 'סביבה' }],
            subEnvironments: [{ id: ids.sub, name: 'תת סביבה' }], rooms: [{ id: roomId, name: 'Room A' }]
        };
        else if (url.pathname.startsWith('/api/settings/rooms/')) {
            if (request.method() === 'PUT') {
                state.writes.push({ value: request.postDataJSON().value, version: request.headers()['if-match'] });
                if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
                if (state.fail) return route.fulfill({ status: 500, json: { success: false, error: { code: 'FIXTURE_FAILURE', message: 'שגיאת בדיקה' } } });
                if (request.headers()['if-match'] !== `"${state.version}"`) return route.fulfill({ status: 409, json: { success: false, error: { code: 'SETTINGS_VERSION_CONFLICT' } } });
                state.value = { ...state.value, ...request.postDataJSON().value }; state.version++;
            }
            data = { value: state.value, version: state.version, capabilities: { canManageRoomSettings: manager, canEditManagedFields: manager } };
        } else data = { items: [], total: 0, counts: {}, summary: {}, workload: [], pagination: { total: 0, page: 1, pages: 1 } };
        await route.fulfill({ json: { success: true, data } });
    });
    page.on('pageerror', (error) => state.errors.push(error.message));
    const query = new URLSearchParams({ intent: 'room', roomId, environmentId: ids.environment, subEnvironmentId: ids.sub });
    const ready = manager
        ? page.getByRole('heading', { name: 'בחרו תבנית' })
        : page.getByText('משתמש חדר רגיל אינו רשאי לשנות את הגדרות החדר.', { exact: true });
    await openLoopbackFixture(page, '/#/settings?' + query, ready);
    return state;
}
const editor = (page) => page.locator('.tamar-central-field-editor');
const choose = (page, name) => page.locator('.tamar-settings-fields-grid-v4ao > div').first().getByRole('button').filter({ has: page.locator('span[title]', { hasText: name }) }).first().click();
const save = (page) => editor(page).getByRole('button', { name: 'שמירה', exact: true });
const section = (page, name) => editor(page).getByRole('button', { name: new RegExp(name) });
const name = (page) => editor(page).getByRole('textbox', { name: 'שם השדה', exact: true });
const ruleLabels = page => editor(page).locator('.tfd-rule-toggle strong');
const rule = (page, value) => editor(page).locator('.tfd-rule').filter({
    has: page.getByText(`כאשר ב״עיר״ בוחרים ״${value}״`, { exact: true })
});
const ruleControl = (page, value) => rule(page, value).locator('.tfd-rule-toggle');
const checkedOptions = (page, value) => rule(page, value).locator('label:has(input:checked)');
const previewOf = page => editor(page).locator('.tfd-preview');
const choiceMode = (page, dependent) => editor(page).getByRole('radio', {
    name: dependent ? 'אפשרויות לפי שדה אחר' : 'אפשרויות קבועות', exact: true
});
const parentSelect = page => editor(page).getByRole('combobox', { name: /לפי איזה שדה ישתנו האפשרויות/ });
const labelsFor = options => options.map(value => `כאשר ב״עיר״ בוחרים ״${value}״`);

async function openRule(page, value) {
    const control = ruleControl(page, value);
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    await expect(control).toHaveAttribute('aria-expanded', 'true');
    return rule(page, value);
}

for (const count of [0, 1, 5, 6, 10, 11, 13]) test(`${count} parent values: ordered rules, boundaries and mapped selection`, async ({ page }) => {
    const state = await setup(page, { parentCount: count }); await choose(page, 'שכונה');
    const { options } = state.value.fields.find(field => field.id === 'city');
    const { dependencyMap } = state.value.fields.find(field => field.id === 'neighborhood');
    await expect(editor(page).getByRole('searchbox')).toHaveCount(0);
    await expect(editor(page).locator('.tfd-progress')).toHaveText(`${count} מתוך ${count} כללים הוגדרו`);
    expect(new Set(options).size).toBe(count);
    if (count === 0) {
        await expect(ruleLabels(page)).toHaveCount(0);
        await expect(editor(page).getByText('אין ערכים בשדה המשפיע.', { exact: true })).toBeVisible();
        await expect(editor(page).locator('.tfd-checkboxes input')).toHaveCount(0);
    } else await expect(ruleLabels(page)).toHaveText(labelsFor(options));
    for (const value of options) {
        await expect(ruleControl(page, value)).toHaveAttribute('aria-expanded', 'false');
        await openRule(page, value);
        await expect(checkedOptions(page, value)).toHaveText(dependencyMap[value]);
        await expect(save(page)).toBeDisabled();
        await ruleControl(page, value).click();
        await expect(ruleControl(page, value)).toHaveAttribute('aria-expanded', 'false');
        await expect(rule(page, value).getByRole('checkbox')).toHaveCount(0);
    }
    for (const value of options.slice().reverse()) {
        await expect(ruleControl(page, value)).toContainText(dependencyMap[value][0]);
    }
    expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('parent rules preserve unsaved mappings and reconcile identity after add, reorder and remove', async ({ page }) => {
    test.setTimeout(60000);
    const state = await setup(page, { parentCount: 13 }); await choose(page, 'שכונה');
    const child = state.value.fields.find(field => field.id === 'neighborhood');
    const initial = structuredClone(child.dependencyMap);
    const parents = state.value.fields.find(field => field.id === 'city').options.slice();
    const edited = [parents[0], parents[5], parents[10]];
    for (const value of edited) {
        const addition = child.options.find(option => !initial[value].includes(option));
        await (await openRule(page, value)).getByRole('checkbox', { name: addition, exact: true }).check();
        initial[value] = child.options.filter(option => initial[value].includes(option) || option === addition);
        await ruleControl(page, value).click();
    }
    expect(state.writes).toEqual([]);
    for (const value of edited.slice().reverse()) {
        await openRule(page, value);
        await expect(checkedOptions(page, value)).toHaveText(initial[value]);
        await ruleControl(page, value).click();
    }
    await openRule(page, parents[12]);
    await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    expect(state.value.fields.find(field => field.id === 'neighborhood').dependencyMap).toEqual(initial);
    const refreshOptions = async options => {
        state.value.fields.find(field => field.id === 'city').options = options; state.version++;
        await editor(page).getByLabel('טקסט מנחה', { exact: true }).fill(`עדכון ${state.version}`);
        await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
        await expect(ruleLabels(page)).toHaveText(labelsFor(options));
    };
    const reordered = [parents[12], ...parents.slice(0, 12)];
    await refreshOptions(reordered);
    await expect(ruleControl(page, parents[12])).toHaveAttribute('aria-expanded', 'true');
    const inserted = Array.from({ length: 5 }, (_, i) => `חדש ${i + 1}`);
    await refreshOptions([...inserted, ...reordered]);
    await expect(ruleControl(page, parents[12])).toHaveAttribute('aria-expanded', 'true');
    for (const value of inserted) {
        await expect(ruleControl(page, value)).toContainText('ללא אפשרויות');
        expect(state.value.fields.find(field => field.id === 'neighborhood').dependencyMap[value]).toEqual([]);
    }
    await refreshOptions(parents.slice(0, 12));
    await expect(ruleControl(page, parents[12])).toHaveCount(0);
    await openRule(page, parents[0]);
    await refreshOptions(reordered);
    await expect(ruleControl(page, parents[0])).toHaveAttribute('aria-expanded', 'true');
    await expect(ruleControl(page, parents[12])).toHaveAttribute('aria-expanded', 'false');
    await expect(save(page)).toBeDisabled(); expect(state.errors).toEqual([]);
});

test('parent rules: 13-value screenshots, RTL keyboard, themes, narrower viewport and accessible long labels', async ({ page, browser }) => {
    test.setTimeout(90000);
    const state = await setup(page, { parentCount: 13 }); await choose(page, 'שכונה');
    const values = state.value.fields.find(field => field.id === 'city').options;
    const destination = path.join(output, 'parent-rules'); fs.mkdirSync(destination, { recursive: true });
    const measurements = [];
    for (const theme of ['dark', 'light']) {
        await page.setViewportSize({ width: 2008, height: 1124 });
        const dark = await page.locator('html').evaluate(el => el.dataset.theme === 'dark');
        if (dark !== (theme === 'dark')) await page.getByRole('button', { name: dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה', exact: true }).click();
        for (const viewport of [{ width: 2008, height: 1124 }, { width: 1340, height: 750 }, { width: 1000, height: 720 }, { width: 420, height: 740 }]) {
            await page.setViewportSize(viewport);
            const geometry = await editor(page).evaluate(node => {
                const box = el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
                return { card: box(node), rules: [...node.querySelectorAll('.tfd-rule-toggle')].map(box),
                    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    direction: getComputedStyle(node).direction, dpr: devicePixelRatio, scale: visualViewport.scale };
            });
            measurements.push({ viewport, theme, ...geometry });
            expect(geometry.rules).toHaveLength(13);
            expect(geometry.rules.every((entry, i) => entry.height >= 28
                && entry.left >= geometry.card.left - 1 && entry.right <= geometry.card.right + 1
                && (i === 0 || entry.top >= geometry.rules[i - 1].bottom))).toBe(true);
            expect(geometry.overflow).toBeLessThanOrEqual(1);
            expect(geometry.direction).toBe('rtl'); expect(geometry.dpr).toBe(1); expect(geometry.scale).toBe(1);
            for (const index of [0, 5, 12]) {
                await ruleControl(page, values[index]).scrollIntoViewIfNeeded();
                await page.screenshot({ path: path.join(destination, `13-${viewport.width}-${theme}-${index + 1}.png`), animations: 'disabled', scale: 'css' });
            }
        }
    }
    await page.setViewportSize({ width: 2008, height: 1124 });
    const first = ruleControl(page, values[0]);
    const second = ruleControl(page, values[1]);
    await first.focus(); await first.press('Tab');
    await expect(second).toBeFocused();
    await second.press('Enter');
    await expect(second).toHaveAttribute('aria-expanded', 'true');
    await second.press('Space');
    await expect(second).toHaveAttribute('aria-expanded', 'false');
    await second.press('Shift+Tab'); await expect(first).toBeFocused();
    await expect(save(page)).toBeDisabled(); expect(state.writes).toEqual([]);
    const narrow = await browser.newPage({ baseURL: new URL(page.url()).origin, viewport: { width: 420, height: 740 } });
    try {
        const long = await setup(narrow, { parentCount: 13, longParentNames: true });
        await choose(narrow, 'שכונה');
        const labels = long.value.fields.find(field => field.id === 'city').options;
        await expect(ruleLabels(narrow)).toHaveText(labelsFor(labels));
        for (const label of labels) await expect(ruleControl(narrow, label)).toHaveAccessibleName(new RegExp(label));
        expect(await narrow.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
        await ruleControl(narrow, labels.at(-1)).scrollIntoViewIfNeeded();
        await narrow.screenshot({ path: path.join(destination, '13-long-names-420-dark.png'), animations: 'disabled', scale: 'css' });
    } finally {
        await narrow.close();
    }
    fs.writeFileSync(path.join(destination, 'measurements.json'), JSON.stringify(measurements, null, 2));
});

test('draft, failure, retry, acknowledgement, duplicate suppression and fresh server merge', async ({ page }) => {
    const state = await setup(page);
    await choose(page, 'שכונה');
    await expect(save(page)).toBeDisabled();
    await name(page).fill('שכונה חדשה');
    await editor(page).getByLabel('טקסט מנחה', { exact: true }).fill('בחירת שכונה');
    await section(page, 'אפשרויות בחירה').click();
    await openRule(page, 'תל אביב');
    await page.waitForTimeout(550);
    expect(state.writes).toHaveLength(0);
    state.value.general.unrelatedMetadata = 'newer server data'; state.version++;
    state.fail = true;
    await save(page).click();
    await expect(editor(page).getByRole('alert')).toBeVisible();
    await expect(name(page)).toHaveValue('שכונה חדשה');
    state.fail = false; state.delay = 300;
    await save(page).click();
    await expect(save(page)).toBeDisabled();
    await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    expect(state.writes).toHaveLength(2);
    expect(state.writes[1].version).toBe('"5"');
    expect(state.value.general.unrelatedMetadata).toBe('newer server data');
    expect(state.value.fields.find((field) => field.id === 'neighborhood').name).toBe('שכונה חדשה');
    expect(state.errors).toEqual([]);
});

test('content-driven card height: accordion flow, scrollable controls and unchanged surrounding widths', async ({ page }) => {
    test.setTimeout(60000);
    const phase = process.env.TAMAR_EDITOR_HEIGHT_PHASE || 'after';
    const destination = path.join(output, 'content-height', phase); fs.mkdirSync(destination, { recursive: true });
    const measurements = [];
    const measure = () => editor(page).evaluate(node => {
        const box = el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
        const properties = ['display', 'height', 'minHeight', 'maxHeight', 'flex', 'flexGrow', 'flexShrink', 'alignSelf', 'alignItems', 'alignContent', 'gridTemplateRows', 'marginTop', 'marginBottom', 'overflowY', 'fontSize', 'lineHeight', 'zoom', 'transform'];
        const styles = el => Object.fromEntries(properties.map(key => [key, getComputedStyle(el)[key]]));
        const body = node.querySelector('.tfe-body'), content = node.querySelector('.tfe-editable'), footer = node.querySelector('.tfe-footer');
        const host = node.parentElement, grid = host.parentElement, viewport = node.closest('main');
        const surrounding = ['.tamar-settings-fields-grid-v4ao > div:first-child > *', '.tamar-settings-fields-grid-v4ao > div:last-child > *', '.inquiry-page-surface > header', 'aside'].map(selector => ({ selector, box: box(document.querySelector(selector)) }));
        const card = box(node), contentBox = box(content), footerBox = box(footer);
        return { cssViewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, visualScale: visualViewport.scale }, card, contentBottom: contentBox.bottom, footerTop: footerBox.top,
            footerGap: footerBox.top - contentBox.bottom, overflow: body.scrollHeight - body.clientHeight,
            horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            body: box(body), viewport: box(viewport), host: box(host), grid: box(grid),
            styles: { card: styles(node), body: styles(body), footer: styles(footer), host: styles(host), grid: styles(grid), viewport: styles(viewport), heading: styles(node.querySelector('h2')), input: styles(node.querySelector('.tfe-input')) },
            footerActions: [...footer.querySelectorAll('button')].map(button => ({ text: button.textContent, ...box(button) })), surrounding };
    });
    const traceStyles = () => editor(page).evaluate(node => {
        const nodes = { card: node, body: node.querySelector('.tfe-body'), footer: node.querySelector('.tfe-footer'), host: node.parentElement, grid: node.parentElement.parentElement, viewport: node.closest('main') };
        const relevant = /^(height|min-height|max-height|flex|flex-grow|flex-shrink|align-self|align-items|align-content|grid-template-rows|margin|margin-top|margin-bottom|overflow|overflow-y)$/;
        const result = {};
        for (const [name, element] of Object.entries(nodes)) {
            const rules = [];
            function visit(list, source, conditions = []) {
                for (const rule of list) {
                    if (rule.media && !matchMedia(rule.conditionText).matches) continue;
                    if (rule.cssRules && !rule.selectorText) { visit(rule.cssRules, source, [...conditions, rule.conditionText || rule.name || 'layer']); continue; }
                    if (!rule.selectorText || !element.matches(rule.selectorText)) continue;
                    const declarations = [...rule.style].filter(property => relevant.test(property)).map(property => [property, rule.style.getPropertyValue(property), rule.style.getPropertyPriority(property)]);
                    if (declarations.length) rules.push({ source, conditions, selector: rule.selectorText, declarations });
                }
            }
            for (const sheet of document.styleSheets) { try { visit(sheet.cssRules, sheet.ownerNode?.getAttribute('data-vite-dev-id') || sheet.href || 'inline'); } catch {} }
            result[name] = { inline: element.getAttribute('style'), rules };
        }
        return result;
    });
    for (const large of [false, true]) {
        await setup(page, { large, theme: 'dark' });
        await page.setViewportSize({ width: 2008, height: 1124 }); await choose(page, 'שכונה');
        if (!large) fs.writeFileSync(path.join(destination, 'matched-layout-rules.json'), JSON.stringify(await traceStyles(), null, 2));
        for (const theme of ['dark', 'light']) {
            const dark = await page.locator('html').evaluate(el => el.dataset.theme === 'dark');
            if (dark !== (theme === 'dark')) await page.getByRole('button', { name: dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה', exact: true }).click();
            for (const state of ['dependency', 'collapsed', 'preview', 'dependency-again']) {
                const value = large ? 'עיר 01' : 'תל אביב';
                if (state === 'collapsed') await ruleControl(page, value).click();
                if (state === 'preview') await previewOf(page).scrollIntoViewIfNeeded();
                if (state === 'dependency-again') await ruleControl(page, value).click();
                if (state === 'dependency' && await ruleControl(page, value).getAttribute('aria-expanded') !== 'true') await openRule(page, value);
                await page.evaluate(() => document.fonts.ready);
                const m = { large, theme, state, ...await measure() }; measurements.push(m);
                await page.screenshot({ path: path.join(destination, `${large ? 'large' : 'default'}-${theme}-${state}.png`), animations: 'disabled', scale: 'css' });
                if (phase === 'after') {
                    expect(m.body.bottom).toBeLessThanOrEqual(m.footerTop + 1);
                    expect(m.footerActions[0].left).toBeGreaterThan(m.footerActions[1].left);
                    expect(m.horizontalOverflow).toBeLessThanOrEqual(1);
                    await save(page).scrollIntoViewIfNeeded();
                    await expect(save(page)).toBeInViewport();
                }
            }
        }
        await page.setViewportSize({ width: 1600, height: 900 });
        measurements.push({ large, theme: 'light', state: 'dependency-1600', ...await measure() });
        for (const viewport of [{ width: 1340, height: 750 }, { width: 1340, height: 480 }, { width: 1000, height: 720 }, { width: 420, height: 740 }]) {
            await page.setViewportSize(viewport); await editor(page).scrollIntoViewIfNeeded();
            await save(page).scrollIntoViewIfNeeded();
            const m = { large, theme: 'light', state: 'small', ...await measure() }; measurements.push(m);
            await page.screenshot({ path: path.join(destination, `${large ? 'large' : 'default'}-${viewport.width}x${viewport.height}.png`), animations: 'disabled', scale: 'css' });
            if (phase === 'after') {
                expect(m.horizontalOverflow).toBeLessThanOrEqual(1);
                expect(await save(page).evaluate(el => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); })).toBe(true);
                const preview = previewOf(page);
                await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption(large ? 'עיר 01' : 'תל אביב');
                await preview.getByRole('combobox', { name: 'שכונה', exact: true }).selectOption(large ? 'שכונה 01' : 'יפו');
                await openRule(page, large ? 'עיר 01' : 'תל אביב');
            }
        }
        await page.unrouteAll({ behavior: 'wait' });
    }
    fs.writeFileSync(path.join(destination, 'measurements.json'), JSON.stringify(measurements, null, 2));
    if (phase === 'after') {
        for (const m of measurements.filter(m => ['collapsed', 'preview', 'dependency-again'].includes(m.state))) {
            const previous = measurements.find(item => item.large === m.large && item.theme === m.theme && item.state === 'dependency');
            expect(m.surrounding.map(item => item.box.width)).toEqual(previous.surrounding.map(item => item.box.width));
            expect(m.styles.heading.fontSize).toBe(previous.styles.heading.fontSize);
            expect(m.styles.input.fontSize).toBe(previous.styles.input.fontSize);
        }
    }
});

test('navigation offers keep, discard, failed save and successful save before leaving', async ({ page }) => {
    const state = await setup(page);
    await choose(page, 'שכונה'); await name(page).fill('טיוטה');
    await choose(page, 'עיר');
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' });
    await expect(dialog).toBeVisible(); await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    await expect(name(page)).toHaveValue('טיוטה');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    state.fail = true; await dialog.getByRole('button', { name: 'שמירה והמשך' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible(); await expect(editor(page)).toBeVisible();
    state.fail = false; await dialog.getByRole('button', { name: 'שמירה והמשך' }).click();
    await expect(dialog).toHaveCount(0); await expect(editor(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
    await choose(page, 'עיר'); await name(page).fill('עיר טיוטה');
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    await expect(dialog).toBeVisible(); await dialog.getByRole('button', { name: 'ביטול השינויים והמשך' }).click();
    await expect(editor(page)).toHaveCount(0);
    expect(state.value.fields.find((field) => field.id === 'city').name).toBe('עיר');
    expect(state.writes).toHaveLength(2);
});

test('choice mode, independent sections, mappings and real parent-child preview', async ({ page }) => {
    const state = await setup(page);
    await choose(page, 'שכונה');
    await expect(choiceMode(page, true)).toBeChecked();
    await page.screenshot({ path: path.join(output, 'dependency-dark.png') });
    await section(page, 'אפשרויות בחירה').click();
    await page.screenshot({ path: path.join(output, 'options-default-dark.png') });
    await openRule(page, 'תל אביב');
    await expect(section(page, 'אפשרויות בחירה')).toHaveAttribute('aria-expanded', 'true');
    const preview = previewOf(page);
    await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('תל אביב');
    await preview.getByRole('combobox', { name: 'שכונה', exact: true }).selectOption('יפו');
    await page.screenshot({ path: path.join(output, 'preview-dark.png') });
    await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('חיפה');
    await expect(preview.getByRole('combobox', { name: 'שכונה', exact: true })).toHaveValue('');
    await expect(preview.getByRole('combobox', { name: 'שכונה', exact: true }).locator('option')).toHaveCount(2);
    await expect(save(page)).toBeDisabled(); expect(state.writes).toHaveLength(0);
    await choiceMode(page, false).check();
    await expect(parentSelect(page)).toHaveCount(0);
    await expect(preview).toHaveCount(0);
    await choiceMode(page, true).check();
    await expect((await openRule(page, 'תל אביב')).getByRole('checkbox', { name: 'יפו', exact: true })).toBeChecked();
    await expect(save(page)).toBeDisabled();
});

test('option identity, rename, independent X, keyboard and RTL pointer reorder with cancellation', async ({ page }) => {
    const state = await setup(page);
    await choose(page, 'עיר'); await section(page, 'אפשרויות בחירה').click();
    const tile = editor(page).locator('.tfe-option').filter({ hasText: 'תל אביב' });
    const key = await tile.getAttribute('data-option-key');
    await tile.locator('.tfe-option-label').dblclick();
    await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).fill('תל אביב יפו');
    await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).press('Enter');
    expect(await editor(page).locator('.tfe-option').filter({ hasText: 'תל אביב יפו' }).getAttribute('data-option-key')).toBe(key);
    const label = editor(page).getByRole('button', { name: 'עריכת האפשרות תל אביב יפו', exact: true });
    await label.focus(); await label.press('Space'); await label.press('ArrowLeft'); await label.press('Escape');
    await label.press('Space'); await label.press('ArrowLeft'); await label.press('Space');
    await expect(editor(page).locator('.tfe-option-label').first()).toHaveText('חיפה');
    const source = await editor(page).locator('.tfe-option').first().boundingBox();
    const target = await editor(page).locator('.tfe-option').last().boundingBox();
    await page.mouse.move(source.x + source.width - 7, source.y + 4); await page.mouse.down();
    await page.mouse.move(target.x + 2, target.y + target.height / 2, { steps: 8 }); await page.mouse.up();
    await expect(editor(page).locator('.tfe-option-label').last()).toHaveText('חיפה');
    await editor(page).getByRole('button', { name: 'מחיקת האפשרות ירושלים', exact: true }).click();
    await expect(editor(page).locator('.tfe-option')).toHaveCount(2);
    expect(state.writes).toHaveLength(0);
    await page.screenshot({ path: path.join(output, 'options-dark.png') });
    await save(page).click(); await expect(save(page)).toBeDisabled();
    await expect.poll(() => state.writes.length).toBe(1);
    const child = state.value.fields.find((field) => field.id === 'neighborhood');
    expect(child.dependencyMap['תל אביב יפו']).toEqual(['פלורנטין', 'יפו', 'רמת אביב', 'נווה צדק']);
    expect(child.dependencyMap['תל אביב']).toBeUndefined(); expect(child.dependencyMap['ירושלים']).toBeUndefined();
});

test('30 parents and 50 children retain mappings across rule navigation, child search and full-list management', async ({ page }) => {
    const state = await setup(page, { large: true });
    await choose(page, 'שכונה');
    await expect(ruleLabels(page)).toHaveText(labelsFor(state.value.fields.find(field => field.id === 'city').options));
    await expect(editor(page).getByRole('searchbox')).toHaveCount(0);
    const first = await openRule(page, 'עיר 01');
    await expect(ruleControl(page, 'עיר 01')).toContainText('2 מתוך 50 נבחרו');
    await expect(first.getByRole('checkbox')).toHaveCount(50);
    await first.getByRole('checkbox', { name: 'שכונה 02', exact: true }).check();
    await first.getByRole('checkbox', { name: 'שכונה 13', exact: true }).check();
    await first.getByRole('searchbox', { name: 'חיפוש אפשרות' }).fill('50');
    await expect(first.getByRole('checkbox')).toHaveCount(1);
    await expect(first.getByRole('checkbox', { name: 'שכונה 50', exact: true })).toBeChecked();
    await ruleControl(page, 'עיר 01').click();
    const last = await openRule(page, 'עיר 30');
    await last.getByRole('checkbox', { name: 'שכונה 50', exact: true }).check();
    await ruleControl(page, 'עיר 30').click();
    await openRule(page, 'עיר 01');
    await expect(ruleControl(page, 'עיר 01')).toContainText('4 מתוך 50 נבחרו');
    await page.screenshot({ path: path.join(output, 'large-mapping.png') });
    await section(page, 'אפשרויות בחירה').click();
    const rows = await editor(page).locator('.tfe-option:visible').evaluateAll((tiles) => new Set(tiles.map((tile) => tile.offsetTop)).size);
    expect(rows).toBeLessThanOrEqual(3);
    await editor(page).getByRole('button', { name: /ניהול כל האפשרויות/ }).click();
    const dialog = page.getByRole('dialog', { name: 'ניהול אפשרויות: שכונה' });
    await expect(dialog.locator('.tfe-option')).toHaveCount(50);
    await dialog.getByRole('searchbox', { name: 'חיפוש אפשרויות', exact: true }).fill('50');
    await expect(dialog.locator('.tfe-option')).toHaveCount(1);
    await dialog.locator('.tfe-option-label').focus(); await dialog.locator('.tfe-option-label').press('Space'); await dialog.locator('.tfe-option-label').press('Home'); await dialog.locator('.tfe-option-label').press('Space');
    await expect(dialog.getByText(/הסידור מושבת/)).toBeVisible();
    await dialog.getByRole('searchbox', { name: 'חיפוש אפשרויות', exact: true }).fill('');
    await dialog.locator('.tfe-option-label').last().focus(); await dialog.locator('.tfe-option-label').last().press('Space'); await dialog.locator('.tfe-option-label').last().press('Home'); await dialog.locator('.tfe-option-label').last().press('Space');
    await expect(dialog.locator('.tfe-option-label').first()).toHaveText('שכונה 50');
    await page.screenshot({ path: path.join(output, 'options-manager.png') });
    await dialog.getByRole('button', { name: 'סגירה', exact: true }).click();
    await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    const child = state.value.fields.find((field) => field.id === 'neighborhood');
    expect(child.options[0]).toBe('שכונה 50'); expect(child.dependencyMap['עיר 01']).toHaveLength(4); expect(child.dependencyMap['עיר 30']).toEqual(['שכונה 08', 'שכונה 50']);
});

test('protected fields, new field isolation and confirmed deletion', async ({ page }) => {
    const state = await setup(page);
    await choose(page, 'דחיפות');
    await expect(editor(page).getByRole('checkbox', { name: 'שדה חובה' })).toBeDisabled();
    await expect(editor(page).getByRole('button', { name: 'מחיקת שדה', exact: true })).toBeDisabled();
    await expect(editor(page).getByText('שדה פעיל', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /טקסט קצר לדוגמה/ }).click();
    await name(page).fill('חדש לבדיקה');
    await page.waitForTimeout(500); expect(state.writes).toHaveLength(0);
    await save(page).click(); await expect(editor(page)).toHaveCount(0);
    expect(state.value.fields.find((field) => field.name === 'חדש לבדיקה')).toBeTruthy();
    await choose(page, 'חדש לבדיקה');
    const remove = editor(page).getByRole('button', { name: 'מחיקת שדה', exact: true });
    await remove.click();
    const confirm = page.getByRole('dialog', { name: 'מחיקת שדה' });
    await confirm.getByRole('button', { name: 'חזרה', exact: true }).click();
    expect(state.writes).toHaveLength(1);
    await remove.click();
    await confirm.getByRole('button', { name: 'מחיקת השדה', exact: true }).click();
    await expect.poll(() => state.writes.length).toBe(2);
    expect(state.value.fields.some((field) => field.name === 'חדש לבדיקה')).toBe(false);
});

test('reference viewport fits; light, narrow and increased zoom remain scrollable', async ({ page }) => {
    const state = await setup(page, { theme: 'light' });
    await choose(page, 'עיר');
    const layout = await editor(page).evaluate((node) => {
        const body = node.querySelector('.tfe-body'); const footer = node.querySelector('.tfe-footer');
        return { overflow: body.scrollHeight - body.clientHeight, bodyBottom: body.getBoundingClientRect().bottom, footerTop: footer.getBoundingClientRect().top, width: node.clientWidth };
    });
    expect(layout.overflow).toBeLessThanOrEqual(2); expect(layout.bodyBottom).toBeLessThanOrEqual(layout.footerTop + 1);
    await page.screenshot({ path: path.join(output, 'dependency-light.png') });
    await page.setViewportSize({ width: 2008, height: 1124 });
    expect(await editor(page).locator('.tfe-body').evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(2);
    await page.screenshot({ path: path.join(output, 'dependency-reference-2008.png') });
    await page.setViewportSize({ width: 1600, height: 900 });
    await choose(page, 'שכונה');
    await page.setViewportSize({ width: 1000, height: 720 });
    await editor(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, 'preview-small.png') });
    // Browser page zoom at 150% gives a 1067x600 CSS viewport on a 1600x900
    // display. Test that layout viewport directly; no application CSS scaling.
    await page.setViewportSize({ width: 1067, height: 600 });
    await openRule(page, 'תל אביב'); await save(page).scrollIntoViewIfNeeded();
    await expect(save(page)).toBeInViewport();
    await page.screenshot({ path: path.join(output, 'dependency-150-percent-viewport.png') });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.5 });
    expect(await page.evaluate(() => window.visualViewport.scale)).toBeCloseTo(1.5);
    await page.screenshot({ path: path.join(output, 'browser-150-percent-visual-zoom.png') });
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await page.setViewportSize({ width: 600, height: 700 });
    const preview = previewOf(page);
    await expect(preview.getByRole('combobox')).toHaveCount(2);
    await page.setViewportSize({ width: 420, height: 740 });
    await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('תל אביב');
    await preview.getByRole('combobox', { name: 'שכונה', exact: true }).selectOption('יפו');
    const boxes = await preview.getByRole('combobox').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    expect(boxes[1].top).toBeGreaterThan(boxes[0].bottom);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(output, 'preview-mobile.png') });
    expect(state.writes).toHaveLength(0);
});

test('nonmanagers remain forbidden', async ({ page }) => {
    const state = await setup(page, { manager: false });
    await expect(page.getByText('משתמש חדר רגיל אינו רשאי לשנות את הגדרות החדר.')).toBeVisible();
    await expect(editor(page)).toHaveCount(0); expect(state.writes).toHaveLength(0);
});

test('outside-center screenshots remain unchanged during live dependency preview', async ({ page, browser }) => {
    const baseline = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await setup(baseline); await setup(page);
    await choose(baseline, 'שכונה'); await choose(page, 'שכונה');
    await previewOf(page).getByRole('combobox', { name: 'עיר', exact: true }).selectOption('תל אביב');
    await previewOf(page).getByRole('combobox', { name: 'שכונה', exact: true }).selectOption('יפו');
    await baseline.mouse.move(0, 0); await page.mouse.move(0, 0);
    await baseline.locator('h1').click(); await page.locator('h1').click();
    const selectors = ['.tamar-settings-fields-grid-v4ao > div:first-child', '.tamar-settings-fields-grid-v4ao > div:last-child', '.inquiry-page-surface > header', 'aside'];
    for (const [index, selector] of selectors.entries()) {
        const before = baseline.locator(selector).first(); const after = page.locator(selector).first();
        await expect(before).toBeVisible();
        await expect(after).toBeVisible();
        expect(await after.boundingBox()).toEqual(await before.boundingBox());
        const beforeImage = await before.screenshot({ animations: 'disabled', path: path.join(output, `outside-${index}-before.png`) });
        const afterImage = await after.screenshot({ animations: 'disabled', path: path.join(output, `outside-${index}-after.png`) });
        const a = PNG.sync.read(beforeImage); const b = PNG.sync.read(afterImage);
        expect([a.width, a.height]).toEqual([b.width, b.height]);
        let maxChannelDelta = 0;
        for (let pixel = 0; pixel < a.data.length; pixel++) maxChannelDelta = Math.max(maxChannelDelta, Math.abs(a.data[pixel] - b.data[pixel]));
        // Chromium's shadow compositing varies by one 8-bit channel level.
        // Geometry is exact; any visible pixel difference still fails.
        expect(maxChannelDelta, `outside region ${index}`).toBeLessThanOrEqual(1);
    }
    await baseline.screenshot({ path: path.join(output, 'baseline-before.png') });
    await page.screenshot({ path: path.join(output, 'current-after.png') });
    await baseline.close();
});

test('cross-row RTL dragging from label and padding, threshold, Escape and pending input protection', async ({ page }) => {
    const state = await setup(page, { large: true }); await choose(page, 'שכונה'); await section(page, 'אפשרויות בחירה').click();
    const tiles = editor(page).locator('.tfe-option:visible');
    const source = await tiles.first().boundingBox(); const target = await tiles.last().boundingBox();
    expect(target.y).toBeGreaterThan(source.y);
    const original = await editor(page).locator('.tfe-option-label').allTextContents();
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2); await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 2, source.y + source.height / 2); await page.mouse.up();
    expect(await editor(page).locator('.tfe-option-label').allTextContents()).toEqual(original);
    await page.mouse.move(source.x + source.width - 4, source.y + 3); await page.mouse.down();
    await page.mouse.move(target.x + 2, target.y + target.height / 2, { steps: 10 });
    await expect(editor(page).locator('.tfe-insert-after')).toHaveCount(1);
    await page.keyboard.press('Escape'); await page.mouse.up();
    expect(await editor(page).locator('.tfe-option-label').allTextContents()).toEqual(original);
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2); await page.mouse.down();
    await page.mouse.move(target.x + 2, target.y + target.height / 2, { steps: 10 }); await page.mouse.up();
    expect((await editor(page).locator('.tfe-option-label').allTextContents())[0]).toBe('שכונה 02');
    await editor(page).getByRole('textbox', { name: 'אפשרות חדשה', exact: true }).fill('טרם נוספה');
    await openRule(page, 'עיר 01'); await save(page).click();
    await expect(editor(page).getByRole('alert')).toContainText('יש לסיים'); expect(state.writes).toHaveLength(0);
    await choose(page, 'עיר'); await page.getByRole('dialog').getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    await expect(editor(page).getByRole('textbox', { name: 'אפשרות חדשה', exact: true })).toHaveValue('טרם נוספה');
});

test('all existing field types retain type-specific settings and hidden flags', async ({ page }) => {
    test.setTimeout(45000);
    const state = await setup(page, { types: true });
    for (const type of ['text', 'longtext', 'select', 'multiselect', 'time', 'checkboxes', 'date', 'link', 'phone', 'user']) {
        await choose(page, `בדיקה ${type}`); await name(page).fill(`עדכון ${type}`);
        if (type === 'checkboxes' || type === 'time') await expect(editor(page).getByRole('radiogroup')).toHaveCount(0);
        if (type === 'link') {
            await editor(page).getByLabel('כתובת היעד', { exact: true }).fill('https://example.com/updated');
            await editor(page).getByLabel('אופן התצוגה', { exact: true }).selectOption('iconText');
        }
        await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
        const field = state.value.fields.find((item) => item.id === `fixture-${type}`);
        expect(field.type).toBe(type); expect(field.active).toBe(false); expect(field.visible).toBe(false);
        if (type === 'link') expect(field.linkConfig.displayStyle).toBe('iconText');
    }
    await choose(page, 'תיאור תקלה'); await name(page).fill('תיאור מעודכן'); await save(page).click();
    await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    expect(state.value.general.incidentDescription.label).toBe('תיאור מעודכן');
});

test('same-field server conflict retains the draft and never sends a stale PUT', async ({ page }) => {
    const state = await setup(page); await choose(page, 'עיר'); await name(page).fill('טיוטה מקומית');
    state.value.fields.find((field) => field.id === 'city').name = 'שינוי שרת'; state.version++;
    await save(page).click(); await expect(editor(page).getByRole('alert')).toContainText('ההגדרה השתנתה בשרת');
    expect(state.writes).toHaveLength(0); await expect(name(page)).toHaveValue('טיוטה מקומית');
    await choose(page, 'שכונה'); await page.getByRole('dialog').getByRole('button', { name: 'שמירה והמשך' }).click();
    await expect(page.getByRole('dialog')).toBeVisible(); expect(state.writes).toHaveLength(0);
    await page.getByRole('dialog').getByRole('button', { name: 'ביטול השינויים והמשך' }).click();
    await choose(page, 'שינוי שרת');
    await expect(name(page)).toHaveValue('שינוי שרת');
});

test('dependency drafts survive mode switches and missing parents block Save-and-continue', async ({ page }) => {
    const state = await setup(page); await choose(page, 'שכונה');
    await choiceMode(page, false).check();
    await section(page, 'אפשרויות בחירה').click();
    await editor(page).getByRole('button', { name: 'עריכת האפשרות יפו', exact: true }).focus();
    await editor(page).getByRole('button', { name: 'עריכת האפשרות יפו', exact: true }).press('F2');
    await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).fill('יפו חדשה');
    await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).press('Enter');
    await choiceMode(page, true).check();
    await expect((await openRule(page, 'תל אביב')).getByRole('checkbox', { name: 'יפו חדשה', exact: true })).toBeChecked();
    await parentSelect(page).selectOption('');
    await choose(page, 'עיר'); await page.getByRole('dialog').getByRole('button', { name: 'שמירה והמשך' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('יש לבחור שדה משפיע');
    expect(state.writes).toHaveLength(0);
    await page.getByRole('dialog').getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    await parentSelect(page).selectOption('city');
    await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
});

test('preview chains keep the direct parent and child together and preserve multiselect lookup semantics', async ({ page }) => {
    const state = await setup(page, { chain: true }); await choose(page, 'שכונה');
    const preview = previewOf(page);
    await preview.getByRole('combobox', { name: 'סוג רשת', exact: true }).selectOption('סודי');
    await preview.getByRole('button', { name: 'תל אביב', exact: true }).click();
    await preview.getByRole('button', { name: 'יפו', exact: true }).click();
    const chain = await preview.locator(':scope > div').allTextContents();
    expect(chain).toHaveLength(3);
    expect(chain[0]).toContain('סוג רשת'); expect(chain[1]).toContain('עיר'); expect(chain[2]).toContain('שכונה');
    await preview.getByRole('button', { name: 'חיפה', exact: true }).click();
    // The existing application coerces a multi-parent array to a map key;
    // there is no union mapping for "תל אביב,חיפה".
    await expect(preview.getByRole('button', { name: 'יפו', exact: true })).toHaveCount(0);
    await preview.getByRole('combobox', { name: 'סוג רשת', exact: true }).selectOption('גלוי');
    await expect(preview.getByRole('button', { name: 'תל אביב', exact: true })).toHaveCount(0);
    await expect(save(page)).toBeDisabled(); expect(state.writes).toHaveLength(0);
});
