const AppError = require('../../../shared/errors/AppError.js');
const Setting = require('../../settings/models/OrganizationSetting.js');
const { validateDependentValues } = require('./dependentFieldValidation.js');
const { hasChoices, hasSelection, validateNotesDefinition, validateCheckboxChoices } = require('./checkboxNotes.js');
const invalid = (field, message) => { throw new AppError({statusCode:400,code:'INVALID_TYPED_FIELD_VALUE',message:`${field.name || field.id}: ${message}`,fieldErrors:{[field.id]:message}}); };
const isTimeValue = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
function validateTypedDefinitions(fields = []) {
    require('./fieldDefinitionContract.js').validateFieldDefinitions(fields);
    for (const field of fields) {
        validateNotesDefinition(field, invalid);
        if (!['time','checkboxes'].includes(field.type)) continue;
        if (field.parentId) invalid(field,'סוג זה אינו תומך בתלות בין שדות.');
        if (field.type === 'checkboxes' && (!Array.isArray(field.options) || field.options.some(v=>typeof v!=='string'||!v.trim()||v.length>200) || new Set(field.options).size!==field.options.length)) invalid(field,'אפשרויות הקבוצה חייבות להיות מחרוזות ייחודיות.');
        if (fields.some(child=>child.parentId===field.id)) invalid(field,'אין להשתמש בסוג זה כשדה מסנן.');
    }
}
function validateTypedValues(fields, incoming = {}, previous, context = {}) {
    if (!Array.isArray(fields ?? []) || (fields || []).some(field => !field || typeof field.id !== 'string')) {
        throw new AppError({ statusCode: 400, code: 'INVALID_FIELD_DEFINITIONS', message: 'Invalid field definitions' });
    }
    fields = (fields || []).filter(field => field.id !== 'customerEmail').map(field => field.id === 'treatment'
        ? { ...field, type: 'longtext', parentId: undefined, minLength: undefined, maxLength: 20000 } : field);
    incoming = require('./fieldValues.js').sanitizeFieldValues(incoming);
    if (Object.hasOwn(incoming, 'treatment') && incoming.treatment != null && incoming.treatment !== previous?.treatment
        && (typeof incoming.treatment !== 'string' || incoming.treatment.length > 20000)) {
        invalid({ id: 'treatment', name: 'אופן טיפול' }, 'יש להזין טקסט באורך של עד 20,000 תווים.');
    }
    for (const [id, name] of [['customerId', 'מספר אישי'], ['phone', 'טלפון'], ['customerName', 'שם לקוח']]) {
        if (Object.hasOwn(incoming, id) && incoming[id] !== previous?.[id]
            && (typeof incoming[id] !== 'string' || !incoming[id].trim())) {
            invalid({ id, name }, 'יש להזין מחרוזת לא ריקה.');
        }
        if (id === 'customerName' && incoming[id] !== previous?.[id] && incoming[id]?.length > 200) {
            invalid({ id, name }, 'יש להזין שם לקוח באורך של עד 200 תווים.');
        }
    }
    if (previous !== undefined) {
        return require('./historicalFieldPolicy.js').validateHistoricalUpdate(fields, incoming, previous, context, validateTypedValues);
    }
    const result = validateDependentValues(fields, incoming, previous, context);
    for (const field of fields || []) {
        if (field.active === false || field.visible === false || ['time', 'checkboxes', 'link'].includes(field.type) || field.parentId) continue;
        if (previous && (!Object.hasOwn(incoming, field.id) || JSON.stringify(incoming[field.id]) === JSON.stringify(previous[field.id]))) continue;
        const value = result[field.id];
        const empty = value == null || value === '' || (Array.isArray(value) && !value.length);
        const applicable = field.showInNewInquiry !== false && field.id !== 'treatment';
        if (empty) { if (field.required && applicable) invalid(field, 'שדה חובה.'); continue; }
        if (field.type === 'multiselect') {
            if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !field.options?.includes(item))) invalid(field, 'יש לבחור אפשרויות מוכרות בלבד.');
            result[field.id] = [...new Set(value)];
        } else if (field.type === 'select') {
            if (typeof value !== 'string' || !field.options?.includes(value)) invalid(field, 'יש לבחור אפשרות מוכרת.');
        } else if (field.type === 'date') {
            if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value || (field.minDate && value < field.minDate) || (field.maxDate && value > field.maxDate)) invalid(field, 'יש להזין תאריך תקין בטווח המותר.');
        } else if (['text', 'longtext', 'phone'].includes(field.type)) {
            if (typeof value !== 'string' || (field.minLength != null && field.minLength !== '' && Number.isFinite(Number(field.minLength)) && value.length < Number(field.minLength)) || (field.maxLength != null && field.maxLength !== '' && Number.isFinite(Number(field.maxLength)) && value.length > Number(field.maxLength))) invalid(field, 'ערך הטקסט אינו תואם לאורך המותר.');
            if (field.required && applicable && !value.trim()) invalid(field, 'שדה חובה.');
        }
    }
    if (context?.publishAndClose) {
        const handling = (fields || []).find(field => field.id === 'treatment'
            && field.active !== false && field.visible !== false);
        if (handling) {
            const value = result.treatment;
            if (handling.required && (typeof value !== 'string' || !value.trim())) {
                invalid(handling, 'יש להשלים את אופן הטיפול לפני פרסום וסגירה.');
            }
        }
    }
    for (const field of fields || []) {
        if (!['time','checkboxes'].includes(field.type) || field.active===false || field.visible===false) continue;
        if (previous && !Object.hasOwn(incoming,field.id)) {if(Object.hasOwn(previous,field.id))result[field.id]=previous[field.id];continue;}
        const value = Object.hasOwn(incoming,field.id) ? incoming[field.id] : field.type==='checkboxes'?[]:'';
        if (value === null && !field.required) { result[field.id] = null; continue; }
        if (previous && JSON.stringify(value)===JSON.stringify(previous[field.id])) {result[field.id]=value;continue;}
        if (field.type === 'time') {
            if (value !== '' && !isTimeValue(value)) invalid(field,'יש להזין שעה תקינה בפורמט HH:mm ללא תאריך ושניות.');
            if (field.required && field.showInNewInquiry !== false && value==='') invalid(field,'שדה חובה.');
            result[field.id]=value;
        } else if (hasChoices(value)) {
            const choices = validateCheckboxChoices(field, value, previous?.[field.id], invalid);
            if (field.required && field.showInNewInquiry !== false && !hasSelection(choices)) invalid(field, 'יש לבחור לפחות אפשרות אחת.');
            result[field.id] = choices;
        } else {
            if (!Array.isArray(value) || value.some(v=>typeof v!=='string')) invalid(field,'יש לשלוח מערך של אפשרויות.');
            if (hasChoices(previous?.[field.id])) invalid(field, 'יש לערוך את האפשרויות וההערות יחד.');
            const options=field.options||[],historical=Array.isArray(previous?.[field.id])?previous[field.id]:[];
            if (value.some(v=>!options.includes(v)&&!historical.includes(v))) invalid(field,'אפשרות לא מוכרת.');
            const ordered=[...new Set([...options.filter(v=>value.includes(v)),...value.filter(v=>!options.includes(v))])];
            if (field.checkboxNotes?.enabled && field.checkboxNotes.required && ordered.length) invalid(field, 'יש לבחור הערה לכל אפשרות שסומנה.');
            if(field.required&&field.showInNewInquiry !== false&&!ordered.length)invalid(field,'יש לבחור לפחות אפשרות אחת.');
            result[field.id]=ordered;
        }
    }
    // Editing another field must preserve historical data without accepting a replacement.
    if (previous && Object.hasOwn(previous, 'customerEmail')) result.customerEmail = previous.customerEmail;
    return result;
}
async function validateRoomTypedValues(roomId, values, session, previous, context) {
    const setting=await Setting.findOne({scopeType:'ROOM',scopeId:roomId,namespace:'room-settings'}).session(session||null).lean();
    let fields = setting?.value?.fields === undefined ? require('../../settings/services/defaultRoomSettings.js').createDefaultRoomSettings(roomId).fields : setting.value.fields;
    validateTypedDefinitions(fields);
    if (context?.sending) {
        fields ??= require('../../settings/services/defaultRoomSettings.js').createDefaultRoomSettings(roomId).fields;
        const allowed = new Set(['customerId', 'customerName', 'phone', 'treatment',
            ...fields.filter(field => field.active !== false && field.visible !== false && field.showInNewInquiry !== false).map(field => field.id)]);
        for (const key of Object.keys(values)) {
            if (!allowed.has(key)) invalid({ id: key }, 'השדה אינו חלק מטופס הפנייה בחדר היעד.');
        }
    }
    const validated = validateTypedValues(fields, values, previous, context);
    if (previous === undefined && context?.capturePolicy) {
        context.capturePolicy(require('./historicalFieldPolicy.js').captureRequiredPolicy(fields, roomId, setting?.version || 0));
    }
    return validated;
}
function validateTicketCreateContract(payload) {
    const fields = require('./fieldValues.js').sanitizeFieldValues(payload.fieldValues || {});
    for (const [id, name, max] of [['customerId', 'מספר אישי', 10], ['customerName', 'שם לקוח', 200], ['phone', 'טלפון', 10]]) {
        if (typeof fields[id] !== 'string' || !fields[id].trim() || fields[id].length > max) invalid({ id, name }, 'יש להזין מחרוזת לא ריקה באורך של עד ' + max + ' תווים.');
    }
    if (typeof payload.description !== 'string' || !payload.description.trim() || payload.description.length > 20000) invalid({ id: 'description', name: 'תיאור' }, 'יש להזין תיאור עד 20,000 תווים.');
    if (typeof payload.subject !== 'string' || payload.subject.trim().length < 3 || payload.subject.length > 200) invalid({ id: 'subject', name: 'כותרת' }, 'יש להזין כותרת תקינה.');
    if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(payload.priority)) invalid({ id: 'priority', name: 'דחיפות' }, 'דחיפות לא תקינה.');
    // The shared command uses exactly the existing HTTP text normalization and
    // control-character policy; callers cannot bypass it through a service path.
    const subject = require('../../../shared/validation/strictValidation.js').requireString(payload.subject, 'subject', { maxLength: 200 });
    const description = require('./ticketDescription.js').requireTicketDescription(payload.description);
    return { ...payload, subject, description, fieldValues: fields };
}
module.exports={isTimeValue,validateTypedDefinitions,validateTypedValues,validateRoomTypedValues,validateTicketCreateContract};
