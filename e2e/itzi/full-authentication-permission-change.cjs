'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startAcceptanceBrowser, expect, request, ok, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { pageErrors: [], results: [] };
const refresh = page => page.evaluate(async () => {
    const { useSessionStore } = await import('/src/store/session.store.js');
    await useSessionStore.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
    const s = useSessionStore.getState();
    return { auth: s.authStatus, access: s.authorizationStatus, user: s.currentUser?.id, room: s.selectedRoom?.id };
});
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    try {
        const { page } = await env.createPage({ actor: 'ordinary' });
        const user = env.fixture.users.ordinary, target = env.fixture.rooms[1];
        const membership = await env.runtime.services.membershipRepository.create({ userId: user.id,
            role: 'ROOM_MANAGER', scopeType: 'ROOM', scopeId: id(target), roomId: id(target),
            systemId: id(env.fixture.system), environmentId: id(env.fixture.environment), subEnvironmentId: id(env.fixture.subEnvironment),
            isActive: true, assignedBy: env.fixture.users.super.id });
        assert.equal((await refresh(page)).user, user.id);
        await page.goto(`${env.origin}/#/dashboard?roomId=${id(target)}`);
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        const url = `/api/settings/rooms/${id(target)}`;
        const call = (url, options = {}) => request(env.runtime, url, { personalNumber: user.personalNumber, ...options });
        const current = ok(await call(url));
        assert.equal((await call(url, { method: 'PUT', headers: { 'If-Match': `"${current.version}"` }, body: { value: current.value } })).status, 200);
        const otherUrl = `/api/settings/rooms/${id(env.fixture.rooms[0])}`;
        const other = ok(await call(otherUrl));
        assert.equal((await call(otherUrl, { method: 'PUT', headers: { 'If-Match': `"${other.version}"` }, body: { value: other.value } })).status, 403);
        report.results.push('Mixed room-user/room-manager grants preserve different permissions in each room');
        const Membership = require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js');
        await Membership.updateOne({ _id: membership._id }, { $set: { isActive: false, revokedAt: new Date(), revokedBy: env.fixture.users.super.id } });
        assert.ok([403, 404].includes((await call(url)).status));
        const reduced = await refresh(page);
        assert.equal(reduced.user, user.id);
        assert.notEqual(reduced.room, id(target));
        await page.screenshot({ path: path.join(output, 'room-permission-revoked.png') });
        report.results.push('Revocation rejects the next API request and removes the revoked room from the signed-in view');
        const User = require('../../tamar-server/src/modules/users/models/User.js');
        await User.updateOne({ _id: user.id }, { $set: { isActive: false } });
        const disabled = await refresh(page);
        assert.notEqual(disabled.access, 'AUTHORIZED');
        assert.equal(disabled.room, undefined);
        await page.screenshot({ path: path.join(output, 'account-disabled.png') });
        report.results.push('Disabled account loses application access and selected room');
        await User.deleteOne({ _id: user.id });
        const deleted = await refresh(page);
        assert.notEqual(deleted.access, 'AUTHORIZED');
        assert.equal(deleted.room, undefined);
        await page.screenshot({ path: path.join(output, 'account-deleted.png') });
        report.results.push('Deleted account cannot recover the old room or application access');
        assert.deepEqual(report.pageErrors, []); report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-permission-change.json'), JSON.stringify(report, null, 2)));
