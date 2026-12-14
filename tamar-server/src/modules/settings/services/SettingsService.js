const { hasSystemAuthority } = require('../../../shared/auth/policy/authority.js');
const AppError = require('../../../shared/errors/AppError.js');
const OrganizationSetting = require('../models/OrganizationSetting.js');
const { createDefaultRoomSettings } = require('./defaultRoomSettings.js');
const { removeRetiredSystemFields } = require('./retiredSystemFields.js');
const { ensureInquiryDetailLayout } = require('./inquiryDetailLayout.js');
const { validateInquiryDetailSections, assertInquiryDetailUpdate } = require('./inquiryDetailPresentation.js');
const { ensureInquiryTableLayout } = require('./inquiryTableLayout.js');
const { activeSubmissionGuidelines, saveSubmissionGuidelines } = require('./submissionGuidelines.js');
const { normalizeInquiryCreationLayout, saveInquiryCreationLayout, restoreCustomIncidentFields } = require('./inquiryCreationLayout.js');

const creationFieldKeys = ['id', 'type', 'name', 'key', 'role', 'required', 'width', 'options', 'parentId', 'dependencyMap',
    'defaultValue', 'minLength', 'maxLength', 'minDate', 'maxDate', 'placeholder', 'helpText', 'checkboxNotes'];
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));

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

        return { ...lineage, settingsCapabilities: { canEditManagedFields: isSuperAdmin, canManageRoomSettings: isSuperAdmin || canManageRoom } };
    }

    async get(userId, roomId) {
        const lineage = await this.authorize(userId, roomId);
        const setting = await OrganizationSetting.findOne({
            scopeType: 'ROOM',
            scopeId: roomId,
            namespace: 'room-settings'
        }).lean().exec();

        if (!setting) {
            return {
                capabilities: lineage.settingsCapabilities,
                value: ensureInquiryDetailLayout(createDefaultRoomSettings(roomId)),
                version: 0,
                updatedAt: null
            };
        }
        const value = restoreCustomIncidentFields(removeRetiredSystemFields(setting.value));
        return {
            capabilities: lineage.settingsCapabilities,
            value: normalizeInquiryCreationLayout(ensureInquiryTableLayout(ensureInquiryDetailLayout(value))),
            version: setting.version,
            updatedAt: setting.updatedAt
        };
    }

    // The caller authorizes the source and resolves the operational target before reading its form.
    async getCreationForm(roomId, { session } = {}) {
        const setting = await OrganizationSetting.findOne({ scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' })
            .session(session || null).lean().exec();
        const value = normalizeInquiryCreationLayout(restoreCustomIncidentFields(removeRetiredSystemFields(setting?.value || createDefaultRoomSettings(roomId))));
        const general = pick(value.general, ['defaultPriority']);
        if (value.general?.incidentDescription) {
            general.incidentDescription = pick(value.general.incidentDescription, ['label', 'placeholder', 'helpText', 'required']);
        }
        if (Array.isArray(value.general?.incidentDescriptionTemplates)) {
            general.incidentDescriptionTemplates = value.general.incidentDescriptionTemplates
                .filter(template => template?.enabled !== false)
                .map(template => typeof template === 'string' ? template : pick(template, ['id', 'title', 'content']));
        }
        const fields = (value.fields || [])
            .filter(field => field.active !== false && field.visible !== false && field.showInNewInquiry !== false)
            .map(field => ({
                ...pick(field, creationFieldKeys),
                ...(field.id === 'treatment' && { type: 'longtext', options: [], maxLength: 20000 }),
                ...(field.type === 'link' && { linkConfig: pick(field.linkConfig,
                    ['label', 'url', 'description', 'targetType', 'displayStyle', 'openInNewTab']) })
            }));
        const submissionGuidelines = activeSubmissionGuidelines(roomId, value);
        return { value: { roomId: String(roomId), fields, general,
            ...(value.inquiryCreationLayout && { inquiryCreationLayout: value.inquiryCreationLayout }),
            ...(submissionGuidelines && { submissionGuidelines }) }, version: setting?.version || 0 };
    }

    async save(userId, roomId, expectedVersion, value) {
        require('../../tickets/domain/fieldDefinitionContract.js').validateFieldSettingsValue(value);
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
        const detailOnly = Object.hasOwn(value, 'inquiryDetailSections') && Object.keys(value).length === 1;
        const normalizedValue = detailOnly ? value
            : ensureInquiryTableLayout(ensureInquiryDetailLayout(restoreCustomIncidentFields(removeRetiredSystemFields(value))));
        if (!detailOnly) validateInquiryDetailSections(value);
        if (normalizedValue.dashboardKpiIds !== undefined) {
            const ids = normalizedValue.dashboardKpiIds;
            const available = new Set(['open', 'overdue', 'urgent', 'unassigned', 'averageTime', 'recentlyHandled', 'total', 'closed', 'openedToday', 'closureRate', 'unassignedRate', 'overdueRate', 'urgentRate', 'assignedOpen']);
            if (!Array.isArray(ids) || ids.length > 6 || new Set(ids).size !== ids.length || ids.some(id => !available.has(id))) {
                throw new AppError({ statusCode: 400, code: 'INVALID_DASHBOARD_LAYOUT', message: 'Choose up to six distinct dashboard metrics' });
            }
        }
        if (!detailOnly) require('../../tickets/domain/typedFieldValidation.js').validateTypedDefinitions(normalizedValue.fields);
        const persist = async (session) => {
        let setting;
        const currentLineage = await this.authorize(userId, roomId, { write: true, session });
        const previous = await OrganizationSetting.findOne({ scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' }).session(session || null).lean();
        if ((previous?.version || 0) !== expectedVersion) {
            throw new AppError({ statusCode: 409, code: 'SETTINGS_VERSION_CONFLICT', message: 'Settings changed while being edited' });
        }
        const { assertManagedFieldUpdate } = require('../../itzi/managedFields.js');
        const protection = { isSuperAdmin: currentLineage.settingsCapabilities.canEditManagedFields };
        if (!detailOnly) {
            assertManagedFieldUpdate(previous?.value, value, protection);
            assertManagedFieldUpdate(previous?.value, normalizedValue, protection);
        }
        const preserved = normalizedValue.inquiryDetailSections === undefined && previous?.value?.inquiryDetailSections !== undefined
            ? { ...normalizedValue, inquiryDetailSections: previous.value.inquiryDetailSections }
            : normalizedValue;
        const valueToSave = detailOnly
            ? { ...(previous?.value || ensureInquiryDetailLayout(createDefaultRoomSettings(roomId))), ...value }
            : saveInquiryCreationLayout(saveSubmissionGuidelines(preserved, previous?.value), previous?.value);
        if (detailOnly) {
            validateInquiryDetailSections(valueToSave);
            if (Buffer.byteLength(JSON.stringify(valueToSave), 'utf8') > MAX_SETTINGS_BYTES) {
                throw new AppError({ statusCode: 413, code: 'SETTINGS_VALUE_TOO_LARGE', message: 'Settings payload is too large' });
            }
        }
        assertInquiryDetailUpdate(previous?.value, valueToSave, protection);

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
                    value: valueToSave,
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
                    $set: { value: valueToSave, updatedBy: userId },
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
        const setting = this.slaService && !detailOnly
            ? await this.slaService.withSettingsGuard(roomId, normalizedValue, persist)
            : await persist(undefined);
        this.realtimePublisher?.settingsUpdated(setting);

        return {
            capabilities: lineage.settingsCapabilities,
            value: normalizeInquiryCreationLayout(restoreCustomIncidentFields(setting.value)),
            version: setting.version,
            updatedAt: setting.updatedAt
        };
    }
}

module.exports = SettingsService;
module.exports.validateSafeValue = validateSafeValue;
