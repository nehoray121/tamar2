const mongoose = require('mongoose');
const { registerModel } = require('../../../infrastructure/database/modelFactory.js');

const externalIdentitySchema = new mongoose.Schema({
    provider: { type: String, trim: true, lowercase: true },
    subject: { type: String, trim: true }
}, { _id: false });

const globalAdminGrantSchema = new mongoose.Schema({
    version: { type: Number, required: true, enum: [1] },
    grantedAt: { type: Date, required: true },
    grantedBy: { type: String, required: true, trim: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 }
}, { _id: false, strict: 'throw' });

const userSchema = new mongoose.Schema({
    externalIdentity: { type: externalIdentitySchema, default: undefined },
    // Storage never casts numbers or applies search-input normalization.
    personalNumber: {
        type: String,
        cast: [false, 'Personal number must be a string'],
        select: false,
        required: true,
        validate: {
            validator: (value) => value === undefined || (typeof value === 'string'
                && value.length > 0 && value.length <= 128 && !/[\u0000-\u001F\u007F]/u.test(value)),
            message: 'Personal number has an invalid storage format'
        }
    },
    displayName: { type: String, trim: true, required: true },
    email: { type: String, trim: true, lowercase: true },
    isActive: { type: Boolean, default: true, required: true },
    // Never accepted by user/membership APIs. Trusted operator workflow only.
    globalAdminGrant: { type: globalAdminGrantSchema, default: undefined },
    lastLoginAt: Date,
    lastIdentitySyncAt: Date
}, {
    collection: 'users',
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: {
        transform: (_document, value) => {
            delete value.personalNumber;
            delete value.globalAdminGrant;
            return value;
        }
    }
});


userSchema.index(
    { personalNumber: 1 },
    { name: 'uniq_user_personal_number', unique: true, partialFilterExpression: { personalNumber: { $type: 'string' } } }
);
userSchema.index(
    { 'externalIdentity.provider': 1, 'externalIdentity.subject': 1 },
    { name: 'uniq_user_external_identity', unique: true, partialFilterExpression: { 'externalIdentity.provider': { $type: 'string' }, 'externalIdentity.subject': { $type: 'string' } } }
);

const User = registerModel('User', userSchema, { database: 'users', collection: 'users' });

module.exports = User;
