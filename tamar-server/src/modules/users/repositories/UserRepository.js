const AppError = require('../../../shared/errors/AppError.js');
const User = require('../models/User.js');

const selectIdentity = (query, include) => include
    ? query.select('+personalNumber') : query;
const identityConflict = () => new AppError({ statusCode: 409, code: 'IDENTITY_BINDING_CONFLICT', message: 'The verified identity conflicts with another Tamar user' });
const assertPersonalNumber = (value) => {
    if (typeof value !== 'string' || !value || value.length > 128 || /[\u0000-\u001F\u007F]/u.test(value)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'Personal number must be a valid string', fieldErrors: { personalNumber: 'Personal number must be a valid string' } });
    }
};

class UserRepository {
    async assertIdentitySessionCurrent(auth, options) {
        return require('../../../shared/auth/DeletedIdentityRevocation.js').assertIdentitySessionCurrent(auth, options);
    }
    async findById(userId, { session, includeIdentityProtection = false } = {}) {
        return selectIdentity(User.findById(userId).session(session || null), includeIdentityProtection).exec();
    }
    async findActiveById(userId, options = {}) {
        return User.findOne({ _id: userId, isActive: true }).session(options.session || null).exec();
    }
    async findByIds(userIds, options = {}) {
        return User.find({ _id: { $in: userIds } }).session(options.session || null).lean().exec();
    }
    async findSummariesByIds(userIds, options = {}) {
        const users = await User.find({ _id: { $in: userIds } }).select('_id displayName email')
            .session(options.session || null).lean().exec();
        const present = new Set(users.map((user) => String(user._id)));
        return [...users, ...[...new Set(userIds.map(String))]
            .filter((id) => !present.has(id))
            .map((id) => ({ _id: id, displayName: 'משתמש שנמחק', email: null }))];
    }
    async findByExternalIdentity(provider, subject, options = {}) {
        const query = User.findOne({
            'externalIdentity.provider': String(provider).trim().toLowerCase(),
            'externalIdentity.subject': String(subject).trim()
        }).session(options.session || null);
        return selectIdentity(query, options.includeIdentityProtection).exec();
    }
    async findByPersonalNumber(personalNumber, options = {}) {
        assertPersonalNumber(personalNumber);
        const query = User.findOne({ personalNumber }).session(options.session || null);
        return selectIdentity(query, options.includeIdentityProtection).exec();
    }
    async bindExternalIdentity(userId, auth, options = {}) {
        assertPersonalNumber(auth.personalNumber);
        try {
            const bound = await User.findOneAndUpdate(
                { _id: userId, personalNumber: auth.personalNumber, $or: [{ externalIdentity: { $exists: false } }, { 'externalIdentity.provider': { $exists: false }, 'externalIdentity.subject': { $exists: false } }] },
                { $set: { externalIdentity: { provider: auth.provider, subject: auth.subject }, lastIdentitySyncAt: new Date() } },
                { returnDocument: 'after', session: options.session, runValidators: true }
            ).select('+personalNumber').exec();
            if (bound) return bound;
            const existing = await this.findById(userId, { ...options, includeIdentityProtection: true });
            if (existing?.personalNumber === auth.personalNumber && existing.externalIdentity?.provider === auth.provider
                && existing.externalIdentity?.subject === auth.subject) return existing;
            throw identityConflict();
        } catch (error) {
            if (error?.code === 11000) throw identityConflict();
            throw error;
        }
    }
    async findOrCreateFromIdentitySnapshot(snapshot, options = {}) {
        assertPersonalNumber(snapshot.personalNumber);
        if (typeof snapshot.provider !== 'string' || !snapshot.provider || typeof snapshot.subject !== 'string' || !snapshot.subject) throw identityConflict();
        try {
            const user = await User.findOneAndUpdate(
                { personalNumber: snapshot.personalNumber },
                { $setOnInsert: {
                    personalNumber: snapshot.personalNumber,
                    externalIdentity: { provider: snapshot.provider, subject: snapshot.subject },
                    displayName: snapshot.displayName || 'Organizational user',
                    email: snapshot.email,
                    isActive: true,
                    lastIdentitySyncAt: new Date()
                } },
                { upsert: true, returnDocument: 'after', runValidators: true, session: options.session }
            ).select('+personalNumber').exec();
            if (user.externalIdentity?.provider || user.externalIdentity?.subject) {
                if (user.externalIdentity.provider !== snapshot.provider || user.externalIdentity.subject !== snapshot.subject) throw identityConflict();
                return user;
            }
            const bound = await this.bindExternalIdentity(user._id, snapshot, options);
            if (!bound) throw identityConflict();
            return bound;
        } catch (error) {
            if (error?.code === 11000) throw identityConflict();
            throw error;
        }
    }
    async create(payload, options = {}) {
        assertPersonalNumber(payload.personalNumber);
        const allowed = ['personalNumber', 'displayName', 'email', 'isActive', 'externalIdentity'];
        if (Object.keys(payload).some(key => !allowed.includes(key))) throw new AppError({
            statusCode: 400, code: 'VALIDATION_ERROR', message: 'Unsupported user creation field'
        });
        const [user] = await User.create([payload], { session: options.session });
        return user;
    }
}

module.exports = UserRepository;
