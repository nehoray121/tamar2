const mongoose = require('mongoose');
const Room = require('../../models/Room.js');
const User = require('../../models/User.js');
const Membership = require('../../models/OrganizationMembership.js');
const Ticket = require('../../modules/tickets/models/Ticket.js');
const oid = id => new mongoose.Types.ObjectId(String(id));

// Every supported mutation of room workload writes the same Room document within
// its transaction. Mongo write conflicts retry with a fresh snapshot. No global lock.
async function lockRoomWorkload(roomIds, session) {
    if (!session) return;
    for (const id of [...new Set(roomIds.filter(Boolean).map(String))].sort()) {
        await Room.updateOne({_id: id}, {$inc: {workloadRevision: 1}}, {session, timestamps: false});
    }
}

async function roomWorkload(room, scopeResolver, {session, now = new Date()} = {}) {
    const roomId = room._id || room.id || room.currentRoomId;
    const memberships = await Membership.find({roomId, scopeId:roomId, scopeType:'ROOM', systemId:room.systemId,
        environmentId:room.environmentId, subEnvironmentId:room.subEnvironmentId,
        role:{$in:['ROOM_USER','ROOM_MANAGER']}, isActive:true}).session(session || null).lean();
    const users = await User.find({_id:{$in:[...new Set(memberships.map(m=>String(m.userId)))]}, isActive:true}).session(session || null).select('_id displayName').lean();
    const candidates=[];
    for (const user of users) {
        const access=await scopeResolver.resolveEffectiveAccess(user._id,{session});
        const manager=access.managedRoomIds.some(id=>String(id)===String(roomId)) || access.memberships.some(m=>m.role==='SUPER_ADMIN' && String(m.systemId)===String(room.systemId));
        if (access.isActive && !manager && access.roomIds.some(id=>String(id)===String(roomId))) candidates.push(user);
    }
    const rows = await Ticket.aggregate([
        {$match:{currentRoomId:oid(roomId),systemId:oid(room.systemId),status:'OPEN'}},
        {$set:{activeAssigneeIds:{$setUnion:[{$ifNull:['$activeAssigneeIds',[]]},[]]}}},
        {$unwind:'$activeAssigneeIds'},
        {$group:{_id:'$activeAssigneeIds',total:{$sum:1},urgent:{$sum:{$cond:[{$in:['$priority',['HIGH','CRITICAL','MEDIUM']]},1,0]}},slaBreached:{$sum:{$cond:[{$and:[{$eq:['$sla.enabled',true]},{$eq:[{$type:'$sla.dueAt'},'date']},{$lt:['$sla.dueAt',now]}]},1,0]}}}}
    ]).session(session || null);
    const byId=new Map(rows.map(r=>[String(r._id),r]));
    return candidates.map(u=>{const row=byId.get(String(u._id));return {userId:String(u._id),name:u.displayName,total:row?.total||0,urgent:row?.urgent||0,slaBreached:row?.slaBreached||0};});
}
module.exports={lockRoomWorkload,roomWorkload};
