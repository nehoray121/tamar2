/**
 * Authentication HTTP entry points
 *
 * GET /api/auth/me
 */

function createAuthController({ authenticatedIdentityService }) {
    return {
        me: async (request, response) => {
            const state = await authenticatedIdentityService.getAuthenticationState(request.auth);
            response.status(200).json({ success: true, data: state });
        }
    };
}

module.exports = createAuthController;
