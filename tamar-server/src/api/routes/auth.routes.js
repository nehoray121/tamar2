/**
 * Authentication HTTP entry points
 *
 * GET /api/auth/me
 */
const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createAuthController = require('../controllers/AuthController.js');

const createAuthRoutes = ({ authenticateAccessToken, authenticatedIdentityService }) => {
    const router = Router();
    const controller = createAuthController({ authenticatedIdentityService });
    router.get('/me', authenticateAccessToken, asyncHandler(controller.me));
    return router;
};

module.exports = createAuthRoutes;
