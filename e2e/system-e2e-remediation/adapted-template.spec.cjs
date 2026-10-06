// Advance the known debounce clock explicitly; never accept using wall-clock sleeps.
const { test, expect } = require('./helpers.cjs');
test.beforeEach(async ({page}) => { await page.clock.install(); });
const fs = require('node:fs');
const path = require('node:path');
const { runtime, login, openSettings, api, databaseSnapshot } = require('./adapted-helpers.cjs');
const output = path.join(require('./helpers.cjs').audit.output, 'adapted-live'); require('node:fs').mkdirSync(output,{recursive:true});
const record = (name, value) => fs.writeFileSync(path.join(output, `${name}.json`), JSON.stringify(value, null, 2));
const templates = count => Array.from({ length: count }, (_, i) => ({ id: `review-template-${i + 1}`, title: `תבנית ${i + 1}`, content: `תוכן מקורי ${i + 1}`, enabled: true }));
const content = page => page.getByRole('textbox', { name: 'תוכן התבנית', exact: true });
const title = page => page.getByLabel('שם התבנית', { exact: true });
const list = page => page.locator('.tamar-general-template-list > button');
const isSave = response => new URL(response.url()).pathname === `/api/settings/rooms/${runtime.roomId}` && response.request().method() === 'PUT';
async function seed(page, values) {
    const fresh = await api(page); fresh.data.value.general.incidentDescriptionTemplates = values;
    const saved = await api(page, 'PUT', fresh.data.value, fresh.data.version); expect(saved.ok).toBe(true);
    expect(saved.data.value.general.incidentDescriptionTemplates).toEqual(values);
    await page.reload(); await openSettings(page); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
}
async function freshTemplates(page) {
    const fromApi = (await api(page)).data.value.general.incidentDescriptionTemplates;
    const fromDb = (await databaseSnapshot()).value.general.incidentDescriptionTemplates;
    expect(fromDb).toEqual(fromApi); return fromApi;
}



test("[SET-12-api-contract] real unchanged server contract accepts empty content, whitespace and an explicit empty collection", async ({ page }) => {
    await login(page); const cases = [];
    for (const values of [[{ ...templates(1)[0], content: '' }], [{ ...templates(1)[0], content: '  \n  ' }], []]) {
        const fresh = await api(page); fresh.data.value.general.incidentDescriptionTemplates = values;
        const saved = await api(page, 'PUT', fresh.data.value, fresh.data.version); expect(saved.ok).toBe(true);
        expect(await freshTemplates(page)).toEqual(values); cases.push({ values, accepted: true, freshApiAndDb: true });
    }
    record('template-server-contract', cases);
});

for (const count of [1, 2]) test(`[SET-12-${count}] General Settings preserves a cleared template among ${count}, replacement, whitespace and reload in API/DB`, async ({ page }) => {
    await login(page); const initial = templates(count); await seed(page, initial); const writes = [];
    page.on('request', request => { if (new URL(request.url()).pathname === `/api/settings/rooms/${runtime.roomId}` && request.method() === 'PUT') writes.push({ at: Date.now(), templates: request.postDataJSON().value.general.incidentDescriptionTemplates, version: request.headers()['if-match'] }); });
    for (const value of ['', '  \n  ', 'תוכן חלופי תקין']) {
        // install() alone keeps wall time moving. Pause before the edit so the
        // 100 ms assertion is independent of UI action/host scheduling latency.
        await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
        const before = writes.length; const response = page.waitForResponse(isSave);
        await content(page).fill(value); await content(page).blur(); await expect(content(page)).toHaveValue(value);
        // Alternate values so every iteration performs an actual unrelated
        // Settings edit and rerender; no injected state or mocked save is used.
        await page.getByRole('button', { name: value === '  \n  ' ? '15' : '10', exact: true }).click();
        await expect(content(page)).toHaveValue(value); await expect(title(page)).toHaveValue(initial[0].title);
        await page.clock.runFor(100); expect(writes.length).toBe(before);
        await page.clock.runFor(450);
        const saved = await response; expect(saved.ok()).toBe(true);
        await page.clock.resume();
        const expected = [{ ...initial[0], content: value }, ...initial.slice(1)];
        expect(saved.request().postDataJSON().value.general.incidentDescriptionTemplates).toEqual(expected);
        expect(await freshTemplates(page)).toEqual(expected); await expect(content(page)).toHaveValue(value); await expect(list(page)).toHaveCount(count);
        await page.reload(); await openSettings(page); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
        await expect(content(page)).toHaveValue(value); await expect(title(page)).toHaveValue(initial[0].title); await expect(list(page)).toHaveCount(count);
        if (value === '') {
            await page.evaluate(() => document.fonts.ready);
            await content(page).evaluate(node => node.scrollIntoView({ block: 'center' })); await expect(content(page)).toBeInViewport({ ratio: 1 });
            await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, `empty-content-${count}-templates.png`) });
        }
    }
    const positive = page.waitForResponse(isSave); await title(page).fill(''); await title(page).blur();
    expect((await positive).request().postDataJSON().value.general.incidentDescriptionTemplates[0]).toEqual({ ...initial[0], title: '', content: 'תוכן חלופי תקין' });
    expect((await freshTemplates(page))[0].title).toBe('');
    record(`templates-${count}-roundtrip`, { writes, optionalTitlePreserved: true, originalIdsAndOrderPreserved: true, emptyWhitespaceReplacementReload: true, realApiAndDatabase: true });
});

test("[SET-12-final-delete] General Settings deleting the final template saves an empty collection and reloads it unchanged", async ({ page }) => {
    await login(page); await seed(page, templates(1));
    const saved = page.waitForResponse(isSave); page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'מחק', exact: true }).click();
    const response = await saved; expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON().value.general.incidentDescriptionTemplates).toEqual([]); expect(await freshTemplates(page)).toEqual([]);
    await expect(list(page)).toHaveCount(0); await expect(content(page)).toHaveCount(0);
    await page.reload(); await openSettings(page); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    await expect(page.getByText('לא הוגדרו תבניות עדיין.', { exact: true })).toBeVisible(); await expect(list(page)).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, 'final-template-deleted.png') });
    record('final-template-deleted', { outgoing: [], freshApiAndDb: [], afterReload: [], defaultsInserted: false });
});

test("[SET-13] empty template draft survives failed autosave and guarded retry with the original precondition", async ({ page }) => {
    await login(page); const initial = templates(2); await seed(page, initial); const version = (await api(page)).data.version;
    let fail = true; const writes = [];
    await page.route(url => url.pathname === `/api/settings/rooms/${runtime.roomId}`, route => {
        if (route.request().method() !== 'PUT') return route.fallback();
        writes.push({ templates: route.request().postDataJSON().value.general.incidentDescriptionTemplates, version: route.request().headers()['if-match'] });
        return fail ? route.fulfill({ status: 503, json: { success: false, error: { code: 'REVIEW_TEMPORARY_FAILURE' } } }) : route.fallback();
    });
    await content(page).fill(''); await content(page).blur();
    await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible(); await expect(content(page)).toHaveValue('');
    expect(await freshTemplates(page)).toEqual(initial); await expect(title(page)).toHaveValue(initial[0].title); await expect(list(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' });
    await dialog.getByRole('button', { name: 'שמירה והמשך', exact: true }).click(); await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click(); await expect(content(page)).toHaveValue('');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    fail = false; await dialog.getByRole('button', { name: 'שמירה והמשך', exact: true }).click(); await expect(dialog).toHaveCount(0);
    const expected = [{ ...initial[0], content: '' }, initial[1]]; expect(await freshTemplates(page)).toEqual(expected);
    expect(writes).toHaveLength(3); for (const write of writes) { expect(write.templates).toEqual(expected); expect(write.version).toBe(`"${version}"`); }
    await page.reload(); await openSettings(page); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click(); await expect(content(page)).toHaveValue('');
    record('template-failure-retry', { writes, synthetic503OnlyForFailure: true, retryPersistedToRealApiAndDb: true, identityPreserved: true, reloadEmpty: true });
});

test("[SET-13-pending] replacement typed during a pending empty-content save is not overwritten by the earlier response", async ({ page }) => {
    await login(page); const initial = templates(1); await seed(page, initial);
    let release, intercepted; const arrived = new Promise(resolve => { intercepted = resolve; }); const gate = new Promise(resolve => { release = resolve; }); let first = true;
    const writes = [], statuses = [];
    page.on('response', response => { if (isSave(response)) statuses.push(response.status()); });
    await page.route(url => url.pathname === `/api/settings/rooms/${runtime.roomId}`, async route => {
        if (route.request().method() !== 'PUT') return route.fallback();
        writes.push(route.request().postDataJSON().value.general.incidentDescriptionTemplates);
        if (first) { first = false; intercepted(); await gate; }
        return route.fallback();
    });
    await content(page).fill(''); await arrived; await expect(content(page)).toHaveValue('');
    await content(page).fill('החלפה בזמן שמירה'); release();
    const expected = [{ ...initial[0], content: 'החלפה בזמן שמירה' }];
    // These are two sequential reads while a real autosave can still commit.
    // Wait for both to converge; do not assert cross-read atomicity mid-poll.
    await expect.poll(async () => ({
        api: (await api(page)).data.value.general.incidentDescriptionTemplates,
        db: (await databaseSnapshot()).value.general.incidentDescriptionTemplates,
    })).toEqual({ api: expected, db: expected });
    await expect.poll(() => statuses).toEqual([200, 200]);
    await expect(content(page)).toHaveValue('החלפה בזמן שמירה');
    expect(writes).toEqual([[{ ...initial[0], content: '' }], [{ ...initial[0], content: 'החלפה בזמן שמירה' }]]);
    record('template-pending-replacement', { writes, statuses, realApiAndDb: true, latestDraftRetained: true });
});
