'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const fixtureApi = require('../../e2e/itzi/windows-fixture.cjs');
const { application, createFixture, body, person, id } = fixtureApi;
const factory = require('../src/infrastructure/database/modelFactory.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const Room = require('../src/modules/organization/models/Room.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const { Intake, Directory, Link } = require('../src/modules/itzi/models.js');
const { fingerprint } = require('../src/modules/itzi/validation.js');
const prefix = '/api/integrations/itzi/v2';
let runtime, activeCase = '', sequence = 0;
const report = { kind: 'real HTTP + owned Mongo OU integration', tests: [], requests: [], evidence: {} };
const save = () => { if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'ou-http-report.json'), JSON.stringify(report, null, 2)); };
const ok = (response, expected = 200) => { assert.equal(response.status, expected, JSON.stringify(response.body)); return response.data || response.body; };
const error = (response, status, code) => { assert.equal(response.status, status, JSON.stringify(response.body)); assert.equal((response.body.error || response.body).code, code); };
const registry = () => factory.connectionFor('management').collection('organizationRegistry');
const evidence = (name, value) => { report.evidence[name] = value; save(); };
async function request(url, options = {}) {
  const response = await fixtureApi.request(runtime, url, options);
  report.requests.push({ test: activeCase, method: options.method || 'GET', path: url,
    headers: options.headers || {}, requestBody: options.body, status: response.status, responseBody: response.body });
  save(); return response;
}
const ouPath = environment => `/api/environments/${id(environment)}/ou`;
const readOu = (f, environment = f.environment) => request(ouPath(environment), { token: f.users.super.token });
async function changeOu(f, value, environment = f.environment, version) {
  const current = version === undefined ? ok(await readOu(f, environment)).version : version;
  return request(ouPath(environment), { token: f.users.super.token, method: 'PUT', headers: { 'If-Match': `"${current}"` }, body: { ou: value } });
}
const configure = (f, graph = f) => request(`/api/itzi/environments/${id(graph.environment)}/config`, { token: f.users.super.token, method: 'PUT', body: { roomId: id(graph.rooms[0]), subEnvironmentId: id(graph.subEnvironment), expectedVersion: 0 } });
const ingest = (f, payload, personToken) => request(prefix + '/intake-requests', { credential: f.credential, personToken, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId } });
const createEnvironment = (f, input, system = f.system) => request(`/api/systems/${id(system)}/environments`, { token: f.users.super.token, method: 'POST', body: { name: 'OU synthetic ' + (++sequence), description: 'Owned test only', ...input } });
async function totals() { return { intake: await Intake.countDocuments({}), directory: await Directory.countDocuments({}), tickets: await Ticket.countDocuments({}), links: await Link.countDocuments({}) }; }
function scenario(name, fn) {
  test(name, async () => {
    activeCase = name; const started = Date.now();
    try { await fn(); report.tests.push({ name, status: 'PASS', elapsedMs: Date.now() - started }); }
    catch (cause) { report.tests.push({ name, status: 'FAIL', error: cause.stack, elapsedMs: Date.now() - started }); throw cause; }
    finally { save(); }
  });
}
before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => {
  report.pass = report.tests.filter(item => item.status === 'PASS').length; report.fail = report.tests.length - report.pass; save();
  if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
  await dropAndDisconnectTestDatabase();
});

scenario('OU01 environment create accepts 1–10 ASCII digits with leading zeros; invalid and missing values do not persist', async () => {
  const f = await createFixture(runtime);
  for (const value of ['0', '12', '0000000012', '1234567890']) {
    const created = ok(await createEnvironment(f, { ou: value }), 201);
    assert.equal(created.ou, value); assert.equal(typeof created.ou, 'string');
    const stored = await Environment.findById(created.id).lean(); assert.equal(stored.ou, value);
  }
  const before = await registry().countDocuments({ recordKind: 'ENVIRONMENT' });
  for (const value of [undefined, null, '', 12, 0, ' 12', '12 ', '1 2', '１２', '١٢', '-12', '1.2', '12345678901', '1\n', {}, []]) {
    const response = await createEnvironment(f, value === undefined ? {} : { ou: value });
    error(response, 400, 'ENVIRONMENT_OU_INVALID'); assert.ok(response.body.error.fieldErrors?.ou);
  }
  assert.equal(await registry().countDocuments({ recordKind: 'ENVIRONMENT' }), before);
  evidence('create-validation', { accepted: ['0', '12', '0000000012', '1234567890'], rejectedCount: 16, unchangedEnvironmentCount: before });
});

scenario('OU02 environment OU update preserves identity, hierarchy, name and existing Ticket; stale, forbidden and invalid changes do not write', async () => {
  const f = await createFixture(runtime); ok(await configure(f));
  const created = ok(await request('/api/tickets', { token: f.users.manager.token, method: 'POST', body: { roomId: id(f.rooms[0]), subject: 'OU preservation', description: 'Synthetic existing Ticket before environment OU edit', priority: 'LOW', fieldValues: { customerId: '0012345', customerName: 'OU synthetic', phone: '0501234567' } } }), 201);
  const before = { environment: await Environment.findById(id(f.environment)).lean(), rooms: await Room.find({ environmentId: f.environment._id }).sort({ _id: 1 }).lean(), ticket: await Ticket.findById(created.id).lean() };
  const initial = ok(await readOu(f)); const changed = ok(await changeOu(f, '0000000042', f.environment, initial.version));
  assert.equal(changed.ou, '0000000042'); assert.equal(changed.environmentId, id(f.environment)); assert.equal(changed.version, initial.version + 1);
  error(await changeOu(f, '43', f.environment, initial.version), 409, 'VERSION_CONFLICT');
  error(await request(ouPath(f.environment), { token: f.users.manager.token, method: 'PUT', headers: { 'If-Match': `"${changed.version}"` }, body: { ou: '43' } }), 403, 'ENVIRONMENT_OU_FORBIDDEN');
  for (const value of ['', null, 42, ' 42', '00000000420']) error(await changeOu(f, value, f.environment, changed.version), 400, 'ENVIRONMENT_OU_INVALID');
  const after = { environment: await Environment.findById(id(f.environment)).lean(), rooms: await Room.find({ environmentId: f.environment._id }).sort({ _id: 1 }).lean(), ticket: await Ticket.findById(created.id).lean() };
  for (const key of ['_id', 'systemId', 'name', 'key', 'databaseName', 'isActive', 'createdAt']) assert.deepEqual(after.environment[key], before.environment[key], key);
  assert.deepEqual(after.rooms, before.rooms); assert.deepEqual(after.ticket, before.ticket); assert.equal(after.environment.ou, '0000000042');
  assert.equal(ok(await readOu(f)).version, changed.version);
  const adminChanged = ok(await request(ouPath(f.environment), { token: f.users.environmentAdmin.token, method: 'PUT', headers: { 'If-Match': `"${changed.version}"` }, body: { ou: '0000000044' } }));
  assert.equal(adminChanged.ou, '0000000044'); assert.equal(adminChanged.version, changed.version + 1);
  assert.deepEqual(await Room.find({ environmentId: f.environment._id }).sort({ _id: 1 }).lean(), before.rooms); assert.deepEqual(await Ticket.findById(created.id).lean(), before.ticket);
  evidence('edit-preservation', { before, afterSuperEdit: after, initial, changed, subsequentEnvironmentAdminEdit: adminChanged });
});

scenario('OU03 global unique index rejects cross-system concurrent duplicates and permits multiple missing legacy OU values', async () => {
  const f = await createFixture(runtime, { foreign: true }), foreign = f.graphs[2];
  await runtime.services.membershipRepository.create({ userId: f.users.super.id, role: 'SUPER_ADMIN', scopeType: 'SYSTEM', scopeId: foreign.system._id, systemId: foreign.system._id, isActive: true, assignedBy: f.users.super.id });
  const environmentCount = await registry().countDocuments({ recordKind: 'ENVIRONMENT' });
  const results = await Promise.all([createEnvironment(f, { name: 'OU race one', ou: '0000099999' }), createEnvironment(f, { name: 'OU race two', ou: '0000099999' }, foreign.system)]);
  assert.deepEqual(results.map(item => item.status).sort(), [201, 409]); error(results.find(item => item.status === 409), 409, 'ENVIRONMENT_OU_CONFLICT');
  assert.equal(await registry().countDocuments({ recordKind: 'ENVIRONMENT', ou: '0000099999' }), 1);
  assert.equal(await registry().countDocuments({ recordKind: 'ENVIRONMENT' }), environmentCount + 1, 'losing race creates no orphan environment');
  const winner = results.find(item => item.status === 201).data;
  error(await changeOu(f, '0000099999'), 409, 'ENVIRONMENT_OU_CONFLICT');
  // Synthetic legacy fixture only: remove OU from two already-provisioned owned
  // test environments. The application API never accepts removal of OU.
  await registry().updateMany({ _id: { $in: [f.environment._id, f.graphs[1].environment._id] }, recordKind: 'ENVIRONMENT' }, { $unset: { ou: '' } });
  assert.equal(await registry().countDocuments({ _id: { $in: [f.environment._id, f.graphs[1].environment._id] }, ou: { $exists: false } }), 2);
  const indexes = await registry().indexes();
  const index = indexes.find(item => item.unique && item.key.ou === 1 && Object.keys(item.key).length === 1);
  assert.ok(index, 'real global unique OU index'); assert.ok(index.partialFilterExpression, 'legacy-safe partial index');
  for (const value of [22, '', '123\n', '１２', '12345678901']) await assert.rejects(registry().updateOne({ _id: f.environment._id }, { $set: { ou: value } }), cause => cause.code === 121, 'native Mongo OU validator rejects invalid storage');
  assert.equal(ok(await readOu(f)).ou, null); ok(await changeOu(f, '0000099998'));
  evidence('global-unique-race-and-legacy', { results: results.map(item => ({ status: item.status, body: item.body })), winner, index, legacyFixture: 'native unset only in two owned synthetic environments', legacyMissingCount: 2 });
});

scenario('OU04 two OU values route to the explicit corresponding rooms independently of environmentName', async () => {
  const f = await createFixture(runtime), second = f.graphs[1];
  ok(await configure(f)); ok(await configure(f, second));
  const firstOu = ok(await readOu(f)).ou, secondOu = ok(await readOu(f, second.environment)).ou;
  assert.notEqual(firstOu, secondOu);
  const firstBody = body(f, { ou: firstOu, environmentName: second.environment.name }), secondBody = body(f, { ou: secondOu, environmentName: f.environment.name });
  delete secondBody.environmentName; // Descriptive legacy name is optional; OU alone selects the destination.
  const first = ok(await ingest(f, firstBody), 201), other = ok(await ingest(f, secondBody), 201);
  const rows = await Promise.all([Intake.findById(first.intakeRequestId).lean(), Intake.findById(other.intakeRequestId).lean()]);
  assert.deepEqual(rows.map(row => String(row.environmentId)), [id(f.environment), id(second.environment)]);
  assert.deepEqual(rows.map(row => String(row.roomId)), [id(f.rooms[0]), id(second.rooms[0])]);
  assert.deepEqual(rows.map(row => row.rawPayload.ou), [firstOu, secondOu]); assert.ok(rows.every(row => row.routeStatus === 'RESOLVED' && row.status === 'PENDING'));
  evidence('two-ou-routing', { firstBody, secondBody, rows });
});

scenario('OU05 missing, invalid, unknown and unauthorized intake OU return exact errors without writes; no target remains pending unresolved', async () => {
  const f = await createFixture(runtime, { foreign: true }), before = await totals();
  const missing = body(f); delete missing.ou; error(await ingest(f, missing), 422, 'ITZI_OU_REQUIRED');
  for (const value of [null, '', 42, ' 42', '42 ', '４２', '٤٢', '-4', '4.2', '12345678901', '42\n', '42\r', {}, []]) error(await ingest(f, body(f, { ou: value })), 422, 'INVALID_ITZI_OU');
  error(await ingest(f, body(f, { ou: '9999999999' })), 404, 'ITZI_OU_NOT_FOUND');
  const foreign = await Environment.findById(id(f.graphs[2].environment)).lean();
  error(await ingest(f, body(f, { ou: foreign.ou })), 403, 'ITZI_ENVIRONMENT_FORBIDDEN');
  assert.deepEqual(await totals(), before);
  const second = f.graphs[1], value = ok(await readOu(f, second.environment)).ou;
  const pending = ok(await ingest(f, body(f, { ou: value })), 201), stored = await Intake.findById(pending.intakeRequestId).lean();
  assert.equal(pending.status, 'PENDING'); assert.equal(pending.routeStatus, 'NEEDS_CONFIGURATION'); assert.equal(pending.linkedInquiryId, null);
  assert.equal(String(stored.environmentId), id(second.environment)); assert.equal(stored.roomId, null);
  assert.deepEqual(await totals(), { ...before, intake: before.intake + 1, directory: before.directory + 1 });
  evidence('errors-and-unconfigured', { before, after: await totals(), pending, stored });
});

scenario('OU06 OU change and reassignment preserve frozen replay ownership while only new requests follow the current OU owner', async () => {
  const f = await createFixture(runtime), second = f.graphs[1]; ok(await configure(f)); ok(await configure(f, second));
  const originalOu = ok(await readOu(f)).ou, payload = body(f, { ou: originalOu });
  const receipt = ok(await ingest(f, payload), 201), original = await Intake.findById(receipt.intakeRequestId).lean();
  ok(await changeOu(f, '0000088888'));
  assert.deepEqual(ok(await ingest(f, payload)), receipt);
  error(await ingest(f, { ...payload, externalRequestId: crypto.randomUUID() }), 404, 'ITZI_OU_NOT_FOUND');
  ok(await changeOu(f, originalOu, second.environment));
  assert.deepEqual(ok(await ingest(f, payload)), receipt);
  const next = ok(await ingest(f, { ...payload, externalRequestId: crypto.randomUUID() }), 201), nextRow = await Intake.findById(next.intakeRequestId).lean();
  assert.equal(String(nextRow.environmentId), id(second.environment)); assert.equal(String(nextRow.roomId), id(second.rooms[0]));
  assert.deepEqual(await Intake.findById(receipt.intakeRequestId).lean(), original);
  evidence('ou-change-replay', { originalOu, payload, receipt, original, next, nextRow, originalUnchanged: true });
});

scenario('OU07 precisely seeded historical body without OU replays unchanged after OU edit; a new body without OU is rejected', async () => {
  const f = await createFixture(runtime); ok(await configure(f));
  const payload = body(f), receipt = ok(await ingest(f, payload), 201), legacy = { ...payload }; delete legacy.ou;
  const hash = fingerprint(legacy), databaseName = (await Environment.findById(id(f.environment)).lean()).databaseName;
  // This deliberate historical fixture touches only this owned synthetic record,
  // with both idempotency fingerprints changed together. It is not an API path.
  const intakeCollection = factory.connectionFor('management').useDb(databaseName, { useCache: true }).collection('intakeRequests');
  const stored = await Intake.findById(receipt.intakeRequestId).lean();
  const changed = await intakeCollection.updateOne({ _id: stored._id }, { $set: { rawPayload: legacy, payloadFingerprint: hash } });
  assert.equal(changed.matchedCount, 1);
  await factory.connectionFor('management').collection('intakeDirectory').updateOne({ intakeRequestId: stored._id }, { $set: { payloadFingerprint: hash } });
  const before = await totals(), frozen = await Intake.findById(receipt.intakeRequestId).lean();
  ok(await changeOu(f, '0000077777')); assert.deepEqual(ok(await ingest(f, legacy)), receipt);
  assert.deepEqual(await totals(), before); assert.deepEqual(await Intake.findById(receipt.intakeRequestId).lean(), frozen);
  error(await ingest(f, { ...legacy, externalRequestId: crypto.randomUUID() }), 422, 'ITZI_OU_REQUIRED');
  evidence('legacy-no-ou-replay', { fixtureMethod: 'native owned Intake rawPayload/fingerprint + Directory fingerprint replacement', legacy, hash, receipt, before, after: await totals(), stored: frozen });
});

scenario('OU08 approved OU-routed request remains LOW and preserves managed field IDs, immutable source and verified-person public retrieval', async () => {
  const f = await createFixture(runtime); ok(await configure(f)); const signedPerson = await person('ou-verified-owner');
  const payload = body(f), receipt = ok(await ingest(f, payload, signedPerson), 201);
  const review = ok(await request(`/api/itzi/intake-requests/${receipt.intakeRequestId}`, { token: f.users.manager.token }));
  const raw = await Intake.findById(receipt.intakeRequestId).lean(), hostnameId = raw.managedBindings['itzi.device.hostname'];
  assert.equal(typeof hostnameId, 'string');
  const approved = ok(await request(`/api/itzi/intake-requests/${review.id}/approve`, { token: f.users.manager.token, method: 'POST', body: { expectedVersion: review.version, routingVersion: review.routingVersion,
    reviewDraft: { ...review.reviewDraft, fieldValues: { ...review.reviewDraft.fieldValues, [hostnameId]: 'OU-REVIEWED-PC' } } } }));
  const ticket = await Ticket.findById(approved.linkedInquiryId).lean(), final = await Intake.findById(review.id).lean();
  assert.equal(ticket.priority, 'LOW'); assert.equal(ticket.fieldValues[hostnameId], 'OU-REVIEWED-PC'); assert.equal(String(ticket.createdBy), f.users.manager.id);
  assert.deepEqual(final.rawPayload, payload); assert.deepEqual(final.rawPayload.diagnostics, payload.diagnostics); assert.equal(final.rawPayload.ou, payload.ou);
  assert.deepEqual(final.managedBindings, raw.managedBindings);
  const publicView = ok(await request(prefix + '/me/inquiries/' + approved.linkedInquiryId, { credential: f.credential, personToken: signedPerson }));
  assert.equal(publicView.priority, 'LOW'); assert.equal(publicView.id, approved.linkedInquiryId); assert.equal(publicView.subject, payload.subject);
  assert.deepEqual(Object.keys(publicView).sort(), ['id', 'ticketNumber', 'subject', 'description', 'status', 'priority', 'createdAt', 'updatedAt', 'source', 'version', 'closedAt', 'canClose'].sort());
  evidence('ou-approval-regression', { payload, approved, ticket, publicView, bindings: final.managedBindings });
});

scenario('OU09 concurrent identical environment name and OU creates one record and returns one explicit duplicate conflict', async () => {
  const f = await createFixture(runtime), input = { name: 'Identical OU create race', ou: '0000066666' };
  const before = await registry().countDocuments({ recordKind: 'ENVIRONMENT' });
  const responses = await Promise.all([createEnvironment(f, input), createEnvironment(f, input)]);
  const stored = await registry().find({ recordKind: 'ENVIRONMENT', ou: input.ou }).toArray();
  evidence('identical-create-race', { input, responses: responses.map(item => ({ status: item.status, body: item.body })), stored });
  assert.deepEqual(responses.map(item => item.status).sort(), [201, 409]);
  error(responses.find(item => item.status === 409), 409, 'ENVIRONMENT_OU_CONFLICT');
  assert.equal(stored.length, 1); assert.equal(await registry().countDocuments({ recordKind: 'ENVIRONMENT' }), before + 1);
});

scenario('OU10 concurrent OU updates have one winner and one conflict; losing environment retains its previous OU and version', async () => {
  const f = await createFixture(runtime), environments = [f.environment, f.graphs[1].environment];
  const versions = await Promise.all(environments.map(async environment => ok(await readOu(f, environment)).version));
  const before = await Promise.all(environments.map(environment => registry().findOne({ _id: environment._id })));
  const sharedOu = '0000033333';
  const responses = await Promise.all(environments.map((environment, index) => changeOu(f, sharedOu, environment, versions[index])));
  const after = await Promise.all(environments.map(environment => registry().findOne({ _id: environment._id })));
  evidence('concurrent-ou-update', { sharedOu, versions, before, after, responses: responses.map(item => ({ status: item.status, body: item.body })) });
  assert.deepEqual(responses.map(item => item.status).sort(), [200, 409]);
  const losing = responses.findIndex(item => item.status === 409), winning = 1 - losing;
  error(responses[losing], 409, 'ENVIRONMENT_OU_CONFLICT'); assert.deepEqual(after[losing], before[losing]);
  assert.equal(after[winning].ou, sharedOu); assert.equal(after[winning].ouVersion, versions[winning] + 1);
  assert.equal(await registry().countDocuments({ recordKind: 'ENVIRONMENT', ou: sharedOu }), 1);
});
