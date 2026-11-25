const {createHmac,randomBytes,timingSafeEqual,createHash}=require('node:crypto');
const Setting=require('../../settings/models/OrganizationSetting.js');
const Ticket=require('../models/Ticket.js');
const {ticketError}=require('../domain/errors.js');
const {roomWorkload,lockRoomWorkload}=require('../../analytics/RoomWorkloadService.js');
const { recentAssignmentActivity } = require('./recentAssignmentActivity.js');
const signingKey=randomBytes(32);
const stale=()=>ticketError(409,'ASSIGNMENT_RECOMMENDATION_STALE','ההמלצה השתנתה. יש לרענן ולאשר מחדש; הפנייה טרם נוצרה.');
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,stable(value[k])])):value;
const digest=value=>createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
class CreationAssignmentService {
    constructor(deps){Object.assign(this,deps);}
    async context(userId,roomId,session){
        let lineage;
        try { lineage=await this.organization.integrityService.resolveRoom(roomId,{requireOperational:true,session}); }
        catch(error){
            if(error?.code==='ROOM_NOT_FOUND')throw ticketError(403,'ASSIGNMENT_RECOMMENDATION_FORBIDDEN','אין הרשאת ניהול ושיוך בחדר זה.');
            throw error;
        }
        const room=lineage.room,access=await this.authorizationService.resolveAccess(userId,{session}),ticket={...(room.toObject?.()||room),currentRoomId:room._id,activeTransferId:null};
        if(!this.authorizationService.hasManagementAuthority(access,ticket)||!this.authorizationService.hasAssignmentAuthority(access,ticket))throw ticketError(403,'ASSIGNMENT_RECOMMENDATION_FORBIDDEN','אין הרשאת ניהול ושיוך בחדר זה.');
        const settings=await Setting.findOne({scopeType:'ROOM',scopeId:roomId,namespace:'room-settings'}).session(session||null).lean();
        if(settings?.value?.general?.userAssignmentEnabled===false||settings?.value?.general?.automaticAssignmentEnabled!==true)throw ticketError(409,'ASSIGNMENT_RECOMMENDATION_DISABLED','המלצת שיוך אינה פעילה בחדר זה.');
        const pool=await roomWorkload(room,this.authorizationService.scopeResolver,{session});
        const active = await recentAssignmentActivity(pool.map(row => row.userId), { session });
        const eligible = pool.filter(row => active.has(row.userId));
        eligible.sort((a,b)=>a.total-b.total||a.userId.localeCompare(b.userId));
        if (!eligible.length) this.logger?.info('ticket.auto_assignment.no_candidate', {
            roomId: String(roomId), reason: pool.length ? 'NO_OPEN_OR_CLOSE_IN_LAST_168_HOURS' : 'NO_ELIGIBLE_ROOM_MEMBER'
        });
        return {candidate:eligible[0]||null,settingsVersion:settings.version,access};
    }
    sign(payload){const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url');return encoded+'.'+createHmac('sha256',signingKey).update(encoded).digest('base64url');}
    decode(token){try{const [encoded,signature]=token.split('.');const expected=createHmac('sha256',signingKey).update(encoded).digest(),supplied=Buffer.from(signature,'base64url');if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))throw stale();return JSON.parse(Buffer.from(encoded,'base64url'));}catch{throw stale();}}
    async recommend(userId,roomId){
        const context=await this.context(userId,roomId),candidate=context.candidate;
        return {candidate,confirmationToken:candidate?this.sign({userId:String(userId),roomId:String(roomId),candidateId:candidate.userId,count:candidate.total,settingsVersion:context.settingsVersion,expires:Date.now()+300000}):null};
    }
    async prepare(userId,payload,session){
        await lockRoomWorkload([payload.roomId],session);
        const requestKey=payload.clientRequestId?digest([String(userId),String(payload.roomId),payload.clientRequestId]):null;
        const fingerprint=digest({...payload,clientRequestId:undefined});
        if(requestKey){const previous=await Ticket.findOne({creationRequestKey:requestKey}).session(session).lean();if(previous){if(previous.creationFingerprint!==fingerprint)throw ticketError(409,'TICKET_CREATION_RETRY_MISMATCH','מזהה הפרסום כבר שימש לתוכן אחר.');return {previous};}}
        if(!payload.assignmentConfirmation)return {requestKey,fingerprint};
        if(!requestKey)throw ticketError(400,'TICKET_CREATION_REQUEST_ID_REQUIRED','נדרש מזהה פרסום לשיוך מאושר.');
        const signed=this.decode(payload.assignmentConfirmation);
        if(signed.userId!==String(userId)||signed.roomId!==String(payload.roomId)||signed.expires<Date.now())throw stale();
        const current=await this.context(userId,payload.roomId,session);
        if (!current.candidate && current.settingsVersion === signed.settingsVersion) return {requestKey,fingerprint};
        if(current.settingsVersion!==signed.settingsVersion||current.candidate?.userId!==signed.candidateId||current.candidate?.total!==signed.count)throw stale();
        return {requestKey,fingerprint,candidateId:signed.candidateId};
    }
}
module.exports=CreationAssignmentService;
