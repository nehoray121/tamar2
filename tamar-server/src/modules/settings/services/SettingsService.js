const { hasSystemAuthority } = require('../../../shared/auth/policy/authority.js');
const AppError = require('../../../shared/errors/AppError.js');
const OrganizationSetting = require('../models/OrganizationSetting.js');
const { createDefaultRoomSettings } = require('./defaultRoomSettings.js');
const { removeRetiredSystemFields } = require('./retiredSystemFields.js');
const { ensureInquiryDetailLayout } = require('./inquiryDetailLayout.js');

const MAX_SETTINGS_BYTES = 256 * 1024;
const blockedKeys = new Set(['__proto__', 'prototype', 'constructor']);
const sameId = (left, right) => String(left ?? '') === String(right ?? '');

const validateSafeValue = (value, path = 'value', depth = 0) => {
    if (depth > 16) {
        throw new AppError({
            statusCode: 400,
            code: 'SETTINGS_VALUE_INVALID',
            message: 'Settings value is too deeply nested'
        });
    }

    if (value === null || ['string', 'boolean'].includes(typeof value)) return;
    if (typeof value === 'number' && Number.isFinite(value)) return;

    if (Array.isArray(value)) {
        if (value.length > 1000) {
            throw new AppError({
                statusCode: 400,
                code: 'SETTINGS_VALUE_INVALID',
                message: `${path} contains too many values`
            });
        }
        value.forEach((item, index) => validateSafeValue(
            item,
            `${path}[${index}]`,
            depth + 1
        ));
        return;
    }

    if (!value
        || typeof value !== 'object'
        || Object.getPrototypeOf(value) !== Object.prototype) {
        throw new AppError({
            statusCode: 400,
            code: 'SETTINGS_VALUE_INVALID',
            message: `${path} contains an unsupported value`
        });
    }

    for (const [key, nested] of Object.entries(value)) {
        if (blockedKeys.has(key)) {
            throw new AppError({
                statusCode: 400,
                code: 'SETTINGS_VALUE_INVALID',
                message: `${path} contains a forbidden key`
            });
        }
        validateSafeValue(nested, `${path}.${key}`, depth + 1);
    }
};

class SettingsService {
    constructor({ organization, scopeResolver, realtimePublisher }) {
        Object.assign(this, {
            organization,
            scopeResolver,
            realtimePublisher
        });
    }

    async authorize(userId, roomId, { write = false, session } = {}) {
        const access = await this.scopeResolver.resolveEffectiveAccess(userId, { session });
        const lineage = await this.organization.integrityService.resolveRoom(roomId, {
            requireOperational: true, session
        });

        const isSuperAdmin = hasSystemAuthority(access, lineage.system._id);
        const canAccessRoom = access.roomIds.some((id) => sameId(id, roomId));
        const canManageRoom = access.managedRoomIds.some(
            (id) => sameId(id, roomId)
        );

        if (!access.isActive
            || (!isSuperAdmin && !canAccessRoom)
            || (write && !isSuperAdmin && !canManageRoom)) {
            throw new AppError({
                statusCode: 403,
                code: write
                    ? 'SETTINGS_UPDATE_FORBIDDEN'
                    : 'SETTINGS_SCOPE_FORBIDDEN',
                message: write
                    ? 'Only an authorized manager can change room settings'
                    : 'Settings scope is outside the authenticated user authority'
            });
        }

        return { ...lineage, settingsCapabilities: { canEditManagedFields: isSuperAdmin } };
    }

    async get(userId, roomId) {
        const lineage = await this.authorize(userId, roomId);
        const setting = await OrganizationSetting.findOne({
            scopeType: 'ROOM',
            scopeId: roomId,
            namespace: 'room-settings'
        }).lean().exec();

        return setting
            ? {
                capabilities: lineage.settingsCapabilities,
                value: ensureInquiryDetailLayout(removeRetiredSystemFields(setting.value)),
                version: setting.version,
                updatedAt: setting.updatedAt
            }
            : {
                capabilities: lineage.settingsCapabilities,
                value: ensureInquiryDetailLayout(createDefaultRoomSettings(roomId)),
                version: 0,
                updatedAt: null
            };
    }

    async save(userId, roomId, expectedVersion, value) {
        const serialized = JSON.stringify(value);
        if (Buffer.byteLength(serialized, 'utf8') > MAX_SETTINGS_BYTES) {
            throw new AppError({
                statusCode: 413,
                code: 'SETTINGS_VALUE_TOO_LARGE',
                message: 'Settings payload is too large'
            });
        }

        validateSafeValue(value);
        const lineage = await this.authorize(userId, roomId, { write: true });
        const normalizedValue = ensureInquiryDetailLayout(removeRetiredSystemFields(value));
        if (normalizedValue.dashboardKpiIds !== undefined) {
            const ids = normalizedValue.dashboardKpiIds;
            const available = new Set(['open', 'overdue', 'urgent', 'unassigned', 'averageTime', 'recentlyHandled', 'total', 'closed', 'openedToday', 'closureRate', 'unassignedRate', 'overdueRate', 'urgentRate', 'assignedOpen']);
            if (!Array.isArray(ids) || ids.length > 6 || new Set(ids).size !== ids.length || ids.some(id => !available.has(id))) {
                throw new AppError({ statusCode: 400, code: 'INVALID_DASHBOARD_LAYOUT', message: 'Choose up to six distinct dashboard metrics' });
            }
        }
        require('../../tickets/domain/typedFieldValidation.js').validateTypedDefinitions(normalizedValue.fields);
        const persist = async (session) => {
        let setting;
        const currentLineage = await this.authorize(userId, roomId, { write: true, session });
        const previous = await OrganizationSetting.findOne({ scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' }).session(session || null).lean();
        if ((previous?.version || 0) !== expectedVersion) {
            throw new AppError({ statusCode: 409, code: 'SETTINGS_VERSION_CONFLICT', message: 'Settings changed while being edited' });
        }
        const { assertManagedFieldUpdate } = require('../../itzi/managedFields.js');
        const protection = { isSuperAdmin: currentLineage.settingsCapabilities.canEditManagedFields };
        assertManagedFieldUpdate(previous?.value, value, protection);
        assertManagedFieldUpdate(previous?.value, normalizedValue, protection);

        if (expectedVersion === 0) {
            try {
                const created = await OrganizationSetting.create([{
                    scopeType: 'ROOM',
                    scopeId: lineage.room._id,
                    namespace: 'room-settings',
                    systemId: lineage.system._id,
                    environmentId: lineage.environment._id,
                    subEnvironmentId: lineage.subEnvironment._id,
                    roomId: lineage.room._id,
                    value: normalizedValue,
                    version: 1,
                    updatedBy: userId
                }], { session });
                setting = created[0];
            } catch (error) {
                if (error?.code === 11000) {
                    throw new AppError({
                        statusCode: 409,
                        code: 'SETTINGS_VERSION_CONFLICT',
                        message: 'Settings were created by another request',
                        cause: error
                    });
                }
                throw error;
            }
        } else {
            setting = await OrganizationSetting.findOneAndUpdate(
                {
                    scopeType: 'ROOM',
                    scopeId: roomId,
                    namespace: 'room-settings',
                    version: expectedVersion
                },
                {
                    $set: { value: normalizedValue, updatedBy: userId },
                    $inc: { version: 1 }
                },
                {
                    returnDocument: 'after',
                    runValidators: true,
                    session
                }
            ).exec();

            if (!setting) {
                throw new AppError({
                    statusCode: 409,
                    code: 'SETTINGS_VERSION_CONFLICT',
                    message: 'Settings changed while being edited'
                });
            }
        }

        return setting;
        };
        const setting = this.slaService
            ? await this.slaService.withSettingsGuard(roomId, normalizedValue, persist)
            : await persist(undefined);
        this.realtimePublisher?.settingsUpdated(setting);

        return {
            capabilities: lineage.settingsCapabilities,
            value: setting.value,
            version: setting.version,
            updatedAt: setting.updatedAt
        };
    }
}

module.exports = SettingsService;
module.exports.validateSafeValue = validateSafeValue;
