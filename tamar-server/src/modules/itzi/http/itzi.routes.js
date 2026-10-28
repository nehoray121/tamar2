const express = require('express');
const { extractBearerToken } = require('../../../shared/auth/AccessTokenVerifier.js');
const v = require('../validation.js');
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
function externalRoutes(service) {
    const router = express.Router();
    router.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
    const authorized = (scope, handler) => wrap(async (req, res) => {
        // Authenticate in the same async call so no work can continue after a failure.
        require('../config.js').assertEnabled(service.config);
        const token = extractBearerToken(req, 16384), personHeader = req.headers['x-itzi-user-token'];
        if (Array.isArray(personHeader) || req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'x-itzi-user-token').length > 1) v.fail(400, 'INVALID_ITZI_USER_HEADER', 'Supply at most one person token');
        req.itziContext = await service.authenticateClient(token, scope, personHeader);
        await handler(req, res);
    });
    router.post('/intake-requests', authorized('intake:write', async (req, res) => {
        if (!req.is('application/json')) v.fail(400, 'ITZI_JSON_REQUIRED', 'Content-Type must be application/json');
        if (req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'idempotency-key').length !== 1) v.fail(400, 'INVALID_IDEMPOTENCY_KEY', 'Supply exactly one Idempotency-Key');
        const result = await service.ingest(req.itziContext, req.body, req.headers['idempotency-key']);
        res.status(result.replayed ? 200 : 201).json(result.receipt);
    }));
    router.get('/intake-requests/by-external/:externalRequestId', authorized('intake:read', async (req, res) => res.json(await service.getReceipt(req.itziContext, null, req.params.externalRequestId))));
    router.get('/intake-requests/:intakeRequestId', authorized('intake:read', async (req, res) => res.json(await service.getReceipt(req.itziContext, req.params.intakeRequestId))));
    router.get('/me/inquiries', authorized('inquiries:self', async (req, res) => res.json(await service.personal(req.itziContext, { ...req.query }))));
    router.get('/me/inquiries/:inquiryId', authorized('inquiries:self', async (req, res) => {
        v.keys({ ...req.query }, []);
        res.json(await service.personal(req.itziContext, {}, { inquiryId: req.params.inquiryId }));
    }));
    router.post('/me/inquiries/:inquiryId/close', authorized('inquiries:self:close', async (req, res) => {
        if (!req.is('application/json')) v.fail(400, 'ITZI_JSON_REQUIRED', 'Content-Type must be application/json');
        v.keys({ ...req.query }, []);
        res.json(await service.closePersonal(req.itziContext, req.params.inquiryId, req.body));
    }));
    router.get('/me/intake-requests', authorized('inquiries:self', async (req, res) => res.json(await service.personal(req.itziContext, { ...req.query }, { intake: true }))));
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
    router.put('/environments/:environmentId/config', wrap(async (req, res) => send(res, await service.saveConfig(req.user._id, v.objectId(req.params.environmentId), req.body))));
    router.get('/environments/:environmentId/unresolved', wrap(async (req, res) => send(res, await service.unresolved(req.user._id, v.objectId(req.params.environmentId), { ...req.query }))));
    router.get('/environments/:environmentId/clients', wrap(async (req, res) => send(res, await service.listClients(req.user._id, v.objectId(req.params.environmentId)))));
    router.post('/clients', wrap(async (req, res) => send(res, await service.registerClient(req.user._id, req.body), 201)));
    router.put('/clients/:clientId/scopes', wrap(async (req, res) => send(res, await service.changeClient(req.user._id, v.objectId(req.params.clientId), req.body, 'scopes'))));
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
