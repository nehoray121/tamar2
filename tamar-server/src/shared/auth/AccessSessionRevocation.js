const { createHash } = require('node:crypto');
const RevokedAccessSession = require('../../modules/users/models/RevokedAccessSession.js');
const { authenticationError } = require('./authenticationErrors.js');

const accessSessionKey = ({ provider, subject, sessionStartedAt, sessionId }, token) => {
    if (!token) return undefined;
    // Local issuer refreshes retain auth_time; revoke all its access tokens.
    // Organizational tokens have no guaranteed session claim: bind exactly to
    // the verified credential and let the host end its own issuer session.
    const value = sessionId ? [provider, subject, sessionId] : sessionStartedAt ? [provider, subject, new Date(sessionStartedAt).toISOString()] : token;
    return `session:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
};
const assertAccessSessionCurrent = async (auth, { session } = {}) => {
    if (auth.sessionRevocationKey && await RevokedAccessSession.exists({ _id: auth.sessionRevocationKey }).session(session || null)) {
        throw authenticationError('ACCOUNT_SESSION_REVOKED', undefined, 'session_logged_out');
    }
};
const revokeAccessSession = async auth => {
    if (!auth.sessionRevocationKey) throw authenticationError('INVALID_ACCESS_TOKEN');
    await RevokedAccessSession.updateOne({ _id: auth.sessionRevocationKey }, { $setOnInsert: {
        revokedAt: new Date(),
        // Keep local refresh-session revocations; no expiry guarantee is part
        // of that issuer's refresh contract. Token records outlive JWT skew.
        ...(!auth.sessionStartedAt ? { expiresAt: new Date(new Date(auth.sessionExpiresAt ?? auth.tokenExpiresAt).getTime() + 86400000) } : {})
    } }, { upsert: true });
};
// SharePoint assertions are one-time credentials. A separate digest domain
// shares the existing unique index and TTL without storing the assertion.
const consumeSharePointProof = async ({ issuer, id, expiresAt }) => {
    const _id = accessSessionKey({}, ['sharepoint-proof', issuer, id]);
    try {
        await RevokedAccessSession.create({ _id, revokedAt: new Date(), expiresAt });
    } catch (error) {
        if (error?.code === 11000) throw authenticationError('SHAREPOINT_PROOF_REPLAYED', undefined, 'sharepoint_proof_replayed');
        throw error;
    }
};
module.exports = { accessSessionKey, assertAccessSessionCurrent, revokeAccessSession, consumeSharePointProof };
