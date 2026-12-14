'use strict';
const mongoose = require('mongoose');
const { randomUUID, createHash } = require('node:crypto');
const AppError = require('../../shared/errors/AppError.js');
const OrganizationSetting = require('../settings/models/OrganizationSetting.js');
const Ticket = require('../tickets/models/Ticket.js');
const { createDefaultRoomSettings } = require('../settings/services/defaultRoomSettings.js');
const { removeRetiredSystemFields } = require('../settings/services/retiredSystemFields.js');
const { SlaPolicy, SlaEvent, SlaRuntime } = require('./slaSchemas.js');
const core = require('./slaCore.js');
const conflict = message => new AppError({ statusCode: 409, code: 'SLA_VERSION_CONFLICT', message });
const oid = value => new mongoose.Types.ObjectId(String(value));
const disabled = () => core.normalizePolicy({ mode: 'disabled' }, {});
const QUERY_LIMIT_MS = 10000;
const ACTIVATION_BUDGET_MS = 25000;
const selectedTicketFields = '_id originalRoomId currentRoomId status priority fieldValues createdAt closedAt version sla';
class SlaService {
    constructor({ settingsService, transactionRunner, ticketRepository, ticketAuthorizationService, realtimePublisher, logger }) {
        Object.assign(this, { settingsService, transactionRunner, ticketRepository, ticketAuthorizationService, realtimePublisher, logger });
    }
    async settingsContext(roomId, session) {
        const stored = await OrganizationSetting.findOne({ scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' })
            .session(session || null).lean().maxTimeMS(QUERY_LIMIT_MS).exec();
        return { value: removeRetiredSystemFields(stored?.value || createDefaultRoomSettings(roomId)), version: stored?.version || 0 };
    }
    policyValue(document, roomId) {
        return { ...disabled(), ...core.upgradeLegacyPriorityPolicy(document?.policy || {}), roomId: String(roomId), version: document?.version || 0 };
    }
    async policyModel(storageEnvironmentId, session) {
        return storageEnvironmentId ? require('../../infrastructure/database/modelFactory.js')
            .modelForEnvironment('TamarSlaPolicy', storageEnvironmentId, { session }) : SlaPolicy;
    }
    async readPolicy(roomId, session, storageEnvironmentId) {
        const model = await this.policyModel(storageEnvironmentId, session);
        const document = await model.findById(roomId).session(session || null).lean().maxTimeMS(QUERY_LIMIT_MS).exec();
        return this.policyValue(document, roomId);
    }
    async lockPolicy(roomId, session, storageEnvironmentId) {
        // Write fence: creation/reopening and policy activation cannot commit incompatible snapshots.
        const model = await this.policyModel(storageEnvironmentId, session);
        const document = await model.findOneAndUpdate({ _id: roomId }, {
            $setOnInsert: { roomId, version: 0, policy: disabled(), updatedBy: null }, $inc: { fence: 1 }
        }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false, session }).lean().exec();
        return this.policyValue(document, roomId);
    }
    async withSettingsGuard(roomId, settings, persist) {
        return this.transactionRunner.run(async session => {
            const active = await this.lockPolicy(roomId, session);
            try { core.assertPolicyFieldPreserved(active, settings); }
            catch (error) { throw new AppError({ statusCode: 409, code: 'SLA_FIELD_IN_USE', message: 'יש לעדכן או לכבות את מדיניות ה-SLA לפני מחיקת השדה, שינוי סוגו או שינוי האפשרויות שלו.', cause: error }); }
            return persist(session);
        });
    }
    async get(userId, roomId) {
        const lineage = await this.settingsService.authorize(userId, roomId);
        let canManage = false;
        try { await this.settingsService.authorize(userId, roomId, { write: true }); canManage = true; }
        catch (error) { if (error.statusCode !== 403) throw error; }
        const context = await this.settingsContext(roomId);
        const policy = await this.readPolicy(roomId, null, lineage.environment._id);
        const runtimeModel = canManage ? await require('../../infrastructure/database/modelFactory.js')
            .modelForEnvironment('TamarSlaRuntime', lineage.environment._id) : null;
        const runtime = runtimeModel ? await runtimeModel.findOne({ _id: 'sla-worker-v1', recordKind: 'SLA_WORKER' }).lean().exec() : null;
        return { policy, fields: core.eligibleFields(context.value), settingsVersion: context.version, canManage,
            baseTime: core.BASE_TIME, timeZone: core.TIME_ZONE, intervalMs: core.INTERVAL_MS, warningHours: 6,
            worker: runtime ? { lastSuccessAt: runtime.lastSuccessAt, lastFailureAt: runtime.lastFailureAt,
                backlog: runtime.backlog, processed: runtime.processed,
                stale: !runtime.lastSuccessAt || Date.now() - new Date(runtime.lastSuccessAt).getTime() > 3 * core.INTERVAL_MS } : null };
    }
    async buildPreview(roomId, candidate, context, previous, now, session) {
        const digest = createHash('sha256');
        digest.update(JSON.stringify([roomId, candidate, context.version, previous.version]));
        const counts = { affectedOpen: 0, within: 0, near: 0, breached: 0, missing: 0, none: 0 };
        const cursor = Ticket.find({ originalRoomId: roomId, status: 'OPEN' }).select(selectedTicketFields)
            .sort({ _id: 1 }).session(session || null).maxTimeMS(QUERY_LIMIT_MS).lean().cursor({ batchSize: 100 });
        const began = Date.now();
        try {
            for await (const ticket of cursor) {
                if (Date.now() - began > ACTIVATION_BUDGET_MS) throw new AppError({ statusCode: 503, code: 'SLA_PREVIEW_BUSY', message: 'הבדיקה חרגה מתקציב הזמן. לא הופעלה מדיניות חדשה; נסה שוב בזמן עומס נמוך יותר.' });
                const snapshot = core.takeSnapshot(ticket, { ...candidate, roomId, version: previous.version + 1 }, now);
                counts.affectedOpen++;
                counts[core.statusOf({ ...ticket, sla: snapshot }, now)]++;
                digest.update(JSON.stringify([String(ticket._id), ticket.version, core.fieldValue(ticket, candidate), ticket.sla?.identity || null]));
            }
        } finally { await cursor.close(); }
        return { ...counts, previewToken: digest.digest('hex'), expectedVersion: previous.version,
            settingsVersion: context.version, evaluatedAt: now.toISOString(), policy: candidate };
    }
    async preview(userId, roomId, input) {
        const { environment } = await this.settingsService.authorize(userId, roomId, { write: true });
        const context = await this.settingsContext(roomId);
        const previous = await this.readPolicy(roomId, null, environment._id);
        const candidate = core.normalizePolicy(input, context.value);
        return this.buildPreview(roomId, candidate, context, previous, new Date());
    }
    async activate(userId, roomId, input) {
        const { system, environment, subEnvironment } = await this.settingsService.authorize(userId, roomId, { write: true });
        if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0
            || !Number.isSafeInteger(input.settingsVersion) || input.settingsVersion < 0
            || typeof input.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(input.previewToken)) {
            throw core.failure('A current preview and explicit confirmation are required', 'SLA_PREVIEW_REQUIRED');
        }
        const result = await this.transactionRunner.run(async session => {
            const started = Date.now(); const now = new Date();
            const previous = await this.lockPolicy(roomId, session, environment._id);
            const context = await this.settingsContext(roomId, session);
            if (previous.version !== input.expectedVersion || context.version !== input.settingsVersion) throw conflict('המדיניות או השדות השתנו. יש לטעון מחדש ולהציג תצוגה מקדימה חדשה.');
            const candidate = core.normalizePolicy(input.policy, context.value);
            const preview = await this.buildPreview(roomId, candidate, context, previous, now, session);
            if (preview.previewToken !== input.previewToken) throw conflict('הפניות השתנו מאז התצוגה המקדימה. יש לבצע תצוגה מקדימה חדשה.');
            const next = { ...candidate, roomId, version: previous.version + 1 };
            const cursor = Ticket.find({ originalRoomId: roomId, status: 'OPEN' }).select(selectedTicketFields)
                .sort({ _id: 1 }).session(session).maxTimeMS(QUERY_LIMIT_MS).lean().cursor({ batchSize: 100 });
            let writes = []; let events = []; let applied = 0;
            const flush = async () => {
                if (!writes.length) return;
                if (Date.now() - started > ACTIVATION_BUDGET_MS) throw new AppError({ statusCode: 503, code: 'SLA_ACTIVATION_BUSY', message: 'הפעלת המדיניות בוטלה עקב תקציב זמן; כל השינויים בפעולה זו בוטלו.' });
                const changed = await Ticket.collection.bulkWrite(writes, { session, ordered: true });
                if (changed.matchedCount !== writes.length) throw conflict('A ticket changed during SLA activation');
                await SlaEvent.insertMany(events, { session, ordered: true });
                applied += writes.length; writes = []; events = [];
            };
            try {
                for await (const ticket of cursor) {
                    const snapshot = core.takeSnapshot(ticket, next, now);
                    writes.push({ updateOne: { filter: { _id: ticket._id, status: 'OPEN', version: ticket.version },
                        update: { $set: { sla: snapshot }, $inc: { version: 1 } } } });
                    events.push(this.eventFor(ticket, 'POLICY_APPLIED', userId, now, {
                        before: ticket.sla || null, after: snapshot
                    }, { version: next.version, key: snapshot.identity }));
                    if (writes.length === 100) await flush();
                }
                await flush();
            } finally { await cursor.close(); }
            const model = await this.policyModel(environment._id, session);
            const written = await model.updateOne({ _id: roomId, version: previous.version }, {
                $set: { policy: candidate, version: next.version, updatedBy: userId }
            }, { session, runValidators: true }).exec();
            if (written.matchedCount !== 1) throw conflict('המדיניות השתנתה במהלך השמירה. יש לבצע תצוגה מקדימה חדשה.');
            await SlaEvent.create([{ _id: core.hash(['room', String(roomId), next.version]), roomId,
                kind: 'POLICY_CHANGED', policyVersion: next.version, actorId: userId, processedAt: now,
                details: { before: core.policyInput(previous), after: candidate, affectedOpen: applied } }], { session });
            return { policy: next, affectedOpen: applied, appliedAt: now.toISOString() };
        });
        // One invalidation after commit, never one socket event per ticket.
        this.realtimePublisher?.publish('settings:updated', {
            _id: roomId, roomId, systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id
        }, { entityType: 'SLA_POLICY', slaVersion: result.policy.version });
        return result;
    }
    eventFor(ticket, kind, actorId, now, details = {}, options = {}) {
        return { _id: core.hash([String(ticket._id), options.key || ticket.version, kind]),
            ticketId: ticket._id, roomId: ticket.originalRoomId, kind,
            policyVersion: options.version ?? ticket.sla?.policyVersion ?? 0,
            actorId: actorId || null, processedAt: now, thresholdAt: options.thresholdAt || null, details };
    }
    async record(ticket, kind, actorId, session, details = {}, now = new Date()) {
        if (!ticket.sla?.enabled && !ticket.sla?.breachedAt) return;
        await SlaEvent.create([this.eventFor(ticket, kind, actorId, now, details)], { session });
    }
    async forCreate(payload, session) {
        const policy = await this.lockPolicy(payload.originalRoomId, session);
        return policy.mode === 'disabled' ? null : core.takeSnapshot(payload, policy, payload.createdAt);
    }
    async forEdit(ticket, updates, userId, session) {
        if (!Object.hasOwn(updates, 'priority') && !Object.hasOwn(updates, 'fieldValues')) return;
        const policy = await this.readPolicy(ticket.originalRoomId, session, ticket.storageEnvironmentId);
        if (policy.mode === 'disabled' && !ticket.sla) return;
        const now = new Date();
        const next = core.takeSnapshot({ ...ticket, ...updates }, policy, now);
        if (ticket.sla?.identity === next.identity) return;
        updates.sla = next;
        await this.record({ ...ticket, version: ticket.version + 1, sla: next }, 'TARGET_CHANGED', userId, session,
            { before: ticket.sla || null, after: next }, now);
    }
    async forClose(ticket, closedAt, userId, session, attribution) {
        const snapshot = core.closeSnapshot(ticket, closedAt);
        if (snapshot) await this.record({ ...ticket, version: ticket.version + 1, sla: snapshot }, 'CLOSED', userId, session,
            { snapshot, ...(attribution || {}) }, closedAt);
        return snapshot;
    }
    async forReopen(ticket, userId, session) {
        const policy = await this.lockPolicy(ticket.originalRoomId, session, ticket.storageEnvironmentId);
        const now = new Date();
        const snapshot = policy.mode === 'disabled' && !ticket.sla ? null : core.takeSnapshot({ ...ticket, status: 'OPEN' }, policy, now, { reopened: true });
        if (snapshot) await this.record({ ...ticket, version: ticket.version + 1, sla: snapshot }, 'REOPENED', userId, session,
            { previousClosure: ticket.sla || null, snapshot }, now);
        return snapshot;
    }
    async events(userId, ticketId, page = 1, limit = 25) {
        const access = await this.ticketAuthorizationService.resolveAccess(userId);
        const ticket = await this.ticketRepository.findById(ticketId);
        if (!ticket || !this.ticketAuthorizationService.canView(access, ticket)) throw new AppError({ statusCode: 404, code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
        const filter = { ticketId: oid(ticketId) };
        const [items, count] = await Promise.all([
            SlaEvent.find(filter).sort({ processedAt: -1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean().maxTimeMS(5000).exec(),
            SlaEvent.countDocuments(filter).maxTimeMS(5000).exec()
        ]);
        return { items, page, totalItems: count, totalPages: Math.ceil(count / limit) };
    }
}
module.exports = SlaService;
