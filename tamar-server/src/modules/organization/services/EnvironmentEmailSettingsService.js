const AppError = require('../../../shared/errors/AppError.js');
const Environment = require('../models/Environment.js');
const {
    parseEnvironmentEmailSettings,
    environmentEmailSettingsDto,
    canManageEnvironmentEmailSettings
} = require('../domain/environmentEmailSettings.js');

const forbidden = () => new AppError({
    statusCode: 403,
    code: 'ENVIRONMENT_EMAIL_SETTINGS_FORBIDDEN',
    message: 'The authenticated user cannot access these environment email settings'
});

class EnvironmentEmailSettingsService {
    constructor({ authorizationService, transactionRunner, environmentModel = Environment, auditWriter }) {
        Object.assign(this, { authorizationService, transactionRunner, environmentModel });
        this.auditWriter = auditWriter || ((event, session) => (
            require('../../../infrastructure/database/modelFactory.js')
                .connectionFor('management').collection('auditEvents').insertOne(event, { session })
        ));
    }

    async authorize(userId, environmentId, write = false, session) {
        const { environment } = await this.authorizationService.integrityService
            .resolveEnvironment(environmentId, { requireOperational: true, session });
        const access = await this.authorizationService.access(userId, { session });
        if (!access.global && !access.environmentIds.some((id) => String(id) === String(environment._id))) {
            throw forbidden();
        }
        const canUpdate = canManageEnvironmentEmailSettings(access, environment);
        if (write && !canUpdate) throw forbidden();
        return { environment, canUpdate };
    }

    dto(environment, canUpdate) {
        return {
            environmentId: String(environment._id),
            ...environmentEmailSettingsDto(environment),
            canUpdate
        };
    }

    async get(userId, environmentId) {
        const { environment, canUpdate } = await this.authorize(userId, environmentId);
        return this.dto(environment, canUpdate);
    }

    async update(userId, environmentId, input, expectedVersion) {
        const settings = parseEnvironmentEmailSettings(input);
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= Number.MAX_SAFE_INTEGER) {
            throw new AppError({ statusCode: 400, code: 'INVALID_VERSION', message: 'Invalid email settings version' });
        }
        await this.authorize(userId, environmentId, true);
        return this.transactionRunner.run(async (session) => {
            const { environment } = await this.authorize(userId, environmentId, true, session);
            const updatedAt = new Date();
            const emailSettings = {
                ...(environment.emailSettings?.fromAddress !== undefined ? { fromAddress: environment.emailSettings.fromAddress } : {}),
                ...(environment.emailSettings?.replyTo !== undefined ? { replyTo: environment.emailSettings.replyTo } : {}),
                ...settings, version: expectedVersion + 1, updatedAt, updatedBy: userId
            };
            const updated = await this.environmentModel.findOneAndUpdate({
                _id: environment._id,
                systemId: environment.systemId,
                isActive: true,
                archivedAt: null,
                provisioningState: 'READY',
                ...(expectedVersion === 0
                    ? { $or: [{ emailSettings: { $exists: false } }, { emailSettings: null }] }
                    : { 'emailSettings.version': expectedVersion })
            }, { $set: { emailSettings, updatedBy: userId } }, {
                returnDocument: 'after', runValidators: true, session
            }).lean().exec();
            if (!updated) throw new AppError({
                statusCode: 409, code: 'VERSION_CONFLICT',
                message: 'Environment email settings changed; reload before saving'
            });
            await this.auditWriter({
                eventType: 'ENVIRONMENT_EMAIL_SETTINGS_UPDATED',
                action: 'ENVIRONMENT_EMAIL_SETTINGS_UPDATED',
                entityType: 'ENVIRONMENT',
                entityId: environment._id,
                systemId: environment.systemId,
                environmentId: environment._id,
                actorUserId: userId,
                previousDefaultEmailDomain: environment.emailSettings?.defaultEmailDomain ?? null,
                defaultEmailDomain: settings.defaultEmailDomain,
                version: emailSettings.version,
                createdAt: updatedAt
            }, session);
            return this.dto(updated, true);
        });
    }
}

module.exports = EnvironmentEmailSettingsService;
