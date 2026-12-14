const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createUsersController = require('../controllers/UsersController.js');

function createUsersRoutes({ authenticateAccessToken, requireActiveUser, requireEffectiveMembership, userManagementService }) {
    const router = Router();
    const controller = createUsersController({ userManagementService });
    // Authorized management responses explicitly include the canonical number.
    router.use((_request, response, next) => {
        response.setHeader('Cache-Control', 'no-store');
        next();
    });
    const protectedRoute = [authenticateAccessToken, requireActiveUser, requireEffectiveMembership];
    router.get('/options', ...protectedRoute, asyncHandler(controller.options));
    router.get('/', ...protectedRoute, asyncHandler(controller.list));
    router.post('/', ...protectedRoute, asyncHandler(controller.create));
    router.post('/room-memberships', ...protectedRoute, asyncHandler(controller.addRoomMembershipByPersonalNumber));
    router.get('/:id', ...protectedRoute, asyncHandler(controller.get));
    router.get('/:id/deletion-preview', ...protectedRoute, asyncHandler(controller.deletionPreview));
    router.delete('/:id', ...protectedRoute, asyncHandler(controller.delete));
    router.patch('/:id', ...protectedRoute, asyncHandler(controller.update));
    router.post('/:id/memberships', ...protectedRoute, asyncHandler(controller.addMembership));
    router.delete('/:id/memberships/:membershipId', ...protectedRoute, asyncHandler(controller.removeMembership));
    return router;
}

module.exports = createUsersRoutes;
