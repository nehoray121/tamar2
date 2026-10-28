const AppError = require('../../../shared/errors/AppError.js');
const Environment = require('../models/Environment.js');
const { requireEnvironmentOu, isEnvironmentOuDuplicate, environmentOuConflict } = require('../domain/environmentOu.js');
const { canManageEnvironmentEmailSettings } = require('../domain/environmentEmailSettings.js');

class EnvironmentOuService {
    constructor({ authorizationService, transactionRunner, realtimePublisher, environmentModel = Environment, auditWriter }) {
        Object.assign(this, { authorizationService, transactionRunner, realtimePublisher, environmentModel });
        this.auditWriter = auditWriter || ((event, session) => require('../../../infrastructure/database/modelFactory.js')
            .connectionFor('management').collection('auditEvents').insertOne(event, { session }));
    }
    async authorize(userId, environmentId, write = false, session) {
        const { environment } = await this.authorizationService.integrityService.resolveEnvironment(environmentId, { requireOperational: true, session });
        const access = await this.authorizationService.access(userId, { session });
        // Retain the existing environment-settings read/write policy.
        const canUpdate = canManageEnvironmentEmailSettings(access, environment);
        if (!access.isActive || (!access.global && !access.environmentIds.some(value => String(value) === String(environment._id))) || (write && !canUpdate)) {
            throw new AppError({ statusCode: 403, code: 'ENVIRONMENT_OU_FORBIDDEN', message: 'The authenticated user cannot access these environment OU settings' });
        }
        return { environment, canUpdate };
    }
    dto(environment, canUpdate) {
        return { environmentId: String(environment._id), ou: environment.ou ?? null, version: environment.ouVersion ?? 0, canUpdate };
    }
    async get(userId, environmentId) {
        const { environment, canUpdate } = await this.authorize(userId, environmentId);
        return this.dto(environment, canUpdate);
    }
    async update(userId, environmentId, input, expectedVersion) {
        require('../../../shared/validation/strictValidation.js').assertExactKeys(input, ['ou']);
        const ou = requireEnvironmentOu(input.ou);
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= Number.MAX_SAFE_INTEGER) throw new AppError({ statusCode: 400, code: 'INVALID_VERSION', message: 'Invalid OU settings version' });
        await this.authorize(userId, environmentId, true);
        let result;
        try {
            result = await this.transactionRunner.run(async session => {
                const { environment } = await this.authorize(userId, environmentId, true, session);
                const updated = await this.environmentModel.findOneAndUpdate({
                    _id: environment._id, systemId: environment.systemId, isActive: true, archivedAt: null, provisioningState: 'READY',
                    ...(expectedVersion === 0 ? { $or: [{ ouVersion: { $exists: false } }, { ouVersion: 0 }] } : { ouVersion: expectedVersion })
                }, { $set: { ou, ouVersion: expectedVersion + 1, updatedBy: userId } }, { returnDocument: 'after', runValidators: true, session }).lean().exec();
                if (!updated) throw new AppError({ statusCode: 409, code: 'VERSION_CONFLICT', message: 'Environment OU changed; reload before saving' });
                await this.auditWriter({ eventType: 'ENVIRONMENT_OU_UPDATED', action: 'ENVIRONMENT_OU_UPDATED', entityType: 'ENVIRONMENT',
                    entityId: environment._id, systemId: environment.systemId, environmentId: environment._id, actorUserId: userId,
                    previousOu: environment.ou ?? null, ou, version: expectedVersion + 1, createdAt: new Date() }, session);
                return updated;
            });
        } catch (error) {
            if (isEnvironmentOuDuplicate(error)) throw environmentOuConflict(error);
            throw error;
        }
        this.realtimePublisher?.publish('organization:environment-updated', result, { entityType: 'ENVIRONMENT' });
        return this.dto(result, true);
    }
}
module.exports = EnvironmentOuService;
