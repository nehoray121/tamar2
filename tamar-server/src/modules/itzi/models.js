const mongoose = require('mongoose');
const { registerModel } = require('../../infrastructure/database/modelFactory.js');
const O = mongoose.Schema.Types.ObjectId;
const options = { timestamps: true, strict: 'throw', versionKey: false };
const identity = new mongoose.Schema({ key: { type: String, required: true }, issuer: { type: String, required: true }, subject: { type: String, required: true }, provider: String, userId: O, displayName: String }, { _id: false, strict: 'throw' });
const clientSchema = new mongoose.Schema({
    name: { type: String, required: true, maxlength: 200 }, type: { type: String, enum: ['ITZI'], default: 'ITZI' },
    active: { type: Boolean, required: true, default: true }, credentialHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, default: undefined },
    scopes: [{ type: String, enum: require('./scopes.js').CLIENT_SCOPES }], environmentIds: [{ type: O, required: true }],
    operationFence: { type: Number, default: 0, min: 0 },
    revokedIdentityKeys: { type: [String], default: [] }, identityNotBefore: Date,
    version: { type: Number, required: true, default: 1 }, changedBy: { type: O, required: true }
}, options);
clientSchema.index({ credentialHash: 1 }, { name: 'uniq_itzi_credential_hash', unique: true });
const Client = registerModel('ItziIntegrationClient', clientSchema, { database: 'management', collection: 'integrationClients' });

const directorySchema = new mongoose.Schema({
    integrationClientId: { type: O, required: true, immutable: true }, externalRequestId: { type: String, required: true, immutable: true },
    environmentId: { type: O, required: true, immutable: true }, systemId: { type: O, required: true, immutable: true },
    intakeRequestId: { type: O, required: true, immutable: true }, payloadFingerprint: { type: String, required: true, immutable: true }
}, options);
directorySchema.index({ integrationClientId: 1, externalRequestId: 1 }, { name: 'uniq_itzi_external_request', unique: true });
directorySchema.index({ intakeRequestId: 1 }, { name: 'uniq_itzi_intake_locator', unique: true });
const Directory = registerModel('ItziIntakeDirectory', directorySchema, { database: 'management', collection: 'intakeDirectory' });

const routingSchema = new mongoose.Schema({
    _id: { type: O, required: true }, environmentId: { type: O, required: true, immutable: true }, systemId: { type: O, required: true, immutable: true },
    roomId: { type: O, default: null }, subEnvironmentId: { type: O, default: null },
    version: { type: Number, default: 0, required: true }, fence: { type: Number, default: 0, required: true },
    readiness: { type: String, enum: ['NOT_CONFIGURED', 'READY'], default: 'NOT_CONFIGURED' },
    fieldTemplateVersion: { type: Number, default: 0 }, bindings: { type: mongoose.Schema.Types.Mixed, default: {} },
    changedBy: O, changedAt: Date
}, options);
routingSchema.index({ environmentId: 1 }, { name: 'uniq_itzi_environment_route', unique: true });
routingSchema.index({ roomId: 1 }, { name: 'itzi_active_room' });
const Routing = registerModel('EnvironmentItziRouting', routingSchema, { database: 'environment', collection: 'itziRouting', route: 'environment' });

const boardState = new mongoose.Schema({ categoryId: { type: O, default: null }, isPinned: { type: Boolean, default: false }, pinnedAt: { type: Date, default: null }, version: { type: Number, default: 0 } }, { _id: false, strict: 'throw' });
const intakeSchema = new mongoose.Schema({
    integrationClientId: { type: O, required: true, immutable: true }, externalRequestId: { type: String, required: true, immutable: true },
    source: { type: String, enum: ['ITZI'], required: true, immutable: true },
    rawPayload: { type: mongoose.Schema.Types.Mixed, required: true, immutable: true }, payloadFingerprint: { type: String, required: true, immutable: true },
    windowsOwnerKey: { type: String, match: /^[a-f0-9]{64}$/, immutable: true },
    receivedAt: { type: Date, required: true, immutable: true }, reportedAt: { type: Date, immutable: true },
    systemId: { type: O, required: true, immutable: true }, environmentId: { type: O, required: true, immutable: true },
    roomId: { type: O, default: null }, subEnvironmentId: { type: O, default: null }, routingVersion: { type: Number, required: true },
    routeStatus: { type: String, enum: ['RESOLVED', 'NEEDS_CONFIGURATION'], required: true },
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', required: true },
    effectivePriority: { type: String, enum: ['LOW'], required: true, immutable: true },
    reviewDraft: { type: mongoose.Schema.Types.Mixed, default: {} }, preservedDrafts: { type: [mongoose.Schema.Types.Mixed], default: [] },
    identityBinding: { type: identity, immutable: true },
    submittedBy: { type: identity, immutable: true },
    requesterBinding: { type: identity, default: undefined },
    requesterBindingActive: { type: Boolean, default: undefined },
    managedBindings: { type: mongoose.Schema.Types.Mixed, default: {} },
    boardState: { type: boardState, default: () => ({}) }, routeHistory: { type: [mongoose.Schema.Types.Mixed], default: [] },
    audit: { type: [mongoose.Schema.Types.Mixed], default: [] },
    version: { type: Number, default: 1, required: true }, reviewedBy: O, reviewedAt: Date, rejectionReason: String,
    linkedInquiryId: { type: O, default: null }, linkedInquiryNumber: { type: String, default: null }
}, options);
intakeSchema.pre('validate', function () {
    if ((this.status === 'APPROVED') !== Boolean(this.linkedInquiryId && this.linkedInquiryNumber)) throw new Error('Intake approval requires exactly one real ticket link');
    if (this.status === 'REJECTED' && (!this.rejectionReason || this.linkedInquiryId)) throw new Error('Rejected intake requires reason and no ticket');
});
intakeSchema.index({ integrationClientId: 1, externalRequestId: 1 }, { name: 'uniq_itzi_intake_external', unique: true });
intakeSchema.index({ environmentId: 1, status: 1, roomId: 1, receivedAt: -1, _id: -1 }, { name: 'itzi_intake_pending_route' });
intakeSchema.index({ roomId: 1, status: 1, 'boardState.isPinned': -1, receivedAt: -1, _id: -1 }, { name: 'itzi_intake_room_board' });
intakeSchema.index({ integrationClientId: 1, 'identityBinding.key': 1, receivedAt: -1, _id: -1 }, { name: 'itzi_intake_verified_subject' });
const Intake = registerModel('ItziIntakeRequest', intakeSchema, { database: 'environment', collection: 'intakeRequests', route: 'environment' });

const selfCloseReceipt = new mongoose.Schema({
    expectedVersion: { type: Number, required: true, min: 1 }, closedVersion: { type: Number, required: true, min: 2 },
    payloadFingerprint: { type: String, required: true, match: /^[a-f0-9]{64}$/ }, closedAt: { type: Date, required: true }
}, { _id: false, strict: 'throw' });
const linkSchema = new mongoose.Schema({
    systemId: { type: O, required: true, immutable: true }, environmentId: { type: O, required: true, immutable: true },
    integrationClientId: { type: O, required: true, immutable: true }, intakeRequestId: { type: O, immutable: true },
    windowsOwnerKey: { type: String, match: /^[a-f0-9]{64}$/, immutable: true },
    ticketId: { type: O, required: true, immutable: true }, identityBinding: { type: identity, immutable: true },
    requesterBinding: { type: identity, default: undefined },
    publicSubject: { type: String, required: true }, publicDescription: { type: String, required: true },
    isPublic: { type: Boolean, required: true, default: true }, source: { type: String, enum: ['ITZI', 'MANUAL'], required: true },
    version: { type: Number, default: 1, required: true }, changedBy: O, revokedAt: { type: Date, default: null },
    lastSelfClose: { type: selfCloseReceipt, default: undefined },
    lastConnectionClose: { type: selfCloseReceipt, default: undefined }
}, options);
linkSchema.pre('validate', function () {
    if (this.source === 'ITZI' && !this.intakeRequestId) throw new Error('An ITZI link requires an intake');
    if (this.source === 'MANUAL' && (this.intakeRequestId || !this.identityBinding)) throw new Error('A manual public link requires a verified person and cannot impersonate an intake');
});
linkSchema.index({ intakeRequestId: 1 }, { name: 'uniq_itzi_intake_ticket_link', unique: true, partialFilterExpression: { source: 'ITZI' } });
linkSchema.index({ ticketId: 1 }, { name: 'uniq_itzi_ticket_origin', unique: true });
linkSchema.index({ integrationClientId: 1, 'identityBinding.key': 1, isPublic: 1, createdAt: -1, _id: -1 }, { name: 'itzi_public_subject' });
linkSchema.index({ integrationClientId: 1, windowsOwnerKey: 1, isPublic: 1, createdAt: -1, _id: -1 }, { name: 'itzi_windows_public_owner' });
const Link = registerModel('ItziIntegrationTicketLink', linkSchema, { database: 'environment', collection: 'integrationTicketLinks', route: 'environment' });

const categorySchema = new mongoose.Schema({
    environmentId: { type: O, required: true }, systemId: { type: O, required: true }, roomId: { type: O, required: true },
    boardType: { type: String, enum: ['INTAKE'], default: 'INTAKE' }, name: { type: String, required: true, maxlength: 80 },
    normalizedName: { type: String, required: true }, color: { type: String, default: null }, description: { type: String, default: null },
    isActive: { type: Boolean, default: true }, archivedAt: Date, version: { type: Number, default: 1 }, changedBy: O
}, options);
categorySchema.index({ roomId: 1, normalizedName: 1 }, { name: 'uniq_itzi_room_category', unique: true, partialFilterExpression: { isActive: true } });
const Category = registerModel('ItziIntakeCategory', categorySchema, { database: 'environment', collection: 'intakeCategories', route: 'room' });
const commandReceiptSchema = new mongoose.Schema({
    recordKind: { type: String, required: true, immutable: true, enum: ['ITZI_WINDOWS_COMMAND_RECEIPT'] },
    integrationClientId: { type: O, required: true, immutable: true },
    ownerKey: { type: String, required: true, immutable: true },
    commandId: { type: String, required: true, immutable: true },
    progressWritten: { type: Boolean, immutable: true },
    fingerprint: { type: String, required: true, immutable: true },
    response: { type: mongoose.Schema.Types.Mixed, required: true, immutable: true }
}, options);
commandReceiptSchema.index({ integrationClientId: 1, ownerKey: 1, commandId: 1 }, { unique: true, name: 'uniq_itzi_windows_command', partialFilterExpression: { recordKind: 'ITZI_WINDOWS_COMMAND_RECEIPT' } });
const CommandReceipt = registerModel('ItziWindowsCommandReceipt', commandReceiptSchema, { database: 'management', collection: 'auditEvents', recordKind: 'ITZI_WINDOWS_COMMAND_RECEIPT' });
module.exports = { Client, Directory, Routing, Intake, Link, Category, CommandReceipt };
