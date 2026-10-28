const { test, expect, runtime, login, openUsers, api, withDb, scope, record, shot, ObjectId } = require('./helpers.cjs');

const { randomInt, randomUUID } = require('node:crypto');
const freshNumber = () => '00' + String(randomInt(1000000, 9999999));
const synthetic = { created: freshNumber(), requested: freshNumber() };
const name = 'Synthetic plaintext acceptance';
const profileName = `${name} updated`;
async function chooseRoom(page, roomName = 'Room A') {
    await page.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ROOM_USER');
    const rooms = page.getByRole('combobox', { name: /^חדר/ });
    await rooms.selectOption({ label: roomName });
}
async function findUser(page, number) {
    await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(number);
    await page.getByRole('button', { name: 'חפש', exact: true }).click();
    await expect(page.getByRole('button', { name: 'ניהול משתמש', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
    await expect(page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true })).toBeVisible();
}

test('real UI creates, searches, edits, signs in and permanently deletes a canonical string identity', async ({ page, browser }) => {
    await login(page); await openUsers(page);
    await page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
    await page.getByRole('textbox', { name: 'שם מלא', exact: true }).fill(name);
    const numberInput = page.getByRole('textbox', { name: /^מספר אישי/ });
    await numberInput.fill('S009900101');
    await chooseRoom(page);
    await page.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    await expect(numberInput).toHaveValue('S009900101');
    await expect(page.getByRole('textbox', { name: 'שם מלא', exact: true })).toHaveValue(name);
    await expect(page.locator('#create-personal-error')).toBeVisible();
    await shot(page, '01-invalid-format-draft-preserved');
    await numberInput.fill(synthetic.created);
    const createdResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/users');
    await page.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    const created = await createdResponse;
    expect(created.status()).toBe(201);
    const user = (await created.json()).data;
    expect(typeof user.personalNumber).toBe('string');
    expect(user.personalNumber === synthetic.created).toBe(true);
    expect(user.id).toMatch(/^[a-f0-9]{24}$/);
    await page.reload(); await openUsers(page); await findUser(page, synthetic.created);
    await expect(page.locator('bdi').filter({ hasText: synthetic.created })).toBeVisible();
    await shot(page, '02-authorized-management-after-reload');
    await page.getByRole('textbox', { name: 'שם מלא', exact: true }).fill(profileName);
    await page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill('synthetic-updated@example.invalid');
    const updatedResponse = page.waitForResponse(r => r.request().method() === 'PATCH' && new URL(r.url()).pathname === `/api/users/${user.id}`);
    await page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click();
    expect((await updatedResponse).status()).toBe(200);
    await chooseRoom(page, 'Room B');
    const membershipResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/memberships'));
    await page.getByRole('button', { name: 'הוסף שיוך משתמש', exact: true }).click();
    expect((await membershipResponse).status()).toBe(200);
    const dbState = await withDb(async db => {
        const raw = await db.collection('users').findOne({ _id: new ObjectId(user.id) });
        return { isString: typeof raw.personalNumber === 'string', exactLeadingZeros: raw.personalNumber === synthetic.created,
            noLegacyFields: !('personalNumberLookupHash' in raw) && !('personalNumberLast4' in raw),
            matchingUsers: await db.collection('users').countDocuments({ personalNumber: synthetic.created }),
            activeMemberships: await db.collection('organizationMemberships').countDocuments({ userId: raw._id, isActive: true }),
            updatedProfile: raw.displayName === profileName && raw.email === 'synthetic-updated@example.invalid' };
    });
    expect(dbState).toEqual({ isString: true, exactLeadingZeros: true, noLegacyFields: true, matchingUsers: 1, activeMemberships: 2, updatedProfile: true });
    const duplicate = await api(page, '/api/users', 'POST', { personalNumber: synthetic.created, displayName: 'Synthetic duplicate', role: 'ROOM_USER', scope: scope() });
    expect(duplicate.status).toBe(409);
    const invalid = await api(page, '/api/users', 'POST', { personalNumber: '0001234567', displayName: 'Synthetic invalid', role: 'ROOM_USER', scope: scope() });
    expect(invalid.status).toBe(422);
    expect((await api(page, '/api/auth/me')).ok).toBe(true);
    const context = await browser.newContext();
    const member = await context.newPage();
    await login(member, synthetic.created);
    const auth = await api(member, '/api/auth/me');
    expect(auth.data.user.id).toBe(user.id);
    expect(JSON.stringify(auth).includes(synthetic.created)).toBe(false);
    expect(auth.data.user.personalNumber).toBeUndefined();
    const sessionCredential = await member.evaluate(() => localStorage.getItem('tamar:local-persistent-session:v1'));
    const accessCredential = await member.evaluate(async () => (await import('/src/features/tickets/boards/api/authenticatedHttpClient.js')).getAccessToken());
    const { io } = require('../../scripts/frontend-dependencies.cjs')('socket.io-client');
    const openSocket = () => new Promise(resolve => {
        const socket = io(`http://127.0.0.1:${runtime.ports.backend}`, { transports: ['websocket'], auth: { accessToken: accessCredential }, reconnection: false, timeout: 5000, extraHeaders: { Origin: runtime.origin } });
        socket.once('connect', () => resolve({ socket }));
        socket.once('connect_error', error => resolve({ socket, error }));
    });
    const live = await openSocket(); expect(live.error).toBeUndefined();
    const received = [];
    live.socket.onAny((event, data) => received.push({ event, data }));
    const disconnected = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Socket was not revoked')), 15000);
        live.socket.once('disconnect', () => { clearTimeout(timer); resolve(); });
    });
    const denied = await api(member, `/api/users/${user.id}`);
    expect(denied.status).toBe(403);
    expect(JSON.stringify(denied).includes(synthetic.created)).toBe(false);
    await shot(member, '03-local-auth-canonical-user');
    await page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'מחיקת משתמש לצמיתות', exact: true });
    await expect(dialog).toBeVisible(); await shot(page, '04-deletion-confirmation');
    const deletedResponse = page.waitForResponse(r => r.request().method() === 'DELETE' && new URL(r.url()).pathname === `/api/users/${user.id}`);
    await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click();
    expect((await deletedResponse).status()).toBe(200);
    await disconnected;
    const reconnect = await openSocket(); expect(Boolean(reconnect.error)).toBe(true); reconnect.socket.close(); live.socket.close();
    expect(JSON.stringify(received).includes(synthetic.created)).toBe(false);
    const deletedState = await withDb(async db => ({
        accountGone: await db.collection('users').countDocuments({ _id: new ObjectId(user.id) }) === 0,
        numberGone: await db.collection('users').countDocuments({ personalNumber: synthetic.created }) === 0,
        membershipsGone: await db.collection('organizationMemberships').countDocuments({ userId: new ObjectId(user.id) }) === 0,
        tombstonesContainNoNumber: !(await db.collection('deletedUserIdentities').find({}).toArray()).some(row => JSON.stringify(row).includes(synthetic.created))
    }));
    expect(Object.values(deletedState).every(Boolean)).toBe(true);
    const revokedSession = await api(member, '/api/auth/me');
    expect(revokedSession.status).toBe(401);
    const refreshStatus = await member.evaluate(async ({ origin, credential }) => (await fetch(`${origin}/session/refresh`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionToken: credential })
    })).status, { origin: `http://127.0.0.1:${runtime.ports.auth}`, credential: sessionCredential });
    expect(refreshStatus).toBe(401);
    await member.reload();
    await expect(member.locator('input[name="local-development-personal-number"]')).toBeVisible();
    await page.reload(); await openUsers(page);
    await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(synthetic.created);
    const reloadedSearch = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/users' && new URL(r.url()).searchParams.has('search'));
    await page.getByRole('button', { name: 'חפש', exact: true }).click();
    expect((await reloadedSearch).status()).toBe(200);
    await expect(page.getByRole('button', { name: 'ניהול משתמש', exact: true })).toHaveCount(0);
    const cutoffs = await withDb(db => db.collection('deletedUserIdentities').find({}, { projection: { revokedBefore: 1 } }).toArray());
    const latestCutoff = Math.max(...cutoffs.map(row => new Date(row.revokedBefore).getTime()));
    expect(Number.isFinite(latestCutoff)).toBe(true);
    await expect.poll(() => Math.floor(Date.now() / 1000) * 1000, { timeout: 3000 }).toBeGreaterThan(latestCutoff);
    record('USER-07-relogin-issued-after-revocation', { latestCutoff, observedAt: Date.now(), criterion: 'JWT second-granularity issued-at must exceed observed revocation cutoff' });
    await login(member, synthetic.created);
    expect((await api(member, '/api/auth/me')).data?.status).toBe('ACCESS_REQUIRED');
    expect(await withDb(db => db.collection('users').countDocuments({ personalNumber: synthetic.created }))).toBe(0);
    await shot(page, '07-fresh-reload-after-deletion');
    record('browser-create-edit-auth-delete', { dbState, deletedState, duplicateStatus: duplicate.status, invalidStatus: invalid.status,
        actorRemainedAuthenticated: true, memberAuthMasked: true, unauthorizedManagementStatus: denied.status, canonicalIdUsed: true,
        deletedSessionStatus: revokedSession.status, deletedRefreshStatus: refreshStatus, socketDisconnected: true, socketReconnectDenied: true, socketPayloadsExcludeFullIdentity: true, reloadAfterDeletion: true, freshLoginDoesNotRestore: true });
    await context.close();
});

test('real UI submits and approves an initial access request without keeping full identity in history', async ({ page, browser }) => {
    const requestReason = `Synthetic plaintext access acceptance ${randomUUID()}`;
    await login(page, synthetic.requested);
    await expect(page.getByRole('button', { name: 'שליחת בקשה', exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'חדר', exact: true }).selectOption({ label: 'Room A' });
    await page.getByRole('textbox', { name: 'סיבת הבקשה (אופציונלי)', exact: true }).fill(requestReason);
    const requestResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/access-requests');
    await page.getByRole('button', { name: 'שליחת בקשה', exact: true }).click();
    const response = await requestResponse; expect(response.status()).toBe(201);
    const requested = (await response.json()).data;
    expect(JSON.stringify(requested).includes(synthetic.requested)).toBe(false);
    await page.reload();
    expect((await api(page, '/api/auth/me')).data?.status).toBe('ACCESS_REQUEST_PENDING');
    await shot(page, '05-access-request-pending');
    const context = await browser.newContext(); const admin = await context.newPage();
    await login(admin);
    await admin.getByRole('button', { name: 'ניהול בקשות גישה', exact: true }).click();
    const article = admin.locator('article').filter({ hasText: requestReason });
    await expect(article).toBeVisible();
    const approvalResponse = admin.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/access-requests/${requested.id}/approve`);
    await article.getByRole('button', { name: 'אישור', exact: true }).click();
    expect((await approvalResponse).status()).toBe(200);
    await expect.poll(async () => (await api(page, '/api/auth/me')).data?.status).toBe('AUTHORIZED');
    const dbState = await withDb(async db => {
        const account = await db.collection('users').findOne({ personalNumber: synthetic.requested });
        const history = await db.collection('accessRequests').findOne({ _id: new ObjectId(requested.id) });
        return { canonicalString: typeof account.personalNumber === 'string', exactLeadingZeros: account.personalNumber === synthetic.requested,
            singleAccount: await db.collection('users').countDocuments({ personalNumber: synthetic.requested }) === 1,
            newUserHasNoLegacyFields: !('personalNumberLookupHash' in account) && !('personalNumberLast4' in account),
            historyHasNoFullNumber: !JSON.stringify(history).includes(synthetic.requested), status: history.status,
            allUsersCanonical: await db.collection('users').countDocuments({ personalNumber: { $not: { $type: 'string' } } }) === 0,
            noNormalLegacyWrites: await db.collection('users').countDocuments({ $or: [{ personalNumberLookupHash: { $exists: true } }, { personalNumberLast4: { $exists: true } }, { personalNumberMigrationState: { $exists: true } }] }) === 0,
            indexes: (await db.collection('users').indexes()).map(i => ({ name: i.name, key: i.key, unique: Boolean(i.unique), partialFilterExpression: i.partialFilterExpression })) };
    });
    expect(dbState.canonicalString && dbState.exactLeadingZeros && dbState.singleAccount && dbState.newUserHasNoLegacyFields && dbState.historyHasNoFullNumber && dbState.allUsersCanonical && dbState.noNormalLegacyWrites).toBe(true);
    expect(dbState.status).toBe('APPROVED');
    record('browser-access-approval-db-indexes', dbState);
    await shot(admin, '06-access-request-approved');
    await context.close();
});
