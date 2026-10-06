const isOrganizationRoom = (room) => /^(?:reviewer:)?(?:system|environment|subEnvironment|room):/.test(room);

/** Revalidate on authorization changes, never on every published event. */
class SocketAuthorization {
    constructor({ io, scopeResolver, organizationRoomsForAccess }) {
        Object.assign(this, { io, scopeResolver, organizationRoomsForAccess });
        this.revision = 0;
        this.pending = new Map();
    }

    socketsForUser(userId) {
        return [...this.io.sockets.sockets.values()].filter(
            (socket) => socket.data.userId === String(userId)
        );
    }

    leaveOrganizationRooms(socket) {
        // Keep the socket, verified identity and user/session channels intact.
        return Promise.all([...socket.rooms]
            .filter(isOrganizationRoom)
            .map((room) => socket.leave(room)));
    }

    refreshUserAccess(userId) {
        const key = String(userId);
        this.revision += 1;
        const previous = this.pending.get(key);
        const entry = {};
        this.pending.set(key, entry);
        // The local Socket.IO adapter removes channels synchronously, before
        // the first database await. Never retain stale data subscriptions.
        const leaving = this.socketsForUser(key).map(
            (socket) => this.leaveOrganizationRooms(socket)
        );
        entry.promise = (async () => {
            try {
                await Promise.all(leaving);
                await previous?.promise.catch(() => undefined);
                if (this.pending.get(key) !== entry) return;
                const access = await this.scopeResolver.resolveEffectiveAccess(key);
                if (this.pending.get(key) !== entry) return;
                for (const socket of this.socketsForUser(key)) {
                    if (this.pending.get(key) !== entry) return;
                    if (!access.isActive) {
                        socket.disconnect(true);
                    } else {
                        await socket.join(this.organizationRoomsForAccess(access));
                    }
                }
            } catch (error) {
                // A failed lookup must fail closed, even if the mutation has
                // already committed and its notification is best-effort.
                this.socketsForUser(key).forEach((socket) => socket.disconnect(true));
                throw error;
            } finally {
                if (this.pending.get(key) === entry) this.pending.delete(key);
            }
        })();
        return entry.promise;
    }

    async joinCurrentAccess(socket, userId) {
        const key = String(userId);
        // A handshake that started before a revocation cannot join stale
        // channels after the connected-socket sweep has already completed.
        for (;;) {
            await this.pending.get(key)?.promise;
            const revision = this.revision;
            const access = await this.scopeResolver.resolveEffectiveAccess(key);
            if (revision !== this.revision || this.pending.has(key)) continue;
            if (!access.isActive) throw new Error('disabled');
            await socket.join(this.organizationRoomsForAccess(access));
            if (revision === this.revision && !this.pending.has(key)) return;
            await this.leaveOrganizationRooms(socket);
        }
    }
}

module.exports = SocketAuthorization;
