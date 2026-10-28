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
    await page.addInitScript(({ theme }) => { window.__TAMAR_AUTH__ = { getAccessToken: async () => 'isolated-browser-fixture' }; localStorage.setItem('tamar-theme-preference', theme); }, { theme });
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
            memberships: [{ role: manager ? 'ROOM_MANAGER' : 'ROOM_USER' }], capabilities: { manageRoom: manager }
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
                state.value = request.postDataJSON().value; state.version++;
            }
            data = { value: state.value, version: state.version };
        } else data = { items: [], total: 0, counts: {}, summary: {}, workload: [], pagination: { total: 0, page: 1, pages: 1 } };
        await route.fulfill({ json: { success: true, data } });
    });
    page.on('pageerror', (error) => state.errors.push(error.message));
    await page.goto('/');
    await page.waitForFunction(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().authStatus === 'authenticated');
    await page.evaluate(async ({ theme }) => {
        (await import('/src/store/session.store.js')).useSessionStore.getState().navigate('settings');
        document.documentElement.classList.toggle('dark', theme === 'dark');
        document.documentElement.dataset.theme = theme;
    }, { theme });
    if (manager) await expect(page.getByRole('heading', { name: 'בחרו תבנית' })).toBeVisible();
    return state;
}
const editor = (page) => page.locator('.tamar-central-field-editor');
const choose = (page, name) => page.locator('.tamar-settings-fields-grid-v4ao > div').first().getByRole('button').filter({ has: page.locator('span[title]', { hasText: name }) }).first().click();
const save = (page) => editor(page).getByRole('button', { name: 'שמירה', exact: true });
const section = (page, name) => editor(page).getByRole('button', { name: new RegExp(name) });
const name = (page) => editor(page).getByRole('textbox', { name: 'שם השדה', exact: true });
const parentTabs = page => editor(page).getByRole('tablist', { name: 'ערכי שדה האב למיפוי' }).getByRole('tab');
const parentPrevious = page => editor(page).getByRole('button', { name: 'קבוצת ערכי האב הקודמת', exact: true });
const parentNext = page => editor(page).getByRole('button', { name: 'קבוצת ערכי האב הבאה', exact: true });

for (const count of [0, 1, 5, 6, 10, 11, 13]) test(`${count} parent values: complete ordered five-value groups, boundaries and mapped selection`, async ({ page }) => {
    const state = await setup(page, { parentCount: count }); await choose(page, 'שכונה');
    const parent = state.value.fields.find(field => field.id === 'city');
    const child = state.value.fields.find(field => field.id === 'neighborhood');
    await expect(editor(page).getByRole('searchbox', { name: 'חיפוש ערכי שדה האב' })).toHaveCount(0);
    if (count <= 5) { await expect(parentPrevious(page)).toHaveCount(0); await expect(parentNext(page)).toHaveCount(0); }
    else await expect(parentPrevious(page)).toBeDisabled();
    if (!count) {
        await expect(parentTabs(page)).toHaveCount(0);
        await expect(editor(page).getByText('אין ערכים', { exact: true })).toBeVisible();
        for (const checkbox of await editor(page).locator('.tfe-mapping input').all()) await expect(checkbox).toBeDisabled();
    }
    const reached = [];
    for (let start = 0; start < count; start += 5) {
        const expected = parent.options.slice(start, start + 5);
        await expect(parentTabs(page)).toHaveText(expected);
        await expect(parentTabs(page).first()).toHaveAttribute('aria-selected', 'true');
        if (count > 5) await expect(editor(page).locator('.tfe-parent-caption .tfe-help')).toHaveText(`${start + 1}–${Math.min(start + 5, count)} מתוך ${count}`);
        reached.push(...await parentTabs(page).allTextContents());
        for (const value of expected) {
            const tab = editor(page).getByRole('tab', { name: value, exact: true }); await tab.click();
            await expect(tab).toHaveAttribute('aria-selected', 'true');
            await expect(editor(page).locator('.tfe-mapping-summary')).toContainText(`עיר = ${value}`);
            expect(await editor(page).locator('.tfe-mapping label').filter({ has: page.locator('input:checked') }).allTextContents()).toEqual(child.dependencyMap[value]);
            await expect(save(page)).toBeDisabled();
        }
        if (start + 5 < count) await parentNext(page).click();
        else if (count > 5) await expect(parentNext(page)).toBeDisabled();
    }
    expect(reached).toEqual(parent.options); expect(new Set(reached).size).toBe(count);
    for (let start = (Math.ceil(count / 5) - 2) * 5; start >= 0; start -= 5) {
        await parentPrevious(page).click();
        await expect(parentTabs(page)).toHaveText(parent.options.slice(start, start + 5));
        await expect(parentTabs(page).first()).toHaveAttribute('aria-selected', 'true');
    }
    if (count > 5) await expect(parentPrevious(page)).toBeDisabled();
    await expect(save(page)).toBeDisabled(); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('parent groups preserve unsaved mappings and reconcile selection identity after add, reorder and remove', async ({ page }) => {
    const state = await setup(page, { parentCount: 13 }); await choose(page, 'שכונה');
    const initial = structuredClone(state.value.fields.find(field => field.id === 'neighborhood').dependencyMap);
    const children = state.value.fields.find(field => field.id === 'neighborhood').options;
    const parents = state.value.fields.find(field => field.id === 'city').options.slice();
    for (let group = 0; group < 3; group++) {
        const value = parents[group * 5];
        const addition = children.find(option => !initial[value].includes(option));
        await editor(page).getByRole('checkbox', { name: addition, exact: true }).check();
        initial[value] = children.filter(option => initial[value].includes(option) || option === addition);
        if (group < 2) await parentNext(page).click();
    }
    expect(state.writes).toEqual([]);
    for (let group = 2; group >= 0; group--) {
        expect(await editor(page).locator('.tfe-mapping label').filter({ has: page.locator('input:checked') }).allTextContents()).toEqual(initial[parents[group * 5]]);
        if (group) await parentPrevious(page).click();
    }
    await parentNext(page).click(); await parentNext(page).click();
    await editor(page).getByRole('tab', { name: parents[12], exact: true }).click();
    await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    expect(state.value.fields.find(field => field.id === 'neighborhood').dependencyMap).toEqual(initial);
    // Saving merges a fresh server snapshot into this still-mounted editor.
    // That exercises option-list reconciliation through the actual draft hook.
    const refreshOptions = async options => {
        state.value.fields.find(field => field.id === 'city').options = options; state.version++;
        await editor(page).getByLabel('טקסט מנחה', { exact: true }).fill(`עדכון ${state.version}`);
        await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    };
    await refreshOptions([parents[12], ...parents.slice(0, 12)]);
    await expect(parentTabs(page).first()).toHaveText(parents[12]);
    await expect(parentTabs(page).first()).toHaveAttribute('aria-selected', 'true');
    const inserted = Array.from({ length: 5 }, (_, i) => `חדש ${i + 1}`);
    await refreshOptions([...inserted, parents[12], ...parents.slice(0, 12)]);
    await expect(editor(page).locator('.tfe-parent-caption .tfe-help')).toHaveText('6–10 מתוך 18');
    await expect(parentTabs(page).first()).toHaveText(parents[12]);
    await expect(parentTabs(page).first()).toHaveAttribute('aria-selected', 'true');
    await refreshOptions(parents.slice(0, 12));
    await expect(parentTabs(page).first()).toHaveText(parents[0]);
    await expect(parentTabs(page).first()).toHaveAttribute('aria-selected', 'true');
    await refreshOptions([parents[12], ...parents.slice(0, 12)]);
    await expect(editor(page).getByRole('tab', { name: parents[0], exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(save(page)).toBeDisabled(); expect(state.errors).toEqual([]);
});

test('parent tabs: direct 13-value screenshots, RTL keyboard, themes, narrower viewport and accessible truncation', async ({ page }) => {
    test.setTimeout(60000);
    const state = await setup(page, { parentCount: 13 }); await choose(page, 'שכונה');
    const destination = path.join(output, 'parent-tabs'); fs.mkdirSync(destination, { recursive: true });
    const measurements = [];
    for (const theme of ['dark', 'light']) {
        await page.setViewportSize({ width: 2008, height: 1124 });
        const dark = await page.locator('html').evaluate(el => el.dataset.theme === 'dark');
        if (dark !== (theme === 'dark')) await page.getByRole('button', { name: dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה', exact: true }).click();
        for (const viewport of [{ width: 2008, height: 1124 }, { width: 1340, height: 750 }, { width: 1000, height: 720 }, { width: 420, height: 740 }]) {
            await page.setViewportSize(viewport);
            for (let group = 0; group < 3; group++) {
                if (group) await parentNext(page).click();
                await parentTabs(page).first().scrollIntoViewIfNeeded();
                const geometry = await editor(page).evaluate(node => {
                    const rect = el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
                    return { card: rect(node), tabs: [...node.querySelectorAll('[role=tab]')].map(rect), arrows: [...node.querySelectorAll('.tfe-nav-arrow')].map(rect),
                        overflow: node.querySelector('.tfe-body').scrollHeight - node.querySelector('.tfe-body').clientHeight,
                        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                        fontSize: getComputedStyle(node.querySelector('[role=tab]')).fontSize, dpr: devicePixelRatio, scale: visualViewport.scale };
                });
                measurements.push({ viewport, theme, group: group + 1, ...geometry });
                expect(new Set(geometry.tabs.map(tab => tab.top)).size).toBe(1);
                expect(geometry.tabs.every(tab => tab.height === 28)).toBe(true);
                expect(geometry.arrows[0].left).toBeGreaterThan(geometry.tabs[0].right);
                expect(geometry.arrows[1].right).toBeLessThan(geometry.tabs.at(-1).left);
                expect(geometry.horizontalOverflow).toBeLessThanOrEqual(1);
                if (viewport.width === 2008) expect(geometry.overflow).toBe(0);
                expect(geometry.fontSize).toBe('13px'); expect(geometry.dpr).toBe(1); expect(geometry.scale).toBe(1);
                await page.screenshot({ path: path.join(destination, `13-${viewport.width}-${theme}-group-${group + 1}.png`), animations: 'disabled', scale: 'css' });
            }
            await parentPrevious(page).click(); await parentPrevious(page).click();
        }
    }
    await page.setViewportSize({ width: 2008, height: 1124 });
    await parentTabs(page).first().focus(); await parentTabs(page).first().press('ArrowLeft');
    await expect(parentTabs(page).nth(1)).toBeFocused(); await expect(parentTabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    await parentTabs(page).nth(1).press('End'); await expect(parentTabs(page).last()).toBeFocused();
    await parentTabs(page).last().press('ArrowRight'); await expect(parentTabs(page).nth(3)).toBeFocused();
    await parentTabs(page).nth(3).press('Home'); await expect(parentTabs(page).first()).toBeFocused();
    expect(await parentTabs(page).first().evaluate(el => getComputedStyle(el).outlineWidth)).toBe('2px');
    await parentNext(page).focus(); await parentNext(page).press('Enter');
    await expect(parentTabs(page).first()).toHaveText('ערך 06');
    await expect(parentTabs(page).first()).toHaveAttribute('aria-selected', 'true');
    await expect(save(page)).toBeDisabled(); expect(state.writes).toEqual([]);
    await page.unrouteAll({ behavior: 'wait' });
    await setup(page, { parentCount: 13, longParentNames: true }); await choose(page, 'שכונה');
    await page.setViewportSize({ width: 420, height: 740 }); await parentTabs(page).first().scrollIntoViewIfNeeded();
    const names = await parentTabs(page).evaluateAll(tabs => tabs.map(tab => ({ label: tab.textContent, title: tab.title, accessible: tab.getAttribute('aria-label'),
        truncated: tab.firstElementChild.scrollWidth > tab.firstElementChild.clientWidth, top: tab.getBoundingClientRect().top })));
    expect(names.every(item => item.label === item.title && item.label === item.accessible && item.truncated)).toBe(true);
    expect(new Set(names.map(item => item.top)).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(destination, '13-long-names-420-dark.png'), animations: 'disabled', scale: 'css' });
    fs.writeFileSync(path.join(destination, 'measurements.json'), JSON.stringify(measurements, null, 2));
});

test('draft, failure, retry, acknowledgement, duplicate suppression and fresh server merge', async ({ page }) => {
    const state = await setup(page);
    await choose(page, 'שכונה');
    await expect(save(page)).toBeDisabled();
    await name(page).fill('שכונה חדשה');
    await editor(page).getByLabel('טקסט מנחה', { exact: true }).fill('בחירת שכונה');
    await section(page, 'אפשרויות בחירה').click();
    await section(page, 'תלות בין שדות').click();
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

test('content-driven card height: computed layout, accordion flow, viewport cap and unchanged surroundings', async ({ page }) => {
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
                if (state === 'collapsed') await section(page, 'תלות בין שדות').click();
                if (state === 'preview') await section(page, 'תצוגה מקדימה').click();
                if (state === 'dependency-again') await section(page, 'תלות בין שדות').click();
                await page.evaluate(() => document.fonts.ready);
                const m = { large, theme, state, ...await measure() }; measurements.push(m);
                await page.screenshot({ path: path.join(destination, `${large ? 'large' : 'default'}-${theme}-${state}.png`), animations: 'disabled', scale: 'css' });
                if (phase === 'after') {
                    expect(m.footerGap).toBeLessThanOrEqual(12);
                    expect(m.overflow).toBeLessThanOrEqual(1);
                    expect(m.card.bottom).toBeLessThanOrEqual(Math.min(m.cssViewport.height, m.viewport.bottom) - 11);
                    expect(m.footerActions[0].left).toBeGreaterThan(m.footerActions[1].left);
                    expect(m.horizontalOverflow).toBeLessThanOrEqual(1);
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
                const body = editor(page).locator('.tfe-body');
                await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
                await section(page, 'תצוגה מקדימה').click();
                const preview = editor(page).locator('.tfe-preview');
                await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption(large ? 'עיר 01' : 'תל אביב');
                await preview.getByRole('combobox', { name: 'שכונה', exact: true }).selectOption(large ? 'שכונה 01' : 'יפו');
                await section(page, 'תלות בין שדות').click();
            }
        }
        await page.unrouteAll({ behavior: 'wait' });
    }
    fs.writeFileSync(path.join(destination, 'measurements.json'), JSON.stringify(measurements, null, 2));
    if (phase === 'after') {
        const beforePath = path.join(output, 'content-height/before/measurements.json');
        if (fs.existsSync(beforePath)) {
            const before = JSON.parse(fs.readFileSync(beforePath));
            for (const m of measurements.filter(m => m.state !== 'small')) {
                const previous = before.find(item => item.large === m.large && item.theme === m.theme && item.state === m.state);
                expect(m.surrounding).toEqual(previous.surrounding);
                expect(m.styles.heading.fontSize).toBe(previous.styles.heading.fontSize);
                expect(m.styles.input.fontSize).toBe(previous.styles.input.fontSize);
            }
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

test('mutually exclusive sections, mode, mappings and real parent-child preview', async ({ page }) => {
    const state = await setup(page);
    await choose(page, 'שכונה');
    await expect(editor(page).locator('[data-editor-section="dependency"] button[aria-expanded=true]')).toBeVisible();
    await page.screenshot({ path: path.join(output, 'dependency-dark.png') });
    await section(page, 'אפשרויות בחירה').click();
    await page.screenshot({ path: path.join(output, 'options-default-dark.png') });
    await section(page, 'תלות בין שדות').click();
    await section(page, 'תצוגה מקדימה').click();
    await expect(editor(page).locator('[data-editor-section="dependency"] button[aria-expanded=false]')).toBeVisible();
    const preview = editor(page).locator('.tfe-preview');
    await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('תל אביב');
    await preview.getByRole('combobox', { name: 'שכונה', exact: true }).selectOption('יפו');
    await page.screenshot({ path: path.join(output, 'preview-dark.png') });
    await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('חיפה');
    await expect(preview.getByRole('combobox', { name: 'שכונה', exact: true })).toHaveValue('');
    await expect(preview.getByRole('combobox', { name: 'שכונה', exact: true }).locator('option')).toHaveCount(2);
    await expect(save(page)).toBeDisabled(); expect(state.writes).toHaveLength(0);
    await editor(page).getByRole('radio', { name: 'ללא תלות', exact: true }).check();
    await expect(section(page, 'תלות בין שדות')).toHaveCount(0);
    await expect(section(page, 'תצוגה מקדימה')).toHaveCount(0);
    await editor(page).getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
    await expect(editor(page).getByRole('checkbox', { name: 'יפו', exact: true })).toBeChecked();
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

test('30 parents and 50 children retain mappings across arrow navigation, child search, pages and full-list management', async ({ page }) => {
    const state = await setup(page, { large: true });
    await choose(page, 'שכונה');
    await expect(editor(page).getByRole('searchbox', { name: 'חיפוש ערכי שדה האב' })).toHaveCount(0);
    await expect(editor(page).getByRole('button', { name: 'קבוצת ערכי האב הקודמת', exact: true })).toBeDisabled();
    await expect(editor(page).getByText('2 נבחרו מתוך 50', { exact: true })).toBeVisible();
    await editor(page).getByRole('checkbox', { name: 'שכונה 02', exact: true }).check();
    await editor(page).getByRole('button', { name: 'הבא', exact: true }).click();
    await editor(page).getByRole('checkbox', { name: 'שכונה 13', exact: true }).check();
    await editor(page).getByRole('searchbox', { name: 'חיפוש אפשרויות למיפוי' }).fill('50');
    await expect(editor(page).getByRole('checkbox', { name: 'שכונה 50', exact: true })).toBeChecked();
    for (let i = 0; i < 5; i++) await editor(page).getByRole('button', { name: 'קבוצת ערכי האב הבאה', exact: true }).click();
    await editor(page).getByRole('tab', { name: 'עיר 30', exact: true }).click();
    await expect(editor(page).getByRole('button', { name: 'קבוצת ערכי האב הבאה', exact: true })).toBeDisabled();
    await editor(page).getByRole('checkbox', { name: 'שכונה 50', exact: true }).check();
    for (let i = 0; i < 5; i++) await editor(page).getByRole('button', { name: 'קבוצת ערכי האב הקודמת', exact: true }).click();
    await expect(editor(page).getByText('4 נבחרו מתוך 50', { exact: true })).toBeVisible();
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
    await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    expect(state.value.fields.find((field) => field.name === 'חדש לבדיקה')).toBeTruthy();
    page.once('dialog', (dialog) => dialog.dismiss()); await editor(page).getByRole('button', { name: 'מחיקת שדה', exact: true }).click();
    expect(state.writes).toHaveLength(1);
    page.once('dialog', (dialog) => dialog.accept()); await editor(page).getByRole('button', { name: 'מחיקת שדה', exact: true }).click();
    await expect.poll(() => state.writes.length).toBe(2);
    expect(state.value.fields.some((field) => field.name === 'חדש לבדיקה')).toBe(false);
});

test('reference viewport fits; light, narrow and increased zoom remain scrollable', async ({ page }) => {
    const state = await setup(page, { theme: 'light' });
    await choose(page, 'שכונה');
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
    await section(page, 'תצוגה מקדימה').click();
    await page.setViewportSize({ width: 1000, height: 720 });
    await editor(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, 'preview-small.png') });
    // Browser page zoom at 150% gives a 1067x600 CSS viewport on a 1600x900
    // display. Test that layout viewport directly; no application CSS scaling.
    await page.setViewportSize({ width: 1067, height: 600 });
    await section(page, 'תלות בין שדות').click(); await save(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, 'dependency-150-percent-viewport.png') });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.5 });
    expect(await page.evaluate(() => window.visualViewport.scale)).toBeCloseTo(1.5);
    await page.screenshot({ path: path.join(output, 'browser-150-percent-visual-zoom.png') });
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await page.setViewportSize({ width: 600, height: 700 });
    await section(page, 'תצוגה מקדימה').click(); await editor(page).scrollIntoViewIfNeeded();
    const positions = await editor(page).locator('.tfe-preview-control').evaluateAll((nodes) => nodes.map((node) => ({ top: node.getBoundingClientRect().top, width: node.clientWidth })));
    // At this breakpoint the untouched outer layout still gives the center
    // most of the page width; use a 420px viewport to verify stacked controls.
    await page.setViewportSize({ width: 420, height: 740 });
    await editor(page).scrollIntoViewIfNeeded();
    await expect.poll(async () => editor(page).locator('.tfe-preview-controls').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(1);
    await page.screenshot({ path: path.join(output, 'preview-mobile.png') });
    expect(positions.length).toBe(2); expect(state.writes).toHaveLength(0);
});

test('nonmanagers remain forbidden', async ({ page }) => {
    const state = await setup(page, { manager: false });
    await expect(page.getByText('משתמש חדר רגיל אינו רשאי לשנות את הגדרות החדר.')).toBeVisible();
    await expect(editor(page)).toHaveCount(0); expect(state.writes).toHaveLength(0);
});

test('outside-center screenshots match the pre-task page', async ({ page, browser }) => {
    test.skip(!fs.existsSync('.tamar-backups/central-field-editor-20260923/src/pages/SettingsPage/SettingsPage.jsx'), 'Local pre-task baseline is unavailable.');
    const baseline = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await setup(baseline, { baseline: true }); await setup(page);
    await choose(baseline, 'שכונה'); await choose(page, 'שכונה');
    await baseline.mouse.move(0, 0); await page.mouse.move(0, 0);
    await baseline.locator('h1').click(); await page.locator('h1').click();
    const selectors = ['.tamar-settings-fields-grid-v4ao > div:first-child', '.tamar-settings-fields-grid-v4ao > div:last-child', '.inquiry-page-surface > header', 'aside'];
    for (const [index, selector] of selectors.entries()) {
        const before = baseline.locator(selector).first(); const after = page.locator(selector).first();
        if (!await before.count()) continue;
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
    await section(page, 'תלות בין שדות').click(); await save(page).click();
    await expect(editor(page).getByRole('alert')).toContainText('יש לסיים'); expect(state.writes).toHaveLength(0);
    const unloadCanceled = await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    expect(unloadCanceled).toBe(true);
    await choose(page, 'עיר'); await page.getByRole('dialog').getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    await section(page, 'אפשרויות בחירה').click();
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
    await editor(page).getByRole('radio', { name: 'ללא תלות', exact: true }).check();
    await section(page, 'אפשרויות בחירה').click();
    await editor(page).getByRole('button', { name: 'עריכת האפשרות יפו', exact: true }).focus();
    await editor(page).getByRole('button', { name: 'עריכת האפשרות יפו', exact: true }).press('F2');
    await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).fill('יפו חדשה');
    await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).press('Enter');
    await editor(page).getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
    await expect(editor(page).getByRole('checkbox', { name: 'יפו חדשה', exact: true })).toBeChecked();
    await editor(page).locator('.tfe-parent-field select').selectOption('');
    await choose(page, 'עיר'); await page.getByRole('dialog').getByRole('button', { name: 'שמירה והמשך' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('יש לבחור שדה אב');
    expect(state.writes).toHaveLength(0);
    await page.getByRole('dialog').getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    await editor(page).locator('.tfe-parent-field select').selectOption('city');
    await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
});

test('preview chains keep the direct parent and child together and preserve multiselect lookup semantics', async ({ page }) => {
    const state = await setup(page, { chain: true }); await choose(page, 'שכונה'); await section(page, 'תצוגה מקדימה').click();
    const preview = editor(page).locator('.tfe-preview');
    await preview.getByRole('combobox', { name: 'סוג רשת', exact: true }).selectOption('סודי');
    await preview.getByRole('button', { name: 'תל אביב', exact: true }).click();
    await preview.getByRole('button', { name: 'יפו', exact: true }).click();
    const paired = await preview.locator('.tfe-preview-controls > div').evaluateAll((nodes) => nodes.map((node) => ({ text: node.textContent, top: node.getBoundingClientRect().top })));
    expect(paired).toHaveLength(2); expect(paired[0].top).toBe(paired[1].top); expect(paired[0].text).toContain('עיר'); expect(paired[1].text).toContain('שכונה');
    await preview.getByRole('button', { name: 'חיפה', exact: true }).click();
    // The existing application coerces a multi-parent array to a map key;
    // there is no union mapping for "תל אביב,חיפה".
    await expect(preview.getByRole('button', { name: 'יפו', exact: true })).toHaveCount(0);
    await preview.getByRole('combobox', { name: 'סוג רשת', exact: true }).selectOption('גלוי');
    await expect(preview.getByRole('button', { name: 'תל אביב', exact: true })).toHaveCount(0);
    await expect(save(page)).toBeDisabled(); expect(state.writes).toHaveLength(0);
});
