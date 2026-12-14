const { Server: SocketServer } = require('socket.io');
const { randomUUID } = require('node:crypto');
const { createSocketOptions } = require('../../config/socket.js');
const { ROLES } = require('../../shared/auth/policy/constants.js');
const SocketAuthorization = require('./SocketAuthorization.js');

const dataRoomForMembership = (membership) => {
    if (!membership) return null;

    if (membership.role === ROLES.SUPER_ADMIN && membership.systemId) {
        return `system:${membership.systemId}`;
    }

    if (
        ROLES.ENVIRONMENT_ADMIN
        && membership.role === ROLES.ENVIRONMENT_ADMIN
        && membership.environmentId
    ) {
        return `environment:${membership.environmentId}`;
    }

    if (membership.role === ROLES.SYSTEM_ADMIN && membership.subEnvironmentId) {
        return `subEnvironment:${membership.subEnvironmentId}`;
    }

    if (
        [ROLES.ROOM_MANAGER, ROLES.ROOM_USER].includes(membership.role)
        && membership.roomId
    ) {
        return `room:${membership.roomId}`;
    }

    return null;
};

const reviewerRoomForMembership = (membership) => {
    if (!membership) return null;

    if (membership.role === ROLES.SUPER_ADMIN && membership.systemId) {
        return `reviewer:system:${membership.systemId}`;
    }

    if (
        ROLES.ENVIRONMENT_ADMIN
        && membership.role === ROLES.ENVIRONMENT_ADMIN
        && membership.environmentId
    ) {
        return `reviewer:environment:${membership.environmentId}`;
    }

    if (membership.role === ROLES.SYSTEM_ADMIN && membership.subEnvironmentId) {
        return `reviewer:subEnvironment:${membership.subEnvironmentId}`;
    }

    if (membership.role === ROLES.ROOM_MANAGER && membership.roomId) {
        return `reviewer:room:${membership.roomId}`;
    }

    return null;
};

const organizationRoomsForAccess = (access) => {
    const rooms = new Set();

    if (access?.isActive && access.global) {
        for (const systemId of access.systemIds) {
            rooms.add(`system:${systemId}`);
            rooms.add(`reviewer:system:${systemId}`);
        }
    }
    for (const membership of access?.memberships || []) {
        const dataRoom = dataRoomForMembership(membership);
        const reviewerRoom = reviewerRoomForMembership(membership);
        if (dataRoom) rooms.add(dataRoom);
        if (reviewerRoom) rooms.add(reviewerRoom);
    }

    return [...rooms];
};

const joinOrganizationRooms = async (socket, access) => {
    const rooms = organizationRoomsForAccess(access);
    await Promise.all(rooms.map((room) => socket.join(room)));
    return rooms;
};

const scheduleTokenExpiry = (socket, expiresAt, toleranceSeconds) => {
    const expirationTime = expiresAt instanceof Date
        ? expiresAt.getTime()
        : new Date(expiresAt).getTime();

    if (!Number.isFinite(expirationTime)) return;

    const disconnectAt = expirationTime + Number(toleranceSeconds || 0) * 1000;

    const expire = () => {
        try {
            socket.emit('auth:token-expired', {
                expiresAt: new Date(expirationTime).toISOString()
            });
        } catch {}

        const timer = setTimeout(() => {
            socket.disconnect(true);
        }, 25);
        timer.unref?.();
        socket.data.tokenExpiryTimer = timer;
    };

    const arm = () => {
        const remaining = disconnectAt - Date.now();
        if (remaining <= 0) {
            expire();
            return;
        }

        const timer = setTimeout(
            arm,
            Math.min(remaining, 2147483647)
        );
        timer.unref?.();
        socket.data.tokenExpiryTimer = timer;
    };

    arm();
};

const initializeSocket = ({ httpServer, config, logger, services }) => {
    const windows = services?.auth?.windowsSessionService;
    const personalNumberSession = services?.auth?.personalNumberSessionService;
    const options = createSocketOptions(config.clientOrigins);
    if (windows) {
        delete options.cors;
        options.transports = ['polling'];
    }
    const io = new SocketServer(httpServer, options);

    // A polling session ID is transport state. Each poll and POST must still
    // present a fresh IIS proof for the principal that opened that session.
    const engineIdentities = new Map();
    const windowsSockets = new Map();
    if (windows) {
        const { assertWindowsRequestOrigin } = require('../../shared/auth/windowsTransport.js');
        io.engine.use(async (request, response, next) => {
            request.id = randomUUID();
            response.setHeader('X-Request-Id', request.id);
            response.setHeader('Cache-Control', 'no-store');
            try {
                assertWindowsRequestOrigin(request, config.clientOrigins);
                request.windowsAuth = await windows.fromHttp(request);
                const sid = request._query.sid;
                const established = engineIdentities.get(sid);
                if (sid && (!established || established.sessionId !== request.windowsAuth.sessionId
                    || established.sid !== request.windowsAuth.sid
                    || established.personalNumber !== request.windowsAuth.personalNumber)) throw new Error('Windows transport identity mismatch');
                const connected = sid && windowsSockets.get(sid);
                if (connected && request.windowsAuth.tokenExpiresAt > connected.data.auth.tokenExpiresAt) {
                    connected.data.auth = request.windowsAuth;
                    clearTimeout(connected.data.tokenExpiryTimer);
                    scheduleTokenExpiry(connected, request.windowsAuth.tokenExpiresAt, 0);
                }
                next();
            } catch (error) {
                logger.warn('socket.windows_request_denied', { requestId: request.id, reason: error.code || 'WINDOWS_TRANSPORT_IDENTITY_MISMATCH' });
                response.writeHead(error.statusCode || 403, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ code: error.code || 'WINDOWS_TRANSPORT_IDENTITY_MISMATCH' }));
            }
        });
        io.engine.on('connection', transport => {
            engineIdentities.set(transport.id, transport.request.windowsAuth);
            transport.once('close', () => engineIdentities.delete(transport.id));
        });
    }

    const socketAuthorization = new SocketAuthorization({
        io, scopeResolver: services?.scopeResolver, organizationRoomsForAccess
    });
    io.refreshUserAccess = (userId) => socketAuthorization.refreshUserAccess(userId);
    io.operationsAuthorizationRevision = () => socketAuthorization.revision;

    if (services?.auth) {
        services.auth.authenticatedIdentityService.onSessionRevoked = key => {
            if (!key) return;
            for (const socket of io.sockets.sockets.values()) {
                if (socket.data.auth?.sessionRevocationKey === key) socket.disconnect(true);
            }
        };
        io.use(async (socket, next) => {
            try {
                let auth;
                if (windows) {
                    auth = socket.request.windowsAuth;
                } else if (personalNumberSession) {
                    auth = await personalNumberSession.fromSocket(socket);
                } else if (services.auth.personalNumberIdentityService) {
                    auth = services.auth.personalNumberIdentityService.fromSocket(socket);
                } else if (services.auth.sharePointSessionService) {
                    auth = services.auth.sharePointSessionService.fromSocket(socket);
                } else {
                    if (!services.auth.accessTokenVerifier || !services.auth.claimsMapper) throw new Error('No verified identity provider');
                    const token = services.auth.accessTokenVerifier.extractFromSocket(socket);
                    const { claims } = await services.auth.accessTokenVerifier.verify(token);
                    auth = services.auth.claimsMapper.mapVerifiedClaims(claims, token);
                }
                const user = await services.auth.authenticatedIdentityService
                    .resolveUser(auth);

                if (user && !user.isActive) throw new Error('disabled');

                socket.data.auth = auth;
                if (user) socket.data.userId = String(user._id);

                await socket.join(
                    services.auth.personalNumberService.identityRoom(auth)
                );

                if (user) {
                    await socket.join(`user:${user._id}`);

                    await socketAuthorization.joinCurrentAccess(socket, user._id);

                    socket.data.organizationAccessLoadedAt = (
                        new Date().toISOString()
                    );
                }

                // Recheck current DB activity; signed mode also checks a logout
                // committed while this handshake joined rooms.
                const currentUser = await services.auth.authenticatedIdentityService.resolveUser(auth);
                if (user && (!currentUser?.isActive || String(currentUser._id) !== String(user._id))) throw new Error('disabled');
                if (windows || !services.auth.personalNumberIdentityService) {
                    scheduleTokenExpiry(socket, auth.tokenExpiresAt,
                        windows || personalNumberSession || services.auth.sharePointSessionService ? 0 : config.auth.clockToleranceSeconds);
                }
                next();
            } catch (error) {
                logger.warn(services.auth.personalNumberIdentityService ? 'socket.identification_failed' : 'socket.authentication_failed', {
                    socketId: socket.id,
                    identityAssurance: services.auth.personalNumberIdentityService ? 'client-asserted' : undefined,
                    reason: error.safeReason || error.code || 'invalid'
                });
                next(new Error('AUTHENTICATION_REQUIRED'));
            }
        });
    }

    io.on('connection', (socket) => {
        if (windows) windowsSockets.set(socket.conn.id, socket);
        logger.info('socket.connected', {
            socketId: socket.id,
            userId: socket.data.userId
        });

        socket.on('disconnect', (reason) => {
            if (windows) windowsSockets.delete(socket.conn.id);
            if (socket.data.tokenExpiryTimer) {
                clearTimeout(socket.data.tokenExpiryTimer);
                socket.data.tokenExpiryTimer = null;
            }

            logger.info('socket.disconnected', {
                socketId: socket.id,
                userId: socket.data.userId,
                reason
            });
        });
    });

    return io;
};

const closeSocket = (io) => new Promise((resolve) => {
    if (!io) {
        resolve();
        return;
    }

    for (const socket of io.sockets.sockets.values()) {
        if (socket.data.tokenExpiryTimer) {
            clearTimeout(socket.data.tokenExpiryTimer);
        }
    }

    io.close(() => resolve());
});

module.exports = {
    closeSocket,
    initializeSocket,
    scheduleTokenExpiry,
    joinOrganizationRooms,
    organizationRoomsForAccess,
    dataRoomForMembership,
    reviewerRoomForMembership
};
