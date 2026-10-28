/** Metadata invalidation only. Each recipient is checked against current target access. */
class OperationsRealtimePublisher {
    constructor({ access }) { this.access = access; this.pending = new Map(); }
    setIo(io) { this.io = io; }
    changed(event, resource) {
        if (!this.io || !['itzi:activity-changed', 'itzi:reports-changed'].includes(event)) return;
        this.pending.set(`${event}:${resource.resourceId}`, { event, resource });
        if (!this.timer) this.timer = setTimeout(() => {
            this.timer = null;
            const events = [...this.pending.values()]; this.pending.clear();
            for (const entry of events) this.publish(entry).catch(() => {});
        }, 100).unref();
    }
    async publish({ event, resource }) {
        const io = this.io;
        if (!io) return;
        for (const socket of io.sockets.sockets.values()) {
            const userId = socket.data?.userId;
            if (!userId || !socket.connected) continue;
            const revision = io.operationsAuthorizationRevision?.();
            try {
                const current = await this.access.internal(userId, resource.type, resource.id);
                if ((current.linked && current.resourceId !== resource.resourceId) || !socket.connected) continue;
                if (revision !== io.operationsAuthorizationRevision?.()) continue;
                // An authorized inquiry viewer also needs to remove the badge
                // immediately when its manual binding is revoked.
                socket.emit(event, { resourceId: current.resourceId || resource.resourceId, type: current.type, id: current.id });
            } catch { /* Revoked, inaccessible, or unavailable resources fail closed. */ }
        }
    }
    stop() { clearTimeout(this.timer); this.timer = null; this.pending.clear(); this.io = null; }
}
module.exports = OperationsRealtimePublisher;
