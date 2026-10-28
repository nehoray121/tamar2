'use strict';

// Called only by the isolated HTTP audit runner. No database teardown or
// runtime ownership here; every exercised operation uses its traffic recorder.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { Client, Directory, Intake, Link } = require('../../tamar-server/src/modules/itzi/models.js');
const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const auth = require('../../tamar-server/tests/helpers/authFixture.js');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');

module.exports = async function auditIdentity(ctx) {
    const { runtime, fixture } = ctx;
    const f = await fixture.createFixture(runtime, { foreign: true });
    const prefix = `identity-${ctx.runId}`.slice(0, 115);
    const id = fixture.id;
    const external = '/api/integrations/itzi/v2';
    const me = `${external}/me`;
    const superToken = f.users.super.token;
    const aSubject = `${prefix}-person-a`, bSubject = `${prefix}-person-b`;
    const personA = await fixture.person(aSubject), personB = await fixture.person(bSubject);
    const identityKey = subject => createHash('sha256').update(JSON.stringify([fixture.identityIssuer, subject])).digest('hex');
    const rolesDenied = ['ordinary', 'manager', 'destinationManager', 'environmentAdmin', 'subAdmin'];
    const req = (pathname, options = {}) => ctx.request(runtime, pathname, options);
    const expect = (response, status = 200, code) => {
        assert.equal(response.status, status, `HTTP ${response.status}; error ${response.body?.error?.code || 'none'}`);
        if (code) assert.equal(response.body?.error?.code, code);
        return response;
    };
    const denied = (response, status, code) => {
        expect(response, status, code);
        for (const key of ['items', 'data', 'counts', 'pagination', 'credential']) assert.equal(response.body?.[key], undefined, `Denied response must omit ${key}`);
    };
    const publicKeys = ['id', 'ticketNumber', 'subject', 'description', 'status', 'priority', 'createdAt', 'updatedAt', 'source', 'version', 'closedAt', 'canClose'].sort();
    const intakeKeys = ['intakeRequestId', 'externalRequestId', 'status', 'routeStatus', 'receivedAt', 'linkedInquiryId', 'linkedInquiryNumber', 'subject', 'description', 'effectivePriority'].sort();
    const checkPublic = (row, isIntake = false) => {
        assert.deepEqual(Object.keys(row).sort(), isIntake ? intakeKeys : publicKeys);
        assert.equal(JSON.stringify(row).includes(`${prefix}-SECRET`), false, 'No raw source, internal notes or identity metadata in public DTO');
    };
    const safeClientState = async clientId => {
        const row = await Client.findById(clientId).select('name active scopes environmentIds version revokedIdentityKeys').lean();
        return JSON.parse(JSON.stringify(row));
    };
    const counts = async clientId => ({ directory: await Directory.countDocuments({ integrationClientId: clientId }), intake: await Intake.countDocuments({ integrationClientId: clientId }), links: await Link.countDocuments({ integrationClientId: clientId }) });
    let client, intakeOnly, otherClient, credential;
    const approvedA = [], allAIntakes = [];
    let approvedB, unbound, pending, rejected, manual, binding;
    const readMe = (suffix = '/inquiries', token = personA, cred = credential) => req(me + suffix, { credential: cred, personToken: token });
    const bindingPath = (ticketId, clientId = client.id) => `/api/itzi/clients/${clientId}/manual-inquiries/${ticketId}/binding`;
    const bindingInput = (ticket = manual, overrides = {}) => ({ expectedVersion: 0, expectedTicketVersion: ticket.version,
        publicSubject: `${prefix}-reviewed-public-manual`, publicDescription: `${prefix}-explicit-public-description`, ...overrides });
    const ingest = async (label, personToken, graph = f, clientCredential = credential) => {
        const payload = fixture.body({ ...f, ...graph }, { subject: `${prefix}-${label}`,
            description: `${prefix}-public-source-description-${label}`,
            requester: { claimedPersonalNumber: '00999999', displayName: `${prefix}-same-claimed-person`, phone: '0501234567' },
            device: { hostname: `${prefix}-SECRET-device`, os: 'Synthetic OS', appVersion: 'test' },
            diagnostics: [{ code: 'SYNTHETIC', result: 'warning', summary: `${prefix}-SECRET-diagnostic` }] });
        const response = expect(await req(`${external}/intake-requests`, { credential: clientCredential, personToken, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId } }), 201);
        return { receipt: response.body, payload };
    };
    const review = async (record, action = 'approve') => {
        const path = `/api/itzi/intake-requests/${record.receipt.intakeRequestId}`;
        const detail = expect(await req(path, { token: superToken })).data;
        const result = expect(await req(path + '/' + action, { token: superToken, method: 'POST', body: {
            expectedVersion: detail.version, routingVersion: detail.routingVersion,
            ...(action === 'reject' ? { reason: `${prefix}-SECRET-rejection` } : {})
        } })).data;
        return { ...record, intake: result, ticketId: result.linkedInquiryId };
    };

    await ctx.step('identity-01-http-register-clients-and-explicit-routes', async () => {
        for (const graph of f.graphs.slice(0, 2)) expect(await req(fixture.configPath({ ...f, ...graph }), {
            token: superToken, method: 'PUT', body: fixture.configInput({ ...f, ...graph })
        }));
        const register = async (name, environmentIds, scopes) => expect(await req('/api/itzi/clients', { token: superToken, method: 'POST', body: { name: `${prefix}-${name}`, environmentIds, scopes } }), 201).data;
        const registered = await register('full-client', f.graphs.slice(0, 2).map(g => id(g.environment)), ['intake:write', 'intake:read', 'inquiries:self']);
        client = registered.client; credential = registered.credential;
        assert.match(credential, /^itzi_[A-Za-z0-9_-]{43}$/);
        intakeOnly = await register('intake-only', [id(f.environment)], ['intake:write', 'intake:read']);
        otherClient = await register('other-client', [id(f.environment)], ['intake:write', 'intake:read', 'inquiries:self']);
        const stored = await Client.findById(client.id).select('+credentialHash').lean();
        ctx.check('identity-client-stored-credential-is-only-hash', stored.credentialHash === createHash('sha256').update(credential).digest('hex') && stored.credentialHash !== credential, true);
        const listed = expect(await req(`/api/itzi/environments/${id(f.environment)}/clients`, { token: superToken })).data.items;
        assert(listed.some(row => row.id === client.id));
        for (const row of listed) {
            assert.deepEqual(Object.keys(row).sort(), ['id', 'name', 'active', 'scopes', 'environmentIds', 'version', 'updatedAt'].sort());
            assert.equal(row.credential, undefined); assert.equal(row.credentialHash, undefined);
        }
        ctx.evidence('identity-fixture-scope', { clientId: client.id, intakeOnlyClientId: intakeOnly.client.id, otherClientId: otherClient.client.id,
            environmentIds: f.graphs.map(g => id(g.environment)), signedSubjectsDistinct: aSubject !== bSubject,
            publicSorting: 'Fixed descending receivedAt/createdAt and ID; user sort parameters are not supported by the public OpenAPI.' });
    });

    await ctx.step('identity-02-client-administration-permission-and-validation-matrix', async () => {
        const before = await safeClientState(client.id), clientCount = await Client.countDocuments({ name: { $regex: '^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } });
        const input = { name: `${prefix}-forbidden-registration`, environmentIds: [id(f.environment)], scopes: ['inquiries:self'] };
        for (const actor of rolesDenied) {
            const token = f.users[actor].token;
            denied(await req('/api/itzi/clients', { token, method: 'POST', body: input }), 403);
            denied(await req(`/api/itzi/environments/${id(f.environment)}/clients`, { token }), 403);
            for (const action of ['rotate', 'revoke', 'revoke-identity']) denied(await req(`/api/itzi/clients/${client.id}/${action}`, { token, method: 'POST', body: {
                expectedVersion: client.version, ...(action === 'revoke-identity' ? { identityKey: identityKey(aSubject) } : {})
            } }), 403);
        }
        denied(await req('/api/itzi/clients', { method: 'POST', body: input }), 401);
        denied(await req(`/api/itzi/environments/${id(f.graphs[2].environment)}/clients`, { token: superToken }), 403);
        denied(await req('/api/itzi/clients', { token: superToken, method: 'POST', body: { ...input, environmentIds: [id(f.graphs[2].environment)] } }), 403);
        for (const override of [{ environmentIds: [] }, { environmentIds: [id(f.environment), id(f.environment)] }, { scopes: [] }, { scopes: ['admin'] }, { scopes: ['intake:read', 'intake:read'] }, { unknown: true }]) {
            denied(await req('/api/itzi/clients', { token: superToken, method: 'POST', body: { ...input, ...override } }), 400);
        }
        denied(await req(`/api/itzi/clients/${client.id}/rotate`, { token: superToken, method: 'POST', body: {} }), 400, 'ITZI_VERSION_REQUIRED');
        denied(await req(`/api/itzi/clients/${client.id}/revoke-identity`, { token: superToken, method: 'POST', body: { expectedVersion: client.version, identityKey: 'forged-user-name' } }), 400, 'INVALID_ITZI_IDENTITY_KEY');
        ctx.check('identity-denied-client-administration-preserves-client', await safeClientState(client.id), before);
        ctx.check('identity-denied-registration-creates-no-client', await Client.countDocuments({ name: { $regex: '^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } }), clientCount);
    });

    await ctx.step('identity-03-http-create-bound-unbound-and-terminal-records', async () => {
        for (let index = 0; index < 5; index++) {
            const record = await review(await ingest(`approved-A-${index}`, personA, f.graphs[index % 2]));
            approvedA.push(record); allAIntakes.push(record);
        }
        approvedB = await review(await ingest('approved-B-private', personB));
        unbound = await review(await ingest('unbound-same-claimed-person', undefined));
        pending = await ingest('pending-A', personA); allAIntakes.push(pending);
        rejected = await review(await ingest('rejected-A', personA), 'reject'); allAIntakes.push(rejected);
        const rows = await Intake.find({ integrationClientId: client.id }).select('_id identityBinding.key rawPayload.requester linkedInquiryId status').lean();
        ctx.check('identity-two-signed-keys-independent-of-same-claims', rows.filter(row => row.identityBinding?.key === identityKey(aSubject)).length, 7);
        ctx.check('identity-other-signed-person-count', rows.filter(row => row.identityBinding?.key === identityKey(bSubject)).length, 1);
        ctx.check('identity-unbound-claimed-person-remains-unbound', rows.filter(row => !row.identityBinding).length, 1);
        ctx.check('identity-all-intakes-have-same-untrusted-claims', new Set(rows.map(row => JSON.stringify(row.rawPayload.requester))).size, 1);
        ctx.check('identity-approval-created-seven-real-links', await Link.countDocuments({ integrationClientId: client.id }), 7);
    });

    await ctx.step('identity-04-person-isolation-url-denial-and-public-dto-whitelist', async () => {
        const listA = expect(await readMe()), listB = expect(await readMe('/inquiries', personB));
        assert.equal(listA.headers.get('cache-control'), 'no-store');
        assert.equal(listA.body.pagination.totalItems, 5); assert.equal(listB.body.pagination.totalItems, 1);
        assert.deepEqual(listA.body.items.map(row => row.id).sort(), approvedA.map(row => row.ticketId).sort());
        assert.deepEqual(listB.body.items.map(row => row.id), [approvedB.ticketId]);
        [...listA.body.items, ...listB.body.items].forEach(row => checkPublic(row));
        const ownDetail = expect(await readMe('/inquiries/' + approvedA[0].ticketId)); checkPublic(ownDetail.body);
        assert.equal(ownDetail.body.id, approvedA[0].ticketId);
        denied(await readMe('/inquiries/' + approvedB.ticketId), 404, 'ITZI_INQUIRY_NOT_FOUND');
        denied(await readMe('/inquiries/' + approvedA[0].ticketId, personB), 404, 'ITZI_INQUIRY_NOT_FOUND');
        denied(await readMe('/inquiries/' + unbound.ticketId), 404, 'ITZI_INQUIRY_NOT_FOUND');
        denied(await readMe('/inquiries/' + approvedA[0].ticketId, personA, otherClient.credential), 404, 'ITZI_INQUIRY_NOT_FOUND');
        const otherList = expect(await readMe('/inquiries', personA, otherClient.credential));
        assert.deepEqual(otherList.body.items, []); assert.equal(otherList.body.pagination.totalItems, 0);
        const intakes = expect(await readMe('/intake-requests'));
        assert.equal(intakes.body.pagination.totalItems, 7);
        assert.deepEqual(intakes.body.items.map(row => row.intakeRequestId).sort(), allAIntakes.map(row => row.receipt.intakeRequestId).sort());
        intakes.body.items.forEach(row => checkPublic(row, true));
        assert(!intakes.body.items.some(row => row.intakeRequestId === approvedB.receipt.intakeRequestId));
        // Client receipts remain separate from /me and apply person binding if supplied.
        denied(await req(`${external}/intake-requests/${approvedB.receipt.intakeRequestId}`, { credential, personToken: personA }), 404, 'ITZI_INTAKE_NOT_FOUND');
        denied(await req(`${external}/intake-requests/${approvedA[0].receipt.intakeRequestId}`, { credential: otherClient.credential }), 404, 'ITZI_INTAKE_NOT_FOUND');
    });

    await ctx.step('identity-05-authorized-counts-pagination-search-status-and-fixed-order', async () => {
        for (const [resource, records, field] of [['inquiries', approvedA, 'id'], ['intake-requests', allAIntakes, 'intakeRequestId']]) {
            const actual = [];
            for (let page = 1; page <= Math.ceil(records.length / 2); page++) {
                const response = expect(await readMe(`/${resource}?page=${page}&limit=2`));
                assert.equal(response.body.pagination.totalItems, records.length);
                assert.equal(response.body.pagination.totalPages, Math.ceil(records.length / 2));
                actual.push(...response.body.items.map(row => row[field]));
            }
            const expected = [...records].reverse().map(row => field === 'id' ? row.ticketId : row.receipt.intakeRequestId);
            assert.deepEqual(actual, expected, 'Only authorized rows participate in stable newest-first global pagination');
            assert.equal(new Set(actual).size, records.length);
            const empty = expect(await readMe(`/${resource}?page=99&limit=2`));
            assert.equal(empty.body.pagination.totalItems, records.length); assert.deepEqual(empty.body.items, []);
            const foreignSearch = expect(await readMe(`/${resource}?search=${encodeURIComponent(prefix + '-approved-B-private')}`));
            assert.equal(foreignSearch.body.pagination.totalItems, 0); assert.deepEqual(foreignSearch.body.items, []);
            const unique = expect(await readMe(`/${resource}?search=${encodeURIComponent(prefix + '-approved-A-0')}`));
            assert.equal(unique.body.pagination.totalItems, 1);
            for (const query of ['page=0', 'page=1.5', 'limit=0', 'limit=101', 'search=' + 'x'.repeat(201), 'sortBy=createdAt', 'sortDirection=asc', 'personalNumber=00999999', 'userId=' + encodeURIComponent(bSubject), 'logon=' + encodeURIComponent(bSubject)]) {
                denied(await readMe(`/${resource}?${query}`), query.startsWith('search=') ? 422 : 400);
            }
        }
        for (const [status, total] of [['APPROVED', 5], ['PENDING', 1], ['REJECTED', 1]]) {
            const result = expect(await readMe('/intake-requests?status=' + status));
            assert.equal(result.body.pagination.totalItems, total); assert(result.body.items.every(row => row.status === status));
        }
        denied(await readMe('/inquiries?status=PENDING'), 400, 'INVALID_ITZI_STATUS');
        denied(await readMe('/intake-requests?status=OPEN'), 400, 'INVALID_ITZI_STATUS');
        denied(await readMe('/inquiries/' + approvedA[0].ticketId + '?personalNumber=00999999'), 400, 'UNKNOWN_ITZI_FIELD');
    });

    await ctx.step('identity-06-credential-person-proof-and-environment-negative-matrix', async () => {
        const before = await counts(client.id), intakeBefore = await counts(intakeOnly.client.id);
        for (const suffix of ['/inquiries', '/intake-requests', '/inquiries/' + approvedA[0].ticketId]) {
            denied(await req(me + suffix, { personToken: personA }), 401);
            denied(await req(me + suffix, { credential: 'itzi_' + 'x'.repeat(43), personToken: personA }), 401, 'INVALID_ITZI_CREDENTIAL');
            denied(await req(me + suffix, { credential }), 401, 'ITZI_USER_IDENTITY_REQUIRED');
            denied(await req(me + suffix, { credential: intakeOnly.credential, personToken: personA }), 403, 'ITZI_SCOPE_FORBIDDEN');
        }
        const invalidPeople = [
            'malformed-person-token', await fixture.person(aSubject, { issuer: 'https://untrusted.invalid/' }),
            await fixture.person(aSubject, { audience: 'api://foreign' }), await fixture.person(aSubject, { expiresIn: '-1h' }),
            await fixture.person(aSubject, { extraClaims: { scope: 'intake:write' } }),
            await fixture.person(aSubject, { privateKey: auth.getAuthKeys().alternate.privateKey }), superToken
        ];
        for (const personToken of invalidPeople) denied(await req(me + '/inquiries', { credential, personToken }), 401, 'INVALID_ITZI_USER_TOKEN');
        denied(await req(`/api/itzi/rooms/${id(f.rooms[0])}/items`, { token: personA }), 401);
        for (const graph of [f.graphs[1], f.graphs[2]]) {
            const payload = fixture.body({ ...f, ...graph }, { subject: `${prefix}-forbidden-environment` });
            denied(await req(`${external}/intake-requests`, { credential: intakeOnly.credential, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId } }), 403, 'ITZI_ENVIRONMENT_FORBIDDEN');
        }
        ctx.check('identity-denied-proof-has-no-client-data-side-effects', await counts(client.id), before);
        ctx.check('identity-denied-environment-has-no-directory-intake-or-links', await counts(intakeOnly.client.id), intakeBefore);
    });

    await ctx.step('identity-07-public-status-rereads-real-ticket-after-close-and-reopen', async () => {
        const ticketId = approvedA[0].ticketId;
        const current = expect(await req(`/api/tickets/${ticketId}`, { token: superToken })).data;
        const closed = expect(await req(`/api/tickets/${ticketId}/close`, { token: superToken, method: 'POST', headers: { 'If-Match': `"${current.version}"` }, body: { closureSummary: `${prefix}-SECRET-internal-closure` } })).data;
        const reread = expect(await readMe('/inquiries/' + ticketId)); checkPublic(reread.body); assert.equal(reread.body.status, 'CLOSED');
        const closedList = expect(await readMe('/inquiries?status=CLOSED')); assert.equal(closedList.body.pagination.totalItems, 1); assert.equal(closedList.body.items[0].id, ticketId);
        assert.equal(expect(await readMe('/inquiries?status=OPEN')).body.pagination.totalItems, 4);
        expect(await req(`/api/tickets/${ticketId}/reopen`, { token: superToken, method: 'POST', headers: { 'If-Match': `"${closed.version}"` }, body: {} }));
        assert.equal(expect(await readMe('/inquiries/' + ticketId)).body.status, 'OPEN');
        ctx.check('identity-public-status-agrees-with-current-ticket', (await Ticket.findById(ticketId).select('status').lean()).status, 'OPEN');
        assert.equal(expect(await readMe('/inquiries?status=CLOSED')).body.pagination.totalItems, 0);
    });

    await ctx.step('identity-07b-explicit-close-scope-and-real-requester-close-retry', async () => {
        const ticketId = approvedA[0].ticketId;
        assert.equal(expect(await readMe('/inquiries/' + ticketId)).body.canClose, false);
        const granted = expect(await req(`/api/itzi/clients/${client.id}/scopes`, { token: superToken, method: 'PUT',
            body: { expectedVersion: client.version, scopes: [...client.scopes, 'inquiries:self:close'] } })).data;
        client = granted.client;
        const before = expect(await readMe('/inquiries/' + ticketId)).body;
        assert.equal(before.canClose, true);
        const input = { expectedVersion: before.version, closureSummary: 'Synthetic verified requester resolved the issue' };
        denied(await req(me + '/inquiries/' + ticketId + '/close', { credential, personToken: personB, method: 'POST', body: input }), 404, 'ITZI_INQUIRY_NOT_FOUND');
        const closed = expect(await req(me + '/inquiries/' + ticketId + '/close', { credential, personToken: personA, method: 'POST', body: input })).body;
        checkPublic(closed); assert.equal(closed.status, 'CLOSED'); assert.equal(closed.version, before.version + 1); assert.equal(closed.canClose, false);
        const replay = expect(await req(me + '/inquiries/' + ticketId + '/close', { credential, personToken: personA, method: 'POST', body: input })).body;
        ctx.check('identical-close-replay-is-the-same-public-snapshot', replay, closed);
        const stored = await Ticket.findById(ticketId).lean();
        assert.equal(stored.closedBy, null); assert.equal(stored.closedByExternal.source, 'ITZI');
        ctx.check('requester-close-persisted-once-at-next-version', stored.version, before.version + 1);
        expect(await req(`/api/tickets/${ticketId}/reopen`, { token: superToken, method: 'POST', headers: { 'If-Match': `"${closed.version}"` }, body: {} }));
        denied(await req(me + '/inquiries/' + ticketId + '/close', { credential, personToken: personA, method: 'POST', body: input }), 409, 'VERSION_CONFLICT');
    });

    await ctx.step('identity-08-manual-binding-permissions-and-denied-mutations', async () => {
        manual = expect(await req('/api/tickets', { token: superToken, method: 'POST', body: {
            roomId: id(f.rooms[0]), subject: `${prefix}-SECRET-internal-manual-title`, description: `${prefix}-SECRET-private-technician-notes`, priority: 'MEDIUM',
            fieldValues: customerFields({ customerId: '00999999', customerName: `${prefix}-same-claimed-person`, phone: '0501234567' })
        } }), 201).data;
        assert.equal(expect(await readMe()).body.pagination.totalItems, 5, 'Same claimed customer alone grants no manual access');
        denied(await readMe('/inquiries/' + manual.id), 404, 'ITZI_INQUIRY_NOT_FOUND');
        const before = JSON.parse(JSON.stringify(await Ticket.findById(manual.id).lean()));
        for (const actor of rolesDenied) {
            const token = f.users[actor].token;
            denied(await req(bindingPath(manual.id), { token, personToken: personA, method: 'PUT', body: bindingInput() }), 403);
            denied(await req(bindingPath(manual.id) + '/revoke', { token, method: 'POST', body: { expectedVersion: 0, expectedTicketVersion: manual.version } }), 403);
        }
        denied(await req(bindingPath(manual.id), { personToken: personA, method: 'PUT', body: bindingInput() }), 401);
        denied(await req(bindingPath(manual.id), { token: superToken, method: 'PUT', body: bindingInput() }), 401, 'ITZI_USER_IDENTITY_REQUIRED');
        denied(await req(bindingPath(manual.id), { token: superToken, personToken: 'invalid', method: 'PUT', body: bindingInput() }), 401, 'INVALID_ITZI_USER_TOKEN');
        denied(await req(bindingPath(manual.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput(manual, { subject: bSubject }) }), 400, 'UNKNOWN_ITZI_FIELD');
        denied(await req(bindingPath(manual.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput(manual, { expectedTicketVersion: 0 }) }), 400, 'ITZI_TICKET_VERSION_REQUIRED');
        denied(await req(bindingPath(manual.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput(manual, { expectedVersion: 9 }) }), 409, 'ITZI_VERSION_CONFLICT');
        denied(await req(bindingPath(manual.id, intakeOnly.client.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput() }), 403, 'ITZI_BINDING_CLIENT_FORBIDDEN');
        ctx.check('identity-denied-manual-binding-preserves-entire-ticket', JSON.parse(JSON.stringify(await Ticket.findById(manual.id).lean())), before);
        ctx.check('identity-denied-manual-binding-creates-no-link', await Link.countDocuments({ ticketId: manual.id }), 0);
    });

    await ctx.step('identity-09-explicit-manual-disclosure-public-update-and-immutable-person', async () => {
        binding = expect(await req(bindingPath(manual.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput() })).data;
        assert.equal(binding.version, 1); assert.equal(binding.ticketVersion, manual.version + 1);
        const own = expect(await readMe('/inquiries/' + manual.id)); checkPublic(own.body);
        assert.equal(own.body.source, 'MANUAL'); assert.equal(own.body.subject, bindingInput().publicSubject); assert.equal(own.body.description, bindingInput().publicDescription);
        assert.equal(expect(await readMe()).body.pagination.totalItems, 6);
        denied(await readMe('/inquiries/' + manual.id, personB), 404, 'ITZI_INQUIRY_NOT_FOUND');
        const before = JSON.parse(JSON.stringify(await Link.findOne({ ticketId: manual.id }).lean()));
        denied(await req(bindingPath(manual.id), { token: superToken, personToken: personB, method: 'PUT', body: bindingInput(manual, { expectedVersion: binding.version, expectedTicketVersion: binding.ticketVersion }) }), 409, 'ITZI_BINDING_IMMUTABLE');
        denied(await req(bindingPath(manual.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput() }), 409, 'ITZI_VERSION_CONFLICT');
        const realTicket = expect(await req(`/api/tickets/${approvedA[1].ticketId}`, { token: superToken })).data;
        denied(await req(bindingPath(realTicket.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput(realTicket, { expectedVersion: 1 }) }), 409, 'ITZI_BINDING_IMMUTABLE');
        ctx.check('identity-reassignment-and-stale-binding-preserve-link', JSON.parse(JSON.stringify(await Link.findOne({ ticketId: manual.id }).lean())), before);
        binding = expect(await req(bindingPath(manual.id), { token: superToken, personToken: personA, method: 'PUT', body: bindingInput(manual, {
            expectedVersion: binding.version, expectedTicketVersion: binding.ticketVersion, publicSubject: `${prefix}-reviewed-public-edited`
        }) })).data;
        assert.equal(expect(await readMe('/inquiries/' + manual.id)).body.subject, `${prefix}-reviewed-public-edited`);
        const stored = await Ticket.findById(manual.id).lean();
        ctx.check('identity-public-summary-edit-does-not-rewrite-internal-ticket', { subject: stored.subject, description: stored.description, priority: stored.priority, status: stored.status, ticketNumber: stored.ticketNumber },
            { subject: manual.subject, description: manual.description, priority: manual.priority, status: manual.status, ticketNumber: manual.ticketNumber });
    });

    await ctx.step('identity-10-manual-public-binding-revocation-is-immediate-and-versioned', async () => {
        const before = JSON.parse(JSON.stringify(await Link.findOne({ ticketId: manual.id }).lean()));
        for (const actor of rolesDenied) denied(await req(bindingPath(manual.id) + '/revoke', { token: f.users[actor].token, method: 'POST', body: { expectedVersion: binding.version, expectedTicketVersion: binding.ticketVersion } }), 403);
        denied(await req(bindingPath(manual.id) + '/revoke', { token: superToken, method: 'POST', body: { expectedVersion: binding.version, expectedTicketVersion: manual.version } }), 409, 'ITZI_VERSION_CONFLICT');
        ctx.check('identity-denied-revocations-preserve-live-binding', JSON.parse(JSON.stringify(await Link.findOne({ ticketId: manual.id }).lean())), before);
        const revoked = expect(await req(bindingPath(manual.id) + '/revoke', { token: superToken, method: 'POST', body: { expectedVersion: binding.version, expectedTicketVersion: binding.ticketVersion } })).data;
        assert.equal(revoked.isPublic, false); assert.equal(revoked.version, binding.version + 1); assert.equal(revoked.ticketVersion, binding.ticketVersion + 1);
        assert.equal(expect(await readMe()).body.pagination.totalItems, 5);
        denied(await readMe('/inquiries/' + manual.id), 404, 'ITZI_INQUIRY_NOT_FOUND');
        ctx.check('identity-revocation-retains-one-nonpublic-link', { count: await Link.countDocuments({ ticketId: manual.id }), isPublic: (await Link.findOne({ ticketId: manual.id }).lean()).isPublic }, { count: 1, isPublic: false });
        const stored = await Ticket.findById(manual.id).lean();
        ctx.check('identity-manual-revocation-preserves-ticket-content', { subject: stored.subject, description: stored.description, status: stored.status, priority: stored.priority, ticketNumber: stored.ticketNumber, fieldValues: stored.fieldValues },
            { subject: manual.subject, description: manual.description, status: manual.status, priority: manual.priority, ticketNumber: manual.ticketNumber, fieldValues: manual.fieldValues });
    });

    await ctx.step('identity-11-http-credential-rotation-revokes-old-secret-and-preserves-links', async () => {
        const oldCredential = credential, oldVersion = client.version, before = await counts(client.id);
        const rotated = expect(await req(`/api/itzi/clients/${client.id}/rotate`, { token: superToken, method: 'POST', body: { expectedVersion: oldVersion } })).data;
        credential = rotated.credential; client = rotated.client;
        assert.notEqual(credential, oldCredential); assert.equal(client.version, oldVersion + 1);
        for (const path of [me + '/inquiries', me + '/intake-requests', `${external}/intake-requests/${approvedA[0].receipt.intakeRequestId}`]) denied(await req(path, { credential: oldCredential, personToken: personA }), 401, 'INVALID_ITZI_CREDENTIAL');
        assert.equal(expect(await readMe()).body.pagination.totalItems, 5);
        const replay = expect(await req(`${external}/intake-requests`, { credential, personToken: personA, method: 'POST', body: approvedA[0].payload, headers: { 'Idempotency-Key': approvedA[0].payload.externalRequestId } }));
        assert.equal(replay.body.intakeRequestId, approvedA[0].receipt.intakeRequestId);
        const snapshot = await safeClientState(client.id);
        denied(await req(`/api/itzi/clients/${client.id}/rotate`, { token: superToken, method: 'POST', body: { expectedVersion: oldVersion } }), 409, 'ITZI_VERSION_CONFLICT');
        ctx.check('identity-stale-client-cas-preserves-rotated-client', await safeClientState(client.id), snapshot);
        ctx.check('identity-rotation-and-replay-preserve-original-record-counts', await counts(client.id), before);
    });

    await ctx.step('identity-12-http-person-revocation-is-immediate-and-other-person-survives', async () => {
        const before = await counts(client.id);
        const result = expect(await req(`/api/itzi/clients/${client.id}/revoke-identity`, { token: superToken, method: 'POST', body: { expectedVersion: client.version, identityKey: identityKey(aSubject) } })).data;
        client = result.client; assert.equal(result.credential, undefined);
        for (const suffix of ['/inquiries', '/intake-requests', '/inquiries/' + approvedA[0].ticketId]) denied(await readMe(suffix), 403, 'ITZI_IDENTITY_REVOKED');
        denied(await readMe('/inquiries', await fixture.person(aSubject)), 403, 'ITZI_IDENTITY_REVOKED');
        const payload = fixture.body(f, { subject: `${prefix}-revoked-person-cannot-ingest` });
        denied(await req(`${external}/intake-requests`, { credential, personToken: personA, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId } }), 403, 'ITZI_IDENTITY_REVOKED');
        assert.equal(expect(await readMe('/inquiries', personB)).body.pagination.totalItems, 1);
        checkPublic(expect(await readMe('/inquiries/' + approvedB.ticketId, personB)).body);
        ctx.check('identity-person-revocation-keeps-records-but-blocks-new-write', await counts(client.id), before);
        ctx.check('identity-person-revocation-is-persisted', (await Client.findById(client.id).lean()).revokedIdentityKeys.includes(identityKey(aSubject)), true);
    });

    await ctx.step('identity-13-http-client-revocation-and-administration-list-after-revoke', async () => {
        const before = await counts(client.id), version = client.version;
        client = expect(await req(`/api/itzi/clients/${client.id}/revoke`, { token: superToken, method: 'POST', body: { expectedVersion: version } })).data.client;
        assert.equal(client.active, false); assert.equal(client.version, version + 1);
        for (const path of [me + '/inquiries', me + '/intake-requests', me + '/inquiries/' + approvedB.ticketId, `${external}/intake-requests/${approvedB.receipt.intakeRequestId}`]) denied(await req(path, { credential, personToken: personB }), 401, 'INVALID_ITZI_CREDENTIAL');
        const payload = fixture.body(f, { subject: `${prefix}-revoked-client-cannot-ingest` });
        denied(await req(`${external}/intake-requests`, { credential, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId } }), 401, 'INVALID_ITZI_CREDENTIAL');
        denied(await req(`/api/itzi/clients/${client.id}/rotate`, { token: superToken, method: 'POST', body: { expectedVersion: client.version } }), 409, 'ITZI_CLIENT_REVOKED');
        const listed = expect(await req(`/api/itzi/environments/${id(f.environment)}/clients`, { token: superToken })).data.items.find(row => row.id === client.id);
        assert.equal(listed.active, false); assert.equal(listed.version, client.version); assert.equal(listed.credential, undefined); assert.equal(listed.credentialHash, undefined);
        ctx.check('identity-client-revocation-does-not-delete-history-or-create-forbidden-writes', await counts(client.id), before);
        ctx.check('identity-client-revocation-persists-active-false', (await Client.findById(client.id).lean()).active, false);
        ctx.evidence('identity-final-summary', { clientId: client.id, credentialRevoked: true, personARevoked: true, manualBindingRevoked: true,
            expectedFinalCounts: before, approvedPersonA: approvedA.map(row => row.ticketId), approvedPersonB: approvedB.ticketId,
            note: 'All exercised requests went through ctx.request; fixture creation only used shared setup services. No credentials, signed tokens or private keys are included here.' });
    });
};
