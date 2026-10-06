'use strict';
const { Router } = require('express');
const asyncHandler = require('../../utils/asyncHandler.js');
const { assertExactKeys, requireObjectId, parsePositiveInteger } = require('../../validation/strictValidation.js');
function createSlaRoutes({ authenticateAccessToken, requireActiveUser, requireEffectiveMembership, slaService }) {
    const router = Router();
    router.use(authenticateAccessToken, requireActiveUser, requireEffectiveMembership);
    router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
    router.get('/rooms/:roomId', asyncHandler(async (req, res) => {
        assertExactKeys(req.query, [], 'query');
        res.json({ success: true, data: await slaService.get(req.user._id, requireObjectId(req.params.roomId, 'roomId')) });
    }));
    router.post('/rooms/:roomId/preview', asyncHandler(async (req, res) => {
        assertExactKeys(req.query, [], 'query'); assertExactKeys(req.body, ['policy']);
        res.json({ success: true, data: await slaService.preview(req.user._id, requireObjectId(req.params.roomId, 'roomId'), req.body.policy) });
    }));
    router.put('/rooms/:roomId', asyncHandler(async (req, res) => {
        assertExactKeys(req.query, [], 'query');
        assertExactKeys(req.body, ['policy', 'expectedVersion', 'settingsVersion', 'previewToken']);
        res.json({ success: true, data: await slaService.activate(req.user._id, requireObjectId(req.params.roomId, 'roomId'), req.body) });
    }));
    router.get('/tickets/:ticketId/events', asyncHandler(async (req, res) => {
        assertExactKeys(req.query, ['page', 'limit'], 'query');
        res.json({ success: true, data: await slaService.events(req.user._id, requireObjectId(req.params.ticketId, 'ticketId'),
            parsePositiveInteger(req.query.page, 'page', 1, 100000), parsePositiveInteger(req.query.limit, 'limit', 25, 100)) });
    }));
    return router;
}
module.exports = createSlaRoutes;
