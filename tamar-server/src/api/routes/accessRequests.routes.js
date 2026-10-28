/**
 * Access Request HTTP entry points
 *
 * GET  /api/access-requests/me
 * POST /api/access-requests
 * GET  /api/access-requests
 * POST /api/access-requests/:id/approve
 * POST /api/access-requests/:id/reject
 * POST /api/access-requests/:id/cancel
 */
const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createAccessRequestController = require('../controllers/AccessRequestController.js');
const AppError = require('../../shared/errors/AppError.js');

const requireEligibleRequester = (request, _response, next) => {
    if (request.user && !request.user.isActive) return next(new AppError({ statusCode: 403, code: 'USER_DISABLED', message: 'The authenticated user is disabled in Tamar' }));
    next();
};

const createAccessRequestRoutes = ({ authenticateAccessToken, requireActiveUser, requireEffectiveMembership, accessRequestService, requestThrottle }) => {
    const router = Router();
    const controller = createAccessRequestController({ accessRequestService, requestThrottle });
    router.use(authenticateAccessToken);
    router.get('/me', requireEligibleRequester, asyncHandler(controller.listMine));
    router.post('/', requireEligibleRequester, asyncHandler(controller.create));
    router.get('/', requireActiveUser, requireEffectiveMembership, asyncHandler(controller.listReviewable));
    router.post('/:id/approve', requireActiveUser, requireEffectiveMembership, asyncHandler(controller.approve));
    router.post('/:id/reject', requireActiveUser, requireEffectiveMembership, asyncHandler(controller.reject));
    router.post('/:id/cancel', requireEligibleRequester, asyncHandler(controller.cancel));
    return router;
};

module.exports = createAccessRequestRoutes;
module.exports.safeRequest = createAccessRequestController.safeRequest;
