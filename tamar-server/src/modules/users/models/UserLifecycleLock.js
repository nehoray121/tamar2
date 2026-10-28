const mongoose = require('mongoose');
const { registerModel } = require('../../../infrastructure/database/modelFactory.js');

// A shared write fence serializes account authority changes with deletion.
// It contains no account identity or credentials.
const schema = new mongoose.Schema({
    _id: { type: String, required: true },
    revision: { type: Number, default: 0 }
}, { collection: 'userLifecycle', versionKey: false });

module.exports = registerModel('UserLifecycleLock', schema, {
    database: 'users', collection: 'userLifecycle', recordKind: 'LIFECYCLE_LOCK'
});
