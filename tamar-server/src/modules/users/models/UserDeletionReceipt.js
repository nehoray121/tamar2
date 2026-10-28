const mongoose = require('mongoose');
const { registerModel } = require('../../../infrastructure/database/modelFactory.js');

// Minimal deletion audit and retry receipt. No names, credentials or identifiers
// used for authentication are retained, and the old account id is never reused.
const schema = new mongoose.Schema({
    _id: { type: mongoose.Schema.Types.ObjectId, required: true },
    actorUserId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    confirmationDigest: { type: String, required: true, immutable: true, select: false },
    counts: {
        memberships: Number, pendingAccessRequests: Number,
        activeAssignments: Number, affectedTickets: Number
    },
    deletedAt: { type: Date, required: true, immutable: true }
}, { collection: 'userLifecycle', versionKey: false, strict: 'throw' });

module.exports = registerModel('UserDeletionReceipt', schema, {
    database: 'users', collection: 'userLifecycle', recordKind: 'DELETION_RECEIPT'
});
