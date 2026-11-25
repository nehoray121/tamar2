const { createHash } = require('node:crypto');
const AppError = require('../../shared/errors/AppError.js');
const Setting = require('../settings/models/OrganizationSetting.js');
const { createDefaultRoomSettings } = require('../settings/services/defaultRoomSettings.js');

const TEMPLATE_VERSION = 1;
const TEMPLATE = Object.freeze([
    { sourceKey: 'itzi.device.hostname', name: 'מחשב התקלה — IT‑Zi', type: 'text', maxLength: 255 },
    { sourceKey: 'itzi.device.os', name: 'מערכת הפעלה — IT‑Zi', type: 'text', maxLength: 100 },
    { sourceKey: 'itzi.device.appVersion', name: 'גרסת IT‑Zi', type: 'text', maxLength: 50 },
    { sourceKey: 'itzi.diagnostics.summary', name: 'סיכום אבחון — IT‑Zi', type: 'longtext', maxLength: 6000 }
]);
const TEMPLATE_HASH = createHash('sha256').update(JSON.stringify(TEMPLATE)).digest('hex');
const metadataKeys = ['ownerIntegration', 'protectedSourceKey', 'cannotDelete', 'templateVersion'];
const editableProperties = new Set(['name', 'typeLabel', 'placeholder', 'helpText', 'width', 'showInRow', 'showInNewInquiry']);
const fail = (code, message, statusCode = 409) => { throw new AppError({ code, message, statusCode }); };
const canonical = value => JSON.stringify(value, (_key, nested) => nested && typeof nested === 'object' && !Array.isArray(nested)
    ? Object.fromEntries(Object.keys(nested).sort().filter(key => nested[key] !== undefined).map(key => [key, nested[key]])) : nested);
const equal = (left, right) => canonical(left) === canonical(right);
const isManagedField = field => field?.ownerIntegration === 'ITZI' || Boolean(field?.protectedSourceKey) || field?.cannotDelete === true;

function fieldSummary(settings) {
    return (settings?.fields || []).filter(isManagedField).map(field => ({
        sourceKey: field.protectedSourceKey, fieldId: field.id, name: field.name,
        type: field.type, cannotDelete: true
    }));
}

// An explicit upgrade for rooms provisioned before manual-entry visibility was
// enabled. Never recreate definitions, infer bindings from names, normalize a
// room's unrelated settings, or rewrite stored inquiry values.
function planManagedFieldVisibility(settings = {}) {
    const fields = Array.isArray(settings.fields) ? settings.fields : [];
    const metadata = settings.itziManagedFields;
    if (metadata?.templateVersion !== TEMPLATE_VERSION || metadata.templateHash !== TEMPLATE_HASH) {
        fail('ITZI_FIELD_MAPPING_CONFLICT', 'תבנית שדות IT‑Zi אינה תואמת. נדרש תיקון מבוקר לפני שדרוג התצוגה.');
    }
    const changes = [], updates = {}, ids = new Set();
    for (const template of TEMPLATE) {
        const fieldId = metadata.bindings?.[template.sourceKey];
        const candidates = fields.filter(field => field?.ownerIntegration === 'ITZI' && field.protectedSourceKey === template.sourceKey);
        const field = candidates[0];
        if (typeof fieldId !== 'string' || !fieldId || candidates.length !== 1 || field?.id !== fieldId || ids.has(fieldId)
            || fields.filter(item => item?.id === fieldId).length !== 1
            || field.type !== template.type || field.required !== false || field.cannotDelete !== true
            || field.templateVersion !== TEMPLATE_VERSION || field.active === false || field.visible === false || field.showInDetails === false) {
            fail('ITZI_FIELD_MAPPING_CONFLICT', 'המיפוי או החוזה המוגן של שדות IT‑Zi אינו תואם. לא שונו שדות.');
        }
        ids.add(fieldId);
        if (field.showInNewInquiry !== true) {
            if (field.showInNewInquiry !== undefined && field.showInNewInquiry !== false) fail('ITZI_FIELD_DISPLAY_INVALID', 'הגדרת תצוגת שדה IT‑Zi אינה תקינה.', 422);
            changes.push({ fieldId, sourceKey: template.sourceKey, property: 'showInNewInquiry', from: field.showInNewInquiry ?? null, to: true });
            updates[`value.fields.${fields.indexOf(field)}.showInNewInquiry`] = true;
        }
    }
    return { changed: changes.length > 0, changes, updates };
}

async function upgradeManagedFieldVisibility({ roomId, userId, expectedVersion, dryRun = true, session }) {
    if (!session) fail('ITZI_FIELD_TRANSACTION_REQUIRED', 'Field display upgrade requires a transaction', 500);
    if (!dryRun && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) fail('SETTINGS_VERSION_CONFLICT', 'יש לספק את גרסת ההגדרות הנוכחית לפני שדרוג התצוגה.');
    const filter = { scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' };
    const previous = await Setting.findOne(filter).session(session).lean();
    if (!previous) fail('ITZI_FIELDS_NOT_PROVISIONED', 'יש להכין את שדות IT‑Zi בחדר לפני שדרוג התצוגה.', 409);
    if (expectedVersion !== undefined && previous.version !== expectedVersion) fail('SETTINGS_VERSION_CONFLICT', 'הגדרות החדר השתנו. יש לקרוא אותן מחדש לפני שדרוג התצוגה.');
    const plan = planManagedFieldVisibility(previous.value);
    const report = { roomId: String(roomId), dryRun, changed: plan.changed, applied: false, previousVersion: previous.version, settingsVersion: previous.version, changes: plan.changes };
    if (dryRun || !plan.changed) return report;
    const saved = await Setting.findOneAndUpdate({ ...filter, version: expectedVersion }, {
        $set: { ...plan.updates, updatedBy: userId }, $inc: { version: 1 }
    }, { session, runValidators: true, returnDocument: 'after' });
    if (!saved) fail('SETTINGS_VERSION_CONFLICT', 'הגדרות החדר השתנו בזמן שדרוג התצוגה.');
    return { ...report, applied: true, settingsVersion: saved.version };
}

// Pure server policy, called on both raw input and normalized value. Generic
// settings writes cannot manufacture, remove or rebind integration metadata.
function assertManagedFieldUpdate(previous = {}, next = {}, { isSuperAdmin = false } = {}) {
    const before = Array.isArray(previous.fields) ? previous.fields : [];
    const after = Array.isArray(next.fields) ? next.fields : [];
    const managed = before.filter(isManagedField);
    if (!equal(previous.itziManagedFields, next.itziManagedFields)) {
        fail('ITZI_FIELD_BINDING_PROTECTED', 'מיפוי שדות IT‑Zi מנוהל בשרת ואינו ניתן לשינוי בהגדרות החדר.', 403);
    }
    for (const field of after) {
        const original = before.find(item => item.id === field.id);
        if (!isManagedField(original) && metadataKeys.some(key => Object.hasOwn(field, key))) {
            fail('ITZI_FIELD_METADATA_PROTECTED', 'אי אפשר ליצור או להעתיק תיוג של שדה IT‑Zi באמצעות הגדרות החדר.', 403);
        }
    }
    for (const original of managed) {
        const matches = after.filter(field => field.id === original.id);
        if (matches.length !== 1) fail('ITZI_FIELD_DELETE_FORBIDDEN', 'אסור למחוק או להחליף שדה IT‑Zi, גם למנהל־על.', 403);
        const field = matches[0];
        if (!isSuperAdmin && !equal(original, field)) fail('ITZI_FIELD_UPDATE_FORBIDDEN', 'רק מנהל־על מורשה רשאי לערוך הגדרות שדה IT‑Zi.', 403);
        for (const key of new Set([...Object.keys(original), ...Object.keys(field)])) {
            if (!editableProperties.has(key) && !equal(original[key], field[key])) {
                fail('ITZI_FIELD_CONTRACT_PROTECTED', 'השינוי שובר את חוזה שדה IT‑Zi ואינו מותר.', 403);
            }
        }
        if (typeof field.name !== 'string' || !field.name.trim() || field.name.length > 160) {
            fail('ITZI_FIELD_NAME_INVALID', 'שם שדה IT‑Zi חייב להכיל 1–160 תווים.', 422);
        }
        if (!['רוחב מלא', 'חצי רוחב', 'שליש רוחב'].includes(field.width)) fail('ITZI_FIELD_WIDTH_INVALID', 'רוחב שדה IT‑Zi אינו תקין.', 422);
        for (const key of ['showInRow', 'showInNewInquiry']) {
            if (typeof field[key] !== 'boolean') fail('ITZI_FIELD_DISPLAY_INVALID', 'הגדרת תצוגת שדה IT‑Zi אינה תקינה.', 422);
        }
    }
    // Display layouts may move a field, but cannot make protected historical
    // values inaccessible. Managers can freely edit unrelated layout entries.
    for (const field of managed) {
        const references = (next.sections || []).flatMap(section => section.fields || []).filter(item => item.id === field.id);
        if (references.length !== 1 || references[0].visible === false) {
            fail('ITZI_FIELD_DISPLAY_PROTECTED', 'יש לשמור גישה לשדות IT‑Zi בפרטי הפנייה.', 403);
        }
        if (!isSuperAdmin) {
            const oldReference = (previous.sections || []).flatMap(section => section.fields || []).find(item => item.id === field.id);
            const previousSection = (previous.sections || []).find(section => section.fields?.some(item => item.id === field.id));
            const nextSection = (next.sections || []).find(section => section.fields?.some(item => item.id === field.id));
            const tableChanged = (previous.tableFields || []).includes(field.id) !== (next.tableFields || []).includes(field.id);
            const { ensureInquiryTableLayout } = require('../settings/services/inquiryTableLayout.js');
            const columnConfig = settings => ensureInquiryTableLayout(settings).tableColumnSettings?.[field.id] || { width: 'auto', visible: true, wrap: false };
            const columnChanged = !equal(columnConfig(previous), columnConfig(next));
            if (!equal(oldReference, references[0]) || tableChanged || columnChanged || previousSection?.id !== nextSection?.id) fail('ITZI_FIELD_UPDATE_FORBIDDEN', 'רק מנהל־על מורשה רשאי לשנות תצוגת שדה IT‑Zi.', 403);
        }
    }
    const managedIds = new Set(managed.map(field => field.id));
    if (!isSuperAdmin && !equal(before.filter(field => managedIds.has(field.id)).map(field => field.id), after.filter(field => managedIds.has(field.id)).map(field => field.id))) {
        fail('ITZI_FIELD_UPDATE_FORBIDDEN', 'רק מנהל־על מורשה רשאי לשנות סדר שדות IT‑Zi.', 403);
    }
    if (!isSuperAdmin) {
        const protectedDetailOrder = settings => (settings.sections || []).flatMap(section => section.fields || []).filter(field => managedIds.has(field.id)).map(field => field.id);
        const protectedTableOrder = settings => (settings.tableFields || []).filter(id => managedIds.has(id));
        if (!equal(protectedDetailOrder(previous), protectedDetailOrder(next)) || !equal(protectedTableOrder(previous), protectedTableOrder(next))) {
            fail('ITZI_FIELD_UPDATE_FORBIDDEN', 'רק מנהל־על מורשה רשאי לשנות סדר תצוגת שדות IT‑Zi.', 403);
        }
    }
}

const reservedFields = new Set(['customerId', 'customerName', 'phone', 'subject', 'description', 'priority', 'treatment', 'customerEmail']);
function compatibleField(field, template) {
    if (!field || reservedFields.has(field.id) || field.group === 'system' || field.scope === 'system'
        || field.type !== template.type || field.required === true || field.active === false || field.visible === false
        || field.showInDetails === false || field.showInNewInquiry === false || field.parentId
        || (field.minLength != null && field.minLength !== '' && Number(field.minLength) > 0)
        || (field.maxLength != null && field.maxLength !== '' && (!Number.isFinite(Number(field.maxLength)) || Number(field.maxLength) < template.maxLength))) return false;
    return !isManagedField(field) || (field.ownerIntegration === 'ITZI' && field.protectedSourceKey === template.sourceKey && field.cannotDelete === true);
}

function mappingState(settings = {}, requestedBindings) {
    const fields = settings.fields || [], bindings = {}, issues = [], mappedFields = [];
    const saved = settings.itziManagedFields?.bindings || {};
    const explicit = requestedBindings !== undefined;
    if (explicit) require('./validation.js').keys(requestedBindings, TEMPLATE.map(item => item.sourceKey), 'bindings');
    for (const template of TEMPLATE) {
        const legacy = fields.filter(field => field.ownerIntegration === 'ITZI' && field.protectedSourceKey === template.sourceKey);
        const fieldId = explicit ? requestedBindings[template.sourceKey] : saved[template.sourceKey] || (legacy.length === 1 ? legacy[0].id : undefined);
        const matches = fields.filter(field => field.id === fieldId);
        const field = matches.length === 1 ? matches[0] : null;
        // Historical managed fields may still be hidden in the manual-entry form;
        // retain their existing binding until the separate explicit display upgrade.
        const compatible = candidate => compatibleField(candidate?.ownerIntegration === 'ITZI' ? { ...candidate, showInNewInquiry: true } : candidate, template);
        const valid = field && compatible(field) && !Object.values(bindings).includes(fieldId);
        if (fieldId && valid) bindings[template.sourceKey] = fieldId;
        else issues.push({ sourceKey: template.sourceKey, problem: fieldId ? 'השדה שנבחר אינו מתאים, אינו זמין או משמש למיפוי אחר' : 'חסר מיפוי לשדה קיים' });
        mappedFields.push({ sourceKey: template.sourceKey, fieldId: valid ? fieldId : null, name: template.name, type: template.type,
            maxLength: template.maxLength, cannotDelete: Boolean(valid && field.cannotDelete),
            options: fields.filter(candidate => compatible(candidate) && fields.filter(other => other.id === candidate.id).length === 1)
                .map(candidate => ({ fieldId: candidate.id, name: candidate.name })) });
    }
    return { ready: issues.length === 0, bindings, fields: mappedFields, issues, templateVersion: TEMPLATE_VERSION, templateHash: TEMPLATE_HASH };
}

// Read and validate only. Configuring an integration never creates fields,
// sections or settings documents and never retags an ordinary room field.
async function ensureManagedFields({ roomId, bindings, session }) {
    if (!session) fail('ITZI_FIELD_TRANSACTION_REQUIRED', 'Field mapping requires the routing transaction', 500);
    const previous = await Setting.findOne({ scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' }).session(session).lean();
    const settings = previous?.value || createDefaultRoomSettings(roomId);
    const plan = mappingState(settings, bindings);
    const invalid = plan.issues.filter(issue => bindings?.[issue.sourceKey]);
    if (invalid.length) throw new AppError({ statusCode: 422, code: 'ITZI_FIELD_MAPPING_INVALID',
        message: invalid.map(issue => issue.sourceKey + ': ' + issue.problem).join('; '),
        fieldErrors: Object.fromEntries(invalid.map(issue => ['bindings.' + issue.sourceKey, issue.problem])) });
    return { ...plan, settingsVersion: previous?.version || 0 };
}

module.exports = { mappingState, compatibleField, TEMPLATE, TEMPLATE_VERSION, TEMPLATE_HASH, isManagedField, fieldSummary, assertManagedFieldUpdate, ensureManagedFields, planManagedFieldVisibility, upgradeManagedFieldVisibility };
