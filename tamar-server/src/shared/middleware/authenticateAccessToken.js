const AppError = require('../errors/AppError.js');

const createAuthenticateAccessToken = ({ accessTokenVerifier, claimsMapper, sharePointSessionService, personalNumberIdentityService, personalNumberSessionService, authenticatedIdentityService, windowsSessionService, logger }) => async (request, response, next, assertIdentity = null) => {
    response.setHeader('Cache-Control', 'no-store');
    try {
        if (windowsSessionService) {
            request.auth = await windowsSessionService.fromHttp(request);
        } else if (personalNumberSessionService) {
            request.auth = await personalNumberSessionService.fromHttp(request);
        } else if (personalNumberIdentityService) {
            const initialPersonalNumber = authenticatedIdentityService.sharePointCompatibility && assertIdentity
                ? request.body?.personalNumber : undefined;
            request.auth = personalNumberIdentityService.fromHttp(request, initialPersonalNumber);
        } else if (sharePointSessionService) {
            request.auth = sharePointSessionService.fromHttp(request);
        } else {
            if (!accessTokenVerifier || !claimsMapper) {
                throw new AppError({ statusCode: 401, code: 'AUTHENTICATION_REQUIRED',
                    message: 'A trusted server-side organizational identity is required' });
            }
            const token = accessTokenVerifier.extractFromHttpRequest(request);
            const { claims } = await accessTokenVerifier.verify(token);
            request.auth = claimsMapper.mapVerifiedClaims(claims, token);
        }
        // In number-only mode this checks transport consistency, not identity proof.
        // In token mode it compares against the verified claim before account binding.
        if (assertIdentity) assertIdentity(request.auth);
        request.user = await authenticatedIdentityService.resolveUser(request.auth);
        if ((personalNumberIdentityService || windowsSessionService || personalNumberSessionService) && request.user) {
            request.auth = Object.freeze({ ...request.auth,
                displayName: request.user.displayName, email: request.user.email,
                ...(personalNumberSessionService ? { personalNumber: request.user.personalNumber } : {}) });
        }
        logger.info(personalNumberIdentityService ? 'identification.asserted' : 'authentication.succeeded', {
            requestId: request.id, provider: request.auth.provider, provisioned: Boolean(request.user),
            ...(personalNumberIdentityService ? { identityAssurance: 'client-asserted' } : {})
        });
        if (request.user) {
            require('../../infrastructure/database/modelFactory.js').withActorDatabaseContext(request.user._id, next);
        } else {
            // An identified but unprovisioned requester may browse requestable scopes;
            // existing access-request authorization still governs every write.
            require('../../infrastructure/database/modelFactory.js').withDatabaseContext({ systemTask: 'ACCESS_OPTIONS' }, next);
        }
    } catch (error) {
        logger.warn(personalNumberIdentityService ? 'identification.failed' : 'authentication.failed', {
            requestId: request.id, reason: error.safeReason || error.code || 'unknown'
        });
        next(error);
    }
};

module.exports = createAuthenticateAccessToken;
