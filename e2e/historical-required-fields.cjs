const { pickTime } = require('./time-picker.cjs');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startProductionBrowser } = require('./itzi/production-browser-runtime.cjs');
const { expect, id, startAcceptanceBrowser } = require('./itzi/acceptance-browser-runtime.cjs');
const report = { tests: [], pageErrors: [] };
let env;
const field = (id, name, extra = {}) => ({ id, name, type: 'text', active: true, visible: true, showInDetails: true, showInNewInquiry: true, required: false, ...extra });
async function main() {
    const options = { configure: false, windowsOnly: true, fixtureOptions: { roomFields: 'none' }, report };
    env = process.argv.includes('--production')
        ? await startProductionBrowser(options)
        : await startAcceptanceBrowser({ ...options, loginMode: 'LOCAL' });
    const { runtime, fixture: f } = env, settings = runtime.services.settingsService, tickets = runtime.services.tickets.ticketService;
    const saveFields = async fields => { const current = await settings.get(f.users.super.id, id(f.rooms[0])); return settings.save(f.users.super.id, id(f.rooms[0]), current.version, { ...current.value, fields }); };
    await saveFields([field('original', 'שדה מקורי', { required: true }), field('choice', 'בחירה היסטורית', { type: 'select', options: ['ישן', 'חדש'] }), field('typeChanged', 'סוג שהשתנה'), field('deleted', 'שדה שיוסר')]);
    const ticket = await tickets.create(f.users.super.id, { roomId: id(f.rooms[0]), subject: 'בדיקת תאימות שדות היסטוריים', description: 'תיאור לפני שינוי', priority: 'LOW',
        fieldValues: { customerId: '00123', customerName: 'לקוח בדיקה', phone: '0012345678', original: 'נדרש מהפתיחה', choice: 'ישן', typeChanged: 'טקסט ישן', deleted: 'ערך משדה שהוסר' } });
    await saveFields([field('original', 'שדה מקורי'), field('choice', 'בחירה היסטורית', { type: 'select', options: ['חדש'] }), field('typeChanged', 'סוג שהשתנה', { type: 'time' }),
        field('newTime', 'שעה חדשה', { type: 'time', required: true }), field('newChecks', 'סימונים חדשים', { type: 'checkboxes', options: ['א', 'ב'], required: true })]);
    const { page } = await env.createPage({ actor: 'super' });
    await page.goto(env.origin + '/#/open_complaints?roomId=' + id(f.rooms[0]));
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
    await expect(row).toBeVisible(); await row.focus(); await row.press('Enter');
    const modal = page.getByTestId('ticket-details-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('[data-inquiry-field-content="deleted"]')).toContainText('ערך משדה שהוסר');
    await expect(modal.getByText('ערך היסטורי: טקסט ישן', { exact: true })).toBeVisible();
    report.tests.push('Historical values remain visible after option, type and definition removal');
    await page.screenshot({ path: path.join(env.output, 'historical-read.png'), fullPage: true });
    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
    await expect(modal.getByLabel('בחירה היסטורית', { exact: true })).toHaveValue('ישן');
    await expect(modal.getByLabel('שעה חדשה', { exact: true })).toHaveValue('');
    await modal.locator('[data-inquiry-field-content="description"] textarea').fill('תיאור חדש בלי מילוי שדות חובה חדשים');
    const saved = page.waitForResponse(r => r.url().includes('/api/tickets/' + ticket.id) && r.request().method() === 'PATCH');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click();
    assert.equal((await saved).status(), 200); await expect(modal.getByRole('button', { name: 'עריכת פנייה', exact: true })).toBeVisible();
    let actual = await tickets.get(f.users.super.id, ticket.id);
    assert.equal(actual.fieldValues.deleted, 'ערך משדה שהוסר'); assert.equal(actual.fieldValues.typeChanged, 'טקסט ישן'); assert.equal(actual.fieldValues.newTime, undefined); assert.equal(actual.fieldValues.newChecks, undefined);
    report.tests.push('Real browser saves an old ticket with newly required time and checkboxes empty, preserving omitted/history values');
    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
    await modal.getByLabel('שדה מקורי', { exact: true }).fill('');
    const invalid = page.waitForResponse(r => r.url().includes('/api/tickets/' + ticket.id) && r.request().method() === 'PATCH');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click(); assert.equal((await invalid).status(), 400);
    report.tests.push('The server still rejects clearing a field required at creation after it becomes optional');
    await modal.getByLabel('שדה מקורי', { exact: true }).fill('נדרש מהפתיחה');
    await modal.getByLabel('בחירה היסטורית', { exact: true }).selectOption('חדש');
    await pickTime(modal, 'סוג שהשתנה', '12:30');
    const replacement = page.waitForResponse(r => r.url().includes('/api/tickets/' + ticket.id) && r.request().method() === 'PATCH');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click(); assert.equal((await replacement).status(), 200);
    actual = await tickets.get(f.users.super.id, ticket.id); assert.equal(actual.fieldValues.choice, 'חדש'); assert.equal(actual.fieldValues.typeChanged, '12:30');
    report.tests.push('New selections and values use current options and types');
    await page.screenshot({ path: path.join(env.output, 'historical-edited.png'), fullPage: true });
    assert.deepEqual(report.pageErrors, []); report.build = env.receipt; report.status = 'PASS';
}
main().catch(error => { report.status = 'FAIL'; report.error = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
    fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'historical-browser-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ status: report.status, tests: report.tests })); await env?.close();
});
