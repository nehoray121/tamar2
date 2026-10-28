'use strict';
const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createSlaController = require('../controllers/SlaController.js');

function createSlaRoutes({ authenticateAccessToken, requireActiveUser, requireEffectiveMembership, slaService }) {
    const router = Router();
    const controller = createSlaController({ slaService });
    router.use(authenticateAccessToken, requireActiveUser, requireEffectiveMembership);
    router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
    router.get('/rooms/:roomId', asyncHandler(controller.get));
    router.post('/rooms/:roomId/preview', asyncHandler(controller.preview));
    router.put('/rooms/:roomId', asyncHandler(controller.activate));
    router.get('/tickets/:ticketId/events', asyncHandler(controller.events));
    return router;
}
module.exports = createSlaRoutes;
