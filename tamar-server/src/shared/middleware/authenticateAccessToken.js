const createAuthenticateAccessToken = ({ accessTokenVerifier, claimsMapper, authenticatedIdentityService, logger }) => async (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    try {
        const token = accessTokenVerifier.extractFromHttpRequest(request);
        const { claims } = await accessTokenVerifier.verify(token);
        request.auth = claimsMapper.mapVerifiedClaims(claims);
        request.user = await authenticatedIdentityService.resolveUser(request.auth);
        logger.info('authentication.succeeded', { requestId: request.id, provider: request.auth.provider, provisioned: Boolean(request.user) });
        if (request.user) {
            require('../../infrastructure/database/modelFactory.js').withActorDatabaseContext(request.user._id, next);
        } else {
            // An authenticated but unprovisioned user may browse requestable scopes;
            // existing access-request authorization still governs every write.
            require('../../infrastructure/database/modelFactory.js').withDatabaseContext({ systemTask: 'ACCESS_OPTIONS' }, next);
        }
    } catch (error) {
        logger.warn('authentication.failed', { requestId: request.id, reason: error.safeReason || error.code || 'unknown' });
        next(error);
    }
};

module.exports = createAuthenticateAccessToken;
