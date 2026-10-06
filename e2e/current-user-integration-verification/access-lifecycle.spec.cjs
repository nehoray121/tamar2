const { randomInt } = require('node:crypto');
const { test, expect, runtime, login, api, withDb, scope, record, shot, ObjectId } = require('./helpers.cjs');
const fresh = () => '00' + String(randomInt(1000000, 9999999));
async function submit(page, room, reason) {
    await page.getByRole('combobox', { name: 'חדר', exact: true }).selectOption({ label: room });
    await page.getByRole('textbox', { name: 'סיבת הבקשה (אופציונלי)', exact: true }).fill(reason);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/access-requests' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'שליחת בקשה', exact: true }).click();
    return response;
}
async function approveBody(page, id, action = 'אישור') {
    const article = page.locator('article').filter({ hasText: id.reason });
    await expect(article).toBeVisible();
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/${id.id}/${action === 'אישור' ? 'approve' : 'reject'}`));
    await article.getByRole('button', { name: action, exact: true }).click();
    expect((await response).status()).toBe(200);
}

test('current access: existing user submits through authenticated API, admin approves in UI, reload preserves scope', async ({ page, browser }) => {
    await login(page);
    const number = fresh();
    const created = await api(page, '/api/users', 'POST', { personalNumber: number, displayName: 'Current additional access applicant', role: 'ROOM_MANAGER', scope: scope() });
    expect(created.ok).toBe(true); const user = created.data;
    const ticket = await api(page, '/api/tickets', 'POST', { roomId: runtime.ids.roomB, subject: 'Current scoped access evidence', description: 'Synthetic scope check', priority: 'LOW', fieldValues: {} });
    expect(ticket.ok).toBe(true);
    const context = await browser.newContext(); const applicant = await context.newPage();
    await login(applicant, number);
    expect((await api(applicant, `/api/tickets/${ticket.data.id}`)).status).toBe(404);
    const reason = `Current additional access ${Date.now()}`;
    // Current UI exposes the request form only when no room is accessible.
    // Exercise the approved additional-access API using the real browser session.
    const response = await api(applicant, '/api/access-requests', 'POST', {
        requestType: 'ADDITIONAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: runtime.ids.roomB,
        systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: runtime.ids.roomB, reason
    });
    expect(response.ok).toBe(true); const request = response.data;
    expect(request.requestType).toBe('ADDITIONAL_ACCESS');
    const ordinaryContext = await browser.newContext(); const ordinary = await ordinaryContext.newPage();
    await login(ordinary, '990000002');
    const denied = await api(ordinary, `/api/access-requests/${request.id}/approve`, 'POST', {
        approvedRole: 'ROOM_USER', approvedScopeType: 'ROOM', approvedScopeId: runtime.ids.roomB,
        systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: runtime.ids.roomB
    });
    expect(denied.status).toBe(403);
    await page.getByRole('button', { name: 'ניהול בקשות גישה', exact: true }).click();
    await approveBody(page, { id: request.id, reason });
    await applicant.reload();
    const me = await api(applicant, '/api/auth/me'); expect(me.data.user.id).toBe(user.id);
    const persisted = await withDb(async db => ({
        accounts: await db.collection('users').countDocuments({ personalNumber: number }),
        memberships: await db.collection('organizationMemberships').find({ userId: new ObjectId(user.id), isActive: true }).toArray(),
        request: await db.collection('accessRequests').findOne({ _id: new ObjectId(request.id) })
    }));
    expect(persisted.accounts).toBe(1);
    expect(persisted.memberships.map(m => String(m.roomId)).sort()).toEqual([runtime.ids.roomA, runtime.ids.roomB].sort());
    expect(persisted.request.status).toBe('APPROVED');
    expect(JSON.stringify(persisted.request).includes(number)).toBe(false);
    expect((await api(applicant, `/api/tickets/${ticket.data.id}`)).ok).toBe(true);
    record('current-existing-access-approval', { status: 'PASS', submission: 'authenticated API in browser; current UI has no form for an already authorized account', approval: 'real admin UI', sameId: user.id, oneAccount: true, rooms: ['A', 'B'], hiddenBeforeGrant: 404, ordinaryApprovalDenied: 403, historicalSnapshotHasNoNumber: true, roomBAuthorizedAfterReload: true });
    await ordinaryContext.close(); await context.close();
});

test('current access UI: duplicate, cancellation and rejection preserve correct lifecycle without provisioning', async ({ page, browser }) => {
    const number = fresh(); await login(page, number);
    const cancelReason = `Current cancel ${Date.now()}`;
    let response = await submit(page, 'Room A', cancelReason); expect(response.status()).toBe(201);
    const cancelled = (await response.json()).data;
    response = await submit(page, 'Room A', cancelReason); expect(response.status()).toBe(409);
    await expect(page.getByRole('button', { name: 'שליחת בקשה', exact: true })).toBeEnabled();
    await expect(page.getByRole('textbox', { name: 'סיבת הבקשה (אופציונלי)', exact: true })).toHaveValue(cancelReason);
    const cancelResponse = page.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/${cancelled.id}/cancel`));
    await page.locator('article').filter({ hasText: cancelReason }).getByRole('button', { name: 'ביטול בקשה', exact: true }).click();
    expect((await cancelResponse).status()).toBe(200);
    await page.reload(); await expect(page.locator('article').filter({ hasText: cancelReason })).toContainText('בוטלה');
    const rejectReason = `Current reject ${Date.now()}`;
    response = await submit(page, 'Room B', rejectReason); expect(response.status()).toBe(201);
    const rejected = (await response.json()).data;
    const context = await browser.newContext(); const admin = await context.newPage(); await login(admin);
    await admin.getByRole('button', { name: 'ניהול בקשות גישה', exact: true }).click();
    await approveBody(admin, { id: rejected.id, reason: rejectReason }, 'דחייה');
    await page.reload(); await expect(page.locator('article').filter({ hasText: rejectReason })).toContainText('נדחתה');
    const final = await withDb(async db => ({
        accounts: await db.collection('users').countDocuments({ personalNumber: number }),
        rows: await db.collection('accessRequests').find({ _id: { $in: [new ObjectId(cancelled.id), new ObjectId(rejected.id)] } }).toArray()
    }));
    expect(final.accounts).toBe(0);
    expect(final.rows.map(r => r.status).sort()).toEqual(['CANCELLED', 'REJECTED']);
    expect(JSON.stringify(final.rows).includes(number)).toBe(false);
    expect(JSON.stringify(final.rows)).not.toMatch(/personalNumberLookupHash|personalNumberLast4|personalNumberMigrationState/);
    record('current-access-cancel-reject-duplicate', { status: 'PASS', duplicateStatus: 409, completedStates: ['CANCELLED', 'REJECTED'], noProvisioning: true, noNumberCopies: true, reloadConfirmed: true });
    await shot(page, 'current-access-cancelled-and-rejected'); await context.close();
});
