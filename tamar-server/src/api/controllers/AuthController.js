/**
 * Authentication HTTP entry points
 *
 * GET /api/auth/me for current account access revalidation
 * POST /api/auth/me to compare SharePoint UserName with the request identity
 */

function createAuthController({ authenticatedIdentityService }) {
    return {
        logout: async (request, response) => {
            const result = await authenticatedIdentityService.logout(request.auth);
            response.status(200).json({ success: true, data: result || { loggedOut: true } });
        },
        me: async (request, response) => {
            const state = await authenticatedIdentityService.getAuthenticationState(request.auth);
            response.status(200).json({ success: true, data: state });
        },
        establish: async (request, response) => {
            authenticatedIdentityService.assertClaimedPersonalNumber(
                request.auth, request.body?.personalNumber
            );
            const state = await authenticatedIdentityService.getAuthenticationState(request.auth);
            response.status(200).json({ success: true, data: state });
        }
    };
}

module.exports = createAuthController;
