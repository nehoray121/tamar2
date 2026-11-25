'use strict';
// Targeted real UI/HTTP/Mongo evidence for the previously uncovered control-center workflow.
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./acceptance-browser-runtime.cjs');
const User = require('../../tamar-server/src/modules/users/models/User.js');
const Membership = require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Owned isolated Mongo required');
const report = { kind: 'Real control-center browser / HTTP / Mongo; synthetic authenticated test identities', tests: [], pageErrors: [], apiResponses: [], screenshots: [] };
let env, runtime, fixture, page, created;
const runTag = path.basename(output), originalName = 'משתמש קבלה ' + runTag, editedName = originalName + ' עודכן';
const personalNumber = '001582731';
const save = (name, value) => fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(value, null, 2));
const shot = async name => { const file = path.join(output, name + '.png'); await page.screenshot({ path: file }); report.screenshots.push(file); };
const api = (url, options = {}, actor = 'super') => request(runtime, url, { token: fixture.users[actor].token, ...options });
const drawer = () => page.locator('aside').filter({ has: page.getByRole('button', { name: 'סגור חלונית', exact: true }) });
const responseFor = (url, method) => page.waitForResponse(r => new URL(r.url()).pathname === url && r.request().method() === method);
const target = async () => ok(await api('/api/users/' + created.id));
async function openUsers() {
    await navigate(page, 'super_admin');
    await page.getByRole('button', { name: 'משתמשים והרשאות', exact: true }).click();
    await expect(page.getByPlaceholder('חיפוש משתמש...')).toBeVisible();
}
async function search(name) {
    const pending = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && (new URL(r.url()).searchParams.get('search') || '') === name && r.request().method() === 'GET');
    await page.getByPlaceholder('חיפוש משתמש...').fill(name); expect((await pending).status()).toBe(200);
}
async function openTarget(name = editedName) {
    await search(name);
    const row = page.getByRole('button').filter({ hasText: name });
    await expect(row).toHaveCount(1); await row.click();
    await expect(drawer().getByRole('button', { name: 'שמור פרטי משתמש', exact: true })).toBeVisible();
}
async function step(name, action) {
    try { await action(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); await shot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); throw error; }
    finally { save('users-closeout-report', report); }
}
async function main() {
    env = await startAcceptanceBrowser({ report, fixtureOptions: { foreign: true } }); ({ runtime, fixture } = env); ({ page } = await env.createPage({ actor: 'super' }));
    await step('USR01 control-center server pagination, role/status filters and canonical personal-number search', async () => {
        await openUsers();
        const listed = ok(await api('/api/users?status=ALL&page=1&limit=5'));
        expect(listed.pagination.totalItems).toBe(6); expect(listed.items).toHaveLength(5);
        const next = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && new URL(r.url()).searchParams.get('page') === '2' && r.request().method() === 'GET');
        await page.getByRole('button', { name: 'הבא', exact: true }).click(); const nextBody = (await (await next).json()).data;
        expect(nextBody.pagination.page).toBe(2); expect(nextBody.items).toHaveLength(1);
        const role = page.locator('select').filter({ has: page.locator('option[value="all"]', { hasText: 'כל התפקידים' }) });
        await role.selectOption('ROOM_USER'); await expect(page.getByText('עמוד 1 מתוך 1 · 1 משתמשים', { exact: true })).toBeVisible();
        await role.selectOption('all');
        const status = page.locator('select').filter({ has: page.locator('option[value="all"]', { hasText: 'כל הסטטוסים' }) });
        await status.selectOption('inactive'); await expect(page.getByText('עמוד 1 מתוך 1 · 0 משתמשים', { exact: true })).toBeVisible();
        await status.selectOption('active'); await expect(page.getByText('עמוד 1 מתוך 2 · 6 משתמשים', { exact: true })).toBeVisible();
        await status.selectOption('all');
        await search(fixture.users.ordinary.user.personalNumber);
        await expect(page.getByRole('button').filter({ hasText: 'בודק ordinary' })).toHaveCount(1);
        await search('');
        save('users-pagination-proof', { first: listed.pagination, second: nextBody.pagination, canonicalSearch: fixture.users.ordinary.user.personalNumber }); await shot('users-control-center-list');
    });
    await step('USR02 control-center create leading-zero user with exact ROOM_USER primary membership and reload', async () => {
        await page.getByRole('button', { name: 'הוספת משתמש +', exact: true }).click();
        const form = page.getByRole('form', { name: 'יצירת משתמש חדש', exact: true });
        await form.getByRole('textbox', { name: /^שם מלא/ }).fill(originalName);
        await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(personalNumber);
        await form.getByRole('combobox', { name: 'מקור כתובת הדואר', exact: true }).selectOption('manual');
        await form.getByRole('textbox', { name: /^דואר אלקטרוני/ }).fill('acceptance@example.invalid');
        await form.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ROOM_USER');
        await form.getByRole('combobox', { name: /^סביבה$/ }).selectOption(id(fixture.environment));
        const subScope = form.getByRole('combobox', { name: /^תת־סביבה/ });
        if (await subScope.isEnabled()) await subScope.selectOption(id(fixture.subEnvironment));
        else await expect(subScope).toHaveValue(id(fixture.subEnvironment));
        await form.getByRole('combobox', { name: /^חדר/ }).selectOption(id(fixture.rooms[0]));
        const pending = responseFor('/api/users', 'POST'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
        const response = await pending; expect(response.status()).toBe(201); created = (await response.json()).data;
        expect(created.personalNumber).toBe(personalNumber); expect(created.primaryRole).toBe('ROOM_USER'); expect(created.primaryScope.roomId).toBe(id(fixture.rooms[0]));
        expect(await User.countDocuments({ personalNumber })).toBe(1); expect(await Membership.countDocuments({ userId: created.id, isActive: true })).toBe(1);
        save('created-user-proof', { id: created.id, personalNumber, primaryRole: created.primaryRole, primaryScope: created.primaryScope, noExternalIdentityAssumed: true });
        await page.reload(); await openUsers(); await openTarget(originalName); await expect(drawer().getByRole('textbox', { name: 'שם מלא', exact: true })).toHaveValue(originalName); await shot('created-user-reloaded');
    });
    await step('USR03 profile edit persists exact versioned name/email after reload and stale update is rejected', async () => {
        const before = await target();
        await drawer().getByRole('textbox', { name: 'שם מלא', exact: true }).fill(editedName);
        await drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill('edited@example.invalid');
        const pending = responseFor('/api/users/' + created.id, 'PATCH'); await drawer().getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); expect((await pending).status()).toBe(200);
        const stored = await User.findById(created.id).lean(); expect(stored.displayName).toBe(editedName); expect(stored.email).toBe('edited@example.invalid');
        const stale = await api('/api/users/' + created.id, { method: 'PATCH', headers: { 'If-Match': `"${before.version}"` }, body: { displayName: 'Must not overwrite' } }); expect(stale.status).toBe(409);
        await page.reload(); await openUsers(); await openTarget(); await expect(drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true })).toHaveValue('edited@example.invalid');
        save('profile-edit-proof', { oldVersion: before.version, current: await target(), staleStatus: stale.status, staleCode: stale.body.error.code }); await shot('profile-edited-reloaded');
    });
    await step('USR03b dirty profile navigation requires explicit styled confirmation', async () => {
        const before = await target();
        await drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill('discarded@example.invalid');
        await navigate(page, 'dashboard'); await expect(page.getByTestId('app-dialog')).toContainText('שינויים שלא נשמרו');
        await page.getByTestId('app-dialog').getByRole('button', { name: 'חזרה', exact: true }).click();
        await expect(drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true })).toHaveValue('discarded@example.invalid');
        await navigate(page, 'dashboard'); await page.getByTestId('app-dialog').getByRole('button', { name: 'יציאה ללא שמירה', exact: true }).click();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); expect((await target()).version).toBe(before.version);
        await openUsers(); await openTarget(); await expect(drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true })).toHaveValue(before.email);
    });
    await step('USR04 add second room membership preserves initial primary; removal persists and restores one membership', async () => {
        await drawer().getByRole('combobox', { name: /^חדר/ }).selectOption(id(fixture.rooms[1]));
        const add = responseFor(`/api/users/${created.id}/memberships`, 'POST'); await drawer().getByRole('button', { name: 'הוסף שיוך משתמש', exact: true }).click(); expect((await add).status()).toBe(200);
        const added = await target(); expect(added.memberships).toHaveLength(2); expect(added.primaryScope.roomId).toBe(id(fixture.rooms[0]));
        const second = added.memberships.find(m => m.roomId === id(fixture.rooms[1])); expect(second).toBeTruthy();
        expect(await Membership.countDocuments({ userId: created.id, isActive: true })).toBe(2);
        await page.reload(); await openUsers(); await openTarget(); await expect(drawer()).toContainText('2 שיוכים פעילים'); await shot('two-memberships-reloaded');
        const card = drawer().locator('article').filter({ hasText: fixture.rooms[1].name }); await expect(card).toHaveCount(1);
        const remove = responseFor(`/api/users/${created.id}/memberships/${second.id}`, 'DELETE');
        await card.getByRole('button', { name: 'הסר שיוך', exact: true }).click(); await page.getByTestId('app-dialog').getByRole('button', { name: 'חזרה', exact: true }).click(); expect((await target()).memberships).toHaveLength(2); await card.getByRole('button', { name: 'הסר שיוך', exact: true }).click(); await page.getByTestId('app-dialog').getByRole('button', { name: 'הסרת השיוך', exact: true }).click(); expect((await remove).status()).toBe(200);
        await page.reload(); await openUsers(); await openTarget(); await expect(drawer()).toContainText('1 שיוכים פעילים');
        const final = await target(); expect(final.memberships).toHaveLength(1); expect(final.primaryScope.roomId).toBe(id(fixture.rooms[0])); expect(await Membership.countDocuments({ userId: created.id, isActive: true })).toBe(1);
        save('membership-proof', { added: added.memberships, removedMembershipId: second.id, final: final.memberships, primary: final.primaryScope, primaryIsDerivedNoSeparateUiSetter: true });
    });
    await step('USR05 ordinary user cannot access control center or create/edit/delete accounts; sibling manager cannot read target', async () => {
        const before = await target(), count = await User.countDocuments();
        const preview = ok(await api('/api/users/' + created.id + '/deletion-preview'));
        const denials = [];
        for (const [url, options, actor] of [
            ['/api/control-center', {}, 'ordinary'],
            ['/api/users', { method: 'POST', body: { personalNumber: '001582732', displayName: 'Denied creation', email: 'denied@example.invalid', role: 'ROOM_USER', scope: { scopeType: 'ROOM', scopeId: id(fixture.rooms[0]), systemId: id(fixture.system), environmentId: id(fixture.environment), subEnvironmentId: id(fixture.subEnvironment), roomId: id(fixture.rooms[0]) } } }, 'ordinary'],
            ['/api/users/' + created.id, { method: 'PATCH', headers: { 'If-Match': `"${before.version}"` }, body: { displayName: 'Denied change' } }, 'ordinary'],
            ['/api/users/' + created.id + '/deletion-preview', {}, 'ordinary'],
            ['/api/users/' + created.id, { method: 'DELETE', body: { confirmationToken: preview.confirmationToken } }, 'ordinary'],
            ['/api/users/' + created.id, {}, 'destinationManager']
        ]) {
            const result = await api(url, options, actor);
            if (options.method === 'DELETE') {
                // Confirmation is signed for its preview actor; cross-actor reuse is rejected before the state lookup.
                expect(result.status).toBe(409); expect(result.body.error.code).toBe('USER_DELETE_STALE_CONFIRMATION');
            } else expect([403, 404]).toContain(result.status);
            denials.push({ actor, path: url, method: options.method || 'GET', status: result.status, code: result.body.error.code });
        }
        const ordinary = await env.createPage({ actor: 'ordinary' });
        await expect(ordinary.page.getByRole('button', { name: 'מרכז שליטה', exact: true })).toHaveCount(0); await navigate(ordinary.page, 'super_admin'); await expect(ordinary.page.getByPlaceholder('חיפוש משתמש...')).toHaveCount(0); await ordinary.context.close();
        expect(await User.countDocuments()).toBe(count); expect((await target()).displayName).toBe(editedName); save('user-permissions-proof', { denials, targetUnchanged: true, userCountUnchanged: true });
    });
    await step('USR06 control-center permanent-delete cancel performs no delete; confirmation removes user/memberships and reload cannot find it', async () => {
        let deletes = 0; page.on('request', r => { if (r.method() === 'DELETE' && new URL(r.url()).pathname === '/api/users/' + created.id) deletes++; });
        await drawer().getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true }).click();
        const confirm = page.getByRole('dialog', { name: 'מחיקת משתמש לצמיתות', exact: true }); await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'ביטול המחיקה', exact: true }).click(); expect(deletes).toBe(0); expect(await User.countDocuments({ _id: created.id })).toBe(1);
        await drawer().getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true }).click(); await expect(confirm).toBeVisible(); await shot('control-center-delete-confirmation');
        const pending = responseFor('/api/users/' + created.id, 'DELETE'); await confirm.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click(); expect((await pending).status()).toBe(200);
        expect(deletes).toBe(1); expect(await User.countDocuments({ _id: created.id })).toBe(0); expect(await Membership.countDocuments({ userId: created.id })).toBe(0); expect((await api('/api/users/' + created.id)).status).toBe(404);
        await page.reload(); await openUsers(); await search(editedName); await expect(page.getByRole('button').filter({ hasText: editedName })).toHaveCount(0);
        save('delete-proof', { id: created.id, cancelRequests: 0, deleteRequests: deletes, usersRemaining: 0, membershipsRemaining: 0, freshGetStatus: 404, reloadAbsent: true }); await shot('deleted-user-absent');
    });
    report.pass = report.tests.filter(t => t.status === 'PASS').length; report.fail = report.tests.filter(t => t.status === 'FAIL').length; report.complete = true;
    if (report.fail || report.pageErrors.length || report.apiResponses.some(r => r.status >= 500)) process.exitCode = 1;
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => { save('users-closeout-report', report); await env?.close(); });
