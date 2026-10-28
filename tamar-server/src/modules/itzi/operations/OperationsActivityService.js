const { createHash } = require('node:crypto');
const factory = require('../../../infrastructure/database/modelFactory.js');
const { Activity } = require('./operationsActivityModels.js');
const v = require('../validation.js');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const id = value => value == null ? null : String(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const DAY = 86400000;
function sequence(value) { if (!Number.isSafeInteger(value) || value < 1 || value >= Number.MAX_SAFE_INTEGER) v.fail(400, 'INVALID_ACTIVITY_SEQUENCE', 'A positive safe sequence is required'); return value; }
function command(action, sessionId, input) {
    v.keys(input, action === 'open' ? ['sessionId', 'sequence'] : action === 'state' ? ['sequence', 'state', 'workingReason'] : ['sequence']);
    sessionId = action === 'open' ? input.sessionId : sessionId;
    if (typeof sessionId !== 'string' || !uuid.test(sessionId)) v.fail(400, 'INVALID_PRESENCE_SESSION_ID', 'A new UUID session identifier is required');
    sequence(input.sequence);
    if (action === 'open' && input.sequence !== 1) v.fail(400, 'INVALID_ACTIVITY_SEQUENCE', 'New sessions start at sequence 1');
    if (action === 'state') {
        if (!['VIEWING', 'WORKING'].includes(input.state)) v.fail(400, 'INVALID_ACTIVITY_STATE', 'State must be VIEWING or WORKING');
        if (input.state === 'WORKING' && input.workingReason !== 'EXPLICIT_TREATMENT_MODE') v.fail(400, 'WORKING_REASON_REQUIRED', 'WORKING requires explicit treatment mode');
        if (input.state === 'VIEWING' && input.workingReason !== undefined) v.fail(400, 'INVALID_WORKING_REASON', 'VIEWING has no treatment reason');
    }
    return { sessionId: sessionId.toLowerCase(), sequence: input.sequence, fingerprint: v.fingerprint([action, input]), state: action === 'state' ? input.state : 'VIEWING' };
}
function groupProfessionals(sessions) {
    const grouped = new Map();
    for (const row of sessions) {
        const old = grouped.get(row.identityKey);
        const newer = !old || new Date(row.identity.issuedAt) >= new Date(old.issuedAt);
        grouped.set(row.identityKey, { key: row.identityKey, displayName: newer ? row.displayName : old.displayName,
            issuedAt: newer ? row.identity.issuedAt : old.issuedAt,
            state: row.state === 'WORKING' || old?.state === 'WORKING' ? 'WORKING' : 'VIEWING' });
    }
    return [...grouped.values()].sort((a, b) => a.key.localeCompare(b.key));
}
class OperationsActivityService {
    constructor({ access, transactionRunner, config, onChanged, logger, clock = () => new Date() }) {
        Object.assign(this, { access, transactionRunner, config, onChanged, logger, clock });
        this.pending = new Map(); this.closed = false;
    }
    now() { return new Date(this.clock()); }
    get timing() { return { heartbeatSeconds: this.config?.activity?.heartbeatSeconds || 15, ttlSeconds: this.config?.activity?.ttlSeconds || 60, sweepSeconds: this.config?.activity?.sweepSeconds || 5 }; }
    async models(resource) {
        const options = { requireReady: true };
        return { View: await factory.modelForEnvironment('OperationsProfessionalView', resource.storageEnvironmentId, options),
            Presence: await factory.modelForEnvironment('OperationsPresenceSession', resource.storageEnvironmentId, options),
            State: await factory.modelForEnvironment('OperationsActivityState', resource.storageEnvironmentId, options) };
    }
    base(resource) { return { resourceId: resource.resourceId, environmentId: resource.storageEnvironmentId, systemId: resource.intake?.systemId || resource.systemId }; }
    canonicalTarget(resource) { return resource.intake ? { type: 'intake', targetId: resource.intake._id } : { type: 'inquiry', targetId: resource.ticket?._id || resource.id }; }
    async fence(resource, models, session, create = false) {
        return models.State.findOneAndUpdate({ resourceId: resource.resourceId }, {
            ...(create ? { $setOnInsert: { ...this.base(resource), ...this.canonicalTarget(resource), version: 0, fingerprint: '', totalUniqueProfessionals: 0, activeCount: 0, nextExpiryAt: null, updatedAt: this.now() } } : {}),
            $inc: { fence: 1 }
        }, { session, upsert: create, returnDocument: 'after', setDefaultsOnInsert: false, runValidators: true });
    }
    sessionDto(row) { return { sessionId: row.sessionId, sequence: row.sequence, state: row.state, status: row.status, expiresAt: row.expiresAt, serverTime: this.now(), heartbeatSeconds: this.timing.heartbeatSeconds }; }
    async mutate(context, type, targetId, action, sessionId, input) {
        const cmd = command(action, sessionId, input);
        const result = await this.access.transaction(context, type, targetId, { scope: 'professional:activity' }, async (resource, session) => {
            const models = await this.models(resource), now = this.now(), state = await this.fence(resource, models, session, action === 'open');
            if (!state) v.fail(404, 'PRESENCE_SESSION_NOT_FOUND', 'The presence session was not found');
            const filter = { resourceId: resource.resourceId, sessionId: cmd.sessionId };
            let row = await models.Presence.findOne(filter).session(session);
            if (row && (id(row.integrationClientId) !== id(context.client._id) || row.identityKey !== resource.professionalIdentity.key)) v.fail(404, 'PRESENCE_SESSION_NOT_FOUND', 'The presence session was not found');
            if (row && row.sequence === cmd.sequence && row.lastFingerprint === cmd.fingerprint) {
                if (row.status === 'ACTIVE' && row.expiresAt <= now) v.fail(409, 'PRESENCE_SESSION_ENDED', 'The presence session expired; open a new session');
                return { resource, response: this.sessionDto(row), changed: false };
            }
            if (row && cmd.sequence <= row.sequence) v.fail(409, 'ACTIVITY_SEQUENCE_CONFLICT', 'The message is stale or conflicts with this sequence');
            const expiry = new Date(Math.min(now.getTime() + this.timing.ttlSeconds * 1000, new Date(resource.professionalIdentity.expiresAt).getTime()));
            if (action === 'open') {
                if (row) v.fail(409, 'PRESENCE_SESSION_EXISTS', 'A session identifier cannot be reused');
                const personSessions = await models.Presence.countDocuments({ resourceId: resource.resourceId, identityKey: resource.professionalIdentity.key, status: 'ACTIVE', expiresAt: { $gt: now } }).session(session);
                const liveSessions = await models.Presence.countDocuments({ resourceId: resource.resourceId, status: 'ACTIVE', expiresAt: { $gt: now } }).session(session);
                if (personSessions >= 10 || liveSessions >= 200) v.fail(429, 'PRESENCE_SESSION_LIMIT', 'Too many active presence sessions for this resource');
                [row] = await models.Presence.create([{ ...this.base(resource), sessionId: cmd.sessionId, integrationClientId: context.client._id,
                    identityKey: resource.professionalIdentity.key, identity: resource.professionalIdentity, displayName: resource.professionalIdentity.displayName,
                    state: 'VIEWING', status: 'ACTIVE', sequence: 1, lastFingerprint: cmd.fingerprint, openedAt: now, expiresAt: expiry, purgeAt: new Date(expiry.getTime() + DAY) }], { session });
                await models.View.updateOne({ resourceId: resource.resourceId, identityKey: resource.professionalIdentity.key }, {
                    $setOnInsert: { ...this.base(resource), identityKey: resource.professionalIdentity.key, firstOpenedAt: now }
                }, { upsert: true, session, runValidators: true });
            } else {
                if (!row) v.fail(404, 'PRESENCE_SESSION_NOT_FOUND', 'The presence session was not found');
                if (row.status !== 'ACTIVE' || row.expiresAt <= now) v.fail(409, 'PRESENCE_SESSION_ENDED', 'This session has ended; open a new session');
                row.sequence = cmd.sequence; row.lastFingerprint = cmd.fingerprint;
                if (action === 'leave') { row.status = 'LEFT'; row.endedAt = now; row.expiresAt = now; row.purgeAt = new Date(now.getTime() + DAY); }
                else { row.expiresAt = expiry; row.purgeAt = new Date(expiry.getTime() + DAY); row.identity = resource.professionalIdentity; row.displayName = resource.professionalIdentity.displayName; if (action === 'state') row.state = cmd.state; }
                await row.save({ session });
            }
            const computed = await this.compute(resource, models, state, session);
            return { resource, response: this.sessionDto(row), changed: computed.changed };
        });
        if (result.changed) this.notify(result.resource);
        return result.response;
    }
    open(context, type, id, input) { return this.mutate(context, type, id, 'open', null, input); }
    heartbeat(context, type, id, sessionId, input) { return this.mutate(context, type, id, 'heartbeat', sessionId, input); }
    state(context, type, id, sessionId, input) { return this.mutate(context, type, id, 'state', sessionId, input); }
    leave(context, type, id, sessionId, input) { return this.mutate(context, type, id, 'leave', sessionId, input); }
    async compute(resource, models, aggregate, session) {
        const now = this.now();
        await models.Presence.updateMany({ resourceId: resource.resourceId, status: 'ACTIVE', expiresAt: { $lte: now } }, { $set: { status: 'EXPIRED', endedAt: now } }, { session });
        const rows = await models.Presence.find({ resourceId: resource.resourceId, status: 'ACTIVE', expiresAt: { $gt: now } }).session(session).lean();
        const live = [];
        for (const row of rows) {
            try {
                if (this.config?.enabled !== true) throw Object.assign(new Error('Disabled'), { statusCode: 403 });
                await this.access.professional({ client: { _id: row.integrationClientId }, professionalIdentity: row.identity }, aggregate.type, aggregate.targetId, { scope: 'professional:activity', session });
                live.push(row);
            } catch (error) {
                if (![401, 403, 404, 409, 503].includes(error.statusCode)) throw error;
                await models.Presence.updateOne({ _id: row._id, status: 'ACTIVE' }, { $set: { status: 'REVOKED', endedAt: now, expiresAt: now, purgeAt: new Date(now.getTime() + DAY) } }, { session });
            }
        }
        const total = await models.View.countDocuments({ resourceId: resource.resourceId }).session(session);
        const available = this.config?.enabled === true && Boolean(this.config?.identity) && total > 0;
        const professionals = available ? groupProfessionals(live) : [];
        const fingerprint = hash([available, total, professionals.map(p => [p.key, p.displayName, p.state])]);
        const changed = aggregate.fingerprint !== fingerprint;
        const nextExpiryAt = live.length ? new Date(Math.min(...live.map(row => new Date(row.expiresAt).getTime()))) : null;
        await models.State.updateOne({ _id: aggregate._id }, { $set: { fingerprint, totalUniqueProfessionals: total, activeCount: professionals.length, nextExpiryAt, updatedAt: now }, ...(changed ? { $inc: { version: 1 } } : {}) }, { session, runValidators: true });
        return { changed, available, totalUniqueProfessionals: available ? total : null, activeCount: available ? professionals.length : null,
            version: aggregate.version + Number(changed), asOf: now, nextExpiryAt, professionals: professionals.map(({ displayName, state }) => ({ displayName, state })) };
    }
    empty(resource) { return { type: resource.type, id: resource.id, linked: resource.linked, ...(resource.linked ? { resourceId: resource.resourceId, available: false, totalUniqueProfessionals: null, activeCount: null, version: 0, asOf: this.now(), nextExpiryAt: null } : {}) }; }
    async refresh(resource, { details = false, actorId } = {}) {
        if (!resource.linked) return this.empty(resource);
        const result = await this.access.run(resource, () => this.access.itzi.transaction(async session => {
            await require('../../users/services/UserLifecycleService.js').lockUserLifecycle(session);
            if (actorId) {
                resource = await this.access.internal(actorId, resource.type, resource.id, { session });
                if (!resource.linked) return null;
            }
            const models = await this.models(resource), aggregate = await this.fence(resource, models, session);
            return aggregate ? this.compute(resource, models, aggregate, session) : null;
        }));
        if (!result) return { ...this.empty(resource), ...(details ? { professionals: [] } : {}) };
        if (result.changed) this.notify(resource);
        const { changed, professionals, ...summary } = result;
        return { type: resource.type, id: resource.id, linked: true, resourceId: resource.resourceId, ...summary, ...(details ? { professionals } : {}) };
    }
    async summaries(actorId, targets) {
        const resources = await this.access.internalMany(actorId, targets), items = [];
        // One batch HTTP response for the authorized page. Identity names never
        // enter this response, even when the same service computed the count.
        for (const resource of resources) {
            try { items.push(await this.refresh(resource, { actorId })); }
            catch (error) { if (![403, 404].includes(error.statusCode)) throw error; }
        }
        return { items };
    }
    async detail(actorId, type, targetId) { return this.refresh(await this.access.internal(actorId, type, targetId), { details: true, actorId }); }
    notify(resource) {
        if (this.closed || typeof this.onChanged !== 'function') return;
        this.pending.set(resource.resourceId, resource);
        if (!this.notificationTimer) this.notificationTimer = setTimeout(() => {
            this.notificationTimer = null; const batch = [...this.pending.values()]; this.pending.clear();
            for (const item of batch) Promise.resolve(this.onChanged(item)).catch(error => this.logError('notify', error));
        }, 200).unref();
    }
    logError(operation, error) { this.logger?.error?.('operations.activity.reconciliation_failed', { operation, code: error.code || 'INTERNAL_ERROR' }); }
    tick() {
        if (this.sweeping || this.closed) return this.sweepPromise || Promise.resolve();
        this.sweeping = true;
        this.sweepPromise = (async () => {
            await factory.withDatabaseContext({ systemTask: 'ITZI_OPERATIONS_WORKER' }, async () => {
                const rows = Activity.find({ activeCount: { $gt: 0 } }).lean().cursor({ batchSize: 100 });
                for await (const row of rows) await this.refresh(await this.access.forSweep(row));
            });
        })().finally(() => { this.sweeping = false; this.sweepPromise = null; });
        return this.sweepPromise;
    }
    start() {
        if (this.timer) return;
        this.closed = false;
        this.timer = setInterval(() => this.tick().catch(error => this.logError('sweep', error)), this.timing.sweepSeconds * 1000).unref();
        this.tick().catch(error => this.logError('sweep', error));
    }
    async stop() { this.closed = true; clearInterval(this.timer); clearTimeout(this.notificationTimer); this.timer = null; this.notificationTimer = null; this.pending.clear(); await this.sweepPromise; }
}
module.exports = OperationsActivityService;
module.exports.command = command;
module.exports.groupProfessionals = groupProfessionals;
