const mongoose = require('mongoose');
const { registerModel } = require('../../../infrastructure/database/modelFactory.js');

// A revocation cutoff cannot authenticate, provision, or identify a historical
// actor. It intentionally has no user ID, profile, roles or external subject.
const schema = new mongoose.Schema({
    // Only the provider/subject pair; never a personal-number tombstone.
    _id: { type: String, match: /^external:[a-f0-9]{64}$/ },
    revokedBefore: { type: Date, required: true }
}, { collection: 'userLifecycle', versionKey: false });

module.exports = registerModel('DeletedUserIdentity', schema, {
    database: 'users', collection: 'userLifecycle', recordKind: 'IDENTITY_REVOCATION'
});
