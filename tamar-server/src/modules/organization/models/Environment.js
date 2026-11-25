const mongoose = require('mongoose');
const {
    normalizeOrganizationDescription,
    normalizeOrganizationKey,
    normalizeOrganizationName,
    validateOrganizationLifecycle
} = require('../domain/validators.js');

const environmentSchema = new mongoose.Schema({
    // Missing is retained for legacy environments; public creation requires OU.
    ou: { type: String, default: undefined, set: require('../domain/environmentOu.js').optionalEnvironmentOu },
    ouVersion: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
    emailSettings: {
        type: new mongoose.Schema({
            defaultEmailDomain: {
                type: String,
                enum: require('../domain/environmentEmailSettings.js').EMAIL_DOMAINS,
                required: true
            },
            fromAddress: { type: String, maxlength: 254 },
            replyTo: { type: String, maxlength: 254 },
            version: { type: Number, min: 1, required: true },
            updatedAt: { type: Date, required: true },
            updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
        }, { _id: false }),
        default: undefined
    },
    databaseName: { type: String, required: true, immutable: true },
    connectionKey: { type: String, enum: ['primary'], default: 'primary', required: true, immutable: true },
    provisioningState: { type: String, enum: ['PREPARING', 'READY', 'FAILED'], required: true },
    schemaVersion: { type: Number, default: 1, required: true },
    requestedActive: { type: Boolean, default: true },
    provisioningError: String,
    provisioningFingerprint: { type: String, immutable: true },
    systemId: { type: mongoose.Schema.Types.ObjectId, ref: 'System', required: true },
    key: { type: String, required: true, set: normalizeOrganizationKey },
    name: { type: String, required: true, set: normalizeOrganizationName },
    description: { type: String, set: normalizeOrganizationDescription },
    isActive: { type: Boolean, default: true, required: true },
    archivedAt: Date,
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, {
    collection: 'environments',
    timestamps: true,
    optimisticConcurrency: true
});

environmentSchema.pre('validate', function validateEnvironment() {
    validateOrganizationLifecycle(this);
});

environmentSchema.index({ systemId: 1, key: 1 }, { name: 'uniq_environment_key_per_system', unique: true });
environmentSchema.index({ databaseName: 1 }, { name: 'uniq_environment_database_name', unique: true });
environmentSchema.index({ ou: 1 }, { name: require('../domain/environmentOu.js').ENVIRONMENT_OU_INDEX, unique: true, partialFilterExpression: { ou: { $type: 'string' } } });
environmentSchema.index({ systemId: 1, isActive: 1, archivedAt: 1 }, { name: 'environment_system_lifecycle_lookup' });

const Environment = require('../../../infrastructure/database/modelFactory.js').registerModel('Environment', environmentSchema, {
    database: 'management', collection: 'organizationRegistry', recordKind: 'ENVIRONMENT'
});

module.exports = Environment;
