const protectedIdentity = (subject, { provider = 'test-provider', personalNumber = subject, displayName = `Test ${subject}`, email } = {}) => ({
    externalIdentity: { provider, subject },
    personalNumber,
    displayName,
    ...(email ? { email } : {})
});
const identitySnapshot = (user) => ({
    provider: user.externalIdentity.provider,
    subject: user.externalIdentity.subject,
    personalNumber: user.personalNumber,
    displayName: user.displayName,
    email: user.email
});

module.exports = { identitySnapshot, protectedIdentity };
