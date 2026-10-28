const fs = require('node:fs');
const path = require('node:path');
const { test, expect, audit, runtime, login, api, shot, inspect, record, enterRoom, navigate } = require('./helpers.cjs');

test('[SLA-01] manager can reach approved preview and activation after selecting an SLA source', async ({ page }) => {
    await login(page); await enterRoom(page); await navigate(page, 'הגדרות מערכת');
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    await page.getByTestId('sla-field-choice').selectOption('city');
    await expect(page.getByRole('spinbutton', { name: 'משך SLA — תל אביב', exact: true })).toBeVisible();
    await page.getByRole('spinbutton', { name: 'משך SLA — תל אביב', exact: true }).fill('1');
    const card = page.locator('.tamar-sla-settings');
    await inspect(page, 'SLA-01-selected'); await shot(page, 'SLA-01-missing-actions');
    const preview = page.getByRole('button', { name: 'תצוגה מקדימה', exact: true });
    const activate = page.getByRole('button', { name: 'הפעלת מדיניות', exact: true });
    record('SLA-01', { role: 'ROOM_MANAGER', roomId: runtime.roomId, sourceField: 'city', previewControls: await preview.count(), activationControls: await activate.count(), expected: 'visible usable preview/confirmation/activation', source: 'tamar-front/src/features/sla/SlaSettingsCard.jsx:61', classification: 'product failure if actions absent, not a passing negative test' });
    await expect(preview).toBeVisible(); await expect(activate).toBeVisible();
});

test('[FORM-07] published inquiry exposes a usable manual assignment drawer with its returned ticket identifier', async ({ page }) => {
    page.on('dialog', dialog => dialog.type() === 'confirm' && dialog.message().includes('פניות פתוחות ללקוח') ? dialog.accept() : dialog.dismiss());
    await login(page); await enterRoom(page); await navigate(page, 'פנייה חדשה');
    await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill('001234');
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('בדיקת שיוך ידני');
    await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500000000');
    await page.locator('textarea').first().fill(`שיוך ידני ${audit.runId} ${Date.now()}`);
    await page.getByRole('textbox', { name: 'הכנס/י אופן טיפול', exact: true }).fill('טלפוני');
    const pending = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const response = await pending; expect(response.status()).toBe(201); const created = (await response.json()).data;
    expect((await api(page, `/api/tickets/${created.id}`)).ok).toBe(true);
    await page.getByRole('button', { name: /שיוך משתמשים/ }).click();
    const missingId = page.getByText(/יש לפרסם את הפנייה תחילה כדי לקבל מספר פנייה ולשמור שיוך משתמשים\./);
    await inspect(page, 'FORM-07-after-publication'); await shot(page, 'FORM-07-missing-ticket-id');
    record('FORM-07', { role: 'ROOM_MANAGER', ticketId: created.id, roomId: runtime.roomId, persistedStatus: created.status, missingIdMessage: await missingId.count(), expected: 'select eligible users and save assignment after successful publication', source: 'tamar-front/src/features/inquiries/hooks/useInquiryForm.js:502,530' });
    await expect(missingId).toHaveCount(0);
    await expect(page.locator('aside[aria-hidden="false"]').getByRole('checkbox').first()).toBeVisible();
});

test('[USER-07] positive alphanumeric lookup fixture can be created through the authorized numeric identity contract', async ({ page }) => {
    await login(page, '990000005');
    const options = await api(page, '/api/users/options'); expect(options.ok).toBe(true);
    const room = options.data.rooms.find(room => room.id === runtime.roomId);
    const scope = { scopeType: 'ROOM', scopeId: room.id, systemId: room.systemId, environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, roomId: room.id };
    const creation = await api(page, '/api/users', 'POST', { personalNumber: 's001234', displayName: `Alpha audit ${audit.runId}`, role: 'ROOM_USER', scope });
    record('USER-07', { evidenceType: 'REAL_AUTHORIZED_API_FIXTURE_ATTEMPT', expected: 'a supported synthetic alphanumeric identity for positive lookup', actual: creation, role: 'SUPER_ADMIN', scope, limitation: 'Do not change SSO, normalization, hashing or stored identities.' });
    if (!creation.ok && creation.code === 'IDENTITY_CLAIMS_INVALID') {
        test.info().annotations.push({ type: 'product-status', description: 'BLOCKED' }, { type: 'blocker', description: 'Existing numeric identity creation contract rejects s001234; no supported positive fixture, authentication cannot be changed.' });
    }
    expect(creation.ok).toBe(true);
});
