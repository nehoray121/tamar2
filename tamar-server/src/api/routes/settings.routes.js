const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createSettingsController = require('../controllers/SettingsController.js');

function createSettingsRoutes({ authenticateAccessToken, authenticateAccessTokenReadOnly, requireActiveUser, requireEffectiveMembership, settingsService, customerEmailConfig }) {
    const router = Router();
    const controller = createSettingsController({ settingsService, customerEmailConfig });
    const protectedRoute = [authenticateAccessToken, requireActiveUser, requireEffectiveMembership];
    router.get('/rooms/:roomId/customer-email-preview', authenticateAccessTokenReadOnly, requireActiveUser, requireEffectiveMembership, asyncHandler(controller.customerEmailPreview));
    router.get('/rooms/:roomId', ...protectedRoute, asyncHandler(controller.get));
    router.put('/rooms/:roomId', ...protectedRoute, asyncHandler(controller.save));
    return router;
}

module.exports = createSettingsRoutes;
