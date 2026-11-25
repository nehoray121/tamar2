const PersonalNumberService = require('../../src/shared/auth/PersonalNumberService.js');
const { externalRevocationKey } = require('../../src/shared/auth/DeletedIdentityRevocation.js');
const { createDevelopmentSubject } = require('./identity.js');
const { accessSessionKey } = require('../../src/shared/auth/AccessSessionRevocation.js');

// The local provider owns refresh credentials. Consult the application's durable
// cutoff before refreshing, including after a crash before session-file cleanup.
// Standalone identity-provider fixtures have no application database configured.
const createSessionRevocationReader = (source) => {
    if (!source.MONGODB_URI) {
        return { isRevoked: async () => false, close: async () => {} };
    }
    if (source.MONGODB_DATABASE !== 'tamar_management') {
        throw new Error('Local identity revocation requires the approved multi-database topology');
    }
    const { MongoClient } = require('mongoose').mongo;
    const client = new MongoClient(source.MONGODB_URI, {
        serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, maxPoolSize: 2
    });
    const identity = new PersonalNumberService({
        pattern: new RegExp(source.SSO_PERSONAL_NUMBER_PATTERN || '^[A-Za-z0-9]{1,10}$', 'u')
    });
    return {
        async isRevoked(session) {
            const personalNumber = identity.normalize(session.personalNumber);
            const collection = client.db('tamar_users').collection('userLifecycle');
            const identityKey = {
                provider: String(source.SSO_PROVIDER_KEY || 'local-development').normalize('NFKC').trim().toLowerCase(),
                subject: createDevelopmentSubject(personalNumber)
            };
            const key = externalRevocationKey(identityKey);
            const sessionStartedAt = new Date(Math.floor(new Date(session.createdAt).getTime() / 1000) * 1000);
            const loggedOut = await collection.findOne({ recordKind: 'ACCESS_SESSION_REVOCATION', _id: { $in: [
                accessSessionKey({ ...identityKey, sessionId: session.hash }, 'local'),
                accessSessionKey({ ...identityKey, sessionStartedAt }, 'local')
            ] } }, { projection: { _id: 1 }, maxTimeMS: 3000 });
            if (loggedOut) return true;
            const cutoff = await collection.findOne({ _id: key, recordKind: 'IDENTITY_REVOCATION' }, {
                projection: { revokedBefore: 1 }, sort: { revokedBefore: -1 }, maxTimeMS: 3000
            });
            return Boolean(cutoff && (!session.createdAt
                || new Date(session.createdAt).getTime() <= new Date(cutoff.revokedBefore).getTime()));
        },
        close: () => client.close()
    };
};

module.exports = { createSessionRevocationReader };
