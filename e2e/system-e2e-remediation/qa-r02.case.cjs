const { expect, runtime, fixture, fill, responseFor, created, api, dbRead, ObjectId, enterRoom, navigate, record, shot } = require('./qa-fixtures.cjs');
module.exports = async function repairedForm10({ page, context }) {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: runtime.origin });
    const f = await fixture(page); await fill(page, f);
    const copy = page.getByRole('button', { name: /^העתקת מספר פנייה TAMAR/ }); await expect(copy).toBeEnabled();
    const number = (await copy.getAttribute('aria-label')).replace('העתקת מספר פנייה ', '');
    await copy.click(); await expect(page.getByText('מספר הפנייה הועתק', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(number);
    const shortcuts = page.getByRole('button', { name: 'קיצורי מקלדת', exact: true });
    await shortcuts.click(); await expect(page.locator('kbd').filter({ hasText: 'Ctrl Enter' })).toBeVisible();
    const writes = []; page.on('request', r => { if (new URL(r.url()).pathname === '/api/tickets' && r.method() === 'POST') writes.push(r.postDataJSON()); });
    // Slash is intentionally outside editable text and modal-owned focus.
    await shortcuts.focus(); await page.keyboard.press('/');
    const templates = page.getByRole('dialog', { name: 'בחירת תבנית', exact: true }); await expect(templates).toBeVisible();
    await templates.getByRole('button').filter({ hasText: 'תוכן תבנית QA' }).click();
    await expect(templates).toHaveCount(0); await expect(page.locator('main textarea').first()).toHaveValue(/תוכן תבנית QA/);
    // Register the real response before dispatch, then await persistence and downstream rendering.
    const pending = responseFor(page, '/api/tickets');
    await page.locator('main textarea').first().press('Control+Enter');
    const response = await pending; record('FORM-10-creation-'+Date.now(),{status:response.status(),request:response.request().postDataJSON(),body:await response.json()});
    const ticket = await created(response); expect(writes).toHaveLength(1);
    const fresh = await api(page, `/api/tickets/${ticket.id}`); expect(fresh.ok).toBe(true);
    expect(fresh.data.description).toContain('תוכן תבנית QA');
    const db = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { ticketNumber: 1, description: 1, fieldValues: 1 }); expect(db).toHaveLength(1);
    expect(db[0].description).toBe(fresh.data.description);
    await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'פניות פתוחות');
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
    await expect(page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toBeVisible();
    record(`FORM-10-${ticket.id}`, { number, ticketId: ticket.id, clipboardExact: true, templateSelected: true, creationRequests: writes, fresh: fresh.data, db, reload: true, synchronization: 'response listener precedes shortcut; rendered dialog and creation response awaited' });
    await shot(page, `FORM-10-${ticket.id}-published`);
};


