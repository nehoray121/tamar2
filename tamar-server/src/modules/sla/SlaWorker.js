'use strict';
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Ticket = require('../tickets/models/Ticket.js');
const MongoTransactionRunner = require('../../infrastructure/database/MongoTransactionRunner.js');
const { SlaRuntime, SlaEvent } = require('./slaSchemas.js');
const { INTERVAL_MS, WARNING_MS, hash, asDate } = require('./slaCore.js');
const RUNTIME_ID = 'sla-worker-v1';
const MAX_PER_CYCLE = 500;
const BATCH_SIZE = 50;
const BUDGET_MS = 25000;
const LEASE_MS = 90000;
const MAX_CONCURRENT_ENVIRONMENTS = 4;
function cycleGate(limit = MAX_CONCURRENT_ENVIRONMENTS) {
    let active = 0; const waiting = [];
    return { async run(work) {
        if (active >= limit) await new Promise(resolve => waiting.push(resolve));
        else active++;
        try { return await work(); }
        // Transfer the occupied permit directly to the next waiter. A fresh caller
        // cannot steal it while the selected waiter resumes in a later microtask.
        finally { const next = waiting.shift(); if (next) next(); else active--; }
    } };
}
class SlaWorker {
    constructor({ logger, clock = () => new Date(), transactionRunner = new MongoTransactionRunner(), environmentId = null, gate = null } = {}) {
        Object.assign(this, { logger, clock, transactionRunner });
        this.owner = randomUUID(); this.busy = false; this.stopped = true; this.timer = null; this.inFlight = null; this.cancelRequested = false; this.reconnect = null;
        this.environmentId = environmentId ? String(environmentId) : null;
        this.environmentWorkers = new Map();
        this.gate = gate;
    }
    async models() {
        if (!this.environmentId) throw new Error('SLA environment task context is required');
        if (!this.modelPromise) {
            const { modelForEnvironment } = require('../../infrastructure/database/modelFactory.js');
            this.modelPromise = Promise.all([
                modelForEnvironment('Ticket', this.environmentId),
                modelForEnvironment('TamarSlaRuntime', this.environmentId),
                modelForEnvironment('TamarSlaEvent', this.environmentId)
            ]).then(([Ticket, SlaRuntime, SlaEvent]) => ({ Ticket, SlaRuntime, SlaEvent })).catch(error => {
                // A transient database error must not poison every later cycle.
                this.modelPromise = null;
                throw error;
            });
        }
        return this.modelPromise;
    }
    async runAllEnvironments(options) {
        if (this.busy) return { skipped: 'in_process' };
        this.busy = true;
        try {
            const { withDatabaseContext } = require('../../infrastructure/database/modelFactory.js');
            const environments = await withDatabaseContext({ systemTask: 'SLA_WORKER' }, () =>
                require('../organization/models/Environment.js').find({ provisioningState: 'READY' }).select('_id').lean().exec());
            const outcomes = [];
            for (const environment of environments) {
                if (this.cancelRequested) break;
                const id = String(environment._id);
                if (!this.environmentWorkers.has(id)) this.environmentWorkers.set(id, new SlaWorker({
                    logger: this.logger, clock: this.clock, transactionRunner: this.transactionRunner, environmentId: id
                }));
                const worker = this.environmentWorkers.get(id);
                worker.cancelRequested = this.cancelRequested;
                outcomes.push({ environmentId: id, ...await worker.runOnce(options) });
            }
            return { processed: outcomes.reduce((sum, row) => sum + (row.processed || 0), 0),
                backlog: outcomes.some(row => row.backlog), failed: outcomes.some(row => row.failed), environments: outcomes };
        } catch (error) {
            this.logger?.error('sla.registry.cycle.failed', { error });
            return { failed: true, processed: 0, backlog: false };
        } finally { this.busy = false; }
    }
    async claim(now, startup = false) {
        const { SlaRuntime } = await this.models();
        try {
            await SlaRuntime.updateOne({ _id: RUNTIME_ID, recordKind: 'SLA_WORKER' }, { $setOnInsert: { nextRunAt: new Date(0), leaseUntil: new Date(0) } }, { upsert: true }).exec();
        } catch (error) { if (error.code !== 11000) throw error; } // Another worker may create the unique runtime row first.
        return SlaRuntime.findOneAndUpdate({ _id: RUNTIME_ID, ...(startup ? {} : { nextRunAt: { $lte: now } }), leaseUntil: { $lte: now } }, {
            $set: { owner: this.owner, leaseUntil: new Date(now.getTime() + LEASE_MS), startedAt: now }
        }, { returnDocument: 'after' }).lean().exec();
    }
    async processOne(id, now) {
        const { Ticket, SlaEvent } = await this.models();
        return this.transactionRunner.run(async session => {
            const ticket = await Ticket.findOne({ _id: id, status: 'OPEN', 'sla.enabled': true,
                'sla.nextCheckAt': { $type: 'date', $lte: now } }).session(session).lean().exec();
            if (!ticket) return 0;
            const due = asDate(ticket.sla?.dueAt);
            if (!due) {
                await Ticket.collection.updateOne({ _id: id, version: ticket.version }, { $set: { 'sla.nextCheckAt': null } }, { session });
                return 0;
            }
            const breached = due < now;
            const near = due.getTime() - now.getTime() <= WARNING_MS;
            if (!breached && !near) {
                await Ticket.collection.updateOne({ _id: id, version: ticket.version }, { $set: { 'sla.nextCheckAt': new Date(due.getTime() - WARNING_MS) } }, { session });
                return 0;
            }
            const kind = breached ? 'BREACHED' : 'NEAR_DEADLINE';
            // The current state wins after downtime: never emit an obsolete near-deadline event.
            const eventId = hash([String(ticket._id), ticket.sla.identity, kind]);
            await SlaEvent.updateOne({ _id: eventId }, { $setOnInsert: {
                recordKind: 'SLA_EVENT', storageEnvironmentId: this.environmentId,
                ticketId: ticket._id, roomId: ticket.originalRoomId, kind,
                policyVersion: ticket.sla.policyVersion || 0, actorId: null,
                thresholdAt: breached ? due : new Date(due.getTime() - WARNING_MS), processedAt: now,
                details: { dueAt: due, source: 'BACKGROUND', identity: ticket.sla.identity }
            } }, { upsert: true, session }).exec();
            const updates = { 'sla.nextCheckAt': breached ? null : new Date(due.getTime() + 1) };
            if (breached && !ticket.sla.breachedAt) updates['sla.breachedAt'] = due;
            const updated = await Ticket.collection.updateOne({ _id: ticket._id, version: ticket.version,
                'sla.identity': ticket.sla.identity, status: 'OPEN' }, { $set: updates }, { session });
            if (updated.matchedCount !== 1) throw new Error('SLA ticket changed during background processing');
            return 1;
        });
    }
    async runOnce({ startup = false } = {}) {
        if (!this.environmentId) return this.runAllEnvironments({ startup });
        if (this.busy) return { skipped: 'in_process' };
        this.busy = true;
        let runtimeModel; let claimed = false; let processed = 0; let inspected = 0;
        try {
            const { Ticket, SlaRuntime } = await this.models();
            runtimeModel = SlaRuntime;
            const began = Date.now(); const now = this.clock();
            const runtime = await this.claim(now, startup);
            if (!runtime) return { skipped: 'lease_or_schedule' };
            claimed = true;
            while (!this.cancelRequested && inspected < MAX_PER_CYCLE && Date.now() - began < BUDGET_MS) {
                const rows = await Ticket.find({ status: 'OPEN', 'sla.enabled': true,
                    'sla.nextCheckAt': { $type: 'date', $lte: now } }).select('_id').sort({ 'sla.nextCheckAt': 1, _id: 1 })
                    .limit(Math.min(BATCH_SIZE, MAX_PER_CYCLE - inspected)).maxTimeMS(5000).lean().exec();
                if (!rows.length) break;
                for (const row of rows) {
                    if (this.cancelRequested || Date.now() - began >= BUDGET_MS) break;
                    processed += await this.processOne(row._id, now); inspected++;
                }
                const renewed = await SlaRuntime.updateOne({ _id: RUNTIME_ID, owner: this.owner }, {
                    $set: { leaseUntil: new Date(this.clock().getTime() + LEASE_MS) }
                }).exec();
                if (renewed.matchedCount !== 1) throw new Error('SLA_WORKER_LEASE_LOST');
                await new Promise(resolve => setImmediate(resolve));
            }
            const backlog = Boolean(await Ticket.exists({ status: 'OPEN', 'sla.enabled': true,
                'sla.nextCheckAt': { $type: 'date', $lte: now } }).maxTimeMS(5000));
            const finished = this.clock();
            const nextRunAt = new Date(Math.max(now.getTime() + INTERVAL_MS, finished.getTime()));
            await SlaRuntime.updateOne({ _id: RUNTIME_ID, owner: this.owner }, { $set: {
                owner: null, leaseUntil: new Date(0), nextRunAt,
                lastSuccessAt: finished, processed, backlog, errorCode: null
            } }).exec();
            this.logger?.info('sla.cycle.completed', { processed, backlog, durationMs: Date.now() - began });
            return { processed, backlog, nextRunAt };
        } catch (error) {
            this.logger?.error('sla.cycle.failed', { error });
            const nextRunAt = new Date(this.clock().getTime() + INTERVAL_MS);
            if (claimed) await runtimeModel.updateOne({ _id: RUNTIME_ID, owner: this.owner }, { $set: {
                owner: null, leaseUntil: new Date(0), nextRunAt,
                lastFailureAt: this.clock(), errorCode: String(error.code || error.name || 'SLA_WORKER_FAILED').slice(0, 100)
            } }).exec().catch(() => {});
            return { failed: true, nextRunAt };
        } finally { this.busy = false; }
    }
    start() {
        if (!this.stopped) return;
        this.stopped = false; this.cancelRequested = false;
        if (!this.environmentId) {
            this.gate ||= cycleGate();
            const refresh = async () => {
                if (this.stopped || this.busy) return;
                this.busy = true;
                try {
                    const { withDatabaseContext } = require('../../infrastructure/database/modelFactory.js');
                    const environments = await withDatabaseContext({ systemTask: 'SLA_WORKER' }, () =>
                        require('../organization/models/Environment.js').find({ provisioningState: 'READY' }).select('_id').lean().exec());
                    const ready = new Set(environments.map(environment => String(environment._id)));
                    for (const [id, worker] of this.environmentWorkers) {
                        if (ready.has(id)) continue;
                        await worker.stop(); this.environmentWorkers.delete(id);
                    }
                    for (const environment of environments) {
                        if (this.stopped) break;
                        const id = String(environment._id);
                        if (!this.environmentWorkers.has(id)) this.environmentWorkers.set(id, new SlaWorker({
                            logger: this.logger, clock: this.clock, transactionRunner: this.transactionRunner, environmentId: id, gate: this.gate
                        }));
                        this.environmentWorkers.get(id).start();
                    }
                } catch (error) { this.logger?.error('sla.registry.refresh.failed', { error }); }
                finally {
                    this.busy = false;
                    if (!this.stopped) { this.timer = setTimeout(() => { this.inFlight = refresh(); }, INTERVAL_MS); this.timer.unref?.(); }
                }
            };
            this.reconnect = () => {
                clearTimeout(this.timer); this.inFlight = refresh();
                for (const worker of this.environmentWorkers.values()) worker.wake?.(true);
            };
            mongoose.connection.on('connected', this.reconnect);
            this.inFlight = refresh();
            return;
        }
        const cycle = async (startup = false) => {
            if (this.stopped || this.busy || this.inFlight) return;
            clearTimeout(this.timer);
            const started = Date.now();
            const work = () => this.stopped ? { skipped: 'stopped' } : this.runOnce({ startup });
            this.inFlight = this.gate ? this.gate.run(work) : work();
            let result;
            try { result = await this.inFlight; }
            catch (error) { this.logger?.error('sla.environment.cycle.failed', { error, environmentId: this.environmentId }); }
            finally { this.inFlight = null; }
            if (!this.stopped) {
                // Model initialization/queueing can delay the persisted claim.
                // Waking relative to the earlier outer start can miss nextRunAt
                // by milliseconds, skip the claim, and defer a whole interval.
                const deadline = asDate(result?.nextRunAt);
                const delay = deadline ? deadline.getTime() - this.clock().getTime()
                    : INTERVAL_MS - (Date.now() - started);
                this.timer = setTimeout(() => void cycle(false), Math.max(0, delay));
                this.timer.unref?.();
            }
        };
        this.wake = cycle;
        // Recovery checks do not depend on the timestamp of a process that has already stopped.
        this.reconnect = () => { if (!this.stopped) void cycle(true); };
        if (!this.gate) mongoose.connection.on('connected', this.reconnect);
        void cycle(true);
    }
    async stop() {
        this.stopped = true; this.cancelRequested = true; clearTimeout(this.timer);
        for (const worker of this.environmentWorkers.values()) worker.cancelRequested = true;
        if (this.reconnect) mongoose.connection.off('connected', this.reconnect);
        if (this.inFlight) await this.inFlight;
        for (const worker of this.environmentWorkers.values()) await worker.stop();
    }
}
module.exports = SlaWorker;
module.exports.LIMITS = { MAX_PER_CYCLE, BATCH_SIZE, BUDGET_MS, LEASE_MS };
module.exports.cycleGate = cycleGate;
