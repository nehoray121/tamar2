const identityKey = ({ provider, subject }) => `external:${JSON.stringify([provider, subject])}`;

const buildIdentitySnapshot = ({ provider, subject, personalNumber, displayName, email }) => ({
    provider,
    subject,
    personalNumber,
    displayName,
    email
});

module.exports = { buildIdentitySnapshot, identityKey };
