'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { fork } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, ingest, configure, request, configPath, configInput, id } = require('../../e2e/itzi/windows-fixture.cjs');
const { Intake, Routing } = require('../src/modules/itzi/models.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
let runtime; const children = new Set();
const startupTimeline = [];
function recordStartup(child, crash, event, phase) {
    startupTimeline.push({ at: new Date().toISOString(), pid: child.pid, crash, event, ...(phase ? { phase } : {}) });
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'process-startup-timeline.json'), JSON.stringify(startupTimeline, null, 2));
}
before(async () => { await connectTestDatabase(); await clearTestCollections(); runtime = await application(); });
after(async () => {
    for (const child of children) await stop(child);
    await new Promise(resolve => runtime.server.close(resolve));
    await dropAndDisconnectTestDatabase();
});
async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exit = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGKILL'); await exit; children.delete(child);
}
function launch(actor, crash = false) {
    const child = fork(path.resolve(__dirname, '../../e2e/itzi/crash-api-child.cjs'), [], { env: process.env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    children.add(child); let errors = ''; child.stderr.on('data', data => { errors += data; });
    const messages = []; const listeners = new Set();
    recordStartup(child, crash, 'launched');
    child.on('message', message => {
        messages.push(message);
        recordStartup(child, crash, message.event, message.phase);
        for (const listener of listeners) listener(message);
    });
    const event = (name, { timeoutMs = 90000 } = {}) => new Promise((resolve, reject) => {
        const existing = messages.find(message => message.event === name); if (existing) return resolve(existing);
        const timeout = setTimeout(() => { listeners.delete(listener); reject(Error('Timeout waiting for ' + name + ': ' + errors + ' phases=' + JSON.stringify(messages.filter(message => message.event === 'startup-phase')))); }, timeoutMs);
        const listener = message => { if (message.event === name || message.event === 'error') {
            clearTimeout(timeout); listeners.delete(listener); message.event === 'error' ? reject(Error(message.message)) : resolve(message);
        } }; listeners.add(listener);
    });
    child.send({ actor, crash }); return { child, event };
}
test('D08: killing the actual owned API after uncommitted route/pending writes leaves old coherent state; fresh process retries successfully', { timeout: 180000 }, async () => {
    const fixture = await createFixture(runtime); assert.equal((await configure(runtime, fixture)).status, 200);
    const destinationBefore = await Setting.findOne({ scopeType: 'ROOM', scopeId: fixture.rooms[1]._id, namespace: 'room-settings' }).lean();
    const ids = [];
    for (let i = 0; i < 3; i++) { const response = await ingest(runtime, fixture); assert.equal(response.status, 201); ids.push(response.body.intakeRequestId); }
    const original = await Intake.find({ _id: { $in: ids } }).lean();
    const actor = { subject: fixture.users.super.user.externalIdentity.subject, personalNumber: fixture.users.super.user.personalNumber,
        displayName: fixture.users.super.user.displayName, expiresIn: '2h' };
    const first = launch(actor, true); const ready = await first.event('ready');
    assert.equal(ready.pid, first.child.pid);
    const attempt = request({ ...runtime, baseUrl: ready.baseUrl }, configPath(fixture), { token: ready.token, method: 'PUT', body: configInput(fixture, 1, 1) }).catch(error => ({ interrupted: true, name: error.name }));
    const barrier = await first.event('uncommitted-route-and-pending-writes'); assert.equal(barrier.pid, first.child.pid);
    await stop(first.child); assert.equal((await attempt).interrupted, true);
    const stored = await Intake.find({ _id: { $in: ids } }).lean();
    assert.deepEqual(stored, original, 'No partially moved Intake is committed after process death');
    const route = await Routing.findOne({ environmentId: fixture.environment._id }).lean();
    assert.equal(String(route.roomId), id(fixture.rooms[0])); assert.equal(route.version, 1);
    const destinationSettings = await Setting.findOne({ scopeType: 'ROOM', scopeId: fixture.rooms[1]._id, namespace: 'room-settings' }).lean();
    assert.deepEqual(destinationSettings, destinationBefore, 'Mapping never creates or changes historical destination fields, even before a killed transaction');
    // The fresh API runs topology DDL during connectTestDatabase(). That DDL
    // waits for the killed process's transaction locks. With Mongo's default
    // 60s transaction lifetime and 30s cleanup interval, release can take 90s,
    // before startup itself completes. Keep the original 180s scenario bound
    // and every rollback/retry assertion; allow 30s for that remaining startup.
    // Do not administratively abort the transaction or skip topology startup.
    const restarted = launch(actor); const next = await restarted.event('ready', { timeoutMs: 120000 });
    assert.notEqual(next.pid, ready.pid);
    // MongoDB may retain a dead session until its transaction timeout. Allow the
    // real driver retry protocol to finish; never administratively abort it.
    const response = await fetch(next.baseUrl + configPath(fixture), { method: 'PUT', signal: AbortSignal.timeout(120000),
        headers: { Authorization: 'Bearer ' + next.token, 'Content-Type': 'application/json' }, body: JSON.stringify(configInput(fixture, 1, 1)) });
    const result = await response.json(); assert.equal(response.status, 200, JSON.stringify(result));
    const recovered = await Intake.find({ _id: { $in: ids } }).lean();
    assert.ok(recovered.every(row => String(row.roomId) === id(fixture.rooms[1]) && row.routingVersion === 2));
    await stop(restarted.child);
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'process-recovery-evidence.json'), JSON.stringify({
        killedOwnedApiPid: ready.pid, restartedOwnedApiPid: next.pid, point: barrier.event, pendingCount: 3,
        noPartialCommitAfterKill: true, freshProcessRetryCommittedAll: true, sharedProcessesTerminated: false
    }, null, 2));
});
