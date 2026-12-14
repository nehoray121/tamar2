const { prepareLocalBrowserSession } = require('../support/local-browser-session.cjs');
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { normalizePersonalNumberSearch } = require('../../tamar-server/src/modules/users/services/personalNumberSearch.js');
const resultId = '555555555555555555555555';
async function fixture(page, admin, unassigned = false) {
    const searches = []; const canonicalSearches = [];
    const profilePermissions = { canEditUserProfile: true, canSetUserActive: true };
    const user = { id: resultId, displayName: 'אדם סינתטי לבדיקה', personalNumber: 's001234', isActive: true, version: 1, assignments: [], permissions: profilePermissions, primaryRole: 'ROOM_USER', primaryScope: { id: '666666666666666666666666', role: 'ROOM_USER', scopeType: 'ROOM', scopeId: 'aaaaaaaaaaaaaaaaaaaaaaaa', scopeLabel: 'חדר בדיקה' } };
    if (unassigned) { user.primaryScope = null; user.primaryRole = null; }
    await prepareLocalBrowserSession(page);
    await page.route('**/socket.io/**', route => route.abort());
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
        const url = new URL(route.request().url()); let data;
        if (url.pathname === '/api/users/options') data = { roles: [], systems: [], environments: [], subEnvironments: [], rooms: [], permissions: profilePermissions };
        else if (url.pathname === '/api/users') {
            const query = url.searchParams.get('search') || ''; searches.push(query);
            const canonical = normalizePersonalNumberSearch(query);
            canonicalSearches.push(canonical);
            data = { items: ['s001234', '001234', 'דניאל'].includes(canonical) ? [user] : [], pagination: { page: 1, totalPages: 1, totalItems: 1 } };
        } else if (url.pathname === `/api/users/${resultId}`) data = user;
        else data = { items: [] };
        await route.fulfill({ json: { success: true, data } });
    });
    await page.goto(`/e2e/field-input-audit/search-audit.html${admin ? '?admin=1' : ''}`);
    return { searches, canonicalSearches };
}
for (const admin of [false, true]) test(`${admin ? 'control center' : 'user management'} personal-number searches use normalized request and returned ID`, async ({ page, context }) => {
    const state = await fixture(page, admin);
    const input = page.getByPlaceholder(admin ? 'חיפוש משתמש...' : 'חיפוש לפי שם או מספר אישי', { exact: true });
    for (const raw of ['ד001234', 'S001234', 's001234']) {
        await input.fill(''); await input.fill(raw); await expect(input).toHaveValue(raw);
        if (!admin) await page.getByRole('button', { name: 'חפש', exact: true }).click();
        await expect.poll(() => state.searches.at(-1)).toBe(raw);
        expect(state.canonicalSearches.at(-1)).toBe('s001234');
        await expect(page.getByText('אדם סינתטי לבדיקה', { exact: true })).toBeVisible();
    }
    await input.fill(''); await input.pressSequentially('ד'); await expect(input).toHaveValue('ד'); await input.pressSequentially('001234');
    await expect(input).toHaveValue('ד001234');
    await input.evaluate(el => el.setSelectionRange(0, 1)); await page.keyboard.insertText('S');
    expect(await input.evaluate(el => el.selectionStart)).toBe(1); await expect(input).toHaveValue('S001234');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']); await page.evaluate(() => navigator.clipboard.writeText('ד001234'));
    await input.press('Control+a'); await input.press('Control+v'); await expect(input).toHaveValue('ד001234');
    await input.fill('001234'); if (!admin) await page.getByRole('button', { name: 'חפש', exact: true }).click();
    await expect.poll(() => state.searches.at(-1)).toBe('001234');
    await input.fill('דניאל'); await expect(input).toHaveValue('דניאל');
    if (!admin) { await page.getByRole('button', { name: 'חפש', exact: true }).click(); await expect.poll(() => state.searches.at(-1)).toBe('דניאל'); }
    await input.fill('S001234'); if (!admin) await page.getByRole('button', { name: 'חפש', exact: true }).click();
    await expect.poll(() => state.searches.at(-1)).toBe('S001234');
    expect(state.canonicalSearches.at(-1)).toBe('s001234');
    const layouts = [];
    for (const width of [1600, 1280]) for (const theme of ['light', 'dark']) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle('dark', theme === 'dark'); }, theme);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        layouts.push(await input.evaluate((node, theme) => ({ theme, viewport: [innerWidth, innerHeight], height: node.getBoundingClientRect().height, fontSize: getComputedStyle(node).fontSize, direction: getComputedStyle(node).direction, zoom: getComputedStyle(document.documentElement).zoom, overflow: document.documentElement.scrollWidth - innerWidth }), theme));
        await page.screenshot({ animations: 'disabled', path: `artifacts/field-input-audit/search-${admin ? 'admin' : 'users'}-${width}-${theme}.png` });
    }
    if (admin) await page.getByText('אדם סינתטי לבדיקה', { exact: true }).click();
    else await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
    await expect(page.getByLabel('שם מלא', { exact: true })).toHaveValue('אדם סינתטי לבדיקה');
    // Selection uses the returned object; saving its ordinary display name
    // demonstrates that the route ID is the returned ID, never the query.
    await page.getByLabel('שם מלא', { exact: true }).fill('שם בדיקה חלופי');
    const update = page.waitForRequest(request => request.method() === 'PATCH' && new URL(request.url()).pathname === `/api/users/${resultId}`);
    await page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); await update;
    fs.writeFileSync(`artifacts/field-input-audit/search-${admin ? 'admin' : 'users'}.json`, JSON.stringify({ searches: state.searches, selectedId: resultId, layouts }, null, 2));
});

test('an authorized result with no primary membership remains renderable and selectable', async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await fixture(page, false, true);
    await page.getByPlaceholder('חיפוש לפי שם או מספר אישי').fill('S001234'); await page.getByRole('button', { name: 'חפש', exact: true }).click();
    await expect(page.getByText('לא הוגדר תחום', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
    await expect(page.getByLabel('שם מלא', { exact: true })).toHaveValue('אדם סינתטי לבדיקה');
    expect(errors).toEqual([]);
});

