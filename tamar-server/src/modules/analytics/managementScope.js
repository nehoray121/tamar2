const { Types } = require('mongoose');
const { definitions, modelsForQuery, connectionFor } = require('../../infrastructure/database/modelFactory.js');
const Room = require('../organization/models/Room.js');
const Membership = require('../memberships/models/OrganizationMembership.js');
const User = require('../users/models/User.js');
const AppError = require('../../shared/errors/AppError.js');
const { localDateString, parseDateOnly, startOfLocalDay } = require('../sla/slaCore.js');
const { loadExportSchema } = require('./dashboardExportDetails.js');
const oid = id => new Types.ObjectId(String(id));
const runtime = () => connectionFor('management').db.collection('runtime');
function reject(statusCode = 400) {
    throw new AppError({statusCode,code:statusCode===403?'MANAGEMENT_SCOPE_FORBIDDEN':'INVALID_MANAGEMENT_QUERY',
        message:statusCode===403?'אין הרשאה למידע המבוקש':'יש לבדוק את הסינון ואת טווח התאריכים'});
}
function check(input, keys) {
    if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!keys.includes(k))) reject();
}
function scalar(input, keys) {
    check(input, keys);
    if(Object.values(input).some(v=>typeof v!=='string'||v.length>160)) reject();
}
function shift(day, offset) {
    return new Date(+parseDateOnly(day)+86400000*offset).toISOString().slice(0,10);
}
function interval(f, now) {
    const today=localDateString(now);
    let from=today, to=today;
    switch(f.period||'14') {
        case 'today': break;
        case 'yesterday': from=to=shift(today,-1); break;
        case 'month': from=today.slice(0,8)+'01'; break;
        case '7': case '14': case '30': from=shift(today,1-Number(f.period||14)); break;
        case 'day': from=to=f.from; break;
        case 'custom': from=f.from; to=f.to; break;
        default: reject();
    }
    if(!parseDateOnly(from)||!parseDateOnly(to)||from>to||to>today) reject();
    const length=1+(parseDateOnly(to)-parseDateOnly(from))/86400000;
    if(length>366) reject();
    return {from,to,today,length,start:startOfLocalDay(from),end:startOfLocalDay(to,true),
        previous:startOfLocalDay(shift(from,-length)),midnight:startOfLocalDay(today)};
}
async function scope(service, userId, f={}, search=false) {
    scalar(f,['environmentId','subEnvironmentId','roomId','source','priority','userId','period','from','to','customer']);
    if(f.priority&&!['HIGH','CRITICAL','MEDIUM','LOW'].includes(f.priority)||f.source&&!['TAMAR','ITZI'].includes(f.source)) reject();
    const access=await service.scopeResolver.resolveEffectiveAccess(userId);
    const ids=search?access.roomIds:access.managedRoomIds;
    if(!access.isActive||(!ids.length&&!access.global&&!access.superAdminSystemIds.length)) reject(403);
    const [models,schema]=await Promise.all([
        Room.find({_id:{$in:ids},isActive:true,archivedAt:null}).select('environmentId systemId subEnvironmentId').lean(),
        loadExportSchema(ids,access)
    ]);
    const byId=new Map(models.map(m=>[String(m._id),m]));
    const rooms=schema.rooms.filter(r=>byId.has(r.id)).map(({fields,...r})=>{
        const m=byId.get(r.id);
        return {...r,environmentId:String(m.environmentId),subEnvironmentId:String(m.subEnvironmentId)};
    });
    const selected=rooms.filter(r=>(!f.environmentId||r.environmentId===f.environmentId)&&
        (!f.subEnvironmentId||r.subEnvironmentId===f.subEnvironmentId)&&(!f.roomId||r.id===f.roomId));
    if(!selected.length&&(f.roomId||f.subEnvironmentId||f.environmentId)) reject(403);
    const roomIds=selected.map(r=>oid(r.id));
    const memberships=await Membership.find({scopeType:'ROOM',role:{$in:['ROOM_MANAGER','ROOM_USER']},
        roomId:{$in:roomIds},isActive:true,revokedAt:null,revokedBy:null}).lean();
    const grants=new Map();
    for(const m of memberships){
        const r=byId.get(String(m.roomId));
        if(!r||!['environmentId','systemId','subEnvironmentId'].every(k=>String(m[k])===String(r[k]))||String(m.scopeId)!==String(r._id)) continue;
        const key=String(m.userId);
        if(!grants.has(key)) grants.set(key,new Set());
        grants.get(key).add(String(m.roomId));
    }
    const users=await User.find({_id:{$in:[...grants.keys()]},isActive:true}).select(search?'displayName +personalNumber':'displayName').lean();
    if(f.userId&&!users.some(u=>String(u._id)===f.userId)) reject(403);
    const now=new Date();
    return {userId:String(userId),roomIds,rooms,selected,grants,users,now,f,period:interval(f,now),
        fields:new Map(schema.rooms.map(r=>[r.id,r.fields])),admin:access.global||access.superAdminSystemIds.length>0};
}
// Resolve storage through the ticket directory even when the owner environment changed.
// Apply the room predicate again in each physical store. Never read a full ticket document.
async function stream(name, match, stages, consume, origin) {
    const def=definitions.get(name);
    const models=await modelsForQuery(def,match);
    for(const model of models){
        const cursor=model.collection.aggregate([{$match:{...match,...(def.recordKind?{recordKind:def.recordKind}:{})}},...stages],
            {maxTimeMS:45000,allowDiskUse:true,batchSize:512});
        // Batch the origin join against the immutable ticketId index instead of
        // issuing a correlated lookup per ticket on legacy MongoDB.
        let batch=[];
        async function flush(){
            if(!batch.length)return;
            const originKey=t=>name==='TicketHistory'?t.ticketId:t._id;
            const ids=batch.filter(t=>name!=='TicketHistory'||t.eventType==='TICKET_CREATED').map(originKey);
            const links=!ids.length?[]:await model.db.db.collection('integrationTicketLinks')
                .find({ticketId:{$in:ids},source:'ITZI'},{projection:{ticketId:1,_id:0},maxTimeMS:10000}).toArray();
            const origins=new Set(links.map(l=>String(l.ticketId)));
            for(const t of batch){
                t.__dashboardSource=origins.has(String(originKey(t)))?'ITZI':'TAMAR';
                if(origin==='all'||origin===t.__dashboardSource) consume(t);
            }
            batch=[];
        }
        try {
            for await(const row of cursor){
                if(!origin)consume(row);
                else {batch.push(row);if(batch.length===2000)await flush();}
            }
            await flush();
        } finally {await cursor.close();}
    }
}
module.exports={scope,interval,shift,runtime,stream,check,scalar,oid,reject};
