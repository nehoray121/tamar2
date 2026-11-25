'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, id, request, ok } = require('./acceptance-browser-runtime.cjs');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { assertTestIsolation } = require('../../tamar-server/tests/helpers/testDatabase.js');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT, report = { pageErrors: [] };
async function main() {
    const owner = assertTestIsolation();
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    try {
        const { page } = await env.createPage({ actor: 'manager' });
        const number = env.fixture.users.manager.personalNumber, roomId = id(env.fixture.rooms[0]);
        const ticket = ok(await request(env.runtime, '/api/tickets', { personalNumber: number, method: 'POST', body: {
            roomId, subject: 'Synthetic database recovery', description: 'Synthetic database connection interruption', priority: 'LOW',
            fieldValues: require('../../tamar-server/tests/helpers/ticketCustomerFields.js')()
        } }));
        let browserTicketWrites = 0;
        page.on('request', req => { if (new URL(req.url()).pathname === '/api/tickets' && req.method() === 'POST') browserTicketWrites++; });
        await mongoose.disconnect();
        report.disconnected = mongoose.connection.readyState === 0;
        await page.evaluate(async () => {
            window.__dbRecovery = (await import('/src/store/session.store.js')).useSessionStore.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
        });
        await sleep(2000);
        // Reconnect only the same ownership-checked test client's original URI.
        await mongoose.connect(owner.uri, { dbName: 'tamar_management', autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
        await page.evaluate(() => window.__dbRecovery);
        report.recoveredState = await page.evaluate(async () => {
            const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
            return { user: s.currentUser?.id, room: s.selectedRoom?.id, auth: s.authStatus,
                access: s.authorizationStatus, view: s.currentView, authError: s.authError,
                refreshError: s.accessRefreshError, roomAccessPending: s.roomAccessPending, hash: location.hash };
        });
        fs.writeFileSync(path.join(output, 'database-recovered-state.json'), JSON.stringify(report.recoveredState, null, 2));
        await page.screenshot({ path: path.join(output, 'database-recovery-observed.png') });
        fs.writeFileSync(path.join(output, 'database-recovery-observed.txt'), await page.locator('body').ariaSnapshot());
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 45000 });
        const current = await page.evaluate(async () => {
            const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
            return { user: s.currentUser?.id, room: s.selectedRoom?.id, access: s.authorizationStatus };
        });
        assert.deepEqual(current, { user: env.fixture.users.manager.id, room: roomId, access: 'AUTHORIZED' });
        const saved = ok(await request(env.runtime, `/api/tickets/${ticket.id}`, { personalNumber: number }));
        assert.equal(saved.id, ticket.id); assert.equal(saved.description, 'Synthetic database connection interruption');
        assert.equal(browserTicketWrites, 0);
        await page.screenshot({ path: path.join(output, 'database-driver-recovered.png') });
        report.browserTicketWrites = browserTicketWrites;
        report.scope = 'Actual backend Mongo driver disconnect/reconnect, not a mongod service restart';
        report.passed = true;
    } finally {
        if (mongoose.connection.readyState === 0) await mongoose.connect(owner.uri, { dbName: 'tamar_management', autoIndex: false, autoCreate: false });
        await env.close();
    }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-database-recovery.json'), JSON.stringify(report, null, 2)));
