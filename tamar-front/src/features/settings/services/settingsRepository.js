import { inquiryTableFields, normalizeTableFieldIds, normalizeTableColumnSettings } from '../../inquiries/layout/inquiryTableLayout.js';
import {
    createDefaultSections,
    createDefaultSettings,
    defaultGeneralSettings,
    defaultIncidentDescriptionSettings,
    defaultIncidentDescriptionTemplates,
    legacyInquiryFields,
    fieldTemplates,
    isCanonicalIncidentDescriptionField,
    isSelectorField,
    widthOptions
} from '../constants/settingsDefaults.js';
import { settingsApi } from '../api/settingsApi.js';
import { removeRetiredSystemFields } from '../utils/retiredSystemFields.js';
import { inquiryDetailFields, isDefaultInquiryDetailField, normalizeInquiryDetailSections } from '../../inquiries/layout/inquiryDetailLayout.js';
import { normalizeInquiryDetailPresentation } from '../../inquiries/layout/inquiryDetailReadLayout.js';


const TEMPLATE_PREVIEW_MAX = 80;

const corruptedTextPattern = /(\?{3,}|�|Ã|Â|â|×|™|\uFFFD)/;
const LEGACY_INCIDENT_NAMES = new Set(['תיאור תקלה', 'תיאור הפנייה']);

const fallbackById = new Map(legacyInquiryFields.map((field) => [field.id, field]));
const typeTemplateByType = new Map(fieldTemplates.map((template) => [template.type, template]));

const isCorruptedText = (value) => typeof value === 'string' && corruptedTextPattern.test(value);
const isQuestionMarkNoise = (value) => typeof value === 'string' && /\?{2,}/.test(value) && !/[\u0590-\u05FF]/.test(value);

const sanitizeDisplayString = (value, fallback = '') => {
    const normalized = String(value ?? '').trim();
    if (!normalized || isQuestionMarkNoise(normalized) || isCorruptedText(normalized)) return fallback;
    return normalized;
};

const sanitizeBoolean = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
// Optional editable text may intentionally be empty. Defaults repair missing
// legacy values only; display fallbacks belong in the read-only presentation.
const editableText = (value, fallback = '') => typeof value === 'string' ? value : fallback;

const sanitizeWidth = (value, fallback = 'חצי רוחב') => {
    const normalized = sanitizeDisplayString(value, fallback);
    return widthOptions.includes(normalized) ? normalized : fallback;
};

const sanitizeOptions = (options, fallbackOptions = []) => {
    // An explicit empty list is an edit, not missing legacy data.
    if (Array.isArray(options) && options.length === 0) return [];
    const source = Array.isArray(options) ? options : [];
    const normalized = source
        .map((option) => sanitizeDisplayString(typeof option === 'string' ? option : option?.label || option?.name || option?.value, ''))
        .filter(Boolean);
    const unique = [...new Set(normalized)];
    if (!unique.length && fallbackOptions.length) return [...fallbackOptions];
    return unique;
};

const createStableTemplateId = (content) => {
    const seed = String(content || '').slice(0, TEMPLATE_PREVIEW_MAX) || 'template';
    let hash = 0;
    for (let index = 0; index < seed.length; index += 1) {
        hash = ((hash << 5) - hash + seed.charCodeAt(index)) | 0;
    }
    return `incident-template-${Math.abs(hash)}`;
};

// Template content is editable text, including intentional empty/whitespace
// drafts. The settings contract permits it; normalization must not delete it.
const normalizeTemplateContent = (value) => editableText(value);

const normalizeIncidentDescriptionTemplates = (storedGeneral = {}, storedRoot = {}) => {
    const candidates = [
        storedGeneral?.incidentDescriptionTemplates,
        storedGeneral?.incidentDescription?.templates,
        storedRoot?.incidentDescriptionTemplates,
        storedRoot?.templates
    ].find(Array.isArray);

    // Initialize only truly missing data. An explicit [] is a saved deletion.
    const source = candidates ?? defaultIncidentDescriptionTemplates;
    const seenIds = new Set();

    const normalized = source.reduce((collection, template, index) => {
        const content = normalizeTemplateContent(typeof template === 'string' ? template : template?.content);

        let id = sanitizeDisplayString(typeof template === 'string' ? '' : template?.id, createStableTemplateId(content));
        while (seenIds.has(id)) id = `${id}-copy`;

        const fallbackTemplate = defaultIncidentDescriptionTemplates[index] || {};
        const title = editableText(typeof template === 'string' ? undefined : template?.title, fallbackTemplate.title || `תבנית ${collection.length + 1}`);

        seenIds.add(id);
        collection.push({
            id,
            title,
            content,
            enabled: typeof template === 'string' ? true : template?.enabled !== false
        });
        return collection;
    }, []);

    return normalized;
};

const findCanonicalIncidentField = (fields) => {
    const byRole = fields.find((field) => isCanonicalIncidentDescriptionField(field));
    if (byRole) return byRole;

    return fields.find((field) => {
        if (field?.type !== 'longtext') return false;
        if (field?.id === 'description') return true;
        return LEGACY_INCIDENT_NAMES.has(String(field?.name || '').trim());
    });
};

const normalizeIncidentDescriptionSettings = (value, fallbackField) => ({
    ...defaultIncidentDescriptionSettings,
    ...(fallbackField ? {
        label: sanitizeDisplayString(fallbackField.name, defaultIncidentDescriptionSettings.label),
        placeholder: sanitizeDisplayString(fallbackField.placeholder, defaultIncidentDescriptionSettings.placeholder),
        required: fallbackField.required ?? defaultIncidentDescriptionSettings.required
    } : {}),
    ...(value || {}),
    label: sanitizeDisplayString(value?.label || fallbackField?.name, defaultIncidentDescriptionSettings.label),
    placeholder: editableText(value?.placeholder, editableText(fallbackField?.placeholder, defaultIncidentDescriptionSettings.placeholder)),
    helpText: sanitizeDisplayString(value?.helpText, ''),
    required: value?.required ?? fallbackField?.required ?? defaultIncidentDescriptionSettings.required
});

// Preserve the submitted mapping, including intentional removals. Defaults are
// used only for a missing legacy map in normalizeFieldShell, never per option.
const normalizeDependencyMap = (field, fields) => {
    const parent = fields.find((item) => item.id === field.parentId)
        || (field.parentId === 'priority' ? fallbackById.get('priority') : null);
    if (!parent || !isSelectorField(parent) || !isSelectorField(field) || parent.type === 'checkboxes' || field.type === 'checkboxes') return {};
    const source = field.dependencyMap && typeof field.dependencyMap === 'object'
        && !Array.isArray(field.dependencyMap) ? field.dependencyMap : {};
    const childOptions = new Set(field.options || []);
    return Object.fromEntries((parent.options || []).map((parentOption) => {
        const raw = Object.hasOwn(source, parentOption) ? source[parentOption] : [];
        const values = sanitizeOptions(Array.isArray(raw) ? raw : [], [])
            .filter((option) => childOptions.has(option));
        return [parentOption, values];
    }));
};

const normalizeFieldShell = (field, incidentSettings) => {
    // Managed fields are a server contract. Preserve their metadata and values
    // exactly so an ordinary room-settings save cannot accidentally mutate it.
    if (field?.ownerIntegration === 'ITZI') return structuredClone(field);
    const fallback = fallbackById.get(field?.id) || {};
    const template = typeTemplateByType.get(field?.type) || typeTemplateByType.get(fallback.type) || {};
    const type = sanitizeDisplayString(field?.type, fallback.type || 'text');
    const group = ['system', 'room'].includes(field?.group) ? field.group : (fallback.group || 'room');
    const nameFallback = fallback.name || (template.name ? `שדה ${template.name}` : 'שדה חדש');
    const placeholderFallback = fallback.placeholder || template.example || '';
    const options = sanitizeOptions(field?.options, fallback.options || (isSelectorField({ type }) ? ['אפשרות 1', 'אפשרות 2'] : []));

    const nextField = {
        ...fallback,
        ...field,
        id: sanitizeDisplayString(field?.id, fallback.id || createStableTemplateId(JSON.stringify(field || {})).replace('incident-template-', 'field-')),
        group,
        type,
        typeLabel: sanitizeDisplayString(field?.typeLabel, template.typeLabel || fallback.typeLabel || template.name || 'שדה'),
        name: sanitizeDisplayString(field?.name, nameFallback),
        placeholder: editableText(field?.placeholder, placeholderFallback),
        helpText: sanitizeDisplayString(field?.helpText, fallback.helpText || ''),
        required: sanitizeBoolean(field?.required, Boolean(fallback.required)),
        locked: sanitizeBoolean(field?.locked, Boolean(fallback.locked)),
        active: sanitizeBoolean(field?.active, field?.visible !== false),
        visible: sanitizeBoolean(field?.visible, field?.active !== false),
        showInNewInquiry: sanitizeBoolean(field?.showInNewInquiry, true),
        showInRow: sanitizeBoolean(field?.showInRow, fallback.showInRow !== false),
        showInDetails: sanitizeBoolean(field?.showInDetails, fallback.showInDetails !== false),
        width: sanitizeWidth(field?.width, fallback.width || 'חצי רוחב'),
        scope: sanitizeDisplayString(field?.scope, fallback.scope || 'system'),
        options,
        // Missing parentId also represents an explicitly unlinked field after
        // JSON serialization; never reattach a default parent during loading.
        parentId: field?.parentId,
        // Do not erase dependencyMap before its validation pass. In particular,
        // {} and {parent: []} must not restore the built-in city mapping.
        dependencyMap: Object.hasOwn(field || {}, 'dependencyMap')
            ? field.dependencyMap
            : (field?.parentId === undefined || field.parentId === fallback.parentId
                ? (fallback.dependencyMap || {}) : {}),
        linkConfig: {
            label: sanitizeDisplayString(field?.linkConfig?.label, field?.name || 'פתיחת קישור'),
            url: sanitizeDisplayString(field?.linkConfig?.url, ''),
            description: sanitizeDisplayString(field?.linkConfig?.description, ''),
            targetType: ['internal', 'external'].includes(field?.linkConfig?.targetType) ? field.linkConfig.targetType : 'external',
            displayStyle: ['text', 'button', 'iconText'].includes(field?.linkConfig?.displayStyle) ? field.linkConfig.displayStyle : 'button',
            openInNewTab: field?.linkConfig?.openInNewTab !== false
        }
    };

    if (nextField.type !== 'link') nextField.linkConfig = {};
    if (!isSelectorField(nextField)) nextField.options = [];

    if (isCanonicalIncidentDescriptionField(nextField)) {
        nextField.key = 'incidentDescription';
        nextField.role = 'incident-description';
        nextField.name = incidentSettings.label;
        nextField.placeholder = incidentSettings.placeholder;
        nextField.required = incidentSettings.required;
        nextField.width = 'רוחב מלא';
    }

    return nextField;
};

const normalizeFields = (storedFields, incidentSettings) => {
    if (storedFields !== undefined && !Array.isArray(storedFields)) {
        throw new TypeError('רשימת שדות החדר אינה תקינה.');
    }
    const sourceFields = storedFields ?? [];
    const canonicalField = findCanonicalIncidentField(sourceFields);
    let canonicalAssigned = false;

    const firstPass = sourceFields.map((field) => {
        // Mongo may omit empty objects. Adding defaults to a protected field
        // changes its contract and blocks an unrelated room-manager save.
        if (field?.ownerIntegration === 'ITZI') return structuredClone(field);
        const shouldMarkCanonical = !canonicalAssigned && canonicalField && field.id === canonicalField.id;
        const shell = normalizeFieldShell({ ...field, ...(shouldMarkCanonical ? { key: 'incidentDescription', role: 'incident-description' } : {}) }, incidentSettings);
        if (shouldMarkCanonical) {
            canonicalAssigned = true;
        } else if (shell.key === 'incidentDescription' || shell.role === 'incident-description') {
            delete shell.key;
            delete shell.role;
        }
        return shell;
    });

    const byId = new Map(firstPass.map((field) => [field.id, field]));
    return firstPass.map((field) => {
        if (field?.ownerIntegration === 'ITZI') return field;
        let parentId = sanitizeDisplayString(field.parentId, '');
        const parent = byId.get(parentId) || (parentId === 'priority' ? fallbackById.get('priority') : null);
        if (field.type === 'checkboxes' || parent?.type === 'checkboxes' || parentId === field.id || !isSelectorField(parent) || !isSelectorField(field)) {
            parentId = undefined;
        }
        const nextField = { ...field, parentId };
        nextField.dependencyMap = normalizeDependencyMap(nextField, firstPass);
        return nextField;
    });
};

const normalizeTableFields = (storedTableFields, fields) => normalizeTableFieldIds(
    Array.isArray(storedTableFields) ? storedTableFields : fields.filter(field => field.showInRow !== false).slice(0, 6).map(field => field.id),
    inquiryTableFields({ fields })
);

const normalizeSections = (storedSections, fields) => {
    const validIds = new Set(fields.map((field) => field.id));
    if (!Array.isArray(storedSections)) return createDefaultSections(fields);
    const seen = new Set();

    const sections = storedSections.map((section, index) => ({
        id: sanitizeDisplayString(section?.id, `section-${index + 1}`),
        title: editableText(section?.title, index === 0 ? 'מידע קריטי' : `מקטע ${index + 1}`),
        fields: Array.isArray(section?.fields)
            ? section.fields
                .filter((item) => {
                    if (!validIds.has(item?.id) || seen.has(item.id)) return false;
                    seen.add(item.id);
                    return true;
                })
                .map((item) => ({ id: item.id, visible: item.visible !== false, width: sanitizeWidth(item.width, fields.find((field) => field.id === item.id)?.width || 'חצי רוחב') }))
            : []
    }));

    return sections;
};

export const normalizeSettings = (stored) => {
    stored = removeRetiredSystemFields(stored);
    const fallback = createDefaultSettings();
    const canonicalFallbackField = findCanonicalIncidentField(Array.isArray(stored?.fields) ? stored.fields : fallback.fields) || fallback.fields.find((field) => field.id === 'description');
    const incidentDescription = normalizeIncidentDescriptionSettings(stored?.general?.incidentDescription, canonicalFallbackField);
    const fields = normalizeFields(stored?.fields, incidentDescription);
    const incidentDescriptionTemplates = normalizeIncidentDescriptionTemplates(stored?.general, stored);
    const tableFields = normalizeTableFields(stored?.tableFields, fields);
    const detailFields = inquiryDetailFields({ fields, general: { incidentDescription } });
    const sourceSections = stored?.sections ?? createDefaultSections(fields.filter(field => !isDefaultInquiryDetailField(field) && field.id !== 'customerEmail'));
    const sections = normalizeInquiryDetailSections(normalizeSections(sourceSections, detailFields), detailFields);

    return {
        ...fallback,
        ...(stored || {}),
        schemaVersion: 4,
        scope: {
            level: 'room',
            inheritedFrom: 'subEnvironment',
            mode: ['inherit', 'local'].includes(stored?.scope?.mode) ? stored.scope.mode : 'local'
        },
        fields,
        tableFields,
        tableLayoutVersion: 1,
        tableColumnSettings: normalizeTableColumnSettings(stored?.tableColumnSettings),
        sections,
        ...(Array.isArray(stored?.inquiryDetailSections) ? {
            inquiryDetailSections: normalizeInquiryDetailPresentation(stored.inquiryDetailSections, fields)
        } : {}),
        general: {
            ...defaultGeneralSettings,
            ...(stored?.general || {}),
            defaultPriority: sanitizeDisplayString(stored?.general?.defaultPriority, defaultGeneralSettings.defaultPriority),
            duplicateWarning: sanitizeDisplayString(stored?.general?.duplicateWarning, defaultGeneralSettings.duplicateWarning),
            closeSound: sanitizeDisplayString(stored?.general?.closeSound, defaultGeneralSettings.closeSound),
            numberFormat: sanitizeDisplayString(stored?.general?.numberFormat, defaultGeneralSettings.numberFormat),
            incidentDescription,
            incidentDescriptionTemplates
        }
    };
};

export const settingsRepository = {
    async load(roomId, options = {}) {
        if (!roomId) throw new Error('יש לבחור חדר לפני טעינת הגדרות משותפות.');
        const response = await settingsApi.getRoomSettings(roomId, options);
        if (!response.data?.value || typeof response.data.value !== 'object' || Array.isArray(response.data.value)) {
            throw new TypeError('טעינת הגדרות החדר החזירה נתונים לא תקינים.');
        }
        return {
            capabilities: response.data?.capabilities || {},
            settings: normalizeSettings(response.data?.value),
            version: Number(response.data?.version) || 0
        };
    },

    async loadForTicketCreation(roomId, destinationRoomId, options = {}) {
        const { data } = await settingsApi.getTicketCreationSettings(roomId, destinationRoomId, options);
        if (data?.value?.roomId !== destinationRoomId || !Array.isArray(data.value.fields)) {
            throw new TypeError('טעינת הגדרות חדר היעד החזירה נתונים לא תקינים.');
        }
        return { settings: normalizeSettings(data.value) };
    },

    async save(roomId, settings, version, { baseline, ...options } = {}) {
        if (!roomId) throw new Error('יש לבחור חדר לפני שמירת הגדרות משותפות.');
        const { inquiryDetailSections, ...shared } = settings;
        const { inquiryDetailSections: previousDetail, ...previousShared } = baseline ?? {};
        const detailOnly = Array.isArray(inquiryDetailSections)
            && JSON.stringify(inquiryDetailSections) !== JSON.stringify(previousDetail)
            && JSON.stringify(shared) === JSON.stringify(previousShared);
        const payload = detailOnly ? { inquiryDetailSections: normalizeInquiryDetailPresentation(inquiryDetailSections, settings.fields || []) } : normalizeSettings(settings);
        const response = await settingsApi.saveRoomSettings(roomId, payload, version, options);
        return {
            capabilities: response.data?.capabilities || {},
            settings: normalizeSettings(response.data?.value),
            version: Number(response.data?.version) || 0
        };
    }
};
