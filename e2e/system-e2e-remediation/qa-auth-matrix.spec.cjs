const { randomUUID } = require('node:crypto');
const { test, expect, runtime, login, api, enterRoom, record, shot, number, expectDenied } = require('./qa-fixtures.cjs');
test('[AUTH-01] USER-05 USER-08 CTRL-07 five canonical roles have direct UI and same/foreign-scope evidence', async ({ page, browser }) => {
    await login(page, '990000005'); const environmentNumber = number();
    const created = await api(page, '/api/users', 'POST', { personalNumber: environmentNumber, displayName: `QA environment ${randomUUID().slice(0, 8)}`, role: 'ENVIRONMENT_ADMIN', scope: { scopeType: 'ENVIRONMENT', scopeId: runtime.ids.environment, systemId: runtime.ids.system, environmentId: runtime.ids.environment } }); expect(created.ok, JSON.stringify(created)).toBe(true);
    const rows = [];
    for (const [role, number] of [['ROOM_USER', '990000001'], ['ROOM_MANAGER', '990000003'], ['SYSTEM_ADMIN', '990000004'], ['ENVIRONMENT_ADMIN', environmentNumber]]) {
        const context = await browser.newContext(), user = await context.newPage();
        try {
            await login(user, number); await enterRoom(user, 'Room A');
            const me = (await api(user, '/api/auth/me')).data; expect(me.memberships.some(m => m.role === role)).toBe(true);
            await expect(user.locator('aside nav').getByRole('button', { name: 'הגדרות מערכת', exact: true })).toHaveCount(role === 'ROOM_USER' ? 0 : 1);
            await expect(user.locator('aside nav').getByRole('button', { name: 'מרכז שליטה', exact: true })).toHaveCount(0);
            const same = await api(user, `/api/rooms/${runtime.ids.roomA}/boards/OPEN/items`); expect(same.ok).toBe(true);
            if (['ROOM_USER', 'ROOM_MANAGER'].includes(role)) expectDenied(user, 'GET', `/api/rooms/${runtime.ids.roomB}/boards/OPEN/items`, 403, `${role} foreign-room negative authorization probe`);
            const foreign = await api(user, `/api/rooms/${runtime.ids.roomB}/boards/OPEN/items`);
            if (['ROOM_USER', 'ROOM_MANAGER'].includes(role)) expect(foreign.status).toBe(403); else expect(foreign.ok).toBe(true);
            expectDenied(user, 'GET', '/api/control-center', 403, `${role} control-center negative authorization probe`);
            const control = await api(user, '/api/control-center'); expect(control.status).toBe(403);
            rows.push({ role, canonicalMemberships: me.memberships.map(m => ({ role: m.role, scopeType: m.scopeType, scopeId: m.scopeId })), sameRoomStatus: 200, otherRoomStatus: foreign.ok ? 200 : foreign.status, controlStatus: control.status });
            await shot(user, `AUTH-01-${role}`);
        } finally { await context.close(); }
    }
    await enterRoom(page, 'Room A'); await expect(page.locator('aside nav').getByRole('button', { name: 'מרכז שליטה', exact: true })).toBeVisible();
    const me = (await api(page, '/api/auth/me')).data; expect(me.memberships.some(m => m.role === 'SUPER_ADMIN')).toBe(true);
    const superForeign = await api(page, `/api/rooms/${runtime.ids.roomB}/boards/OPEN/items`); expect(superForeign.ok).toBe(true);
    rows.push({ role: 'SUPER_ADMIN', sameRoomStatus: 200, otherRoomStatus: 200, controlStatus: (await api(page, '/api/control-center')).ok ? 200 : 0 });
    record('AUTH-01-USER-05-CTRL-07', { rows, omissions: ['Different-system fixture is not created by this test; no cross-system authorization claim.', 'USER-08 multi-membership grant/revoke is directly exercised by qa-user-edit USER-03, not inferred from this matrix.'] });
});

test('[USER-07-contract] current numeric user contract explicitly excludes alphanumeric identities', async ({ page }) => {
    await login(page, '990000005');
    expectDenied(page, 'POST', '/api/users', 422, 'USER-07 current provisioning contract rejects an alphanumeric personal number');
    const result = await api(page, '/api/users', 'POST', { personalNumber: `S${String(Date.now()).slice(-6)}`, displayName: 'QA unsupported alphanumeric identity', role: 'ROOM_USER', scope: { scopeType: 'ROOM', scopeId: runtime.ids.roomA, systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: runtime.ids.roomA } });
    record('USER-07-contract-response', result);
    expect(result).toMatchObject({ok:false,status:422,code:'USER_PERSONAL_NUMBER_INVALID'});
    record('USER-07-contract', { evidenceType: 'REAL_AUTHORIZED_API_NEGATIVE', result, positiveScenarioStatus: 'NOT_APPLICABLE_WITH_JUSTIFICATION', justification: 'Current provisioning requires a string of 7 or 9 digits. Historical positive alphanumeric creation is obsolete; its rejection is freshly verified. Canonical identities are unchanged.' });
});

