/**
 * Authentication HTTP entry points
 *
 * GET /api/auth/me
 */
const { Router, text } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createAuthController = require('../controllers/AuthController.js');

const createAuthRoutes = ({ authenticateAccessToken, authenticatedIdentityService, sharePointSessionService, windowsSessionService, personalNumberSessionService, clientOrigins }) => {
    const router = Router();
    const controller = createAuthController({ authenticatedIdentityService, sharePointSessionService, windowsSessionService,
        personalNumberSessionService, clientOrigins });
    if (sharePointSessionService) router.post('/sharepoint/exchange', asyncHandler(controller.exchangeSharePoint));
    router.get('/me', authenticateAccessToken, asyncHandler(controller.me));
    if (personalNumberSessionService) {
        const { requireTrustedOrigin } = controller;
        router.post('/me', requireTrustedOrigin, asyncHandler(controller.exchangeVerifiedPersonalNumber));
        router.post('/renew', requireTrustedOrigin, text({ type: 'text/plain', limit: '4kb', inflate: false }),
            asyncHandler(controller.renewVerifiedPersonalNumber));
        router.post('/logout', requireTrustedOrigin, asyncHandler(controller.logoutVerifiedPersonalNumber));
        return router;
    }
    if (windowsSessionService) {
        router.get('/windows-boundary', asyncHandler(controller.windowsBoundary));
        router.post('/me', asyncHandler(controller.exchangeWindows));
    }
    else router.post('/me', (request, response, next) => authenticateAccessToken(
        request, response, next,
        auth => authenticatedIdentityService.assertClaimedPersonalNumber(auth, request.body?.personalNumber)
    ), asyncHandler(controller.establish));
    if (windowsSessionService) router.post('/logout', asyncHandler(controller.logoutWindows));
    else router.post('/logout', authenticateAccessToken, asyncHandler(controller.logout));
    return router;
};

module.exports = createAuthRoutes;
