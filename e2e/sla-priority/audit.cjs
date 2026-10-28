// Real HTTP + Mongo tests against the owned SLA test replica only.
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { MongoClient, ObjectId } = require('../../tamar-server/node_modules/mongodb');
const core = require('../../tamar-server/src/modules/sla/slaCore.js');
const out = process.env.TAMAR_REPAIR_OUTPUT;
const run = JSON.parse(fs.readFileSync(path.join(out, 'runtime.json')));
const owner = JSON.parse(fs.readFileSync(path.join(out, 'ownership.json')));
if (run.api !== 'http://127.0.0.1:39422' || owner.port !== 39421 || !owner.emptyApplicationDatabases) throw Error('Owned isolated runtime required');
const priorities = require('../../tamar-server/src/modules/tickets/domain/constants.js').TICKET_PRIORITY_VALUES;
const actors = ['room', 'otherRoom', 'otherEnvironment', 'otherEnvironment'];
const resume = process.argv.includes('--resume');
const repeat = process.argv.find(arg => arg.startsWith('--repeat='))?.slice('--repeat='.length);
const results = resume ? JSON.parse(fs.readFileSync(path.join(out, 'integration-results.json'))).results : [];
const requests = [], fixtures = resume ? JSON.parse(fs.readFileSync(path.join(out, 'fixtures.json'))) : {}; let client, db;
const record = (name, data) => fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify(data, null, 2));
async function http(url, { method = 'GET', body, actor = 'otherRoom', version, status = 200 } = {}) {
    const response = await fetch(run.api + '/api' + url, { method, headers: { Authorization: 'Bearer ' + run.actors[actor].token,
        'Content-Type': 'application/json', ...(version === undefined ? {} : { 'If-Match': String(version) }) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const payload = await response.json(); requests.push({ url, method, status: response.status, ...(url.includes('/sla/rooms/') ? { body, result: payload } : {}) });
    assert.equal(response.status, status, method + ' ' + url + ' ' + JSON.stringify(payload)); return payload.data;
}
const roomUrl = (index = 1) => '/sla/rooms/' + run.rooms[index].id;
const policy = (amounts = [3, 3, 3, 3], unit = 'hours') => ({ mode: 'select', fieldId: 'priority', options: priorities.map((value, i) => ({ value, duration: { value: amounts[i], unit } })) });
async function activate(candidate, index = 1) {
    const actor = actors[index], preview = await http(roomUrl(index) + '/preview', { actor, method: 'POST', body: { policy: candidate } });
    return http(roomUrl(index), { actor, method: 'PUT', body: { policy: candidate, expectedVersion: preview.expectedVersion, settingsVersion: preview.settingsVersion, previewToken: preview.previewToken } });
}
const get = id => http('/tickets/' + id);
const create = (label, priority = 'LOW', index = 1, fieldValues = {}) => http('/tickets', { actor: actors[index], method: 'POST', status: 201,
    body: { roomId: run.rooms[index].id, subject: 'SLA-PRIORITY-QA ' + label, description: 'Synthetic SLA priority test', priority,
        fieldValues: { customerId: '00012345', customerName: 'בדיקת דחיפות SLA', phone: '0500000000', ...fieldValues } } });
const edit = (t, priority, actor = 'otherRoom') => http('/tickets/' + t.id, { actor, method: 'PATCH', version: t.version, body: { priority } });
async function check(name, work) {
    if (resume && results.some(row => row.name === name && row.result === 'PASS') && !(repeat && name.includes(repeat))) return;
    const previous = results.findIndex(row => row.name === name); if (previous >= 0) results.splice(previous, 1);
    try { const evidence = await work(); results.push({ name, result: 'PASS', evidence }); console.log('PASS ' + name); }
    catch (e) { results.push({ name, result: 'FAIL', error: e.message, stack: e.stack }); console.log('FAIL ' + name + ' ' + e.message.slice(0, 600)); }
    record('integration-results', { results }); record('http-evidence', requests); record('fixtures', fixtures);
}
(async () => {
    client = await new MongoClient(owner.uri).connect();
    const registry = await client.db('tamar_management').collection('organizationRegistry').findOne({ _id: new ObjectId(run.rooms[1].environmentId) }); db = client.db(registry.databaseName);
    await check('empty room, canonical metadata, initial activation from zero, exact persistence and permissions', async () => {
        const settings = await http('/settings/rooms/' + run.rooms[1].id), meta = await http(roomUrl());
        assert.deepEqual(settings.value.fields, []); assert.equal(meta.policy.version, 0); assert.equal(meta.canManage, true);
        assert.deepEqual(meta.fields.map(f => f.id), ['priority']); assert.deepEqual(meta.fields[0].options, priorities);
        const readOnly = await http(roomUrl(), { actor: 'user' }); assert.equal(readOnly.canManage, false);
        await http(roomUrl() + '/preview', { actor: 'user', method: 'POST', body: { policy: policy() }, status: 403 });
        const pre = await http(roomUrl() + '/preview', { method: 'POST', body: { policy: policy() } });
        const body = { policy: policy(), expectedVersion: pre.expectedVersion, settingsVersion: pre.settingsVersion, previewToken: pre.previewToken };
        await http(roomUrl(), { actor: 'user', method: 'PUT', body, status: 403 });
        for (const bad of [policy().options.slice(1), policy().options.map(row => ({ ...row, value: 'גבוהה-1' })), [...policy().options, policy().options[0]]]) {
            await http(roomUrl() + '/preview', { method: 'POST', body: { policy: { ...policy(), options: bad } }, status: 400 });
        }
        const saved = await http(roomUrl(), { method: 'PUT', body }); assert.equal(saved.policy.version, 1);
        await http(roomUrl(), { method: 'PUT', body, status: 409 });
        assert.deepEqual((await http(roomUrl())).policy.options, policy().options);
        const stored = await db.collection('slaPolicies').findOne({ _id: new ObjectId(run.rooms[1].id) }); assert.deepEqual(stored.policy.options, policy().options);
        assert.deepEqual((await http('/settings/rooms/' + run.rooms[1].id)).value.fields, []);
        return { version: saved.policy.version, options: stored.policy.options, fieldsCreated: 0 };
    });
    await check('every priority, equal durations, different hours, elapsed days and weeks', async () => {
        const evidence = [];
        for (const priority of priorities) fixtures[priority] = await create(priority, priority);
        for (const [amounts, unit] of [[[3, 3, 3, 3], 'hours'], [[12, 8, 4, 1], 'hours'], [[4, 3, 2, 1], 'days'], [[4, 3, 2, 1], 'weeks']]) {
            const saved = await activate(policy(amounts, unit));
            for (const [i, priority] of priorities.entries()) {
                const t = await get(fixtures[priority].id); assert.equal(t.sla.sourceValue, priority);
                assert.equal(new Date(t.sla.dueAt) - new Date(t.createdAt), amounts[i] * core.DURATION_MS[unit]); assert.equal(t.sla.policyVersion, saved.policy.version);
                const fresh = await create('new-' + unit + '-' + priority, priority);
                assert.equal(new Date(fresh.sla.dueAt) - new Date(fresh.createdAt), amounts[i] * core.DURATION_MS[unit]);
                evidence.push({ priority, unit, duration: amounts[i], createdAt: fresh.createdAt, dueAt: fresh.sla.dueAt });
            }
        } return evidence;
    });
    await check('priority edit shortens and extends from the original creation time and invalidates stale preview', async () => {
        await activate(policy([12, 8, 4, 1])); let t = await get(fixtures.LOW.id); const opened = t.createdAt;
        const preview = await http(roomUrl() + '/preview', { method: 'POST', body: { policy: policy([12, 8, 4, 1]) } });
        t = await edit(t, 'CRITICAL'); assert.equal(t.createdAt, opened); assert.equal(t.sla.sourceValue, 'CRITICAL'); assert.equal(new Date(t.sla.dueAt) - new Date(opened), 3600000);
        await http(roomUrl(), { method: 'PUT', body: { policy: policy([12, 8, 4, 1]), expectedVersion: preview.expectedVersion, settingsVersion: preview.settingsVersion, previewToken: preview.previewToken }, status: 409 });
        t = await edit(t, 'LOW'); assert.equal(t.createdAt, opened); assert.equal(new Date(t.sla.dueAt) - new Date(opened), 12 * 3600000);
        await http('/tickets/' + t.id, { method: 'PATCH', version: t.version, body: { priority: 'UNKNOWN' }, status: 400 });
        return { createdAt: opened, finalDue: t.sla.dueAt };
    });
    await check('exact six-hour, two-hour and due-date thresholds match DTO and database filters', async () => {
        const now = new Date('2026-10-27T12:00:00.000Z'), rows = [];
        for (const delta of [21600001, 21600000, 21599999, 7200001, 7200000, 7199999, 1, 0, -1]) {
            const t = await create('boundary-' + delta); rows.push({ id: t.id, delta });
            await db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { createdAt: new Date(+now + delta - 86400000) } });
        }
        await activate(policy([1, 1, 1, 1], 'days'));
        for (const row of rows) {
            const t = await db.collection('tickets').findOne({ _id: new ObjectId(row.id) });
            row.status = row.delta < 0 ? 'breached' : row.delta <= 21600000 ? 'near' : 'within';
            assert.equal(core.toSlaDto(t, now).remainingMs, row.delta); assert.equal(core.statusOf(t, now), row.status);
            for (const state of ['within', 'near', 'breached']) assert.equal(await db.collection('tickets').countDocuments({ _id: t._id, ...core.slaMatch(state, now) }), Number(state === row.status));
            assert.equal(await db.collection('tickets').countDocuments({ _id: t._id, ...core.requiresAttentionMatch(now) }), Number(row.delta <= 7200000));
        } return rows;
    });
    await check('missing or unknown historical priority is explicitly unmeasurable', async () => {
        const rows = [];
        for (const value of [null, 'UNRECOGNIZED']) { const t = await create('invalid-' + value); rows.push({ t, value }); await db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { priority: value } }); }
        await activate(policy());
        for (const { t, value } of rows) { const actual = await get(t.id); assert.equal(actual.sla.dueAt, null); assert.equal(actual.sla.status, 'missing'); assert.equal(actual.sla.reason, value ? 'unmapped_option' : 'missing_value'); }
    });
    await check('transfers retain origin policy; destination edits and origin policy changes preserve createdAt', async () => {
        await activate(policy([7, 7, 7, 7], 'days'), 2); await activate(policy([2, 2, 2, 2], 'weeks'), 3);
        let t = await create('transfer', 'HIGH'); const opened = t.createdAt, due = t.sla.dueAt;
        for (const index of [2, 3]) {
            const move = await http('/tickets/' + t.id + '/transfers', { method: 'POST', status: 201, version: t.version, body: { destinationRoomId: run.rooms[index].id, reason: 'SLA-PRIORITY-QA transfer' } });
            t = (await http('/ticket-transfers/' + move.transfer.id + '/accept', { actor: actors[index], method: 'POST', version: move.ticket.version, body: {} })).ticket;
            assert.equal(t.createdAt, opened); assert.equal(t.sla.dueAt, due); assert.equal(t.sla.policyRoomId, run.rooms[1].id);
        }
        await activate(policy([12, 8, 4, 1])); t = await get(t.id); assert.equal(new Date(t.sla.dueAt) - new Date(opened), 4 * 3600000);
        t = await edit(t, 'CRITICAL', 'otherEnvironment'); assert.equal(new Date(t.sla.dueAt) - new Date(opened), 3600000); assert.equal(t.createdAt, opened);
        fixtures.transferred = t; return { createdAt: opened, dueAt: t.sla.dueAt, currentRoomId: t.currentRoomId, policyRoomId: t.sla.policyRoomId };
    });
    await check('closure, reopening and extending an overdue priority preserve breach history', async () => {
        let t = await create('closure-history', 'CRITICAL'); const past = new Date(Date.now() - 2 * 3600000);
        await db.collection('tickets').updateOne({ _id: new ObjectId(t.id) }, { $set: { createdAt: past } });
        await activate(policy([12, 8, 4, 1])); t = await get(t.id); assert.equal(t.sla.status, 'breached'); const breach = t.sla.breachedAt;
        t = await edit(t, 'LOW'); assert.equal(t.sla.status, 'within'); assert.equal(t.sla.breachedAt, breach);
        t = await http('/tickets/' + t.id + '/close', { method: 'POST', version: t.version, body: { closureSummary: 'SLA-PRIORITY-QA closure' } }); assert.equal(t.sla.status, 'closed_breached');
        const closedDue = t.sla.dueAt; await activate(policy([2, 2, 2, 2], 'days')); assert.equal((await get(t.id)).sla.dueAt, closedDue);
        const attention = await http('/dashboard/sla-items?roomId=' + run.rooms[1].id + '&selection=attention&limit=100'); assert.ok(!attention.items.some(row => row.ticketId === t.id));
        t = await get(t.id); t = await http('/tickets/' + t.id + '/reopen', { method: 'POST', version: t.version, body: {} });
        assert.equal(t.createdAt, past.toISOString()); assert.equal(new Date(t.sla.dueAt) - past, 2 * 86400000); assert.equal(t.sla.breachedAt, breach);
        const events = await http('/sla/tickets/' + t.id + '/events'); assert.ok(events.items.some(row => row.kind === 'TARGET_CHANGED')); return { createdAt: t.createdAt, dueAt: t.sla.dueAt, breachedAt: breach };
    });
    await check('long SLA still requires attention for urgent priorities; dashboard drilldowns and list filters agree', async () => {
        await activate(policy([2, 2, 2, 2], 'weeks'));
        const made = []; for (const priority of priorities) made.push(await create('attention-' + priority, priority));
        const dashboard = await http('/dashboard?roomId=' + run.rooms[1].id);
        const attention = await http('/dashboard/sla-items?roomId=' + run.rooms[1].id + '&selection=attention&limit=100');
        assert.equal(attention.totalItems, dashboard.attentionTotal);
        for (const t of made) { assert.equal(t.sla.status, 'within'); assert.equal(attention.items.some(row => row.ticketId === t.id), t.priority !== 'LOW'); }
        for (const state of ['within', 'near', 'breached', 'missing']) {
            const list = await http('/dashboard/sla-items?roomId=' + run.rooms[1].id + '&selection=' + state + '&limit=100'); assert.equal(list.totalItems, dashboard.sla[state === 'missing' ? 'missingOpen' : state]);
            const tickets = await http('/tickets?view=OPEN&roomId=' + run.rooms[1].id + '&slaStatus=' + state + '&limit=100');
            for (const row of [...list.items, ...tickets.items]) assert.equal(row.sla.status, state);
        } return { sla: dashboard.sla, attentionTotal: dashboard.attentionTotal, priorities: made.map(t => ({ priority: t.priority, status: t.sla.status })) };
    });
    await check('custom select and date policies still create, edit and calculate via the real API', async () => {
        const index = 3, actor = actors[index], current = await http('/settings/rooms/' + run.rooms[index].id, { actor });
        const fields = [{ id: 'qa-kind', name: 'סוג בדיקה', type: 'select', options: ['א', 'ב'], active: true, required: false }, { id: 'qa-date', name: 'תאריך בדיקה', type: 'date', active: true, required: false }];
        await http('/settings/rooms/' + run.rooms[index].id, { actor, method: 'PUT', version: current.version, body: { value: { ...current.value, fields } } });
        await activate({ mode: 'select', fieldId: 'qa-kind', options: [{ value: 'א', duration: { value: 3, unit: 'hours' } }, { value: 'ב', duration: { value: 1, unit: 'weeks' } }] }, index);
        let t = await create('custom-select', 'LOW', index, { 'qa-kind': 'ב', 'qa-date': '2026-10-24' }); assert.equal(new Date(t.sla.dueAt) - new Date(t.createdAt), 604800000);
        const opened = t.createdAt;
        t = await http('/tickets/' + t.id, { actor, method: 'PATCH', version: t.version, body: { fieldValues: { ...t.fieldValues, 'qa-kind': 'א' } } });
        assert.equal(t.createdAt, opened); assert.equal(new Date(t.sla.dueAt) - new Date(opened), 3 * 3600000);
        await activate({ mode: 'date', fieldId: 'qa-date', duration: { value: 1, unit: 'days' } }, index); t = await get(t.id);
        assert.equal(t.sla.dueAt, core.dateAtEight('2026-10-24', { value: 1, unit: 'days' }).toISOString());
        t = await http('/tickets/' + t.id, { actor, method: 'PATCH', version: t.version, body: { fieldValues: { ...t.fieldValues, 'qa-date': '2026-03-26' } } });
        assert.equal(t.createdAt, opened); assert.equal(t.sla.dueAt, '2026-03-27T05:00:00.000Z');
        const fresh = await create('date', 'LOW', index, { 'qa-date': '2026-03-26' }); assert.equal(fresh.sla.dueAt, '2026-03-27T05:00:00.000Z');
        const before = await http('/settings/rooms/' + run.rooms[1].id); assert.deepEqual(before.value.fields, []);
        return { customSelectHours: 168, dateDue: t.sla.dueAt, springDstDue: fresh.sla.dueAt, priorityRoomFields: before.value.fields };
    });
    record('fixtures', fixtures); const failed = results.filter(r => r.result === 'FAIL').length;
    console.log(JSON.stringify({ passed: results.length - failed, failed })); if (failed) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { record('http-evidence', requests); await client?.close(); });
