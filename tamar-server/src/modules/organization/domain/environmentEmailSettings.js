const { assertExactKeys, requireEnum } = require('../../../shared/validation/strictValidation.js');

const EMAIL_DOMAINS = Object.freeze(['IAF.idf.il', 'army.idf.il']);

const parseEnvironmentEmailSettings = (value) => {
    assertExactKeys(value, ['defaultEmailDomain'], 'emailSettings');
    return {
        defaultEmailDomain: requireEnum(
            value.defaultEmailDomain, 'defaultEmailDomain', EMAIL_DOMAINS
        )
    };
};

const environmentEmailSettingsDto = (environment) => ({
    defaultEmailDomain: environment.emailSettings?.defaultEmailDomain ?? null,
    version: environment.emailSettings?.version ?? 0,
    updatedAt: environment.emailSettings?.updatedAt ?? null,
    updatedBy: environment.emailSettings?.updatedBy
        ? String(environment.emailSettings.updatedBy) : null
});

const canManageEnvironmentEmailSettings = (access, environment) => (
    Boolean(access.isActive && (access.global || access.memberships.some((membership) => (
        membership.isActive !== false && !membership.revokedAt && !membership.revokedBy
        && String(membership.systemId) === String(environment.systemId)
        && (membership.role === 'SUPER_ADMIN'
            || (membership.role === 'ENVIRONMENT_ADMIN'
                && String(membership.environmentId) === String(environment._id)))
    ))))
);

module.exports = {
    EMAIL_DOMAINS,
    parseEnvironmentEmailSettings,
    environmentEmailSettingsDto,
    canManageEnvironmentEmailSettings
};
