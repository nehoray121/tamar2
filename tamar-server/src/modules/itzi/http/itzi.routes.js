const express = require('express');
const v = require('../validation.js');
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
function requireUtf8Json(req) {
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(req.headers['content-type'] || '')) {
        v.fail(400, 'ITZI_JSON_REQUIRED', 'Content-Type must be application/json with UTF-8 encoding');
    }
    try { new TextDecoder('utf-8', { fatal: true }).decode(req.itziRawBody); }
    catch { v.fail(400, 'UNSUPPORTED_BODY_ENCODING', 'The JSON body must contain valid UTF-8'); }
}

// Support 4.1.23 renders LinkedInquiryId verbatim and ignores
// linkedInquiryNumber. Use the public ticket number for this presentation
// only. Never use the User-Agent to authorize or look up a resource.
function intakeReply(req, receipt) {
    if (req.headers['user-agent'] !== 'IT-Zi' || receipt.status !== 'APPROVED' || !receipt.linkedInquiryNumber) return receipt;
    return { ...receipt, linkedInquiryId: receipt.linkedInquiryNumber };
}

// The 4.1.23 Operations gateway reads Items once and ignores nextPage.
// Keep explicit paging unchanged. Repeat authorization for every page and
// bound the response even when the client does not specify a limit.
async function operationsReply(req, read, identity) {
    const query = req.query;
    const result = await read(query);
    if (req.headers['user-agent'] !== 'IT-Zi Operations' || query.page !== undefined || query.limit !== undefined) return result;
    const seen = new Set(result.items.map(identity));
    let bytes = Buffer.byteLength(JSON.stringify(result.items));
    while (result.nextPage && result.nextPage <= 10 && !req.socket.destroyed) {
        const next = await read({ ...query, page: String(result.nextPage), limit: '100' });
        bytes += Buffer.byteLength(JSON.stringify(next.items));
        if (bytes > 8 * 1024 * 1024) break;
        for (const item of next.items) {
            const id = identity(item);
            if (!id || !seen.has(id)) result.items.push(item);
            seen.add(id);
        }
        result.nextPage = next.nextPage;
    }
    return result;
}

function externalRoutes(service, operations) {
    const router = express.Router();
    const support = new (require('../SupportV22Service.js'))(service);
    const windows = new (require('../WindowsOperationsService.js'))(service, operations);
    router.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Tamar-ITZi-Layer', 'node'); next(); });
    const authorized = (scope, handler) => wrap(async (req, res) => {
        if (req.itziContext?.authenticationType !== 'WINDOWS_NEGOTIATE' || !req.itziContext.client.scopes.includes(scope)) v.fail(401, 'ITZI_WINDOWS_REQUIRED', 'A verified IIS Windows connection is required');
        await handler(req, res);
    });
    router.post('/intake-requests', authorized('intake:write', async (req, res) => {
        requireUtf8Json(req);
        if (req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'idempotency-key').length !== 1) v.fail(400, 'INVALID_IDEMPOTENCY_KEY', 'Supply exactly one Idempotency-Key');
        const result = await service.ingest(req.itziContext, req.body, req.headers['idempotency-key']);
        res.status(result.replayed ? 200 : 201).json(intakeReply(req, result.receipt));
    }));
    router.get('/intake-requests/by-external/:externalRequestId', authorized('intake:read', async (req, res) => res.json(intakeReply(req, await service.getReceipt(req.itziContext, null, req.params.externalRequestId)))));
    router.get('/intake-requests/:intakeRequestId', authorized('intake:read', async (req, res) => res.json(intakeReply(req, await service.getReceipt(req.itziContext, req.params.intakeRequestId)))));
    router.get('/catalog', authorized('catalog:read', async (req, res) => res.json(await (service.config.supportV22Enabled ? support : windows).catalog(req.itziContext, req.query))));
    const staff = 'professional:inquiries', write = 'professional:inquiries:close';
    const key = (req, optional = false) => {
        const count = req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'idempotency-key').length;
        if (optional && count === 0) return undefined;
        if (count !== 1
            || !v.UUID.test(req.headers['idempotency-key'] || '')) v.fail(400, 'INVALID_IDEMPOTENCY_KEY', 'Supply one lowercase UUID Idempotency-Key');
        return req.headers['idempotency-key'];
    };
    const command = (scope, handler, { optionalKey = false } = {}) => authorized(scope, async (req, res) => {
        requireUtf8Json(req);
        v.keys(req.query, [], 'query', 422);
        res.json(await handler(req.itziContext, req.params.inquiryId, key(req, optionalKey), req.body));
    });
    router.get('/technicians/:personalNumber/rooms', authorized(staff, async (req, res) => res.json(await operationsReply(req,
        query => windows.rooms(req.itziContext, req.params.personalNumber, query), row => row.roomId))));
    router.get('/rooms/:roomId/members', authorized(staff, async (req, res) => res.json(await operationsReply(req,
        query => windows.members(req.itziContext, req.params.roomId, query), row => row.personalNumber))));
    router.get('/rooms/:roomId/inquiries', authorized(staff, async (req, res) => res.json(await operationsReply(req,
        query => windows.inquiries(req.itziContext, req.params.roomId, query), row => row.inquiryId))));
    for (const action of ['claim', 'assign']) {
        router.post('/inquiries/:inquiryId/' + action, command(write, (...args) => windows.assignment(...args, action), { optionalKey: true }));
    }
    router.post('/inquiries/:inquiryId/work-updates', command(write, windows.work.bind(windows)));
    router.get('/me/inquiries', authorized('inquiries:self', async (req, res) => res.json(await windows.personal(req.itziContext, req.query))));
    router.post('/me/inquiries/:inquiryId/close', command('inquiries:self:close', windows.closePersonal.bind(windows)));
    router.post('/intake-requests/:intakeRequestId/reports/ISSUE_REPORT', authorized('intake:reports', async (req, res) => {
        res.json(await windows.issueReport(req.itziContext, req.params.intakeRequestId, key(req), req.query, req.body, req.headers['content-type']));
    }));
    router.get('/inquiries', authorized('inquiries:read', async (req, res) => res.json(await support.list(req.itziContext, req.query))));
    router.get('/inquiries/:inquiryId', authorized('inquiries:read', async (req, res) => res.json(await support.detail(req.itziContext, req.params.inquiryId, req.query))));
    router.post('/inquiries/:inquiryId/close', authorized('inquiries:close', async (req, res) => {
        requireUtf8Json(req);
        v.keys(req.query, []);
        res.json(await support.close(req.itziContext, req.params.inquiryId, req.body));
    }));
    router.use((error, req, res, next) => { if (error.statusCode === 429) res.setHeader('Retry-After', '60'); next(error); });
    return router;
}
function internalRoutes({ service, authenticateAccessToken, requireProvisionedUser, requireActiveUser, requireEffectiveMembership }) {
    const router = express.Router();
    router.use(authenticateAccessToken, requireProvisionedUser, requireActiveUser, requireEffectiveMembership);
    router.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
    const send = (res, data, status = 200) => { if (data?.version !== undefined) res.setHeader('ETag', `"${data.version}"`); res.status(status).json({ success: true, data }); };
    const expected = req => {
        const header = req.headers['if-match'];
        if (typeof header !== 'string' || !/^"\d+"$/.test(header)) v.fail(400, 'ITZI_VERSION_REQUIRED', 'If-Match must contain a quoted integer version');
        return v.version(Number(header.slice(1, -1)));
    };
    router.get('/environments/:environmentId/config', wrap(async (req, res) => send(res, await service.getConfig(req.user._id, v.objectId(req.params.environmentId)))));
    router.get('/environments/:environmentId/rooms/:roomId/field-mappings', wrap(async (req, res) => send(res, await service.getFieldMappings(req.user._id, v.objectId(req.params.environmentId), v.objectId(req.params.roomId)))));
    router.put('/environments/:environmentId/config', wrap(async (req, res) => send(res, await service.saveConfig(req.user._id, v.objectId(req.params.environmentId), req.body))));
    router.get('/environments/:environmentId/unresolved', wrap(async (req, res) => send(res, await service.unresolved(req.user._id, v.objectId(req.params.environmentId), { ...req.query }))));
    router.get('/environments/:environmentId/clients', wrap(async (req, res) => send(res, await service.listClients(req.user._id, v.objectId(req.params.environmentId)))));
    router.post('/clients', wrap(async (req, res) => send(res, await service.registerClient(req.user._id, req.body), 201)));
    router.put('/clients/:clientId/scopes', wrap(async (req, res) => send(res, await service.changeClient(req.user._id, v.objectId(req.params.clientId), req.body, 'scopes'))));
    router.put('/clients/:clientId/expiry', wrap(async (req, res) => send(res, await service.changeClient(req.user._id, v.objectId(req.params.clientId), req.body, 'expiry'))));
    for (const action of ['rotate', 'revoke', 'revoke-identity']) router.post(`/clients/:clientId/${action}`, wrap(async (req, res) => send(res, await service.changeClient(req.user._id, v.objectId(req.params.clientId), req.body, action))));
    router.put('/clients/:clientId/manual-inquiries/:inquiryId/binding', wrap(async (req, res) => send(res, await service.manualBinding(req.user._id, v.objectId(req.params.clientId), v.objectId(req.params.inquiryId), req.body, req.headers['x-itzi-user-token']))));
    router.post('/clients/:clientId/manual-inquiries/:inquiryId/binding/revoke', wrap(async (req, res) => send(res, await service.manualBinding(req.user._id, v.objectId(req.params.clientId), v.objectId(req.params.inquiryId), req.body, null, { revoke: true }))));
    router.get('/rooms/:roomId/availability', wrap(async (req, res) => send(res, await service.availability(req.user._id, v.objectId(req.params.roomId)))));
    router.get('/rooms/:roomId/items', wrap(async (req, res) => send(res, await service.listItems(req.user._id, v.objectId(req.params.roomId), { ...req.query }))));
    router.get('/rooms/:roomId/categories', wrap(async (req, res) => send(res, await service.categories(req.user._id, v.objectId(req.params.roomId), { ...req.query }))));
    router.post('/rooms/:roomId/categories', wrap(async (req, res) => send(res, await service.changeCategory(req.user._id, v.objectId(req.params.roomId), null, null, req.body), 201)));
    router.patch('/rooms/:roomId/categories/:categoryId', wrap(async (req, res) => send(res, await service.changeCategory(req.user._id, v.objectId(req.params.roomId), v.objectId(req.params.categoryId), expected(req), req.body))));
    router.post('/rooms/:roomId/categories/:categoryId/archive', wrap(async (req, res) => send(res, await service.changeCategory(req.user._id, v.objectId(req.params.roomId), v.objectId(req.params.categoryId), expected(req), req.body, true))));
    router.get('/rooms/:roomId/items/:intakeId/state', wrap(async (req, res) => send(res, await service.getState(req.user._id, v.objectId(req.params.roomId), req.params.intakeId))));
    router.patch('/rooms/:roomId/items/:intakeId/state', wrap(async (req, res) => send(res, await service.changeState(req.user._id, v.objectId(req.params.roomId), req.params.intakeId, expected(req), req.body))));
    router.get('/intake-requests/:intakeId', wrap(async (req, res) => send(res, await service.getIntake(req.user._id, req.params.intakeId))));
    router.get('/inquiries/:inquiryId/request-context', wrap(async (req, res) => send(res, await service.inquiryRequestContext(req.user._id, req.params.inquiryId))));
    router.put('/intake-requests/:intakeId/requester-binding', wrap(async (req, res) => send(res, await service.bindRequester(req.user._id, req.params.intakeId, req.body, req.headers['x-itzi-user-token']))));
    router.post('/intake-requests/:intakeId/requester-binding/revoke', wrap(async (req, res) => send(res, await service.bindRequester(req.user._id, req.params.intakeId, req.body, null, { revoke: true }))));
    router.patch('/intake-requests/:intakeId', wrap(async (req, res) => send(res, await service.review(req.user._id, req.params.intakeId, req.body, 'draft'))));
    for (const action of ['approve', 'reject']) router.post(`/intake-requests/:intakeId/${action}`, wrap(async (req, res) => send(res, await service.review(req.user._id, req.params.intakeId, req.body, action))));
    return router;
}
module.exports = { externalRoutes, internalRoutes };
