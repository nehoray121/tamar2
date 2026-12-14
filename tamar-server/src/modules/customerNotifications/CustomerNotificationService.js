'use strict';
const { createHash } = require('node:crypto');
const AppError = require('../../shared/errors/AppError.js');
const { modelForEnvironment } = require('../../infrastructure/database/modelFactory.js');
const { RECORD_KIND, EVENT_TYPES } = require('./CustomerNotification.js');
const { ACTIVE_DELIVERY_MODE, deliveryPolicy, notificationRecipient, readEnvironmentMailSettings } = require('./config.js');
const { TEMPLATE_VERSION } = require('./customerEmailTemplates.js');
const { normalizeCustomerEmail, maskEmail } = require('./emailAddress.js');

const failure = (code, message, statusCode = 409) => new AppError({ code, message, statusCode });
const shortText = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200);
const notificationIdentity = ({ ticketId, eventType, eventSequence }) => {
    const dedupKey = `${ticketId}:${eventType}:${eventSequence}`;
    const hash = createHash('sha256').update(dedupKey).digest('hex');
    return { dedupKey, id: `customer-email:${hash}`, messageId: `<tamar-personal-${hash}@customer-notifications.invalid>` };
};
class CustomerNotificationService {
    constructor({ config = deliveryPolicy(), logger, clock = () => new Date(), loadSettings = readEnvironmentMailSettings } = {}) {
        Object.assign(this, { config, logger, clock, loadSettings });
    }
    async model(ticket, session) {
        if (!ticket?._id || !ticket.storageEnvironmentId) throw failure('CUSTOMER_EMAIL_CANONICAL_TICKET_REQUIRED', 'Canonical inquiry storage is required', 500);
        return modelForEnvironment('CustomerNotification', ticket.storageEnvironmentId, { session });
    }
    async enqueueUpdate({ ticket, history, session }) {
        if (!this.config.notifyOnUpdate || this.config.mode === 'disabled') return;
        const Model = await this.model(ticket, session);
        const { options } = await Model.db.db.listCollections({ name: Model.collection.name }).next() || {};
        const variants = options?.validator?.$jsonSchema?.oneOf;
        const enabled = variants?.some(row => row.properties?.recordKind?.enum?.includes(RECORD_KIND)
            && row.properties?.eventType?.enum?.includes('UPDATED'));
        if (!enabled) {
            this.logger?.warn('customer_email.update.unavailable', { ticketId: String(ticket._id), code: 'CUSTOMER_EMAIL_STORAGE_UPGRADE_REQUIRED' });
            return;
        }
        return this.enqueue({ ticket, eventType: 'UPDATED', eventId: history._id, eventSequence: ticket.version,
            eventAt: history.createdAt || this.clock(), session });
    }
    async enqueue({ ticket, eventType, eventId, eventAt, eventSequence, customerName, handlingRoomName, session }) {
        if (!session?.inTransaction?.()) throw failure('CUSTOMER_EMAIL_TRANSACTION_REQUIRED', 'Notification intent must share the inquiry transaction', 500);
        if (!EVENT_TYPES.includes(eventType) || !eventId || !Number.isInteger(eventSequence) || eventSequence < 1 || !Number.isFinite(new Date(eventAt).getTime())) {
            throw failure('CUSTOMER_EMAIL_EVENT_INVALID', 'Invalid customer notification event', 500);
        }
        const Model = await this.model(ticket, session);
        const identity = notificationIdentity({ ticketId: ticket._id, eventType, eventSequence });
        const now = this.clock();
        const settings = this.config.mode === 'disabled' ? null : await this.loadSettings(ticket.environmentId, session);
        const recipient = notificationRecipient(ticket.fieldValues?.customerId, settings?.defaultEmailDomain);
        const from = normalizeCustomerEmail(settings?.fromAddress) || null;
        const replyTo = normalizeCustomerEmail(settings?.replyTo) || null;
        const skipReason = this.config.mode === 'disabled' ? 'DELIVERY_DISABLED' : !recipient ? 'MISSING_RECIPIENT' : null;
        const state = skipReason ? 'SKIPPED' : !from ? 'FAILED' : 'QUEUED';
        const document = {
            _id: identity.id, recordKind: RECORD_KIND, schemaVersion: 1, dedupKey: identity.dedupKey,
            ticketId: ticket._id, storageEnvironmentId: ticket.storageEnvironmentId, systemId: ticket.systemId,
            handlingEnvironmentId: ticket.environmentId, handlingRoomId: ticket.currentRoomId,
            eventId: String(eventId), eventType, eventSequence, eventAt: new Date(eventAt),
            recipient, from, replyTo,
            deliveryMode: this.config.mode === 'disabled' ? 'disabled' : ACTIVE_DELIVERY_MODE,
            snapshot: { customerName: shortText(customerName ?? ticket.fieldValues?.customerName), ticketNumber: shortText(ticket.ticketNumber),
                eventAt: new Date(eventAt), status: eventType === 'OPENED' ? 'OPEN' : 'CLOSED', handlingRoomName: shortText(handlingRoomName) },
            templateVersion: TEMPLATE_VERSION, messageId: identity.messageId, state, skipReason,
            attemptCount: 0, manualRetryCount: 0, maxAttempts: this.config.maxAttempts,
            nextAttemptAt: state === 'QUEUED' ? now : null, leaseOwner: null, leaseUntil: null,
            attemptStartedAt: null, acceptedAt: null, completedAt: state === 'QUEUED' ? null : now,
            lastErrorCode: state === 'FAILED' ? 'CUSTOMER_EMAIL_SENDER_MISSING' : null, lastResponseCode: null,
            createdAt: now, updatedAt: now
        };
        // $setOnInsert preserves the original recipient/content if an event is replayed.
        await Model.updateOne({ _id: identity.id, recordKind: RECORD_KIND }, { $setOnInsert: document }, { upsert: true, session, runValidators: true, timestamps: false });
        if (skipReason === 'MISSING_RECIPIENT') this.logger?.warn('customer_email.missing_recipient', { ticketId: ticket._id, eventType });
        if (state === 'FAILED') this.logger?.warn('customer_email.enqueue.failed', { ticketId: ticket._id, code: document.lastErrorCode });
        return { id: identity.id, state, skipReason };
    }
    toDto(row, { includeRecipient = false } = {}) {
        return {
            id: String(row._id), eventType: row.eventType, eventAt: row.eventAt, state: row.state,
            skipReason: row.skipReason || null, attemptCount: row.attemptCount, acceptedAt: row.acceptedAt || null,
            nextAttemptAt: row.nextAttemptAt || null, lastErrorCode: row.lastErrorCode || null,
            recipientMasked: maskEmail(row.recipient), ...(includeRecipient ? { recipient: row.recipient } : {}),
            retryable: row.state === 'FAILED' && row.manualRetryCount < 3 && row.deliveryMode === ACTIVE_DELIVERY_MODE && this.config.mode !== 'disabled'
        };
    }
    async listForTicket({ ticket, includeRecipient = false, session } = {}) {
        const Model = await this.model(ticket, session);
        const filter = { recordKind: RECORD_KIND, ticketId: ticket._id, storageEnvironmentId: ticket.storageEnvironmentId };
        const opening = await Model.findOne({ ...filter, eventType: 'OPENED' }).session(session || null).lean();
        const closures = await Model.find({ ...filter, eventType: 'CLOSED' })
            .sort({ eventSequence: -1 }).limit(20).session(session || null).lean();
        const updates = await Model.find({ ...filter, eventType: 'UPDATED' }).sort({ eventSequence: -1 }).limit(20).session(session || null).lean();
        return [opening, ...[...closures, ...updates].sort((left, right) => right.eventSequence - left.eventSequence)]
            .filter(Boolean).map(row => this.toDto(row, { includeRecipient }));
    }
    async retry({ ticket, notificationId, session }) {
        if (this.config.mode === 'disabled') throw failure('CUSTOMER_EMAIL_DISABLED_OR_UNCONFIGURED', 'Customer email is not configured for delivery');
        const Model = await this.model(ticket, session);
        const original = await Model.findOne({ _id: notificationId, recordKind: RECORD_KIND, ticketId: ticket._id,
            storageEnvironmentId: ticket.storageEnvironmentId }).session(session || null).lean();
        if (!original) throw failure('CUSTOMER_EMAIL_RETRY_NOT_ALLOWED', 'Customer notification is unavailable');
        if (original.deliveryMode !== ACTIVE_DELIVERY_MODE) throw failure('CUSTOMER_EMAIL_RETRY_NOT_ALLOWED', 'Notification transport mode cannot be changed by retry');
        const settings = original.from ? null : await this.loadSettings(original.handlingEnvironmentId, session);
        const from = normalizeCustomerEmail(original.from || settings?.fromAddress);
        if (!from) throw failure('CUSTOMER_EMAIL_DISABLED_OR_UNCONFIGURED', 'Customer email sender is missing');
        const row = await Model.findOneAndUpdate({ _id: notificationId, recordKind: RECORD_KIND, ticketId: ticket._id,
            storageEnvironmentId: ticket.storageEnvironmentId, state: 'FAILED', manualRetryCount: { $lt: 3 } }, {
            $set: { state: 'QUEUED', nextAttemptAt: this.clock(), completedAt: null, lastErrorCode: null, lastResponseCode: null,
                leaseOwner: null, leaseUntil: null, from, replyTo: original.replyTo || normalizeCustomerEmail(settings?.replyTo) || null },
            $inc: { manualRetryCount: 1, maxAttempts: 1 }
        }, { session, returnDocument: 'after', runValidators: true }).lean();
        if (!row) throw failure('CUSTOMER_EMAIL_RETRY_NOT_ALLOWED', 'Only failed customer notifications with remaining retries may be retried');
        return this.toDto(row);
    }
}
module.exports = CustomerNotificationService;
module.exports.notificationIdentity = notificationIdentity;
