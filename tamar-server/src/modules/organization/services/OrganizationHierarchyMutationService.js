const { createHash } = require('node:crypto');
const Room = require('../models/Room.js');
const AppError = require('../../../shared/errors/AppError.js');
const { RoomFieldCopyService } = require('./RoomFieldCopyService.js');
const EnvironmentEmailSettingsService = require('./EnvironmentEmailSettingsService.js');
const EnvironmentOuService = require('./EnvironmentOuService.js');
const { requireEnvironmentOu } = require('../domain/environmentOu.js');
const { parseEnvironmentEmailSettings, environmentEmailSettingsDto } = require('../domain/environmentEmailSettings.js');
const {
    normalizeOrganizationKey
} = require('../domain/validators.js');

const keyFromName = (name) => {
    const normalized = String(name ?? '')
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_-]+/gu, '-')
        .replace(/^-+|-+$/gu, '')
        .slice(0, 64);

    if (normalized.length >= 2) {
        return normalizeOrganizationKey(normalized);
    }

    const encoded = Buffer.from(
        String(name ?? '').normalize('NFKC'),
        'utf8'
    ).toString('hex').slice(0, 48);
    return normalizeOrganizationKey(`item-${encoded || 'unnamed'}`);
};

const toOrganizationEntityDto = (entity) => ({
    id: String(entity._id),
    key: entity.key,
    name: entity.name,
    description: entity.description || '',
    isActive: Boolean(entity.isActive),
    systemId: entity.systemId ? String(entity.systemId) : null,
    environmentId: entity.environmentId
        ? String(entity.environmentId)
        : null,
    subEnvironmentId: entity.subEnvironmentId
        ? String(entity.subEnvironmentId)
        : null,
    createdAt: entity.createdAt
});

class OrganizationHierarchyMutationService {
    constructor({
        managementService,
        authorizationService,
        transactionRunner,
        organizationSettingModel,
        realtimePublisher
    }) {
        Object.assign(this, {
            managementService,
            authorizationService,
            transactionRunner,
            organizationSettingModel,
            realtimePublisher
        });
        this.emailSettingsService = new EnvironmentEmailSettingsService({
            authorizationService, transactionRunner
        });
        this.ouService = new EnvironmentOuService({ authorizationService, transactionRunner, realtimePublisher });
    }

    getEnvironmentEmailSettings(userId, environmentId) {
        return this.emailSettingsService.get(userId, environmentId);
    }

    updateEnvironmentEmailSettings(userId, environmentId, input, expectedVersion) {
        return this.emailSettingsService.update(userId, environmentId, input, expectedVersion);
    }

    getEnvironmentOu(userId, environmentId) { return this.ouService.get(userId, environmentId); }
    updateEnvironmentOu(userId, environmentId, input, expectedVersion) { return this.ouService.update(userId, environmentId, input, expectedVersion); }

    async createEnvironment(userId, systemId, input) {
        const ou = requireEnvironmentOu(input.ou);
        const lineage = await this.authorizationService
            .assertCanCreateEnvironment(userId, systemId);

        const entity = await this.managementService.createEnvironment({
            systemId: lineage.system._id,
            key: keyFromName(input.name),
            name: input.name,
            description: input.description,
            ou,
            isActive: true,
            createdBy: userId,
            updatedBy: userId,
            ...(input.emailSettings === undefined ? {} : {
                emailSettings: {
                    ...parseEnvironmentEmailSettings(input.emailSettings),
                    version: 1,
                    updatedAt: new Date(),
                    updatedBy: userId
                }
            })
        }, { requireNew: true });

        this.realtimePublisher?.environmentCreated(entity);
        return {
            ...toOrganizationEntityDto(entity),
            ou: entity.ou ?? null,
            emailSettings: environmentEmailSettingsDto(entity),
            defaultEmailDomain: entity.emailSettings?.defaultEmailDomain ?? null
        };
    }

    async createSubEnvironment(userId, environmentId, input) {
        const lineage = await this.authorizationService
            .assertCanCreateSubEnvironment(userId, environmentId);

        const entity = await this.managementService.createSubEnvironment({
            systemId: lineage.system._id,
            environmentId: lineage.environment._id,
            key: keyFromName(input.name),
            name: input.name,
            description: input.description,
            isActive: true,
            createdBy: userId,
            updatedBy: userId
        });

        this.realtimePublisher?.subEnvironmentCreated(entity);
        return toOrganizationEntityDto(entity);
    }

    async listFieldCopySources(userId, subEnvironmentId) {
        return new RoomFieldCopyService(this.authorizationService).list(userId, subEnvironmentId);
    }

    async createRoom(userId, subEnvironmentId, input) {
        const lineage = await this.authorizationService.assertCanCreateRoom(
            userId,
            subEnvironmentId
        );

        const copyService = new RoomFieldCopyService(this.authorizationService);
        const selections = input.fieldCopies === undefined ? [] : input.fieldCopies;
        const requestKey = input.requestId ? createHash('sha256').update(userId + ':' + subEnvironmentId + ':' + input.requestId).digest('hex') : null;
        const fingerprint = createHash('sha256').update(JSON.stringify({name:input.name,description:input.description||'',fieldCopies:selections})).digest('hex');
        const replay = async () => {
            if (!requestKey) return null;
            const existing = await Room.findOne({creationRequestKey:requestKey}).lean();
            if (existing && existing.creationFingerprint !== fingerprint) throw new AppError({statusCode:409,code:'ROOM_CREATE_RETRY_CONFLICT',message:'מזהה הבקשה כבר שימש לתוכן אחר.'});
            return existing;
        };
        // Recheck source management even for retries. Never trust posted definitions.
        await copyService.build(userId, lineage.system._id, null, selections);
        const prior = await replay();
        if (prior) return toOrganizationEntityDto(prior);
        let result;
        try { result = await this.transactionRunner.run(async (session) => {
            await this.authorizationService.assertCanCreateRoom(userId, subEnvironmentId);
            const room = await this.managementService.createRoom({
                systemId: lineage.system._id,
                environmentId: lineage.environment._id,
                subEnvironmentId: lineage.subEnvironment._id,
                key: keyFromName(input.name),
                name: input.name,
                description: input.description,
                isActive: true,
                createdBy: userId,
                updatedBy: userId
            }, { session });

            if (requestKey) await Room.updateOne({_id:room._id}, {$set:{creationRequestKey:requestKey,creationFingerprint:fingerprint}}, {session});
            const initialSettings = await copyService.build(userId, lineage.system._id, room._id, selections, session);
            await this.organizationSettingModel.create([{
                scopeType: 'ROOM',
                scopeId: room._id,
                namespace: 'room-settings',
                systemId: lineage.system._id,
                environmentId: lineage.environment._id,
                subEnvironmentId: lineage.subEnvironment._id,
                roomId: room._id,
                value: initialSettings,
                version: 1,
                updatedBy: userId
            }], { session });

            return room;
        }); } catch (error) {
            if (error.code === 11000 || error.code === 'DUPLICATE_ROOM_KEY') {
                const existing = await replay();
                if (existing) return toOrganizationEntityDto(existing);
            }
            throw error;
        }

        this.realtimePublisher?.roomCreated(result);
        return toOrganizationEntityDto(result);
    }
}

module.exports = OrganizationHierarchyMutationService;
module.exports.keyFromName = keyFromName;
module.exports.toOrganizationEntityDto = toOrganizationEntityDto;
