const mongoose = require('mongoose');
const AppError = require('../../shared/errors/AppError.js');
const { registerModel } = require('../../infrastructure/database/modelFactory.js');
const { reportValidator, receiptValidator, REPORT_KINDS, HARD_MAX_REPORT_BYTES } = require('./operationsReportPolicy.js');
const O = mongoose.Schema.Types.ObjectId;
const identity = new mongoose.Schema({ source: { type: String, enum: ['SUPPORT', 'OPERATIONS', 'TAMAR'], required: true }, integrationClientId: O, identityKey: { type: String, maxlength: 256 }, userId: O }, { _id: false, strict: 'throw' });
const fixed = (type, extra = {}) => ({ type, required: true, immutable: true, ...extra });
const bytes = maximum => ({ type: Number, required: true, min: 1, max: maximum });
const schema = new mongoose.Schema({
    resourceId: fixed(String, { match: /^(intake|manual):[a-f0-9]{24}$/ }),
    systemId: fixed(O), storageEnvironmentId: fixed(O), kind: fixed(String, { enum: REPORT_KINDS }),
    // Legacy original identifiers remain unchanged; new retry identities live in receipts.
    integrationClientId: { type: O, immutable: true }, externalReportId: { type: String, maxlength: 36, immutable: true },
    source: { type: String, enum: ['ITZI_OPERATIONS', 'ITZI_SUPPORT', 'TAMAR'], required: true },
    contentType: { type: String, enum: ['text/html; charset=utf-8'], required: true }, encoding: { type: String, enum: ['gzip'], required: true },
    sha256: { type: String, match: /^[a-f0-9]{64}$/, required: true },
    originalBytes: bytes(HARD_MAX_REPORT_BYTES), storedBytes: bytes(HARD_MAX_REPORT_BYTES + 65536),
    content: { type: Buffer, required: true, select: false },
    version: { type: Number, min: 1 }, currentOperationId: { type: String, maxlength: 36 }, uploadedBy: identity,
    uploadedByIdentityKey: { type: String, maxlength: 256 }, treatmentCycle: { type: Number, min: 0 }, updatedAt: Date,
    closureEventId: O, closureVersion: { type: Number, min: 1 }, closureEventAt: Date
}, { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw', versionKey: false });
schema.pre('save', function requireCas() { if (!this.isNew) throw new AppError({ statusCode: 405, code: 'REPORT_CAS_REQUIRED', message: 'Report replacement requires the authorized versioned command' }); });
for (const hook of ['updateMany', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete']) schema.pre(hook, () => { throw new AppError({ statusCode: 405, code: 'REPORT_COMMAND_REQUIRED', message: 'Report mutation requires the authorized versioned command' }); });
schema.index({ resourceId: 1, kind: 1 }, { name: 'uniq_operations_report_slot', unique: true });
schema.index({ integrationClientId: 1, externalReportId: 1 }, { name: 'uniq_operations_external_report', unique: true, partialFilterExpression: { integrationClientId: { $type: 'objectId' }, externalReportId: { $type: 'string' } } });
const OperationsReport = registerModel('OperationsReport', schema, { database: 'management', collection: 'operationsReports' });

const receiptSchema = new mongoose.Schema({
    writeActorKey: fixed(String, { match: /^(?:(?:integration|user):[a-f0-9]{24}|windows:[a-f0-9]{64})$/ }), operationId: fixed(String, { maxlength: 36 }),
    resourceId: fixed(String), reportId: fixed(O), kind: fixed(String, { enum: REPORT_KINDS }),
    expectedVersion: fixed(Number, { min: 0 }), version: fixed(Number, { min: 1 }),
    sha256: fixed(String, { match: /^[a-f0-9]{64}$/ }), originalBytes: fixed(Number, { min: 1, max: HARD_MAX_REPORT_BYTES }), storedBytes: fixed(Number, { min: 1, max: HARD_MAX_REPORT_BYTES + 65536 }),
    treatmentCycle: { type: Number, min: 0, immutable: true }, acceptedAt: fixed(Date), uploadedBy: fixed(identity), fingerprint: fixed(String),
    legacy: { type: Boolean, immutable: true }, closureEventId: { type: O, immutable: true }, closureVersion: { type: Number, immutable: true }, closureEventAt: { type: Date, immutable: true }
}, { strict: 'throw', versionKey: false });
receiptSchema.pre('save', function immutableReceipt() { if (!this.isNew) throw new AppError({ statusCode: 405, code: 'REPORT_RECEIPT_IMMUTABLE', message: 'Report operation receipts are immutable' }); });
for (const hook of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete']) receiptSchema.pre(hook, () => { throw new AppError({ statusCode: 405, code: 'REPORT_RECEIPT_IMMUTABLE', message: 'Report operation receipts are immutable' }); });
receiptSchema.index({ writeActorKey: 1, operationId: 1 }, { name: 'uniq_operations_report_operation', unique: true });
receiptSchema.index({ reportId: 1, version: 1 }, { name: 'uniq_operations_report_receipt_version', unique: true });
const OperationsReportReceipt = registerModel('OperationsReportReceipt', receiptSchema, { database: 'management', collection: 'operationsReportReceipts' });
module.exports = { OperationsReport, OperationsReportReceipt, reportValidator, receiptValidator, REPORT_KINDS, HARD_MAX_REPORT_BYTES };

