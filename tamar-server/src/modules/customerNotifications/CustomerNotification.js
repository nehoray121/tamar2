'use strict';
const mongoose = require('mongoose');
const { registerModel } = require('../../infrastructure/database/modelFactory.js');
const { normalizeCustomerEmail } = require('./emailAddress.js');
const RECORD_KIND = 'CUSTOMER_EMAIL';
const STATES = Object.freeze(['QUEUED', 'RETRY', 'IN_FLIGHT', 'ACCEPTED', 'FAILED', 'UNKNOWN', 'SKIPPED']);
const EVENT_TYPES = Object.freeze(['OPENED', 'UPDATED', 'CLOSED']);
const snapshotSchema = new mongoose.Schema({
    customerName: { type: String, maxlength: 200, default: '' },
    ticketNumber: { type: String, maxlength: 200, required: true },
    eventAt: { type: Date, required: true }, status: { type: String, enum: ['OPEN', 'CLOSED'], required: true },
    handlingRoomName: { type: String, maxlength: 200, default: '' }
}, { _id: false, strict: 'throw' });
const schema = new mongoose.Schema({
    _id: { type: String, required: true }, schemaVersion: { type: Number, default: 1, enum: [1], required: true },
    dedupKey: { type: String, required: true, maxlength: 160 },
    ticketId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    storageEnvironmentId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    systemId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    handlingEnvironmentId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    handlingRoomId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    eventId: { type: String, required: true, maxlength: 160, immutable: true },
    eventType: { type: String, enum: EVENT_TYPES, required: true, immutable: true },
    eventSequence: { type: Number, min: 1, required: true, immutable: true },
    eventAt: { type: Date, required: true, immutable: true },
    recipient: { type: String, default: null, maxlength: 254, validate: value => value == null || Boolean(normalizeCustomerEmail(value)) },
    from: { type: String, default: null, maxlength: 254 }, replyTo: { type: String, default: null, maxlength: 254 },
    deliveryMode: { type: String, enum: ['disabled', 'smtp', 'capture'], required: true },
    snapshot: { type: snapshotSchema, required: true, immutable: true },
    templateVersion: { type: Number, enum: [1, 2], required: true, immutable: true },
    messageId: { type: String, required: true, maxlength: 160, immutable: true },
    state: { type: String, enum: STATES, required: true },
    skipReason: { type: String, enum: ['MISSING_RECIPIENT', 'DELIVERY_DISABLED', null], default: null },
    attemptCount: { type: Number, min: 0, default: 0, required: true },
    maxAttempts: { type: Number, min: 1, max: 13, required: true },
    manualRetryCount: { type: Number, min: 0, max: 3, default: 0, required: true },
    nextAttemptAt: { type: Date, default: null },
    leaseOwner: { type: String, default: null, maxlength: 80 }, leaseUntil: { type: Date, default: null },
    attemptStartedAt: { type: Date, default: null }, acceptedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null }, lastErrorCode: { type: String, maxlength: 64, default: null },
    lastResponseCode: { type: Number, default: null }
}, { collection: 'runtime', timestamps: true, strict: 'throw', versionKey: false });
schema.index({ dedupKey: 1 }, { name: 'customer_email_dedup_v1', unique: true });
schema.index({ state: 1, nextAttemptAt: 1, eventAt: 1 }, { name: 'customer_email_due_v1' });
schema.index({ ticketId: 1, eventSequence: 1, eventType: 1 }, { name: 'customer_email_ticket_order_v1' });
schema.index({ ticketId: 1 }, { name: 'customer_email_single_flight_v1', unique: true, partialFilterExpression: { state: 'IN_FLIGHT' } });
schema.index({ state: 1, leaseUntil: 1 }, { name: 'customer_email_lease_v1' });
const CustomerNotification = registerModel('CustomerNotification', schema, {
    database: 'environment', collection: 'runtime', recordKind: RECORD_KIND, route: 'ticket'
});
module.exports = { CustomerNotification, RECORD_KIND, STATES, EVENT_TYPES };
