const AppError = require('../../../shared/errors/AppError.js');
const Setting = require('../../settings/models/OrganizationSetting.js');
const { validateDependentValues } = require('./dependentFieldValidation.js');
const invalid = (field, message) => { throw new AppError({statusCode:400,code:'INVALID_TYPED_FIELD_VALUE',message:`${field.name || field.id}: ${message}`,fieldErrors:{[field.id]:message}}); };
const isTimeValue = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
function validateTypedDefinitions(fields = []) {
    for (const field of fields) {
        if (!['time','checkboxes'].includes(field.type)) continue;
        if (field.parentId) invalid(field,'סוג זה אינו תומך בתלות בין שדות.');
        if (field.type === 'checkboxes' && (!Array.isArray(field.options) || field.options.some(v=>typeof v!=='string'||!v.trim()||v.length>200) || new Set(field.options).size!==field.options.length)) invalid(field,'אפשרויות הקבוצה חייבות להיות מחרוזות ייחודיות.');
        if (fields.some(child=>child.parentId===field.id)) invalid(field,'אין להשתמש בסוג זה כשדה מסנן.');
    }
}
function validateTypedValues(fields, incoming = {}, previous, context) {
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
            if (value && handling.type === 'select' && handling.options?.length && !handling.options.includes(value)) {
                invalid(handling, 'יש לבחור אופן טיפול תקין.');
            }
        }
    }
    for (const field of fields || []) {
        if (!['time','checkboxes'].includes(field.type) || field.active===false || field.visible===false) continue;
        if (previous && !Object.hasOwn(incoming,field.id)) {if(Object.hasOwn(previous,field.id))result[field.id]=previous[field.id];continue;}
        const value = Object.hasOwn(incoming,field.id) ? incoming[field.id] : field.type==='checkboxes'?[]:'';
        if (previous && JSON.stringify(value)===JSON.stringify(previous[field.id])) {result[field.id]=value;continue;}
        if (field.type === 'time') {
            if (value !== '' && !isTimeValue(value)) invalid(field,'יש להזין שעה תקינה בפורמט HH:mm ללא תאריך ושניות.');
            if (field.required && field.showInNewInquiry !== false && value==='') invalid(field,'שדה חובה.');
            result[field.id]=value;
        } else {
            if (!Array.isArray(value) || value.some(v=>typeof v!=='string')) invalid(field,'יש לשלוח מערך של אפשרויות.');
            const options=field.options||[],historical=Array.isArray(previous?.[field.id])?previous[field.id]:[];
            if (value.some(v=>!options.includes(v)&&!historical.includes(v))) invalid(field,'אפשרות לא מוכרת.');
            const ordered=[...new Set([...options.filter(v=>value.includes(v)),...value.filter(v=>!options.includes(v))])];
            if(field.required&&field.showInNewInquiry !== false&&!ordered.length)invalid(field,'יש לבחור לפחות אפשרות אחת.');
            result[field.id]=ordered;
        }
    }
    return result;
}
async function validateRoomTypedValues(roomId, values, session, previous, context) {
    const setting=await Setting.findOne({scopeType:'ROOM',scopeId:roomId,namespace:'room-settings'}).session(session||null).lean();
    return validateTypedValues(setting?.value?.fields,values,previous,context);
}
function validateTicketCreateContract(payload) {
    const fields = payload.fieldValues || {};
    for (const [id, name, max] of [['customerId', 'מספר אישי', 128], ['customerName', 'שם לקוח', 200], ['phone', 'טלפון', 32]]) {
        if (typeof fields[id] !== 'string' || !fields[id].trim() || fields[id].length > max) invalid({ id, name }, 'יש להזין מחרוזת לא ריקה בטווח המותר.');
    }
    if (typeof payload.description !== 'string' || !payload.description.trim() || payload.description.length > 20000) invalid({ id: 'description', name: 'תיאור' }, 'יש להזין תיאור עד 20,000 תווים.');
    if (typeof payload.subject !== 'string' || payload.subject.trim().length < 3 || payload.subject.length > 200) invalid({ id: 'subject', name: 'כותרת' }, 'יש להזין כותרת תקינה.');
    if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(payload.priority)) invalid({ id: 'priority', name: 'דחיפות' }, 'דחיפות לא תקינה.');
    // The shared command uses exactly the existing HTTP text normalization and
    // control-character policy; callers cannot bypass it through a service path.
    const subject = require('../../../shared/validation/strictValidation.js').requireString(payload.subject, 'subject', { maxLength: 200 });
    const description = require('./ticketDescription.js').requireTicketDescription(payload.description);
    return { ...payload, subject, description, fieldValues: require('./fieldValues.js').sanitizeFieldValues(fields) };
}
module.exports={isTimeValue,validateTypedDefinitions,validateTypedValues,validateRoomTypedValues,validateTicketCreateContract};
