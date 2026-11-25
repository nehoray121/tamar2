'use strict';
const mongoose = require('mongoose');
const objectId = mongoose.Schema.Types.ObjectId;
const policySchema = new mongoose.Schema({
    _id: { type: objectId, ref: 'Room' }, roomId: { type: objectId, required: true },
    version: { type: Number, default: 0, required: true }, fence: { type: Number, default: 0 },
    policy: { type: mongoose.Schema.Types.Mixed, default: () => ({ mode: 'disabled' }) },
    updatedBy: { type: objectId, default: null }
}, { collection: 'slaPolicies', timestamps: true, versionKey: false, strict: 'throw' });
const eventSchema = new mongoose.Schema({
    _id: { type: String }, ticketId: { type: objectId, default: null }, roomId: { type: objectId, required: true },
    kind: { type: String, required: true }, policyVersion: { type: Number, default: 0 },
    actorId: { type: objectId, default: null }, thresholdAt: { type: Date, default: null },
    processedAt: { type: Date, required: true }, details: { type: mongoose.Schema.Types.Mixed, default: () => ({}) }
}, { collection: 'slaEvents', versionKey: false, strict: 'throw' });
eventSchema.index({ ticketId: 1, processedAt: -1, _id: 1 }, { name: 'sla_event_ticket_history_v1' });
eventSchema.index({ roomId: 1, processedAt: -1 }, { name: 'sla_event_room_history_v1' });
const runtimeSchema = new mongoose.Schema({
    _id: { type: String }, owner: { type: String, default: null }, leaseUntil: { type: Date, default: () => new Date(0) },
    nextRunAt: { type: Date, default: () => new Date(0) }, startedAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null }, lastFailureAt: { type: Date, default: null },
    processed: { type: Number, default: 0 }, backlog: { type: Boolean, default: false }, errorCode: { type: String, default: null }
}, { collection: 'slaRuntime', versionKey: false, strict: 'throw' });
const { registerModel } = require('../../infrastructure/database/modelFactory.js');
const installSettingsKeyEncoding = require('../../infrastructure/database/settingsKeyEncoding.js');
installSettingsKeyEncoding(policySchema, 'policy');
installSettingsKeyEncoding(eventSchema, 'details');
const SlaPolicy = registerModel('TamarSlaPolicy', policySchema, { database: 'environment', collection: 'slaPolicies', route: 'room' });
const SlaEvent = registerModel('TamarSlaEvent', eventSchema, { database: 'environment', collection: 'events', recordKind: 'SLA_EVENT', route: 'ticket' });
const SlaRuntime = registerModel('TamarSlaRuntime', runtimeSchema, { database: 'environment', collection: 'runtime', recordKind: 'SLA_WORKER', route: 'storage' });
const TICKET_SLA_INDEXES = Object.freeze([
    { key: { 'sla.nextCheckAt': 1, _id: 1 }, name: 'sla_due_work_v1', partialFilterExpression: { status: 'OPEN', 'sla.enabled': true } },
    { key: { currentRoomId: 1, status: 1, 'sla.dueAt': 1 }, name: 'sla_current_room_deadline_v1' },
    { key: { visibleRoomIds: 1, status: 1, 'sla.dueAt': 1 }, name: 'sla_visible_room_deadline_v1' },
    { key: { originalRoomId: 1, status: 1, _id: 1 }, name: 'sla_policy_open_owner_v1' },
    { key: { currentRoomId: 1, status: 1, closedAt: 1, 'sla.outcome': 1 }, name: 'sla_closed_compliance_v1' }
]);
async function ensureSlaStorage() {
    return require('../../infrastructure/database/modelFactory.js').prepareTopology();
}
module.exports = { SlaPolicy, SlaEvent, SlaRuntime, TICKET_SLA_INDEXES, ensureSlaStorage };
