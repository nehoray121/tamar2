'use strict';

// The fixture requires an ownership-checked, disposable replica before it can create any data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id, ingest, body, person, detail, approval } = require('./itzi/acceptance-browser-runtime.cjs');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');
const factory = require('../tamar-server/src/infrastructure/database/modelFactory.js');
const User = require('../tamar-server/src/modules/users/models/User.js');

async function run() {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-actor-ui-'));
    const report = {};
    const env = await startAcceptanceBrowser({ output, report });
    try {
        const { fixture: f, runtime } = env;
        const [a, b, c, d] = ['ordinary', 'manager', 'destinationManager', 'super'].map(key => f.users[key]);
        const [origin, destination] = f.rooms.map(id);
        const call = (actor, url, method = 'GET', body, version) => request(runtime, url, {
            token: actor.token, method, body, headers: version ? { 'If-Match': String(version) } : {}
        });
        const make = async subject => ok(await call(a, '/api/tickets', 'POST', {
            roomId: origin, subject, description: 'בדיקת תיעוד פעולות', priority: 'LOW', fieldValues: customerFields()
        }));
        assert.equal((await call(a, '/api/rooms/' + destination + '/boards/OPEN/items')).status, 403);
        const ticket = await make('פניית בדיקת שמות');
        const url = '/api/tickets/' + ticket.id;
        assert.equal(ticket.creator.displayName, a.user.displayName);
        const board = async (actor, room, type) => ok(await call(actor, '/api/rooms/' + room + '/boards/' + type + '/items')).items;
        const { page } = await env.createPage({ actor: 'ordinary' });
        const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        await navigate(page, 'open');
        await expect(row).toContainText('נפתחה על ידי: ' + a.user.displayName);
        const send = { destinationRoomId: destination, reason: 'המשך טיפול בחדר היעד' };
        assert.equal((await call(b, url + '/transfers', 'POST', { ...send, initiatedBy: a.id }, 1)).status, 400);
        const transfer = ok(await call(b, url + '/transfers', 'POST', send, 1)).transfer;
        assert.equal(transfer.status, 'PENDING_ACCEPTANCE');
        const acceptUrl = '/api/ticket-transfers/' + transfer.id + '/accept';
        assert.equal((await call(a, acceptUrl, 'POST', {}, 2)).status, 404);
        await navigate(page, 'external');
        await page.getByTestId('external-board-sent').click();
        await expect(row).toContainText('נשלחה על ידי: ' + b.user.displayName);
        for (const room of f.rooms) await expect(row).toContainText(room.name);
        const { page: receiver } = await env.createPage({ actor: 'destinationManager', roomId: destination });
        const incoming = receiver.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        await navigate(receiver, 'external');
        await expect(incoming).toContainText('ממתינה לקליטה');
        assert.equal((await board(c, destination, 'EXTERNAL_RECEIVED'))[0].transfer.acceptedBy, null);
        ok(await call(c, acceptUrl, 'POST', {}, 2));
        assert.equal((await call(d, acceptUrl, 'POST', {}, 2)).status, 409);
        await expect(incoming).toContainText('התקבלה על ידי: ' + c.user.displayName);
        const close = { closureSummary: 'הטיפול בבדיקה הסתיים' };
        ok(await call(d, url + '/close', 'POST', close, 3));
        assert.equal((await board(a, origin, 'CLOSED'))[0].ticket.closure.actor.displayName, d.user.displayName);
        await page.reload();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await navigate(page, 'closed');
        await expect(row).toContainText('נסגרה על ידי: ' + d.user.displayName);
        const { page: viewer } = await env.createPage({ actor: 'environmentAdmin', roomId: origin });
        await navigate(viewer, 'closed');
        await viewer.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }).getByRole('button', { name: 'צפה בפנייה' }).click();
        const modal = viewer.getByTestId('ticket-details-modal');
        for (const actor of [a,b,c,d]) await expect(modal).toContainText(actor.user.displayName);
        await modal.getByText('היסטוריית פעולות', { exact: true }).click();
        await expect(modal.locator('details[open] time')).toHaveCount(4);
        for (const actor of [a,b,c,d]) {
            const item = ok(await call(actor, url));
            assert.deepEqual([item.creator.id, item.latestTransfer.initiatedBy.id, item.latestTransfer.acceptedBy.id, item.closure.actor.id], [a.id,b.id,c.id,d.id]);
        }
        await viewer.getByTestId('ticket-details-close').click();
        const reopened = ok(await call(c, url + '/reopen', 'POST', {}, 4));
        assert.equal(reopened.reopenedBy.id, c.id);
        const second = ok(await call(c, url + '/transfers', 'POST', { ...send, destinationRoomId: origin }, 5)).transfer;
        ok(await call(b, '/api/ticket-transfers/' + second.id + '/accept', 'POST', {}, 6));
        assert.equal(ok(await call(a, url + '/close', 'POST', close, 7)).closure.actor.id, a.id);
        const history = ok(await call(a, url + '/history')).items;
        assert.deepEqual(history.map(e => e.actor.userId), [a.id,b.id,c.id,d.id,c.id,c.id,b.id,a.id]);
        assert.ok(history.every(e => Number.isFinite(Date.parse(e.createdAt))));
        assert.deepEqual(history.filter(e => e.eventType === 'TICKET_TRANSFER_ACCEPTED').map(e => e.metadata.transferId), [transfer.id,second.id]);
        console.log('PASS four independent actors, two transfers, two closes, permissions, retries, SP fixture and refreshed browser history');

        const token = await person('actor-names-submitter', { displayName: 'מגישת בקשת בדיקה' });
        for (const action of ['approve', 'reject']) {
            const receipt = ok(await ingest(runtime, f, body(f), token));
            const intake = ok(await detail(runtime, f, receipt, 'manager'));
            const reviewed = action === 'approve' ? ok(await approval(runtime, f, intake, {}, 'manager'))
                : ok(await call(b, '/api/itzi/intake-requests/' + intake.id + '/reject', 'POST',
                    { expectedVersion: intake.version, routingVersion: intake.routingVersion, reason: 'בקשת בדיקה' }));
            assert.equal(reviewed.submittedByName, 'מגישת בקשת בדיקה');
            assert.equal(reviewed.reviewer.displayName, b.user.displayName);
            assert.equal(reviewed.audit.at(-1).actorDisplayName, b.user.displayName);
            if (action === 'approve') {
                await navigate(viewer, 'open');
                const linked = viewer.getByTestId('board-item-row').filter({ hasText: reviewed.linkedInquiryNumber });
                await linked.getByRole('button', { name: 'צפה בפנייה' }).click();
                const context = viewer.getByTestId('itzi-request-context');
                await expect(context).toContainText(reviewed.submittedByName);
                await expect(context).toContainText('אושרה על ידי');
                await expect(context).toContainText(reviewed.reviewer.displayName);
                await viewer.getByTestId('ticket-details-close').click();
                // Reproduce the historic external closure format with a real verified
                // identity link but no event-time name. This is a disposable fixture.
                const ticketId = reviewed.linkedInquiryId;
                const LegacyTicket = await factory.modelForEnvironment('Ticket', f.environment._id);
                const LegacyHistory = await factory.modelForEnvironment('TicketHistory', f.environment._id);
                const Links = await factory.modelForEnvironment('ItziIntegrationTicketLink', f.environment._id);
                const link = await Links.findOne({ ticketId }).lean();
                const actor = { source: 'ITZI', linkId: link._id, integrationClientId: link.integrationClientId,
                    identityKey: (link.requesterBinding || link.identityBinding).key };
                const detailsPath = '/api/tickets/' + ticketId;
                const current = ok(await call(b, detailsPath));
                ok(await call(b, detailsPath + '/close', 'POST', close, current.version));
                await LegacyTicket.updateOne({ _id: ticketId }, { $set: { closedByExternal: actor }, $unset: { closedBy: 1 } });
                const event = { ticketId: link.ticketId, recordKind: 'TICKET_HISTORY', eventType: 'TICKET_CLOSED' };
                const changed = await LegacyHistory.collection.updateOne(event, { $set: { externalActor: actor,
                    actorRoleContext: 'EXTERNAL_REQUESTER', 'metadata.source': 'ITZI_SELF_CLOSE' }, $unset: { actorDisplayName: 1, actorUserId: 1 } });
                assert.equal(changed.modifiedCount, 1);
                assert.equal(ok(await call(b, detailsPath)).closure.actor.displayName, reviewed.submittedByName);
                assert.equal(ok(await call(b, detailsPath + '/history')).items.at(-1).actor.displayName, reviewed.submittedByName);
                await LegacyTicket.updateOne({ _id: ticketId }, { $set: { 'closedByExternal.identityKey': 'e'.repeat(64) } });
                assert.equal(ok(await call(b, detailsPath)).closure.actor.displayName, null);
            }
        }
        console.log('PASS IT-Zi submitter, approval, rejection and audit');

        const legacy = await make('פנייה ישנה לבדיקת ייחוס');
        const History = await factory.modelForEnvironment('TicketHistory', f.environment._id);
        const Ticket = await factory.modelForEnvironment('Ticket', f.environment._id);
        const { ObjectId } = require('../tamar-server/node_modules/mongoose').Types;
        const legacyId = new ObjectId(legacy.id);
        const entryFilter = { ticketId: legacyId, recordKind: 'TICKET_HISTORY' };
        await History.collection.updateOne(entryFilter, { $unset: { actorDisplayName: '' } });
        const legacyUrl = '/api/tickets/' + legacy.id;
        assert.equal(ok(await call(b, legacyUrl)).creator.displayName, a.user.displayName);
        await Ticket.collection.updateOne({ _id: legacyId }, { $unset: { createdBy: '' } });
        assert.equal(ok(await call(b, legacyUrl)).creator.id, a.id);
        await History.collection.updateOne(entryFilter, { $unset: { actorUserId: '' } });
        assert.equal(ok(await call(b, legacyUrl)).creator.displayName, null);
        await navigate(page, 'open');
        await expect(page.getByTestId('board-item-row').filter({ hasText: legacy.ticketNumber })).toContainText('פרטי המבצע לא נשמרו');
        await User.updateOne({ _id: b.id }, { $set: { displayName: 'שם חדש בבדיקה' } });
        assert.equal(ok(await call(d, url + '/history')).items[1].actor.displayName, b.user.displayName);
        await User.deleteOne({ _id: b.id });
        assert.equal((await board(d, origin, 'EXTERNAL_SENT'))[0].transfer.initiatedBy.displayName, b.user.displayName);
        console.log('PASS trustworthy legacy recovery, missing-data UI, rename and removal');
        assert.deepEqual(report.pageErrors || [], []);
    } catch (error) { console.error('Recent requests:', report.apiResponses?.slice(-10), report.pageErrors); throw error; }
    finally { await env.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
