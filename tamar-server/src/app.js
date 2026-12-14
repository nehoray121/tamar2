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

const createApp = ({ config, logger, services, iisNativeRuntime }) => {
    const app = express();
    app.disable('x-powered-by');
    app.use(requestId);
    app.use(createRequestLogger(logger));
    app.use(helmet());
    const { prefix, issueReport, workUpdate, windowsOperationsAvailable } = require('./modules/itzi/http/windowsContract.js');
    if (services?.itziService?.config?.enabled && services.itziService.config.supportV22Enabled && services.itziService.config.windowsOperations) {
        logger.warn('itzi.windows_operations_blocked', { reason: 'SUPPORT_DIRECTOR_CATALOG_CONFLICT' });
    }
    const capture = (req, _res, bytes) => { req.itziRawBody = bytes; };
    const intakeJson = express.json({ limit: 262144, inflate: false, verify: capture });
    const workJson = express.json({ limit: 12 * 1024 * 1024 + 262144, inflate: false, verify: capture });
    const reportHtml = express.raw({ type: 'text/html', limit: 2 * 1024 * 1024, inflate: false, verify: capture });
    app.use(prefix, (req, res, next) => {
        if (req.method === 'POST' && services?.itziService?.config?.windowsReports && issueReport.test(req.path)) return reportHtml(req, res, next);
        if (req.method === 'POST' && services?.itziService && windowsOperationsAvailable(services.itziService.config) && workUpdate.test(req.path)) return workJson(req, res, next);
        return intakeJson(req, res, next);
    });
    if (services?.itziService) app.use(prefix, require('./modules/itzi/http/windowsConnection.js').createWindowsConnectionGate(services.itziService, {
        ...services.itziWindowsTrust,
        ...(iisNativeRuntime && { nativeOptions: { ...services.itziWindowsTrust?.nativeOptions, runtime: iisNativeRuntime } }),
        useIisIdentity: config.nodeEnv === 'production' && Boolean(config.auth?.personalNumberSession)
    }));
    const corsOptions = createHttpCorsOptions(config.clientOrigins);
    const httpCors = cors(corsOptions);
    const sessionCors = cors({ ...corsOptions, exposedHeaders: [...corsOptions.exposedHeaders, 'Content-Disposition'] });
    const AppError = require('./shared/errors/AppError.js');
    const { isUserPath, assertWindowsRequestOrigin } = require('./shared/auth/windowsTransport.js');
    app.use((req, res, next) => {
        if (!isUserPath(req.originalUrl)) return httpCors(req, res, next);
        if (config.auth?.personalNumberSession) return sessionCors(req, res, next);
        if (!config.auth?.windows) return httpCors(req, res, next);
        // The IIS CORS module serves preflights before Windows authentication.
        // Node checks the request independently and leaves response CORS headers to IIS.
        res.setHeader('Cache-Control', 'no-store');
        assertWindowsRequestOrigin(req, config.clientOrigins);
        if (req.method === 'OPTIONS') return next(new AppError({
            statusCode: 403, code: 'WINDOWS_PREFLIGHT_NOT_HANDLED', message: 'IIS must handle Windows API preflight'
        }));
        next();
    });
    app.use(express.json({ limit: config.jsonBodyLimit }));

    const authenticateAccessToken = services?.auth ? createAuthenticateAccessToken({
        accessTokenVerifier: services.auth.accessTokenVerifier,
        windowsSessionService: services.auth.windowsSessionService,
        personalNumberSessionService: services.auth.personalNumberSessionService,
        claimsMapper: services.auth.claimsMapper,
        sharePointSessionService: services.auth.sharePointSessionService,
        personalNumberIdentityService: services.auth.personalNumberIdentityService,
        authenticatedIdentityService: services.auth.authenticatedIdentityService,
        logger
    }) : undefined;
    // Preview requests must not perform the normal first-login identity binding.
    // Token verification and all existing user/membership checks remain identical.
    const authenticateAccessTokenReadOnly = services?.auth ? createAuthenticateAccessToken({
        accessTokenVerifier: services.auth.accessTokenVerifier,
        windowsSessionService: services.auth.windowsSessionService,
        personalNumberSessionService: services.auth.personalNumberSessionService,
        claimsMapper: services.auth.claimsMapper,
        sharePointSessionService: services.auth.sharePointSessionService,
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
        clientOrigins: config.clientOrigins,
        requireEffectiveMembership
    }));
    app.use(notFound);
    app.use(require('./modules/itzi/http/externalErrorHandler.js')({ logger }));
    app.use(createErrorHandler({ logger, windowsAuthentication: Boolean(config.auth?.windows || config.auth?.personalNumberSession) }));
    return app;
};

module.exports = createApp;
