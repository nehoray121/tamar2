const DeletedUserIdentity = require('../../modules/users/models/DeletedUserIdentity.js');
const { authenticationError } = require('./authenticationErrors.js');
const { createHash } = require('node:crypto');

const externalRevocationKey = ({ provider, subject } = {}) => provider && subject
    ? `external:${createHash('sha256').update(JSON.stringify([provider, subject])).digest('hex')}` : undefined;

const revokeDeletedIdentity = async (user, session) => {
    let identity = user.externalIdentity;
    if (!identity?.provider && !identity?.subject
        && process.env.TAMAR_AUTH_MODE === 'local-personal-number' && user.personalNumber) {
        // The existing local issuer contract determines this subject exactly,
        // including for credentials issued before the first Tamar binding.
        const { createDevelopmentSubject, normalizeDevelopmentPersonalNumber } = require('../../../scripts/local-auth/identity.js');
        if (normalizeDevelopmentPersonalNumber(user.personalNumber)) {
            identity = {
                provider: String(process.env.SSO_PROVIDER_KEY || 'local-development').normalize('NFKC').trim().toLowerCase(),
                subject: createDevelopmentSubject(user.personalNumber)
            };
        }
    }
    const key = externalRevocationKey(identity);
    if (!key) return;
    await DeletedUserIdentity.findOneAndUpdate(
        { _id: key },
        { $max: { revokedBefore: new Date() } },
        { upsert: true, session }
    ).exec();
};

const assertIdentitySessionCurrent = async (auth, { session } = {}) => {
    const key = externalRevocationKey(auth);
    if (!key) return;
    const revoked = await DeletedUserIdentity.findById(key).session(session || null).lean().exec();
    const issuedAt = auth.sessionStartedAt || auth.tokenIssuedAt;
    if (revoked && (!issuedAt
        || new Date(issuedAt).getTime() <= new Date(revoked.revokedBefore).getTime())) {
        throw authenticationError('ACCOUNT_SESSION_REVOKED', undefined, 'account_deleted');
    }
};

const revokeLocalRefreshCredentials = async (user, personalNumberService) => {
    if (process.env.TAMAR_AUTH_MODE !== 'local-personal-number'
        || !user.personalNumber) return;
    const { PersistentLocalSessions } = require('../../../scripts/local-auth/persistentSessions.js');
    new PersistentLocalSessions().revokeWhere((number) => {
        try {
            return personalNumberService.normalize(number) === user.personalNumber;
        } catch { return false; }
    });
};

module.exports = { externalRevocationKey, revokeDeletedIdentity, assertIdentitySessionCurrent, revokeLocalRefreshCredentials };
