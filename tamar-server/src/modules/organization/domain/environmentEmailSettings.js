const { assertExactKeys, requireEnum } = require('../../../shared/validation/strictValidation.js');
const AppError = require('../../../shared/errors/AppError.js');
const { normalizeCustomerEmail } = require('../../customerNotifications/emailAddress.js');

const EMAIL_DOMAINS = Object.freeze(['IAF.idf.il', 'army.idf.il']);

const parseEnvironmentEmailSettings = (value) => {
    assertExactKeys(value, ['defaultEmailDomain', 'fromAddress', 'replyTo'], 'emailSettings');
    const settings = {
        defaultEmailDomain: requireEnum(
            value.defaultEmailDomain, 'defaultEmailDomain', EMAIL_DOMAINS
        )
    };
    for (const key of ['fromAddress', 'replyTo']) {
        if (!Object.hasOwn(value, key)) continue;
        const address = normalizeCustomerEmail(value[key] ?? '');
        if (address === null) throw new AppError({ statusCode: 400, code: 'INVALID_EMAIL_SETTINGS_ADDRESS', message: `${key} must be a single valid email address` });
        settings[key] = address || null;
    }
    return settings;
};

const environmentEmailSettingsDto = (environment) => ({
    defaultEmailDomain: environment.emailSettings?.defaultEmailDomain ?? null,
    ...(environment.emailSettings?.fromAddress != null ? { fromAddress: environment.emailSettings.fromAddress } : {}),
    ...(environment.emailSettings?.replyTo != null ? { replyTo: environment.emailSettings.replyTo } : {}),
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
