'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./itzi/acceptance-browser-runtime.cjs');
const { modelForEnvironment } = require('../tamar-server/src/infrastructure/database/modelFactory.js');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');

async function run() {
    const report = {};
    const env = await startAcceptanceBrowser({ output: fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-new-inquiry-')), report, configure: false, fixtureOptions: { foreign: true } });
    try {
        const { runtime, fixture: f } = env;
        const [src, dest] = f.rooms.map(id);
        const call = (url, options = {}, actor = 'super') => request(runtime, url, { token: f.users[actor].token, ...options });
        const rooms = runtime.services.organization.managementService;
        const sub = await rooms.createSubEnvironment({ systemId: f.system._id, environmentId: f.environment._id, name: 'תת סביבה נוספת', key: 'extra-sub' });
        const third = await rooms.createRoom({ systemId: f.system._id, environmentId: f.environment._id, subEnvironmentId: sub._id, name: 'חדר נוסף', key: 'extra-room' });
        for (const [room, extra] of [[src, 'originOnly'], [dest, 'destinationOnly']]) {
            const url = '/api/settings/rooms/' + room;
            const current = ok(await call(url));
            const fields = [...current.value.fields, ...['sharedFormField', extra].map(key =>
                ({ id: key, name: key, type: 'text', required: key === 'destinationOnly', visible: true, active: true, showInNewInquiry: true }))];
            fields.push({ id:'sharedChoice', name:'אפשרות לפי חדר', type:'select', options:['משותף',extra],
                required:false, active:true, visible:true, showInNewInquiry:true });
            ok(await call(url, { method: 'PUT', headers: { 'If-Match': '"' + current.version + '"' }, body: { value: { ...current.value, fields } } }));
        }
        const simple = { roomId: src, subject: 'בדיקת אורכי שדה', description: 'בדיקה', priority: 'LOW' };
        for (const value of ['0a1234567','0a12345678']) {
            const phone = '0'.repeat(value.length);
            const result = ok(await call('/api/tickets', { method: 'POST', body: { ...simple, fieldValues: customerFields({ customerId: value, phone }) } }));
            assert.equal(result.fieldValues.customerId, value); assert.equal(result.fieldValues.phone, phone);
        }
        for (const [key, value] of [['customerId','0a123456789'], ['phone','00000000000'], ['phone',123456789]]) {
            const denied = await call('/api/tickets', { method: 'POST', body: { ...simple, fieldValues: customerFields({ [key]: value }) } });
            assert.equal(denied.status, 400); assert.ok(denied.body.error.fieldErrors[key]);
        }
        assert.equal((await call('/api/tickets?view=OPEN&customerId=0a123456789')).status, 400);
        const { randomUUID } = require('node:crypto');
        const cross = { ...simple, clientRequestId: randomUUID(), destinationRoomId: id(f.graphs[1].rooms[0]),
            fieldValues: customerFields(), subject: 'שליחה בין סביבות' };
        const crossResult = ok(await call('/api/tickets', { method: 'POST', body: cross }));
        assert.equal(crossResult.latestTransfer.status, 'PENDING_ACCEPTANCE');
        assert.equal(crossResult.currentRoomId, cross.destinationRoomId);
        const invalid = { ...cross, clientRequestId: randomUUID(), subject: 'עסקה שנכשלה', destinationRoomId: id(f.graphs[2].rooms[0]) };
        assert.ok([403,404,409].includes((await call('/api/tickets', { method: 'POST', body: invalid })).status));
        const failedTickets = await modelForEnvironment('Ticket', f.environment._id);
        assert.equal(await failedTickets.countDocuments({ subject: invalid.subject }), 0);
        assert.equal((await call('/api/tickets', {method:'POST',body:{...cross,publishAndClose:true,closureSummary:'טעות'}})).status,400);
        for (const extra of [{}, { destinationOnly:'מולא', originOnly:'שדה מחדר אחר' }]) {
            const invalidFields = await call('/api/tickets', { method:'POST', body:{ ...cross, clientRequestId:randomUUID(),
                destinationRoomId:dest, fieldValues:customerFields(extra) } });
            assert.equal(invalidFields.status,400);
        }
        const concurrent = { ...simple, destinationRoomId:dest, clientRequestId:randomUUID(),
            subject:'בדיקה מקבילה מהמקור', fieldValues:customerFields({destinationOnly:'ערך תקין'}) };
        const double = await Promise.all([1,2].map(() => call('/api/tickets',{method:'POST',body:concurrent},'ordinary')));
        const [first,second] = double.map(ok);
        assert.equal(first.id,second.id); assert.equal(first.latestTransfer.id,second.latestTransfer.id);
        assert.equal(first.creator.id,f.users.ordinary.id);
        assert.equal(first.latestTransfer.status,'PENDING_ACCEPTANCE');
        console.log('PASS API 9/10/11, strings, mixed ID, leading zero and history search');
        const { page } = await env.createPage({ actor: 'super', roomId: src });
        assert.equal((await call('/api/users?search=0a123456789')).status,400);
        assert.equal((await call('/api/users?search=long.person%40example.invalid')).status,200);
        await navigate(page, 'user_management');
        const userSearch=page.getByRole('textbox',{name:'חיפוש לפי שם או מספר אישי'});
        await userSearch.fill('0a12345678'); await userSearch.press('End'); await userSearch.press('9');
        await expect(userSearch).toHaveValue('0a12345678');
        await userSearch.fill('שם משתמש ארוך לבדיקה'); await expect(userSearch).toHaveValue('שם משתמש ארוך לבדיקה');
        await navigate(page, 'new');
        const field = name => page.locator('[data-inquiry-system-field="' + name + '"] input');
        const description = page.locator('[data-learning-anchor="form-description"]');
        const selector = label => page.getByRole('combobox', { name: label, exact: true });
        const choose = async (label, name) => {
            await selector(label).click();
            await page.getByRole('option', { name, exact: true }).click();
        };
        const textInput = (label) => page.getByRole('textbox', { name: label, exact: true });
        for (const [name, value] of [['customerId','0a12345678'], ['phone','0050123456']]) {
            const box = field(name);
            await box.fill(value.slice(0,9)); await expect(box).toHaveValue(value.slice(0,9));
            await box.press('End'); await box.press(value[9]); await box.press('9'); await expect(box).toHaveValue(value);
            const prevented = await box.evaluate(input => {
                const clipboardData = new DataTransfer(); clipboardData.setData('text','12345678901');
                const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
                input.dispatchEvent(paste); return paste.defaultPrevented;
            });
            assert.equal(prevented, true); await expect(box).toHaveValue(value);
        }
        await field('customerName').fill('לקוח בדיקת קליטה');
        await description.fill('תוכן ברצף בין חדרים');
        await textInput('originOnly').fill('ערך מקור');
        await choose('אפשרות לפי חדר', 'originOnly');
        await textInput('sharedFormField').fill('ערך משותף');
        await choose('חדר', f.rooms[1].name);
        await expect(page.getByRole('button', { name: 'שלח פנייה', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'פרסם וסגור', exact: true })).toHaveCount(0);
        await expect(textInput('sharedFormField')).toHaveValue('ערך משותף');
        await expect(selector('אפשרות לפי חדר')).not.toHaveAttribute('title','originOnly');
        await choose('אפשרות לפי חדר', 'destinationOnly');
        await textInput('destinationOnly').fill('ערך יעד');
        await choose('תת-סביבה', sub.name);
        await expect(selector('חדר')).toHaveAttribute('title',third.name); await expect(description).toHaveValue('תוכן ברצף בין חדרים');
        await choose('סביבה', f.graphs[1].environment.name); await expect(field('phone')).toHaveValue('0050123456');
        // Change the site context, unmounting and reopening the form in another environment.
        await page.goto(env.origin + '/?roomId=' + id(f.graphs[1].rooms[0]));
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await navigate(page, 'new');
        await expect(description).toHaveValue('תוכן ברצף בין חדרים');
        await page.goto(env.origin + '/?roomId=' + src);
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await navigate(page, 'new');
        await expect(selector('אפשרות לפי חדר')).toHaveAttribute('title','originOnly');
        await expect(textInput('originOnly')).toHaveValue('ערך מקור'); await expect(field('customerId')).toHaveValue('0a12345678');
        await choose('חדר', f.rooms[1].name);
        await expect(textInput('destinationOnly')).toHaveValue('ערך יעד');
        await expect(textInput('originOnly')).toHaveCount(0);
        const button = page.getByRole('button', { name: 'שלח פנייה', exact: true });
        const createResponse = () => page.waitForResponse(r => r.url().endsWith('/api/tickets') && r.request().method() === 'POST');
        await page.evaluate(async () => {
            const before = document.querySelector('[data-learning-anchor="form-description"]');
            await (await import('/src/store/session.store.js')).useSessionStore.getState().initializeRuntimeContext({ preserveAuthenticatedView: true });
            if (!before?.isConnected) throw Error('Background access refresh unmounted the draft');
        });
        const metric = async () => ok(await call('/api/dashboard?roomId=' + dest)).metrics.open;
        const waiting = async () => ok(await call('/api/rooms/'+dest+'/boards/EXTERNAL_RECEIVED/items?externalState=PENDING&limit=1',{},'destinationManager')).pagination.totalItems;
        const baseline = await metric(), waitingBefore = await waiting();
        await page.route('**/api/tickets', route => route.request().method() === 'POST'
            ? route.fulfill({ status:503,contentType:'application/json',body:JSON.stringify({success:false,error:{code:'UNAVAILABLE',message:'Transient fixture'}}) }) : route.continue(), { times:1 });
        let wait = createResponse(); await button.click(); assert.equal((await wait).status(),503);
        await expect(textInput('destinationOnly')).toHaveValue('ערך יעד');
        await expect(button).toBeEnabled();
        wait = createResponse();
        // Two synchronous keyboard actions use the same guarded form command.
        await page.evaluate(() => { for (const key of ['s','Enter']) document.body.dispatchEvent(new KeyboardEvent('keydown',{ key,ctrlKey:true,bubbles:true,cancelable:true })); });
        const response = await wait, input = response.request().postDataJSON();
        const envelope = await response.json(); assert.equal(response.status(),201, JSON.stringify(envelope));
        const ticket = envelope.data, suffix = '/api/tickets/' + ticket.id;
        assert.equal(input.roomId,src); assert.equal(input.destinationRoomId,dest); assert.ok(!input.publishAndClose);
        assert.equal(input.fieldValues.sharedChoice,'destinationOnly');
        assert.equal(input.fieldValues.destinationOnly,'ערך יעד'); assert.equal(input.fieldValues.originOnly,undefined);
        assert.equal(ticket.creator.id,f.users.super.id); assert.equal(ticket.latestTransfer.status,'PENDING_ACCEPTANCE');
        assert.equal(ticket.latestTransfer.initiatedBy.id,f.users.super.id); assert.ok(!ticket.latestTransfer.acceptedBy);
        const retry = await Promise.all([1,2].map(() => call('/api/tickets',{ method:'POST',body:input })));
        retry.forEach(result => assert.equal(ok(result).id,ticket.id));
        await expect(description).toHaveValue('');
        const Ticket = await modelForEnvironment('Ticket',f.environment._id);
        const Transfer = await modelForEnvironment('TicketTransfer',f.environment._id);
        const History = await modelForEnvironment('TicketHistory',f.environment._id);
        assert.equal(await Ticket.countDocuments({ subject:ticket.subject }),1);
        const [stored] = await Transfer.find({ticketId:ticket.id}).lean();
        assert.equal(await Transfer.countDocuments({ticketId:ticket.id}),1);
        assert.equal(stored.status,'PENDING_ACCEPTANCE'); assert.equal(stored.acceptedAt,null);
        assert.equal(String(stored.sourceRoomId),src); assert.equal(String(stored.destinationRoomId),dest);
        assert.equal(await History.countDocuments({ ticketId:ticket.id }),2);
        assert.equal(await metric(),baseline); assert.equal(await waiting(),waitingBefore+1);
        const dashboard = ok(await call('/api/dashboard?roomId=' + dest));
        assert.ok(!dashboard.trend.flatMap(group => group.items).some(row => row.ticketId === ticket.id));
        const {page:receiver} = await env.createPage({actor:'destinationManager',roomId:dest});
        for (const browser of [page,receiver]) { await browser.reload(); await expect(browser.locator('.dashboard-page-v4b')).toBeVisible(); }
        await navigate(page,'external'); await page.getByTestId('external-board-sent').click();
        await expect(page.getByTestId('board-item-row').filter({hasText:ticket.ticketNumber})).toContainText(f.users.super.user.displayName);
        await navigate(receiver,'open');
        const row=receiver.getByTestId('board-item-row').filter({hasText:ticket.ticketNumber});
        const board = type => call('/api/rooms/'+dest+'/boards/'+type+'/items',{},'destinationManager').then(ok);
        assert.ok(!(await board('OPEN')).items.some(r=>r.ticket.id===ticket.id)); await expect(row).toHaveCount(0);
        await navigate(receiver,'external'); await expect(row).toContainText('ממתינה לקליטה');
        const accept = actor=>call('/api/ticket-transfers/'+id(stored)+'/accept',{method:'POST',headers:{'If-Match':String(ticket.version)},body:{}},actor);
        assert.ok([403,404].includes((await accept('ordinary')).status));
        const results=await Promise.all(['destinationManager','environmentAdmin'].map(accept));
        assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
        const winner=f.users[results[0].status===200?'destinationManager':'environmentAdmin'];
        await expect(row).toContainText(winner.user.displayName);
        await navigate(receiver,'open'); await expect(row).toHaveCount(1);
        assert.equal((await board('OPEN')).items.filter(r=>r.ticket.id===ticket.id).length,1);
        assert.equal(await metric(),baseline+1); assert.equal(await waiting(),waitingBefore);
        const record=ok(await call(suffix)); assert.equal(record.latestTransfer.acceptedBy.id,winner.id);
        assert.equal(record.creator.id,f.users.super.id);
        const history=await History.find({ticketId:ticket.id}).sort({versionAfter:1}).lean();
        assert.deepEqual(history.map(e=>e.eventType),['TICKET_CREATED','TICKET_TRANSFER_INITIATED','TICKET_TRANSFER_ACCEPTED']);
        assert.deepEqual(history.map(e=>String(e.actorUserId)),[f.users.super.id,f.users.super.id,winner.id]);
        assert.ok(history.every(e=>e.createdAt&&e.actorDisplayName));
        console.log('PASS browser draft, site/target scopes, failed send, concurrent send/accept, database, dashboard, queue and action attribution');
        // A fresh local form takes the ordinary creation path. Login changes in the same
        // browser context must isolate the active draft even when both people can see the room.
        await navigate(page,'new');
        await field('customerId').fill('00b17'); await field('phone').fill('000123');
        await field('customerName').fill('פתיחה מקומית'); await description.fill('טיוטה של המנהל');
        await page.evaluate(async number => {
            const state=(await import('/src/store/session.store.js')).useSessionStore;
            await state.getState().logoutOrganizationalSession();
            window.__TAMAR_FIXTURE_PROFILE_NUMBER__=number;
            await state.getState().restoreOrganizationalSession();
        }, f.users.ordinary.personalNumber);
        await navigate(page,'new'); await expect(description).toHaveValue('');
        await field('customerName').fill('פנייה מקומית של משתמש'); await field('customerId').fill('0085');
        await field('phone').fill('000123'); await description.fill('בדיקת פרסום מקומי');
        wait=createResponse(); await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();
        const local=await wait; assert.equal(local.status(),201); const localTicket=(await local.json()).data;
        assert.equal(localTicket.creator.id,f.users.ordinary.id); assert.equal(localTicket.currentRoomId,src);
        assert.equal(localTicket.activeTransferId,null); await expect(description).toHaveValue('');
        console.log('PASS same-browser identity isolation and local creation from the real form');
        assert.deepEqual(report.pageErrors||[],[]);
    } finally { await env.close(); }
}
run().catch(error=>{ console.error(error);process.exitCode=1; });
