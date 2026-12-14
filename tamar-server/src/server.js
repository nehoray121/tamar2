const inheritedPort = process.env.PORT;
const inheritedIisnodeVersion = process.env.IISNODE_VERSION;
require('./config/loadActiveEnv.js');

const { createServer } = require('node:http');
const createApp = require('./app.js');
const { connectToDatabase, disconnectFromDatabase } = require('./infrastructure/database/database.js');
const { loadEnvironment } = require('./config/env.js');
const { createLogger } = require('./config/logger.js');
const { closeSocket, initializeSocket } = require('./infrastructure/socket/initializeSocket.js');
const createServiceContainer = require('./infrastructure/bootstrap/createServiceContainer.js');

const { ensureSlaStorage } = require('./modules/sla/slaSchemas.js');
const SlaWorker = require('./modules/sla/SlaWorker.js');
const CustomerNotificationWorker = require('./modules/customerNotifications/CustomerNotificationWorker.js');
let slaWorker;
let stopManagementReports;
let customerNotificationWorker;
let itziOperations;
let config;
let logger;
let httpServer;
let io;
let shuttingDown = false;
const httpRequests = new Map();

// Node's closeIdleConnections leaves browser preconnects (no first request)
// open. Drain those as well, while allowing in-flight responses to finish.
const trackHttpConnections = (server) => {
    server.on('connection', socket => {
        if (shuttingDown) { socket.destroy(); return; }
        httpRequests.set(socket, 0);
        socket.once('close', () => httpRequests.delete(socket));
    });
    server.prependListener('upgrade', (_request, socket) => httpRequests.delete(socket));
    server.prependListener('request', (request, response) => {
        const socket = request.socket;
        if (!httpRequests.has(socket)) return;
        httpRequests.set(socket, httpRequests.get(socket) + 1);
        response.once('close', () => {
            if (!httpRequests.has(socket)) return;
            const remaining = httpRequests.get(socket) - 1;
            httpRequests.set(socket, remaining);
            if (shuttingDown && !remaining) socket.end();
        });
    });
};

const listen = (server, port, host) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
    });
});

const stopHttpServer = (server) => new Promise((resolve, reject) => {
    if (!server?.listening) {
        resolve();
        return;
    }

    server.close((error) => {
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
        else resolve();
    });
    server.closeIdleConnections?.();
});

const shutdown = async (reason, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;

    const activeLogger = logger || createLogger('info');
    activeLogger.info('shutdown.started', { reason, pid: process.pid });

    const timeout = setTimeout(() => {
        activeLogger.error('shutdown.timeout', { reason });
        process.exit(1);
    }, config?.shutdownTimeoutMs ?? 10_000);
    timeout.unref();

    try {
        for (const [socket, active] of httpRequests) {
            if (!active) socket.destroy();
        }
        // Socket.IO closes its attached HTTP server as part of close().
        if (io) await closeSocket(io);
        else await stopHttpServer(httpServer);
        await stopManagementReports?.();
        await customerNotificationWorker?.stop();
        await itziOperations?.activity.stop();
        itziOperations?.realtimePublisher.stop();
        await slaWorker?.stop();
        await disconnectFromDatabase();
        clearTimeout(timeout);
        activeLogger.info('shutdown.completed', { reason });
        process.exit(exitCode);
    } catch (error) {
        clearTimeout(timeout);
        activeLogger.error('shutdown.failed', { reason, error });
        process.exit(1);
    }
};

const start = async () => {
    try {
        config = loadEnvironment({ loadDotenv: false });
        const iisNativeRuntime = config.auth.personalNumberSession ? Object.freeze({
            platform: process.platform,
            nodeEnv: config.nodeEnv,
            authMode: config.auth.mode,
            pipe: inheritedPort,
            iisnodeVersion: inheritedIisnodeVersion,
            domain: process.env.TAMAR_WINDOWS_AUTH_DOMAIN,
            key: process.env.TAMAR_IIS_IDENTITY_KEY,
            programData: process.env.ProgramData
        }) : undefined;
        const iisIdentity = iisNativeRuntime
            ? require('./shared/auth/iisWindowsLogin.js').createIisLoginListener({
                ...iisNativeRuntime,
                loginDomain: process.env.TAMAR_LOGIN_WINDOWS_AUTH_DOMAIN
            })
            : null;
        const listenTarget = config.auth.windows
            ? require('./shared/auth/windowsTransport.js').requireIisPipe(inheritedPort)
            : iisIdentity?.pipe ?? config.port;
        const slaWorkerMode = process.env.TAMAR_SLA_WORKER_MODE || 'embedded';
        if (!['embedded', 'external'].includes(slaWorkerMode)) throw new Error('TAMAR_SLA_WORKER_MODE must be embedded or external');
        logger = createLogger(config.logLevel, { includeStack: config.nodeEnv !== 'production' });
        if (config.itzi.configurationError) {
            logger.error('itzi.configuration_disabled', { reason: config.itzi.configurationError });
        }

        logger.info('server.starting', {
            environment: config.nodeEnv,
            database: config.mongodbDatabase
        });

        await connectToDatabase(config, logger);

        await ensureSlaStorage();
        const services = createServiceContainer({ config, logger });
        itziOperations = services.itziOperations;
        const app = createApp({ config, logger, services, iisNativeRuntime });
        httpServer = createServer(app);
        iisIdentity?.attachTo(httpServer);
        io = initializeSocket({ httpServer, config, logger, services });
        trackHttpConnections(httpServer);
        services.realtimePublisher?.setIo(io);
services.organizationRealtimePublisher?.setIo(io);
        services.tickets?.realtimePublisher?.setIo(io);
        services.tickets?.assignmentRealtimePublisher?.setIo(io);
        services.tickets?.transferRealtimePublisher?.setIo(io);
        services.tickets?.messageRealtimePublisher?.setIo(io);
        services.tickets?.boardRealtimePublisher?.setIo(io);
        itziOperations?.realtimePublisher.setIo(io);

        await listen(httpServer, listenTarget, config.auth.sharePointCompatibility ? '127.0.0.1' : undefined);
        if (config.itzi?.enabled) itziOperations?.activity.start();
        customerNotificationWorker = new CustomerNotificationWorker({ logger });
        customerNotificationWorker.start();
        stopManagementReports = require('./modules/analytics/managementCenter.js').schedule(services.analyticsService, logger);
        logger.info('customer_email.runtime.ready', { mode: customerNotificationWorker.config.mode, intervalMs: customerNotificationWorker.config.pollMs });
        if (slaWorkerMode === 'embedded') {
            slaWorker = new SlaWorker({ logger });
            slaWorker.start();
        }
        logger.info('sla.runtime.ready', { intervalMs: 300000, mode: slaWorkerMode });
        logger.info('server.listening', {
            pid: process.pid,
            ...(config.auth.windows || iisIdentity ? { transport: 'iisnode-pipe' } : { port: config.port }),
            environment: config.nodeEnv
        });
    } catch (error) {
        const activeLogger = logger || createLogger('info');
        activeLogger.error('server.startup_failed', { error });
        await stopManagementReports?.();
        await customerNotificationWorker?.stop().catch(() => undefined);
        await itziOperations?.activity.stop();
        itziOperations?.realtimePublisher.stop();
        await disconnectFromDatabase().catch(() => undefined);
        process.exit(1);
    }
};

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
if (typeof process.send === 'function') {
    process.once('message', (message) => {
        if (['system:smoke-shutdown', 'system:local-shutdown'].includes(message?.type)) {
            void shutdown(message.type);
        }
    });
}
process.once('unhandledRejection', (error) => {
    (logger || createLogger('info')).error('process.unhandled_rejection', { error: error instanceof Error ? error : new Error(String(error)) });
    void shutdown('unhandledRejection', 1);
});
process.once('uncaughtException', (error) => {
    (logger || createLogger('info')).error('process.uncaught_exception', { error });
    void shutdown('uncaughtException', 1);
});

void start();
