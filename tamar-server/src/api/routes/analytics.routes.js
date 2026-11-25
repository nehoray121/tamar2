const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createAnalyticsController = require('../controllers/AnalyticsController.js');

function createAnalyticsRoutes({ authenticateAccessToken, requireActiveUser, requireEffectiveMembership, analyticsService, liveDashboardMode }) {
    const router = Router();
    const controller = createAnalyticsController({ analyticsService, liveDashboardMode });
    const protectedRoute = [authenticateAccessToken, requireActiveUser, requireEffectiveMembership];
    router.get('/dashboard', ...protectedRoute, asyncHandler(controller.dashboard));
    router.get('/dashboard/kpi-items', ...protectedRoute, asyncHandler(controller.kpiItems));
    router.get('/dashboard/sla-items', ...protectedRoute, asyncHandler(controller.slaItems));
    router.get('/control-center', ...protectedRoute, asyncHandler(controller.controlCenter));
    return router;
}

module.exports = createAnalyticsRoutes;
module.exports.parseQuery = createAnalyticsController.parseQuery;
