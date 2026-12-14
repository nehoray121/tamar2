const { runtime, scalar, reject } = require('./managementScope.js');
const {localDateString} = require('../sla/slaCore.js');
const {createHash}=require('node:crypto');

// Per-document leases survive multiple tabs and hosts. A visit records observed
// access, not physical attendance or a password verification event.
async function pulse(service,actor,input) {
    scalar(input,['tab','active','end','roomId']);
    if(!/^[a-z0-9-]{12,64}$/i.test(input.tab||'')) reject();
    const owner=String(actor), at=new Date();
    const id='pulse:'+owner+':'+input.tab;
    if(input.end==='1'){
        await runtime().deleteOne({_id:id,recordKind:'CC_PULSE',owner});
        return {};
    }
    const access=await service.scopeResolver.resolveEffectiveAccess(actor);
    if(!access.isActive||input.roomId&&!access.roomIds.includes(input.roomId)) reject(403);
    const rooms=input.roomId?[input.roomId]:access.roomIds;
    const signature=createHash('sha256').update(rooms.slice().sort().join(',')).digest('hex');
    const day=localDateString(at);
    const visit='visit:'+owner+':'+day+':'+signature;
    await runtime().updateOne({_id:id},{$set:{recordKind:'CC_PULSE',owner,rooms,at,
        ccExpiresAt:new Date(+at+90000),active:input.active==='1'}},{upsert:true});
    await runtime().updateOne({_id:visit},{$setOnInsert:{recordKind:'CC_VISIT',owner,rooms,at},$max:{last:at}},{upsert:true});
    return {at};
}
async function presence(ctx,users) {
    const {period,now}=ctx;
    const rows=runtime().find({owner:{$in:[...users.keys()]},rooms:{$in:ctx.roomIds.map(String)},$or:[
        {recordKind:'CC_VISIT',at:{$gte:period.start,$lte:now}},
        {recordKind:'CC_PULSE',ccExpiresAt:{$gt:now}}
    ]});
    for await(const row of rows){
        const u=users.get(row.owner);
        if(!row.rooms.some(id=>ctx.grants.get(row.owner)?.has(id)&&ctx.selected.some(r=>r.id===id))) continue;
        if(row.recordKind==='CC_VISIT'){
            if(row.at>=period.midnight) u.loginToday=true;
            if(row.at>=period.end) continue;
            u.visited=true;
            if(!u.lastSeen||u.lastSeen<row.last) u.lastSeen=row.last;
        }else{
            u.online=true;
            if(row.active) u.active=true;
        }
    }
}
module.exports={pulse,presence};
