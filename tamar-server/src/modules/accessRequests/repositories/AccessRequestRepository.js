const mongoose = require('mongoose');
const { reviewQueryClauses } = require('../../../shared/auth/policy/reviewAuthority.js');
const AppError = require('../../../shared/errors/AppError.js');
const { ACCESS_REQUEST_STATUSES } = require('../../../shared/auth/policy/constants.js');
const AccessRequest = require('../models/AccessRequest.js');
const { identityKey } = require('../../../shared/contracts/identity.js');
const { isPersonalNumberSnapshot } = require('../../../shared/auth/PersonalNumberIdentityService.js');

const duplicatePendingError = (cause) => new AppError({ statusCode: 409, code: 'ACCESS_REQUEST_DUPLICATE', message: 'An equivalent pending Access Request already exists', cause });
const identityQuery = ({ provider, subject }) => ({
    'requesterIdentitySnapshot.provider': provider,
    'requesterIdentitySnapshot.subject': subject
});
const identityClauses = identity => {
    const clauses = [identityQuery(identity)];
    // Preserve a pending request from the previous signed mode without changing
    // its saved identity or binding. Only number-only mode uses this correlation.
    if (isPersonalNumberSnapshot(identity)) clauses.push({ 'requesterIdentitySnapshot.personalNumber': identity.subject });
    if (identity.requesterUserId) clauses.push({ requesterUserId: identity.requesterUserId });
    return clauses;
};
const SCOPE_FIELDS = ['requestedRole', 'requestedScopeType', 'requestedScopeId', 'systemId', 'environmentId', 'subEnvironmentId', 'roomId'];
const REVIEW_BATCH_SIZE = 100;
const REVIEW_SCOPE_ERRORS = new Set(['VALIDATION_ERROR', 'INVALID_SCOPE_HIERARCHY', 'ACCESS_REQUEST_REVIEW_FORBIDDEN']);

class AccessRequestRepository {
    async create(payload, options = {}) {
        try {
            const [request] = await AccessRequest.create([payload], { session: options.session });
            return request;
        } catch (error) {
            if (error?.code === 11000) throw duplicatePendingError(error);
            throw error;
        }
    }
    async findById(requestId, options = {}) {
        let query = AccessRequest.findById(requestId).session(options.session || null);
        if (options.includeIdentityProtection) query = query.select('+requesterKey +requesterIdentitySnapshot.personalNumber');
        return query.exec();
    }
    async findPendingEquivalent({ requestedRole, requestedScopeType, requestedScopeId, ...identity }, options = {}) {
        const clauses = isPersonalNumberSnapshot(identity) ? identityClauses(identity) : [identityQuery(identity)];
        return AccessRequest.findOne({ $or: clauses, requestedRole, requestedScopeType, requestedScopeId, status: ACCESS_REQUEST_STATUSES.PENDING })
            .select('+requesterKey').session(options.session || null).lean().exec();
    }
    async findCurrentPendingForIdentity(identity, options = {}) {
        const query = { status: ACCESS_REQUEST_STATUSES.PENDING, $or: identityClauses(identity) };
        return AccessRequest.findOne(query).sort({ createdAt: -1 }).session(options.session || null).lean().exec();
    }
    async listForIdentity(identity, options = {}) {
        const query = { $or: identityClauses(identity) };
        return AccessRequest.find(query).sort({ createdAt: -1 }).session(options.session || null).lean().exec();
    }
    async listReviewable(effectiveAccess, { status = ACCESS_REQUEST_STATUSES.PENDING, page = 1, limit = 25 } = {}, { validateScope } = {}) {
        if (typeof validateScope !== 'function') throw new TypeError('Reviewer listing requires a canonical review policy validator');
        const clauses = reviewQueryClauses(effectiveAccess);
        if (!clauses.length) return { items: [], total: 0, page, limit };
        const query = { status, $or: clauses };
        return this.listCanonicalReviewable(query, { page, limit, validateScope });
    }

    async listCanonicalReviewable(query, { page, limit, validateScope }) {
        // Hierarchy nodes live in separate Environment databases, so a users-DB
        // lookup cannot establish current canonical lineage. Stream distinct
        // target tuples/counts; never load all request payloads or accumulate an
        // unbounded allow/deny ID list. The per-call scope cache is also bounded.
        const scopeCache = new Map();
        const isReviewable = async request => {
            const scope = Object.fromEntries(SCOPE_FIELDS.map(key => [key, request[key] ?? null]));
            const key = JSON.stringify(scope);
            if (scopeCache.has(key)) return scopeCache.get(key);
            let allowed = true;
            try { await validateScope(scope); }
            catch (error) {
                if (!REVIEW_SCOPE_ERRORS.has(error?.code)) throw error;
                allowed = false;
            }
            if (scopeCache.size >= REVIEW_BATCH_SIZE) scopeCache.delete(scopeCache.keys().next().value);
            scopeCache.set(key, allowed);
            return allowed;
        };
        // Mongoose does not cast aggregation pipelines. Cast the same match
        // predicate as find() before sending ObjectId grants to aggregation.
        const aggregateQuery = new mongoose.Query().cast(AccessRequest, query);
        const scopes = AccessRequest.aggregate([
            { $match: aggregateQuery },
            { $group: {
                _id: Object.fromEntries(SCOPE_FIELDS.map(key => [key, { $ifNull: [`$${key}`, null] }])),
                count: { $sum: 1 }
            } }
        ]).allowDiskUse(true).cursor({ batchSize: REVIEW_BATCH_SIZE });
        let total = 0;
        try {
            for await (const group of scopes) if (await isReviewable(group._id)) total += group.count;
        } finally {
            await scopes.close();
        }

        const offset = (page - 1) * limit;
        if (offset >= total) return { items: [], total, page, limit };
        const selectedIds = [];
        let visible = 0;
        let after = null;
        while (selectedIds.length < limit) {
            const candidateQuery = after ? { $and: [query, { $or: [
                { createdAt: { $gt: after.createdAt } },
                { createdAt: after.createdAt, _id: { $gt: after._id } }
            ] }] } : query;
            const batch = await AccessRequest.find(candidateQuery)
                .select([...SCOPE_FIELDS, '_id', 'createdAt'].join(' '))
                .sort({ createdAt: 1, _id: 1 }).limit(REVIEW_BATCH_SIZE).lean().exec();
            if (!batch.length) break;
            for (const request of batch) {
                if (await isReviewable(request)) {
                    if (visible >= offset) selectedIds.push(request._id);
                    visible++;
                    if (selectedIds.length === limit) break;
                }
            }
            after = batch[batch.length - 1];
            if (batch.length < REVIEW_BATCH_SIZE) break;
        }
        const items = selectedIds.length ? await AccessRequest.find({ $and: [query, { _id: { $in: selectedIds } }] })
            .sort({ createdAt: 1, _id: 1 }).limit(limit).lean().exec() : [];
        return { items, total, page, limit };
    }
    async savePendingDecision(request, updates, options = {}) {
        const updated = await AccessRequest.findOneAndUpdate(
            { _id: request._id, status: ACCESS_REQUEST_STATUSES.PENDING },
            { $set: updates, $unset: {
                'requesterIdentitySnapshot.personalNumber': ''
            } },
            { returnDocument: 'after', runValidators: true, session: options.session }
        ).exec();
        if (!updated) throw new AppError({ statusCode: 409, code: 'ACCESS_REQUEST_NOT_PENDING', message: 'Access Request is no longer pending' });
        return updated;
    }
}

module.exports = AccessRequestRepository;
module.exports.identityKey = identityKey;
