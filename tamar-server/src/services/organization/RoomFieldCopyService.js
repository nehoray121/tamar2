const { randomUUID } = require('node:crypto');
const AppError = require('../../errors/AppError.js');
const Room = require('../../models/Room.js');
const Setting = require('../../models/OrganizationSetting.js');
const { createDefaultRoomSettings } = require('../settings/defaultRoomSettings.js');
const { removeRetiredSystemFields } = require('../settings/retiredSystemFields.js');
const fail = (code, message, statusCode = 400) => { throw new AppError({ code, message, statusCode }); };
const protectedField = field => field.locked || ['priority', 'phone', 'customerId', 'customerName', 'description', 'treatment', 'location', 'status', 'openDate', 'closingDate'].includes(field.id);
const fieldProperties = ['name', 'type', 'typeLabel', 'required', 'placeholder', 'helpText', 'options', 'min', 'max', 'minLength', 'maxLength', 'minDate', 'maxDate', 'active', 'visible', 'showInNewInquiry', 'showInDetails', 'showInRow', 'width'];
const normalizeName = name => String(name || '').normalize('NFKC').trim().toLocaleLowerCase();

function copyDefinitions(defaults, sources, selections) {
    const result = structuredClone(defaults), byKey = new Map(), ids = new Map();
    const names = new Set(result.fields.map(field => normalizeName(field.name)));
    const canonical = new Map(result.fields.filter(protectedField).map(field => [field.id, field]));
    for (const selection of selections) {
        const source = sources.find(item => item.roomId === selection.roomId);
        if (source?.fields.filter(item => item.id === selection.fieldId).length > 1) fail('FIELD_COPY_ID_COLLISION', 'במקור קיימים מזהי שדה כפולים. יש לתקן את המקור לפני העתקה.');
        const field = source?.fields.find(item => item.id === selection.fieldId);
        if (!field) fail('FIELD_COPY_UNKNOWN_FIELD', 'השדה המבוקש אינו קיים במקור המורשה.');
        if (protectedField(field) || canonical.has(field.id)) fail('FIELD_COPY_PROTECTED', 'שדות מערכת מוגנים נשמרים ביעד פעם אחת ואינם מועתקים.');
        const key = `${selection.roomId}:${selection.fieldId}`;
        if (byKey.has(key)) fail('FIELD_COPY_DUPLICATE', 'אותו שדה נבחר יותר מפעם אחת.');
        const name = String(selection.destinationName || field.name).trim();
        if (!name || name.length > 160 || names.has(normalizeName(name))) fail('FIELD_COPY_NAME_COLLISION', 'שם השדה מתנגש ביעד. יש לבחור שם יעד ייחודי לכל שדה.');
        if (!['text', 'longtext', 'select', 'multiselect', 'date', 'time', 'checkboxes', 'phone', 'link'].includes(field.type)) fail('FIELD_COPY_TYPE', 'סוג השדה אינו נתמך להעתקה.');
        names.add(normalizeName(name)); ids.set(key, `field-${randomUUID()}`);
        byKey.set(key, { field, selection, name });
    }
    const visiting = new Set(), visited = new Set();
    const visit = key => {
        if (visiting.has(key)) fail('FIELD_COPY_CYCLE', 'נמצאה תלות מעגלית בין השדות.');
        if (visited.has(key)) return;
        visiting.add(key);
        const {field,selection} = byKey.get(key);
        const parentKey = `${selection.roomId}:${field.parentId}`;
        if (field.parentId && !selection.unlinkParent && byKey.has(parentKey)) visit(parentKey);
        visiting.delete(key);visited.add(key);
    };
    for (const key of byKey.keys()) visit(key);
    const copied = [];
    for (const [key,{field,selection,name}] of byKey) {
        const target = Object.fromEntries(fieldProperties.filter(property=>Object.hasOwn(field,property)).map(property=>[property,structuredClone(field[property])]));
        Object.assign(target,{id:ids.get(key),name,scope:'room',group:'room',locked:false,active:field.active??true,visible:field.visible??true,showInNewInquiry:field.showInNewInquiry??true,showInDetails:field.showInDetails??true,showInRow:field.showInRow??(field.type!=='longtext'),width:field.width??'חצי רוחב',dependencyMap:{}});
        if (field.parentId && !selection.unlinkParent) {
            const parentKey = `${selection.roomId}:${field.parentId}`;
            const parent = byKey.get(parentKey)?.field || canonical.get(field.parentId);
            if (!parent) fail('FIELD_COPY_PARENT_REQUIRED', `השדה ${name} דורש הכללת שדה מסנן או ניתוק מפורש.`);
            if (!['select','multiselect'].includes(parent.type) || !['select','multiselect'].includes(field.type)) fail('FIELD_COPY_DEPENDENCY', 'תלות לא תואמת בין סוגי שדות.');
            target.parentId = ids.get(parentKey) || parent.id;
            const map = field.dependencyMap || {};
            for (const [option,values] of Object.entries(map)) {
                if (!parent.options?.includes(option) || !Array.isArray(values) || values.some(value=>!field.options?.includes(value))) fail('FIELD_COPY_DEPENDENCY', 'מיפוי התלות אינו תואם לאפשרויות ביעד.');
            }
            target.dependencyMap = structuredClone(map);
        }
        if (field.type === 'link') {
            const link = field.linkConfig || {};
            const url = String(link.url || '');
            if (url && !/^https?:\/\//i.test(url) && !/^\/(?!\/)/.test(url)) fail('FIELD_COPY_LINK', 'כתובת הקישור אינה נתמכת.');
            target.linkConfig = {label:String(link.label || name),url,description:String(link.description || ''),targetType:link.targetType === 'internal'?'internal':'external',displayStyle:['text','button','iconText'].includes(link.displayStyle)?link.displayStyle:'button',openInNewTab:link.openInNewTab !== false};
        }
        copied.push(target);
    }
    require('../../modules/tickets/domain/typedFieldValidation.js').validateTypedDefinitions(copied);
    result.fields.push(...copied);
    if (copied.length) result.sections.push({id:`copied-${randomUUID()}`,title:'שדות שהועתקו',fields:copied.map(field=>({id:field.id,visible:field.showInDetails!==false,width:field.width}))});
    return result;
}

class RoomFieldCopyService {
    constructor(authorizationService) { this.authorization = authorizationService; }
    async source(userId, roomId, systemId, session) {
        const access = await this.authorization.scopeResolver.resolveEffectiveAccess(userId, {session});
        const lineage = await this.authorization.integrityService.resolveRoom(roomId, {requireOperational:true,session});
        const sameSystem = String(lineage.system._id) === String(systemId);
        const manager = access.managedRoomIds.includes(String(roomId)) || access.memberships.some(m=>m.role==='SUPER_ADMIN' && String(m.systemId)===String(systemId));
        if (!access.isActive || !sameSystem || !manager) fail('FIELD_COPY_FORBIDDEN','אין הרשאת ניהול לחדר המקור.',403);
        const setting = await Setting.findOne({scopeType:'ROOM',scopeId:roomId,namespace:'room-settings'}).session(session||null).lean();
        return {roomId:String(roomId),name:lineage.room.name,version:setting?.version||0,fields:removeRetiredSystemFields(setting?.value||createDefaultRoomSettings(roomId)).fields};
    }
    async list(userId, subEnvironmentId) {
        const lineage = await this.authorization.assertCanCreateRoom(userId,subEnvironmentId);
        const access = await this.authorization.access(userId);
        const superAdmin = access.memberships.some(m=>m.role==='SUPER_ADMIN' && String(m.systemId)===String(lineage.system._id));
        const rooms = await Room.find({systemId:lineage.system._id,isActive:true,archivedAt:null,...(superAdmin?{}:{_id:{$in:access.managedRoomIds}})}).select('_id').lean();
        const sources=[];
        for (const room of rooms) sources.push(await this.source(userId,String(room._id),lineage.system._id));
        return sources.map(source=>({...source,fields:source.fields.map(field=>({...Object.fromEntries([...fieldProperties,'id','parentId','dependencyMap'].filter(k=>Object.hasOwn(field,k)).map(k=>[k,field[k]])),protected:protectedField(field),copyable:!protectedField(field)}))}));
    }
    async build(userId, systemId, roomId, selections, session) {
        if (!Array.isArray(selections)||selections.length>200) fail('FIELD_COPY_INVALID','בחירת השדות אינה תקינה.');
        const sources=[];
        for (const selected of selections) {
            if (!selected || Object.keys(selected).some(k=>!['roomId','fieldId','version','destinationName','unlinkParent'].includes(k)) || !/^[a-f\d]{24}$/i.test(selected.roomId||'') || typeof selected.fieldId!=='string' || !Number.isInteger(selected.version) || selected.version<0 || (selected.unlinkParent!==undefined && typeof selected.unlinkParent!=='boolean') || (selected.destinationName!==undefined && typeof selected.destinationName!=='string')) fail('FIELD_COPY_INVALID','בקשת העתקה לא תקינה.');
            let source=sources.find(item=>item.roomId===selected.roomId);
            if(!source){source=await this.source(userId,selected.roomId,systemId,session);sources.push(source);}
            if(source.version!==selected.version) fail('FIELD_COPY_STALE','הגדרות המקור השתנו. יש לרענן ולאשר שוב את בחירת השדות.',409);
        }
        return copyDefinitions(createDefaultRoomSettings(roomId),sources,selections);
    }
}
module.exports={RoomFieldCopyService,copyDefinitions};
