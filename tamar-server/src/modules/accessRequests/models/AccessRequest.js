const mongoose = require('mongoose');
const { registerModel } = require('../../../infrastructure/database/modelFactory.js');
const {
    ACCESS_REQUEST_STATUSES,
    ACCESS_REQUEST_STATUS_VALUES,
    ACCESS_REQUEST_TYPE_VALUES,
    REQUESTABLE_ROLES,
    SCOPE_TYPE_VALUES,
    SCOPE_TYPES
} = require('../../../shared/auth/policy/constants.js');
const { assertApprovedRoleNotHigher, assertHierarchyReferences, assertRequestRoleScopeCompatibility, normalizeExternalIdentity } = require('../../../shared/auth/policy/validators.js');
const { identityKey } = require('../../../shared/contracts/identity.js');
const { isPersonalNumberSnapshot } = require('../../../shared/auth/PersonalNumberIdentityService.js');

const identityRequired = function () { return !this.ownerDocument().requesterDeletedAt; };
const identitySnapshotSchema = new mongoose.Schema({
    provider: { type: String, trim: true, lowercase: true, required: identityRequired },
    subject: { type: String, required: identityRequired },
    // Explicitly distinguish a client assertion from a legacy signed-provider identity.
    identityAssurance: { type: String, enum: ['client-asserted', 'signed-token'] },
    // Kept only while an initial request needs to provision an account.
    personalNumber: { type: String, cast: [false, 'Personal number must be a string'], select: false },
    displayName: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true }
}, { _id: false, toJSON: { transform: (_document, value) => {
    delete value.personalNumber;
    return value;
} } });

const accessRequestSchema = new mongoose.Schema({
    requesterUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    requesterDeletedAt: { type: Date, default: null },
    requesterIdentitySnapshot: { type: identitySnapshotSchema, required: true },
    requesterKey: { type: String, required: true, select: false, immutable: true },
    requestType: { type: String, enum: ACCESS_REQUEST_TYPE_VALUES, required: true },
    requestedRole: { type: String, enum: REQUESTABLE_ROLES, required: true },
    requestedScopeType: { type: String, enum: SCOPE_TYPE_VALUES, required: true },
    requestedScopeId: { type: mongoose.Schema.Types.ObjectId, required: true },
    systemId: { type: mongoose.Schema.Types.ObjectId, required: true },
    environmentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    subEnvironmentId: { type: mongoose.Schema.Types.ObjectId, required: function () {
        return [SCOPE_TYPES.SUB_ENVIRONMENT, SCOPE_TYPES.ROOM].includes(this.requestedScopeType);
    } },
    roomId: mongoose.Schema.Types.ObjectId,
    reason: { type: String, trim: true, maxlength: 1000 },
    status: { type: String, enum: ACCESS_REQUEST_STATUS_VALUES, default: ACCESS_REQUEST_STATUSES.PENDING, required: true },
    assignedApproverIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    reviewComment: { type: String, trim: true, maxlength: 1000 },
    approvedRole: { type: String, enum: REQUESTABLE_ROLES },
    approvedScopeType: { type: String, enum: SCOPE_TYPE_VALUES },
    approvedScopeId: mongoose.Schema.Types.ObjectId,
    createdMembershipId: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganizationMembership' }
}, { collection: 'accessRequests', timestamps: true, optimisticConcurrency: true });

accessRequestSchema.pre('validate', function validateAccessRequest() {
    assertRequestRoleScopeCompatibility(this.requestedRole, this.requestedScopeType);
    assertHierarchyReferences({
        role: this.requestedRole,
        scopeType: this.requestedScopeType,
        scopeId: this.requestedScopeId,
        systemId: this.systemId,
        environmentId: this.environmentId,
        subEnvironmentId: this.subEnvironmentId,
        roomId: this.roomId
    });
    if (this.requesterDeletedAt) {
        if (this.status === ACCESS_REQUEST_STATUSES.PENDING) throw new Error('Deleted requester cannot retain a pending access request');
        this.requesterKey = `deleted:${this.requesterUserId}`;
    } else {
        const snapshot = this.requesterIdentitySnapshot;
        const personalAssertion = snapshot?.provider === 'personal-number' && snapshot.identityAssurance === 'client-asserted';
        if (personalAssertion && !isPersonalNumberSnapshot(snapshot)) throw new Error('Invalid requester identifier');
        const identity = personalAssertion
            ? { provider: snapshot.provider, subject: snapshot.subject }
            : normalizeExternalIdentity(snapshot);
        this.requesterIdentitySnapshot.provider = identity.provider;
        this.requesterIdentitySnapshot.subject = identity.subject;
        this.requesterKey = identityKey(identity);
    }
    const isApproved = [ACCESS_REQUEST_STATUSES.APPROVED, ACCESS_REQUEST_STATUSES.APPROVED_WITH_CHANGES].includes(this.status);
    if (isApproved) {
        assertApprovedRoleNotHigher(this.requestedRole, this.approvedRole);
        assertRequestRoleScopeCompatibility(this.approvedRole, this.approvedScopeType);
        if (!this.reviewedBy || !this.reviewedAt || !this.approvedScopeId || !this.createdMembershipId) throw new Error('Approved request requires reviewer, decision scope and created membership');
    }
});

accessRequestSchema.index(
    { requesterKey: 1, requestedRole: 1, requestedScopeType: 1, requestedScopeId: 1 },
    { name: 'uniq_pending_access_request', unique: true, partialFilterExpression: { status: ACCESS_REQUEST_STATUSES.PENDING } }
);
accessRequestSchema.index({ status: 1, createdAt: -1 }, { name: 'access_request_reviewer_queue' });
accessRequestSchema.index({ requestedScopeType: 1, requestedScopeId: 1, status: 1 }, { name: 'access_request_scope_lookup' });

const AccessRequest = registerModel('AccessRequest', accessRequestSchema, {
    database: 'users', collection: 'accessRequests'
});

module.exports = AccessRequest;
