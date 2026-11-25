const { fail } = require('./validation.js');
const DEFAULT_LIFETIME_DAYS = 90;

function credentialExpiry(value, now = Date.now()) {
    if (value === undefined) return new Date(now + DEFAULT_LIFETIME_DAYS * 86400000);
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
        || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19)
        || Date.parse(value) <= now) {
        fail(422, 'INVALID_ITZI_EXPIRY', 'expiresAt must be a future calendar-valid UTC timestamp', { expiresAt: 'Use a future ISO-8601 UTC timestamp ending in Z' });
    }
    return new Date(value);
}

function assertCredentialNotExpired(client, now = Date.now()) {
    // Old records are deliberately grandfathered until an explicit expiry update
    // or rotation. No startup backfill, implicit revocation, or TTL deletion.
    if (client.expiresAt == null) return;
    const deadline = new Date(client.expiresAt).getTime();
    if (!Number.isFinite(deadline) || deadline <= now) fail(401, 'ITZI_CREDENTIAL_EXPIRED', 'The integration credential has expired');
}

module.exports = { DEFAULT_LIFETIME_DAYS, credentialExpiry, assertCredentialNotExpired };
