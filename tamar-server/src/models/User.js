const mongoose = require('mongoose');
const { registerModel } = require('../persistence/modelFactory.js');

const externalIdentitySchema = new mongoose.Schema({
    provider: { type: String, trim: true, lowercase: true },
    subject: { type: String, trim: true }
}, { _id: false });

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
    lastLoginAt: Date,
    lastIdentitySyncAt: Date
}, {
    collection: 'users',
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: {
        transform: (_document, value) => {
            delete value.personalNumber;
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
