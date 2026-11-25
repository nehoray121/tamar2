const mongoose = require('mongoose');
const { registerModel } = require('../../../infrastructure/database/modelFactory.js');

// Only a one-way session/token digest is retained, never a bearer credential.
const schema = new mongoose.Schema({
    _id: { type: String, match: /^session:[a-f0-9]{64}$/ },
    revokedAt: { type: Date, required: true },
    expiresAt: Date
}, { collection: 'userLifecycle', versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'expired_access_revocations', partialFilterExpression: { recordKind: 'ACCESS_SESSION_REVOCATION' } });
module.exports = registerModel('RevokedAccessSession', schema, {
    database: 'users', collection: 'userLifecycle', recordKind: 'ACCESS_SESSION_REVOCATION'
});
