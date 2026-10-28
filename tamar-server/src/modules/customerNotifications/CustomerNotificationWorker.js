'use strict';
const { randomUUID } = require('node:crypto');
const { withDatabaseContext, registryRows, modelForEnvironment } = require('../../infrastructure/database/modelFactory.js');
const { RECORD_KIND } = require('./CustomerNotification.js');
const { readCustomerEmailConfig } = require('./config.js');
const { renderCustomerEmail } = require('./customerEmailTemplates.js');
const SmtpTransport = require('./SmtpTransport.js');
const { classifySmtpError } = SmtpTransport;
const PENDING = ['QUEUED', 'RETRY'];
const BLOCKING = [...PENDING, 'IN_FLIGHT', 'UNKNOWN'];
const ERROR_CODES = new Set(['SMTP_CONFIGURATION_INVALID', 'SMTP_AUTHENTICATION_FAILED', 'SMTP_PERMANENT_REJECTION',
    'SMTP_TEMPORARY_REJECTION', 'SMTP_TLS_CONFIGURATION', 'SMTP_OUTCOME_UNKNOWN', 'SMTP_CONNECTION_FAILED', 'CUSTOMER_EMAIL_TEMPLATE_INVALID']);
const backoffMs = (attempt, config) => Math.min(config.retryMaxMs, config.retryBaseMs * (2 ** Math.min(attempt - 1, 20)));

class CustomerNotificationWorker {
    constructor({ config = readCustomerEmailConfig({}), logger, transport, clock = () => new Date() } = {}) {
        Object.assign(this, { config, logger, clock });
        this.transport = transport || new SmtpTransport({ config });
        this.owner = randomUUID(); this.stopped = true; this.cancelRequested = false; this.inFlight = null; this.timer = null; this.environmentOffset = 0;
    }
    async recover(Model, now) {
        // We cannot tell whether SMTP accepted before an interrupted process lost its
        // acknowledgement. Expiry is quarantined, never automatically re-sent.
        return Model.updateMany({ recordKind: RECORD_KIND, state: 'IN_FLIGHT', leaseUntil: { $lte: now } }, {
            $set: { state: 'UNKNOWN', lastErrorCode: 'SMTP_LEASE_EXPIRED', completedAt: now, nextAttemptAt: null, leaseOwner: null, leaseUntil: null }
        });
    }
    async claim(Model, candidate) {
        const older = { $or: [{ eventSequence: { $lt: candidate.eventSequence } },
            ...(candidate.eventType === 'CLOSED' ? [{ eventSequence: candidate.eventSequence, eventType: 'OPENED' }] : [])] };
        const previous = await Model.exists({ recordKind: RECORD_KIND, ticketId: candidate.ticketId, state: { $in: BLOCKING }, ...older });
        if (previous) {
            // Rotate blocked inquiries behind other due work so a quarantined
            // earlier outcome cannot starve unrelated inquiries in a small batch.
            await Model.updateOne({ _id: candidate._id, recordKind: RECORD_KIND, state: { $in: PENDING } }, {
                $set: { nextAttemptAt: new Date(this.clock().getTime() + Math.max(1000, this.config.pollMs * 2)) }
            });
            return null;
        }
        const now = this.clock();
        try {
            return await Model.findOneAndUpdate({ _id: candidate._id, recordKind: RECORD_KIND, state: { $in: PENDING }, nextAttemptAt: { $lte: now },
                $expr: { $lt: ['$attemptCount', '$maxAttempts'] } }, {
                $set: { state: 'IN_FLIGHT', leaseOwner: this.owner, leaseUntil: new Date(now.getTime() + this.config.leaseMs), attemptStartedAt: now, nextAttemptAt: null },
                $inc: { attemptCount: 1 }
            }, { returnDocument: 'after' }).lean();
        } catch (error) { if (error.code === 11000) return null; throw error; }
    }
    async process(Model, candidate) {
        if (this.config.mode === 'disabled') {
            const result = await Model.updateOne({ _id: candidate._id, recordKind: RECORD_KIND, state: { $in: PENDING } }, {
                $set: { state: 'SKIPPED', skipReason: 'DELIVERY_DISABLED', completedAt: this.clock(), nextAttemptAt: null }
            });
            return result.modifiedCount;
        }
        const job = await this.claim(Model, candidate);
        if (!job) return 0;
        let outcome;
        try {
            if (job.deliveryMode !== this.config.mode) throw Object.assign(new Error('SMTP_CONFIGURATION_INVALID'), { code: 'SMTP_CONFIGURATION_INVALID', permanent: true });
            let content;
            try { content = renderCustomerEmail({ eventType: job.eventType, snapshot: job.snapshot, templateVersion: job.templateVersion }); }
            catch { throw Object.assign(new Error('CUSTOMER_EMAIL_TEMPLATE_INVALID'), { code: 'CUSTOMER_EMAIL_TEMPLATE_INVALID', permanent: true }); }
            await this.transport.send({ job, content });
            outcome = { state: 'ACCEPTED', acceptedAt: this.clock(), completedAt: this.clock(), nextAttemptAt: null, lastErrorCode: null, lastResponseCode: null };
        } catch (error) {
            const details = ERROR_CODES.has(error?.code) ? { code: error.code, permanent: error.permanent, unknown: error.unknown, responseCode: error.responseCode } : classifySmtpError(error, true);
            const exhausted = job.attemptCount >= job.maxAttempts;
            const state = details.unknown ? 'UNKNOWN' : details.permanent || exhausted ? 'FAILED' : 'RETRY';
            outcome = { state, lastErrorCode: exhausted && state === 'FAILED' && !details.permanent ? 'SMTP_ATTEMPTS_EXHAUSTED' : details.code,
                lastResponseCode: details.responseCode || null, completedAt: state === 'RETRY' ? null : this.clock(),
                nextAttemptAt: state === 'RETRY' ? new Date(this.clock().getTime() + backoffMs(job.attemptCount, this.config)) : null };
        }
        // A database acknowledgement failure here leaves IN_FLIGHT. Do not turn a
        // possibly accepted delivery into a retry just because persistence failed.
        const result = await Model.updateOne({ _id: job._id, recordKind: RECORD_KIND, state: 'IN_FLIGHT', leaseOwner: this.owner }, {
            $set: { ...outcome, leaseOwner: null, leaseUntil: null }
        });
        this.logger?.info('customer_email.attempt.completed', { notificationId: job._id, state: result.modifiedCount ? outcome.state : 'UNKNOWN', attemptCount: job.attemptCount });
        return 1;
    }
    async cycle() {
        return withDatabaseContext({ systemTask: 'CUSTOMER_EMAIL_WORKER' }, async () => {
            const rows = await registryRows();
            if (!rows.length) return { processed: 0 };
            const start = this.environmentOffset % rows.length;
            this.environmentOffset = (start + 1) % rows.length;
            let processed = 0, inspected = 0;
            for (let offset = 0; offset < rows.length && inspected < this.config.batchSize; offset++) {
                if (this.cancelRequested) break;
                const environment = rows[(start + offset) % rows.length];
                const Model = await modelForEnvironment('CustomerNotification', environment._id);
                const now = this.clock();
                await this.recover(Model, now);
                const candidates = await Model.find({ recordKind: RECORD_KIND, storageEnvironmentId: environment._id,
                    state: { $in: PENDING }, ...(this.config.mode === 'disabled' ? {} : { nextAttemptAt: { $lte: now } }) })
                    .sort({ nextAttemptAt: 1, eventAt: 1 }).limit(this.config.batchSize - inspected).maxTimeMS(5000).lean();
                inspected += candidates.length;
                const byTicket = new Map();
                for (const candidate of candidates) {
                    const key = String(candidate.ticketId);
                    if (!byTicket.has(key)) byTicket.set(key, []);
                    byTicket.get(key).push(candidate);
                }
                const groups = [...byTicket.values()].map(group => group.sort((left, right) => left.eventSequence - right.eventSequence || (left.eventType === 'OPENED' ? -1 : 1)));
                for (let index = 0; index < groups.length; index += this.config.concurrency) {
                    if (this.cancelRequested) break;
                    const results = await Promise.allSettled(groups.slice(index, index + this.config.concurrency).map(async group => {
                        let count = 0;
                        // Different inquiries may dispatch concurrently; each inquiry's
                        // candidates follow lifecycle order within this worker too.
                        for (const candidate of group) {
                            if (this.cancelRequested) break;
                            count += await this.process(Model, candidate);
                        }
                        return count;
                    }));
                    for (const result of results) {
                        if (result.status === 'fulfilled') processed += result.value;
                        else this.logger?.error('customer_email.persistence.failed', { code: 'CUSTOMER_EMAIL_PERSISTENCE_FAILED' });
                    }
                }
            }
            return { processed, inspected };
        });
    }
    runOnce() {
        if (this.inFlight) return this.inFlight;
        this.inFlight = this.cycle().finally(() => { this.inFlight = null; });
        return this.inFlight;
    }
    start() {
        if (!this.stopped) return;
        this.stopped = false; this.cancelRequested = false;
        const tick = async () => {
            if (this.stopped) return;
            try { await this.runOnce(); }
            catch { this.logger?.error('customer_email.cycle.failed', { code: 'CUSTOMER_EMAIL_CYCLE_FAILED' }); }
            if (!this.stopped) { this.timer = setTimeout(tick, this.config.pollMs); this.timer.unref(); }
        };
        void tick();
    }
    async stop() {
        this.stopped = true; this.cancelRequested = true; clearTimeout(this.timer);
        this.transport.close?.();
        await this.inFlight;
        this.timer = null;
    }
}
module.exports = CustomerNotificationWorker;
module.exports.backoffMs = backoffMs;
