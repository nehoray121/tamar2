const {stream,oid,reject,scalar}=require('./managementScope.js');
const {statusOf}=require('../sla/slaCore.js');
const {presence}=require('./managementPresence.js');
const clean=v=>typeof v==='string'?v.trim():'';
const fold=v=>clean(v).normalize('NFKC').toLowerCase();
const text=v=>Array.isArray(v)?v.map(clean).join(' '):clean(v);
const id=v=>String(v||'');
function classify(t,fields){
    const field=fields.find(f=>/קטגוריה|סוג תקלה|סיווג|category/i.test(f.name)&&text(t.values?.[f.id]));
    if(field) return text(t.values[field.id]).slice(0,90);
    const s=fold(t.description||t.subject);
    for(const [word,re] of [['רשת',/רשת|תקשורת|wifi|vpn/],['מדפסת',/מדפס|הדפס/],['הזדהות',/סיסמ|התחבר|כניסה|הזדהות/],['דואר',/מייל|דואר|outlook/],['הרשאות',/הרשא|גישה/]]){
        if(re.test(s)) return word;
    }
    return s.replace(/[0-9]+/g,'#').replace(/\s+/g,' ').slice(0,64)||'ללא סיווג';
}
function createUsers(ctx) {
    return new Map(ctx.users.map(u=>[id(u._id),{id:id(u._id),name:u.displayName,loginToday:false,visited:false,
        online:false,active:false,opened:0,closed:0,edited:0,transferred:0,received:0,reopened:0,treated:0,
        todayCount:0,openingRooms:'',todayRooms:'',open:0,met:0,measured:0,last:null,lastSeen:null,events:[],days:new Map()}]));
}
const actions={TICKET_CREATED:'opened',TICKET_UPDATED:'edited',TICKET_CLOSED:'closed',TICKET_REOPENED:'reopened',
    TICKET_ASSIGNEES_UPDATED:'assigned',TICKET_TRANSFER_INITIATED:'transferred',TICKET_TRANSFER_ACCEPTED:'received',TICKET_TRANSFER_CANCELLED:'cancelled'};
async function facts(ctx,request) {
    const {roomIds,f,now,period,fields}=ctx;
    const roomNames=new Map(ctx.selected.map(r=>[r.id,r.room]));
    const users=createUsers(ctx),history=[],outbound=[], transfers=new Set(),worked=new Set(),first=new Map();
    const inRange=d=>d>=period.start&&d<period.end;
    const actionWindow={$gte:period.start,$lte:now};
    await Promise.all([
        presence(ctx,users),
        stream('TicketTransfer',{destinationRoomId:{$in:roomIds},status:'ACCEPTED',acceptedAt:{$gte:period.start,$lt:period.end}},
            [{$project:{ticketId:1}}],t=>transfers.add(id(t.ticketId))),
        stream('TicketTransfer',{sourceRoomId:{$in:roomIds},initiatedAt:actionWindow},
            [{$project:{ticketId:1,initiatedBy:1,sourceRoomId:1,initiatedAt:1,ticketNumber:1}}],
            t=>outbound.push({key:id(t.ticketId),user:id(t.initiatedBy),room:id(t.sourceRoomId),at:t.initiatedAt,action:'transferred',number:t.ticketNumber})),
        stream('TicketHistory',{roomId:{$in:roomIds},createdAt:actionWindow},
            [{$project:{ticketId:1,eventType:1,actorUserId:1,roomId:1,createdAt:1,actorRoleContext:1,ticketNumber:1}}],
            e=>{
                const key=id(e.ticketId),user=id(e.actorUserId),room=id(e.roomId),action=actions[e.eventType];
                if(action==='opened'&&e.__dashboardSource==='ITZI')return;
                if(!action||action==='transferred'||!user||/SYSTEM_TASK|AUTOMATIC|^ITZI/.test(e.actorRoleContext))return;
                if(f.userId===user&&inRange(e.createdAt))worked.add(key);
                history.push({key,user,room,action,at:e.createdAt,number:e.ticketNumber});
                if(['edited','assigned','closed'].includes(action)&&(!first.has(key)||first.get(key)>e.createdAt)) first.set(key,e.createdAt);
            },'all')
    ]);
    for(const e of outbound){
        history.push(e);
        if(f.userId===e.user&&inRange(e.at))worked.add(e.key);
    }
    const tickets=new Map();
    const match={currentRoomId:{$in:roomIds},...(f.priority?{priority:f.priority}:{})};
    if(f.customer)match['fieldValues.customerId']=f.customer;
    const profiles=f.customer;
    // Filtering by the historical window alone would drop currently open work
    // and closures that were created before the start of the period.
    if(!profiles)match.$or=[{status:'OPEN'},{createdAt:{$gte:period.previous}},{closedAt:{$gte:period.previous}},{updatedAt:{$gte:period.start}}];
    const categoryKeys=[...new Set([...fields.values()].flat().filter(k=>/קטגוריה|סוג תקלה|סיווג|category/i.test(k.name)).map(k=>k.id))];
    await stream('Ticket',match,[{$project:{
        currentRoomId:1,createdAt:1,closedAt:1,createdBy:1,closedBy:1,priority:1,ticketNumber:1,subject:1,
        description:{$substrCP:[{$ifNull:['$description','']},0,240]},activeAssigneeIds:1,status:1,activeTransferId:1,
        'sla.enabled':1,'sla.dueAt':1,'sla.outcome':1,__dashboardSource:1,
        values:Object.fromEntries(['customerId','customerName',...categoryKeys].map(k=>[k,'$fieldValues.'+k]))
    }}],t=>{
        const key=id(t._id),roomId=id(t.currentRoomId),schema=fields.get(roomId)||[];
        const handlers=(t.activeAssigneeIds||[]).map(id),itzi=t.__dashboardSource==='ITZI';
        if(f.userId&&!(handlers.includes(f.userId)||worked.has(key)||!itzi&&id(t.createdBy)===f.userId||id(t.closedBy)===f.userId))return;
        const visible=k=>schema.some(field=>field.id===k);
        const customer=visible('customerId')?clean(t.values?.customerId):'';
        if(f.customer&&customer!==f.customer)return;
        if(!visible('description'))t.description='';
        const open=t.status==='OPEN'&&!t.activeTransferId;
        const closed=t.status==='CLOSED'&&t.closedAt instanceof Date?t.closedAt:null;
        const created=t.createdAt instanceof Date?t.createdAt:null;
        const sla=statusOf(t,now);
        const duration=closed&&created&&closed>=created?closed-created:null;
        const ticket={id:key,number:t.ticketNumber,subject:t.subject,roomId,room:roomNames.get(roomId),customer,
            name:visible('customerName')?clean(t.values?.customerName):'',source:t.__dashboardSource,priority:t.priority,
            issue:classify(t,schema),created,closed,open,pending:Boolean(t.activeTransferId),unassigned:open&&!handlers.length,
            received:transfers.has(key),sla,due:t.sla?.dueAt,duration,
            wait:first.has(key)&&created>=period.start&&first.get(key)>=created?first.get(key)-created:null,
            handler:handlers.map(k=>users.get(k)?.name).filter(Boolean).join(', ')};
        tickets.set(key,ticket);
        for(const uid of handlers)if(open&&users.has(uid))users.get(uid).open++;
    },f.source||'all');
    // Attribute an opening to the event's room, even after a transfer.
    // Never resolve a destination outside the authorized ticket selection.
    const seen=new Set(),openings=new Map();
    function addOpening(u,e,field){
        if(!openings.has(u.id))openings.set(u.id,{todayRooms:new Map(),openingRooms:new Map()});
        const rooms=openings.get(u.id)[field];
        if(!rooms.has(e.room))rooms.set(e.room,new Set());
        rooms.get(e.room).add(e.key);
    }
    for(const e of history){
        const t=tickets.get(e.key),u=users.get(e.user);
        if(!u||!ctx.grants.get(e.user)?.has(e.room))continue;
        if(!t&&(f.priority||f.customer||f.source))continue;
        if(e.action==='opened'&&t?.source==='ITZI')continue;
        const treated=['edited','assigned','received','reopened'].includes(e.action);
        if(e.at>=period.midnight){
            if(e.action==='opened')addOpening(u,e,'todayRooms');
            u.today=true;
            if(treated)u.treatedToday=true;
            u[e.action+'Today']=true;
        }
        if(!inRange(e.at))continue;
        if(e.action==='opened')addOpening(u,e,'openingRooms');
        if(!u.last||u.last<e.at)u.last=e.at;
        if(t&&e.action==='reopened')t.reopened=true;
        const event={id:t?.id,number:e.number,action:e.action,at:e.at,room:roomNames.get(e.room),name:u.name};
        u.events.push(event);
        const count=action=>{
            const key=e.user+':'+e.key+':'+action;
            if(seen.has(key))return;
            seen.add(key);
            u[action]=(u[action]||0)+1;
            if(t&&action==='closed'&&['closed_met','closed_breached'].includes(t.sla)){
                u.measured++;
                if(t.sla==='closed_met')u.met++;
            }
        };
        count(e.action);
        if(treated)count('treated');
    }
    for(const [uid,sets] of openings){
        const u=users.get(uid);
        u.todayCount=new Set([...sets.todayRooms.values()].flatMap(ids=>[...ids])).size;
        for(const [field,rooms] of Object.entries(sets)){
            u[field]=[...rooms].map(([room,ids])=>roomNames.get(room)+' ('+ids.size+')').join(', ');
        }
    }
    return {tickets:[...tickets.values()],users:[...users.values()].filter(u=>!f.userId||u.id===f.userId)};
}
function page(rows,q,limit=25) {
    const p=Number(q.page||1);
    if(!Number.isInteger(p)||p<1||p>100000)reject();
    return {total:rows.length,page:p,limit,items:rows.slice((p-1)*limit,p*limit)};
}
async function lookup(ctx,q,search=false) {
    scalar(q,['query','page','ticket','customer','roomId']);
    const needle=fold(q.query);
    if(!q.ticket&&!q.customer&&needle.length<2||q.ticket&&!/^[0-9a-f]{24}$/.test(q.ticket))reject();
    const match={currentRoomId:{$in:ctx.roomIds}};
    if(q.ticket)match._id=oid(q.ticket);
    if(q.customer)match['fieldValues.customerId']=q.customer;
    if(needle&&!q.ticket&&!q.customer){
        // Only a literal, bounded substring. Room-specific allowlists are checked
        // again after matching, including the visibility of the field itself.
        const literal=new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
        const keys=[...new Set(ctx.selected.flatMap(r=>ctx.fields.get(r.id).map(k=>'fieldValues.'+k.id)))];
        match.$and=[{$or:['ticketNumber','subject','description',...keys].map(k=>({[k]:literal}))}];
    }
    const users=new Map(ctx.users.map(u=>[id(u._id),u.displayName]));
    const rooms=new Map(ctx.selected.map(r=>[r.id,r.room]));
    const results=[],customers=new Map();
    const hit=v=>fold(text(v)).includes(needle);
    if(needle&&!q.ticket&&!q.customer)for(const u of ctx.users){
        if(hit(u.displayName)||fold(u.personalNumber)===needle)results.push({kind:'user',name:u.displayName,id:id(u._id),
            room:[...ctx.grants.get(id(u._id))].map(k=>rooms.get(k)).join(', ')});
    }
    const project={currentRoomId:1,ticketNumber:1,subject:1,description:1,priority:1,fieldValues:1,status:1,createdAt:1,closedAt:1,activeAssigneeIds:1,sla:1};
    await stream('Ticket',match,[{$project:project}],t=>{
        const roomId=id(t.currentRoomId),schema=ctx.fields.get(roomId)||[];
        const bag=Object.fromEntries(schema.map(k=>[k.id,k.id==='description'?t.description:t.fieldValues?.[k.id]]));
        const customer=clean(bag.customerId),name=clean(bag.customerName);
        if(q.customer&&customer!==q.customer)return;
        if(needle&&!q.ticket&&!q.customer){
            if(customer&&[customer,name,bag.phone].some(hit))customers.set(customer,{kind:'customer',customer,name});
            if(![t.ticketNumber,t.subject,...Object.values(bag)].some(hit))return;
        }
        results.push({kind:'ticket',id:id(t._id),number:t.ticketNumber,subject:t.subject,room:rooms.get(roomId),customer,name,
            created:t.createdAt,closed:t.closedAt,priority:t.priority,status:t.status,sla:statusOf(t,ctx.now),
            ...(q.ticket?{description:clean(bag.description),treatment:text(bag.treatment),phone:text(bag.phone),
                due:t.sla?.dueAt,handler:(t.activeAssigneeIds||[]).map(k=>users.get(id(k))).filter(Boolean).join(', ')}:{})});
    });
    if(q.ticket&&!results.length)reject(403);
    const data=page([...customers.values(),...results.sort((a,b)=>(b.created||0)-(a.created||0))],q);
    if(q.ticket){
        data.events=[];
        await stream('TicketHistory',{ticketId:oid(q.ticket),roomId:{$in:ctx.roomIds}},[{$sort:{createdAt:-1}},{$limit:100},
            {$project:{eventType:1,actorUserId:1,roomId:1,createdAt:1}}],e=>data.events.push({at:e.createdAt,
            action:actions[e.eventType],name:users.get(id(e.actorUserId)),room:rooms.get(id(e.roomId))}));
    }
    return data;
}
module.exports={facts,lookup,page};
