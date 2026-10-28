const mongoose = require('mongoose');
const { registerModel } = require('../../../infrastructure/database/modelFactory.js');
const O = mongoose.Schema.Types.ObjectId;
const opts = { strict: 'throw', versionKey: false };
const resource = { resourceId: { type: String, required: true, match: /^(intake|manual):[a-f0-9]{24}$/ }, environmentId: { type: O, required: true }, systemId: { type: O, required: true } };
const viewSchema = new mongoose.Schema({ ...resource, identityKey: { type: String, required: true, match: /^[a-f0-9]{64}$/ }, firstOpenedAt: { type: Date, required: true } }, opts);
viewSchema.index({ resourceId: 1, identityKey: 1 }, { name: 'uniq_operations_professional_view', unique: true });
const sessionSchema = new mongoose.Schema({ ...resource,
    sessionId: { type: String, required: true }, integrationClientId: { type: O, required: true }, identityKey: { type: String, required: true },
    identity: { type: mongoose.Schema.Types.Mixed, required: true }, displayName: { type: String, required: true, maxlength: 200 },
    state: { type: String, enum: ['VIEWING', 'WORKING'], required: true }, status: { type: String, enum: ['ACTIVE', 'LEFT', 'EXPIRED', 'REVOKED'], required: true },
    sequence: { type: Number, required: true, min: 1 }, lastFingerprint: { type: String, required: true }, openedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true }, endedAt: Date, purgeAt: { type: Date, required: true }
}, opts);
sessionSchema.index({ resourceId: 1, sessionId: 1 }, { name: 'uniq_operations_presence_session', unique: true });
sessionSchema.index({ resourceId: 1, status: 1, expiresAt: 1 }, { name: 'operations_presence_live' });
sessionSchema.index({ purgeAt: 1 }, { name: 'operations_presence_cleanup', expireAfterSeconds: 0 });
const activitySchema = new mongoose.Schema({ ...resource, type: { type: String, enum: ['intake', 'inquiry'], required: true }, targetId: { type: O, required: true },
    version: { type: Number, required: true, default: 0 }, fence: { type: Number, required: true, default: 0 },
    fingerprint: { type: String, default: '' }, totalUniqueProfessionals: { type: Number, required: true, default: 0 },
    activeCount: { type: Number, required: true, default: 0 }, nextExpiryAt: { type: Date, default: null }, updatedAt: { type: Date, required: true }
}, opts);
activitySchema.index({ resourceId: 1 }, { name: 'uniq_operations_activity_resource', unique: true });
activitySchema.index({ activeCount: 1, nextExpiryAt: 1 }, { name: 'operations_activity_sweep' });
const View = registerModel('OperationsProfessionalView', viewSchema, { database: 'environment', collection: 'operationsViews', route: 'environment' });
const Presence = registerModel('OperationsPresenceSession', sessionSchema, { database: 'environment', collection: 'operationsSessions', route: 'environment' });
const Activity = registerModel('OperationsActivityState', activitySchema, { database: 'environment', collection: 'operationsActivity', route: 'environment' });
module.exports = { View, Presence, Activity, schemas: { viewSchema, sessionSchema, activitySchema } };
