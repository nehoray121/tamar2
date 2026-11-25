const cors = require('cors');
const express = require('express');
const helmet = require('helmet');
const { createHttpCorsOptions } = require('./config/socket.js');
const createErrorHandler = require('./shared/middleware/errorHandler.js');
const createAuthenticateAccessToken = require('./shared/middleware/authenticateAccessToken.js');
const createRequireEffectiveMembership = require('./shared/middleware/requireEffectiveMembership.js');
const requireActiveUser = require('./shared/middleware/requireActiveUser.js');
const requireProvisionedUser = require('./shared/middleware/requireProvisionedUser.js');
const notFound = require('./shared/middleware/notFound.js');
const requestId = require('./shared/middleware/requestId.js');
const createRequestLogger = require('./shared/middleware/requestLogger.js');
const createApiRouter = require('./api/routes/index.js');

const createApp = ({ config, logger, services }) => {
    const app = express();
    app.disable('x-powered-by');
    app.use(requestId);
    app.use(createRequestLogger(logger));
    app.use(helmet());
    app.use(cors(createHttpCorsOptions(config.clientOrigins)));
    app.use('/api/integrations/itzi/v2', express.json({ limit: 262144, inflate: false, verify: (req, _res, bytes) => { req.itziRawBody = Buffer.from(bytes); } }));
    app.use(express.json({ limit: config.jsonBodyLimit }));
    if (services?.itziService) app.use('/api/integrations/itzi/v2', require('./modules/itzi/http/windowsConnection.js').createWindowsConnectionGate(services.itziService, services.itziWindowsTrust));

    const authenticateAccessToken = services?.auth ? createAuthenticateAccessToken({
        accessTokenVerifier: services.auth.accessTokenVerifier,
        claimsMapper: services.auth.claimsMapper,
        personalNumberIdentityService: services.auth.personalNumberIdentityService,
        authenticatedIdentityService: services.auth.authenticatedIdentityService,
        logger
    }) : undefined;
    // Preview requests must not perform the normal first-login identity binding.
    // Token verification and all existing user/membership checks remain identical.
    const authenticateAccessTokenReadOnly = services?.auth ? createAuthenticateAccessToken({
        accessTokenVerifier: services.auth.accessTokenVerifier,
        claimsMapper: services.auth.claimsMapper,
        personalNumberIdentityService: services.auth.personalNumberIdentityService,
        authenticatedIdentityService: { resolveUser: auth => services.auth.authenticatedIdentityService.resolveUser(auth, { bindIfUnbound: false }) },
        logger
    }) : undefined;
    const requireEffectiveMembership = services?.auth
        ? createRequireEffectiveMembership({ scopeResolver: services.scopeResolver })
        : undefined;

    app.use('/api', createApiRouter({
        services,
        authenticateAccessToken,
        authenticateAccessTokenReadOnly,
        requireProvisionedUser,
        requireActiveUser,
        requireEffectiveMembership
    }));
    app.use(notFound);
    app.use(require('./modules/itzi/http/externalErrorHandler.js')({ logger }));
    app.use(createErrorHandler({ logger, nodeEnv: config.nodeEnv }));
    return app;
};

module.exports = createApp;
