const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('../../node_modules/playwright-core/lib/utilsBundle.js');
const roomId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ids = { system: '111111111111111111111111', environment: '222222222222222222222222', sub: '333333333333333333333333', room: roomId };
const output = path.resolve(process.env.TEMPLATE_NAV_OUTPUT || 'artifacts/field-template-navigation-fix/20261004-template-nav');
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
    await page.goto('/', { waitUntil: 'commit' });
    await page.waitForFunction(async () => {
        const state = (await import('/src/store/session.store.js')).useSessionStore.getState();
        return state.authStatus === 'authenticated' && Boolean(state.selectedRoom);
    }, { }, { timeout: 60000 });
    await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
    await page.evaluate(async ({ theme }) => {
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


module.exports = { setup, editor, choose, save, section, name, output };
