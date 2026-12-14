'use strict';
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { withDatabaseContext, registryRows, modelForEnvironment } = require('../../infrastructure/database/modelFactory.js');
const { RECORD_KIND } = require('./CustomerNotification.js');
const { ACTIVE_DELIVERY_MODE, deliveryPolicy, notificationRecipient, readEnvironmentMailSettings } = require('./config.js');
const { renderCustomerEmail } = require('./customerEmailTemplates.js');
const { normalizeCustomerEmail } = require('./emailAddress.js');
const sendThroughIntegration = async (message, delivery) => (await import('./integrations/emailIntegration.js')).sendEmail(message, delivery);

async function loadLegacyCustomerId(job) {
    const Ticket = await modelForEnvironment('Ticket', job.storageEnvironmentId);
    const ticket = await Ticket.findOne({ _id: job.ticketId, storageEnvironmentId: job.storageEnvironmentId })
        .select('fieldValues.customerId').maxTimeMS(5000).lean();
    return ticket?.fieldValues?.customerId;
}

const PENDING = ['QUEUED', 'RETRY'];
const BLOCKING = [...PENDING, 'IN_FLIGHT'];
const rejected = (code, state = 'FAILED') => ({ state, lastErrorCode: code });
const safeCodes = Object.freeze({
    RETRY: new Set(['SMTP_CONNECTION_FAILED', 'SMTP_TEMPORARY_REJECTION']),
    FAILED: new Set(['EMAIL_INTEGRATION_NOT_CONFIGURED', 'SMTP_CONFIGURATION_INVALID', 'SMTP_ADDRESS_INVALID',
        'SMTP_AUTHENTICATION_FAILED', 'SMTP_PERMANENT_REJECTION', 'SMTP_TLS_CONFIGURATION']),
    UNKNOWN: new Set(['SMTP_OUTCOME_UNKNOWN'])
});

async function deliver(sendEmail, message, metadata, timeoutMs) {
    const abort = new AbortController();
    const deadline = Symbol('delivery deadline');
    let timer;
    try {
        const response = await Promise.race([
            Promise.resolve().then(() => sendEmail(message, { ...metadata, signal: abort.signal })),
            new Promise(resolve => {
                timer = setTimeout(() => {
                    resolve(deadline);
                    abort.abort();
                }, timeoutMs);
            })
        ]);
        if (response === deadline) return rejected('EMAIL_INTEGRATION_TIMEOUT', 'UNKNOWN');
        if (response === true) return { state: 'ACCEPTED', lastErrorCode: null };
        if (response === false) return rejected('EMAIL_INTEGRATION_REJECTED');
        const { state, code, responseCode } = response || {};
        const smtpCode = Number.isInteger(responseCode) && responseCode >= 200 && responseCode < 600 ? responseCode : null;
        if (state === 'ACCEPTED' && smtpCode >= 200 && smtpCode < 300) {
            return { state, lastErrorCode: null, lastResponseCode: smtpCode };
        }
        if (safeCodes[state]?.has(code)) return { state, lastErrorCode: code, lastResponseCode: smtpCode };
        return rejected('EMAIL_INTEGRATION_UNCONFIRMED', 'UNKNOWN');
    } catch {
        return rejected('EMAIL_INTEGRATION_OUTCOME_UNKNOWN', 'UNKNOWN');
    } finally {
        clearTimeout(timer);
    }
}

class CustomerNotificationWorker {
    static deliverReport(message,metadata) {
        return deliver(sendThroughIntegration,message,metadata,30000);
    }
    constructor({ config = deliveryPolicy(), logger, sendEmail = sendThroughIntegration, loadCustomerId = loadLegacyCustomerId,
        loadSettings = readEnvironmentMailSettings, clock = () => new Date() } = {}) {
        Object.assign(this, { config, logger, sendEmail, clock, loadCustomerId, loadSettings });
        this.owner = randomUUID(); this.stopped = true; this.cancelRequested = false; this.inFlight = null; this.timer = null; this.environmentOffset = 0;
    }
    async recover(Model, now) {
        // An interrupted delivery may have reached the provider. Quarantine it.
        const expired = await Model.updateMany({ recordKind: RECORD_KIND, state: 'IN_FLIGHT', leaseUntil: { $lte: now } }, {
            $set: { state: 'UNKNOWN', lastErrorCode: 'EMAIL_INTEGRATION_LEASE_EXPIRED', completedAt: now, nextAttemptAt: null, leaseOwner: null, leaseUntil: null }
        });
        if (expired.modifiedCount) this.logger?.warn('customer_email.lease.expired', { count: expired.modifiedCount, at: now });
        return expired;
    }
    async claim(Model, candidate) {
        const older = { $or: [{ eventSequence: { $lt: candidate.eventSequence } },
            ...(candidate.eventType === 'CLOSED' ? [{ eventSequence: candidate.eventSequence, eventType: 'OPENED' }] : [])] };
        const previous = await Model.exists({ recordKind: RECORD_KIND, ticketId: candidate.ticketId, state: { $in: BLOCKING }, ...older });
        if (previous) {
            // Rotate an inquiry waiting for an earlier active attempt behind other due work.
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
        const audit = { ticketId: String(job.ticketId), notificationId: job._id, requestId: `${job._id}:${job.attemptCount}`,
            attemptCount: job.attemptCount, startedAt: job.attemptStartedAt };
        this.logger?.info('customer_email.attempt.started', audit);
        const started = performance.now();
        const outcome = await this.dispatch(job);
        const completedAt = this.clock();
        const maxAttempts = job.attemptCount === 1 && job.manualRetryCount === 0
            ? Math.max(job.maxAttempts, this.config.maxAttempts) : job.maxAttempts;
        const repeat = outcome.state === 'RETRY' && job.attemptCount < maxAttempts;
        const state = outcome.state === 'RETRY' && !repeat ? 'FAILED' : outcome.state;
        const nextAttemptAt = repeat ? new Date(completedAt.getTime() + (this.config.retryBaseMs ?? 5000) * 2 ** (job.attemptCount - 1)) : null;
        // A database acknowledgement failure here leaves IN_FLIGHT. Do not turn a
        // possibly accepted delivery into a retry just because persistence failed.
        const durationMs = Math.round(performance.now() - started);
        const result = await Model.updateOne({ _id: job._id, recordKind: RECORD_KIND, state: 'IN_FLIGHT', leaseOwner: this.owner }, {
            $set: { ...outcome, state, maxAttempts, recipient: job.recipient, completedAt: repeat ? null : completedAt,
                acceptedAt: state === 'ACCEPTED' ? completedAt : null,
                nextAttemptAt, lastResponseCode: outcome.lastResponseCode ?? null, leaseOwner: null, leaseUntil: null }
        }).catch(error => {
            this.logger?.error('customer_email.attempt.persistence_failed', { ...audit, completedAt, durationMs,
                state: 'UNKNOWN', code: 'CUSTOMER_EMAIL_PERSISTENCE_FAILED' });
            throw error;
        });
        const auditAttempt = result.modifiedCount && state === 'ACCEPTED' ? this.logger?.info : this.logger?.warn || this.logger?.info;
        auditAttempt?.call(this.logger, 'customer_email.attempt.completed', { ...audit, completedAt, durationMs,
            state: result.modifiedCount ? state : 'UNKNOWN', code: result.modifiedCount ? outcome.lastErrorCode : 'EMAIL_INTEGRATION_LEASE_EXPIRED',
            responseCode: outcome.lastResponseCode ?? null, nextAttemptAt });
        return 1;
    }
    async dispatch(job) {
        if (job.deliveryMode !== ACTIVE_DELIVERY_MODE) return rejected('EMAIL_INTEGRATION_LEGACY_MODE');
        const from = normalizeCustomerEmail(job.from);
        if (!from) return rejected('CUSTOMER_EMAIL_SENDER_MISSING');
        // Earlier jobs may contain an address entered by an operator. Resolve
        // the recipient again only for those legacy records.
        let to;
        try {
            if (/^<tamar-personal-[a-f0-9]{64}@customer-notifications\.invalid>$/.test(job.messageId)) {
                to = normalizeCustomerEmail(job.recipient);
            } else {
                const settings = await this.loadSettings(job.handlingEnvironmentId);
                to = notificationRecipient(await this.loadCustomerId(job), settings?.defaultEmailDomain);
            }
        } catch {
            return rejected('CUSTOMER_EMAIL_TICKET_LOOKUP_FAILED');
        }
        job.recipient = to || null;
        if (!to) return rejected('CUSTOMER_EMAIL_PERSONAL_NUMBER_MISSING');
        let content;
        try {
            content = renderCustomerEmail({ eventType: job.eventType, snapshot: job.snapshot, templateVersion: job.templateVersion });
        } catch {
            return rejected('CUSTOMER_EMAIL_TEMPLATE_INVALID');
        }
        return deliver(this.sendEmail, {
            from, to, subject: content.subject, html: content.html,
            cc: [], bcc: [], replyTo: normalizeCustomerEmail(job.replyTo) || null, attachments: []
        }, { messageId: job.messageId, eventAt: job.eventAt, text: content.text }, this.config.deliveryTimeoutMs);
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
        await this.inFlight;
        this.timer = null;
    }
}
module.exports = CustomerNotificationWorker;
