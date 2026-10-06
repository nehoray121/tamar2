const AppError = require('../../../errors/AppError.js');
const Setting = require('../../../models/OrganizationSetting.js');
const { validateDependentValues } = require('./dependentFieldValidation.js');
const invalid = (field, message) => { throw new AppError({statusCode:400,code:'INVALID_TYPED_FIELD_VALUE',message:`${field.name || field.id}: ${message}`,details:{fieldId:field.id}}); };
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
        if (!['time','checkboxes'].includes(field.type) || field.active===false || field.visible===false) continue;
        if (previous && !Object.hasOwn(incoming,field.id)) {if(Object.hasOwn(previous,field.id))result[field.id]=previous[field.id];continue;}
        const value = Object.hasOwn(incoming,field.id) ? incoming[field.id] : field.type==='checkboxes'?[]:'';
        if (previous && JSON.stringify(value)===JSON.stringify(previous[field.id])) {result[field.id]=value;continue;}
        if (field.type === 'time') {
            if (value !== '' && !isTimeValue(value)) invalid(field,'יש להזין שעה תקינה בפורמט HH:mm ללא תאריך ושניות.');
            if (field.required && value==='') invalid(field,'שדה חובה.');
            result[field.id]=value;
        } else {
            if (!Array.isArray(value) || value.some(v=>typeof v!=='string')) invalid(field,'יש לשלוח מערך של אפשרויות.');
            const options=field.options||[],historical=Array.isArray(previous?.[field.id])?previous[field.id]:[];
            if (value.some(v=>!options.includes(v)&&!historical.includes(v))) invalid(field,'אפשרות לא מוכרת.');
            const ordered=[...new Set([...options.filter(v=>value.includes(v)),...value.filter(v=>!options.includes(v))])];
            if(field.required&&!ordered.length)invalid(field,'יש לבחור לפחות אפשרות אחת.');
            result[field.id]=ordered;
        }
    }
    return result;
}
async function validateRoomTypedValues(roomId, values, session, previous, context) {
    const setting=await Setting.findOne({scopeType:'ROOM',scopeId:roomId,namespace:'room-settings'}).session(session||null).lean();
    return validateTypedValues(setting?.value?.fields,values,previous,context);
}
module.exports={isTimeValue,validateTypedDefinitions,validateTypedValues,validateRoomTypedValues};
