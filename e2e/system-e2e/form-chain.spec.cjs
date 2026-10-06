const ui=require('../full-system-acceptance/ui.cjs');
const { test, expect, fixture, fill, responseFor, created: readCreated, api, dbRead, ObjectId, enterRoom, navigate, record, shot } = require('../system-e2e-remediation/qa-fixtures.cjs');
test('[FORM-03] persisted chain conditional required and multiselect publish through ordinary UI', async ({ page }) => {
    const fields = [
        { id: 'qa-chain-a', name: 'אב ביקורת', type: 'select', options: ['A1', 'A2'], required: true },
        { id: 'qa-chain-b', name: 'בן ביקורת', type: 'select', options: ['B1'], parentId: 'qa-chain-a', dependencyMap: { A1: ['B1'], A2: [] }, required: true },
        { id: 'qa-chain-c', name: 'נכד ביקורת', type: 'select', options: ['C1'], parentId: 'qa-chain-b', dependencyMap: { B1: ['C1'] }, required: true },
        { id: 'qa-multi', name: 'בחירה מרובה ביקורת', type: 'multiselect', options: ['MULTI-ONE', 'MULTI-TWO'], required: false }
    ];
    const f = await fixture(page, { fields }); await fill(page, f);
    const parent = page.getByRole('combobox', { name: 'אב ביקורת', exact: true });
    const child = page.getByRole('combobox', { name: 'בן ביקורת', exact: true });
    const grand = page.getByRole('combobox', { name: 'נכד ביקורת', exact: true });
    const writes = [];
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/tickets' && r.method() === 'POST') writes.push(r.postDataJSON()); });
    await ui.chooseOption(parent, 'A1');
    await page.getByRole('button', { name: 'MULTI-ONE', exact: true }).click();
    await page.getByRole('button', { name: 'MULTI-TWO', exact: true }).click();
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    await expect(page.getByText('יש להשלים את כל שדות החובה לפני הפרסום', { exact: true }).first()).toBeVisible();
    expect(writes).toHaveLength(0);
    expect(await dbRead('tickets', { currentRoomId: new ObjectId(f.room.id) }, { ticketNumber: 1 })).toHaveLength(0);
    await ui.chooseOption(child, 'B1'); await ui.chooseOption(grand, 'C1'); await ui.chooseOption(parent, 'A2');
    await expect(child).toBeDisabled(); await ui.expectValue(child, '');
    await expect(grand).toBeDisabled(); await ui.expectValue(grand, '');
    const pending = responseFor(page, '/api/tickets');
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const created = await readCreated(await pending);
    expect(writes).toHaveLength(1);
    const fresh = await api(page, `/api/tickets/${created.id}`); expect(fresh.ok).toBe(true);
    expect(fresh.data.fieldValues).toMatchObject({ 'qa-chain-a': 'A2', 'qa-chain-b': '', 'qa-chain-c': '', 'qa-multi': ['MULTI-ONE', 'MULTI-TWO'] });
    const db = await dbRead('tickets', { _id: new ObjectId(created.id) }, { fieldValues: 1, status: 1, ticketNumber: 1 });
    expect(db).toHaveLength(1); expect(db[0].fieldValues).toEqual(fresh.data.fieldValues); expect(db[0].status).toBe('OPEN');
    await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'פניות פתוחות');
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(created.ticketNumber);
    await expect(page.getByTestId('board-item-row').filter({ hasText: created.ticketNumber })).toHaveCount(1);
    record(`FORM-03-${created.id}`, { created, fresh: fresh.data, db, creationRequests: writes, requiredWithOptionsBlocks: true, emptyMappingInapplicable: true, reload: true });
    await shot(page, `FORM-03-${created.id}-published`);
});
