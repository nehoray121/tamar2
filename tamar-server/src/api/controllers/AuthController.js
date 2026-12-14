/**
 * Authentication HTTP entry points
 *
 * GET /api/auth/me for current account access revalidation
 * POST /api/auth/me establishes the session for the configured authentication mode.
 */

const AppError = require('../../shared/errors/AppError.js');

const { readWindowsLogin } = require('../../shared/auth/iisWindowsLogin.js');

function createAuthController({ authenticatedIdentityService, sharePointSessionService, windowsSessionService,
    personalNumberSessionService, clientOrigins }) {
    return {
        requireTrustedOrigin: (request, response, next) => {
            response.setHeader('Cache-Control', 'no-store');
            if (!clientOrigins.includes(request.headers.origin)) {
                return next(new AppError({ statusCode: 403, code: 'CORS_ORIGIN_DENIED', message: 'The request origin is not allowed' }));
            }
            next();
        },
        exchangeVerifiedPersonalNumber: async (request, response) => {
            if (request.body !== undefined || request.headers['transfer-encoding']
                || Number(request.headers['content-length'] || 0) > 0 || Object.keys(request.query).length) {
                throw new AppError({ statusCode: 400, code: 'LOGIN_BODY_NOT_ACCEPTED', message: 'Use an empty organizational login request' });
            }
            const data = await personalNumberSessionService.loginWithPersonalNumber(await readWindowsLogin(request));
            response.json({ success: true, data });
        },
        renewVerifiedPersonalNumber: async (request, response) => {
            const data = await personalNumberSessionService.renew(request.body, await readWindowsLogin(request));
            response.json({ success: true, data });
        },
        logoutVerifiedPersonalNumber: async (request, response) => {
            const auth = await personalNumberSessionService.fromHttp(request, { forLogout: true });
            const data = await authenticatedIdentityService.logout(auth);
            response.json({ success: true, data });
        },
        exchangeSharePoint: async (request, response) => {
            response.setHeader('Cache-Control', 'no-store');
            const data = await sharePointSessionService.exchange(request, response);
            response.status(200).json({ success: true, data });
        },
        windowsProfile: (request, response) => {
            const { username, personalNumber } = request.auth;
            const { displayName, firstName = '', lastName = '' } = request.user;
            response.json({ username, personalNumber, displayName, firstName, lastName });
        },
        windowsBoundary: async (request, response) => {
            await windowsSessionService.checkBoundary(request);
            response.status(204).end();
        },
        exchangeWindows: async (request, response) => {
            response.setHeader('Cache-Control', 'no-store');
            try {
                const data = await windowsSessionService.exchange(request, response,
                    identity => authenticatedIdentityService.getAuthenticationState(identity));
                response.status(200).json({ success: true, data });
            } catch (error) {
                if (['WINDOWS_SESSION_INVALID', 'WINDOWS_SESSION_EXPIRED', 'ACCOUNT_SESSION_REVOKED'].includes(error.code)) {
                    windowsSessionService.clearCookie(response);
                }
                throw error;
            }
        },
        logoutWindows: async (request, response) => {
            const auth = await windowsSessionService.fromHttp(request, { allowRefresh: true });
            const data = await authenticatedIdentityService.logout(auth);
            windowsSessionService.clearCookie(response);
            response.status(200).json({ success: true, data });
        },
        logout: async (request, response) => {
            const result = await authenticatedIdentityService.logout(request.auth);
            sharePointSessionService?.clearCookie(response);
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
