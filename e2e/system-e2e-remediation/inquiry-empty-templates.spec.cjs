// Regression: explicit [] must remain empty in the downstream template picker,
// as in the accepted settings persistence contract.
const {
    test, expect, fixture, settings, api, dbRead, ObjectId,
    enterRoom, navigate, record, shot
} = require('./qa-fixtures.cjs');

test('[SET-12-INQUIRY-EMPTY] new-inquiry template picker honors explicit empty collection, blank content and disabled entries after real persistence/reload', async ({ page }) => {
    const f = await fixture(page);
    const cases = [
        { name: 'explicit-empty', templates: [] },
        { name: 'blank-content', templates: [{ id: 'empty-content', title: '', content: '', enabled: true }] },
        { name: 'disabled-content', templates: [{ id: 'disabled-content', title: '', content: 'לא אמור להיות מוצע', enabled: false }] }
    ];
    for (const item of cases) {
        await settings(page, f.room, value => { value.general.incidentDescriptionTemplates = item.templates; });
        const fresh = await api(page, `/api/settings/rooms/${f.room.id}`);
        expect(fresh.ok).toBe(true);
        expect(fresh.data.value.general.incidentDescriptionTemplates).toEqual(item.templates);
        const persisted = await dbRead('organizationSettings', { scopeId: new ObjectId(f.room.id), namespace: 'room-settings' }, { 'value.general.incidentDescriptionTemplates': 1 });
        expect(persisted).toHaveLength(1);
        expect(persisted[0].value.general.incidentDescriptionTemplates).toEqual(item.templates);
        await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'פנייה חדשה');
        await page.getByRole('button', { name: 'הוספת תבנית', exact: true }).click();
        const picker = page.getByRole('dialog', { name: 'בחירת תבנית', exact: true });
        await expect(picker).toBeVisible();
        await expect(picker.getByText('לא הוגדרו תבניות עדיין.', { exact: true })).toBeVisible();
        // The close control is intentionally the only button when nothing is
        // selectable. Empty/disabled definitions remain saved, never replaced.
        await expect(picker.getByRole('button')).toHaveCount(1);
        await expect(picker.getByRole('button', { name: 'סגור בחירת תבנית', exact: true })).toBeVisible();
        await shot(page, `SET-12-INQUIRY-${f.room.id}-${item.name}`);
        await picker.getByRole('button', { name: 'סגור בחירת תבנית', exact: true }).click();
        record(`SET-12-INQUIRY-${f.room.id}-${item.name}`, { roomId: f.room.id, configuration: item.name, templates: item.templates, persisted, pickerEmpty: true, actualApiAndReload: true });
    }
});
