const {randomUUID}=require('node:crypto');
const {withActorDatabaseContext}=require('../../infrastructure/database/modelFactory.js');
const {scope,runtime,check,scalar,reject,oid}=require('./managementScope.js');
const {facts,lookup}=require('./managementData.js');
const {calculate}=require('./managementMetrics.js');
const {pulse}=require('./managementPresence.js');
const {readEnvironmentMailSettings,notificationRecipient,deliveryPolicy}=require('../customerNotifications/config.js');
const Mail=require('../customerNotifications/CustomerNotificationWorker.js');
const User=require('../users/models/User.js');
const inflight=new Map();
async function insights(ctx,q){
    const key=JSON.stringify([ctx.userId,ctx.roomIds,ctx.f,ctx.users.map(u=>u._id),[...ctx.fields],[...ctx.grants].map(([k,v])=>[k,[...v]]),ctx.period.today]);
    // Coalesce concurrent reads only. Never cache a response across completed requests.
    if(!inflight.has(key))inflight.set(key,facts(ctx,q).finally(()=>inflight.delete(key)));
    const result=calculate(ctx,await inflight.get(key),q);
    return {...result,at:ctx.now,period:ctx.period,rooms:ctx.rooms,admin:ctx.admin,
        users:ctx.users.map(u=>({id:String(u._id),name:u.displayName}))};
}
function validate(config) {
    check(config,['name','filters','list','columns','chart','metrics','frequency']);
    scalar({name:config.name,list:config.list,chart:config.chart,frequency:config.frequency},['name','list','chart','frequency']);
    if(!config.filters||typeof config.filters!=='object'||Array.isArray(config.filters))reject();
    if(!config.name.trim()||!['summary','assigned','openers','customers','sla','breached','issues','loads','activity','open','closed','opened','visited'].includes(config.list)||
        !['daily','weekly',''].includes(config.frequency)||!['trend','heat','none'].includes(config.chart))reject();
    for(const arr of [config.columns,config.metrics]){
        if(!Array.isArray(arr)||arr.length>45||arr.some(k=>typeof k!=='string'||!/^[a-zA-Z]{1,32}$/.test(k)))reject();
    }
    if(!config.columns.length||config.columns.some(k=>Object.hasOwn(Object.prototype,k))||
        config.metrics.some(k=>Object.hasOwn(Object.prototype,k)))reject();
}
const escape=value=>String(value??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const reportTitles={openingRooms:'חדרי פתיחה',todayRooms:'חדרי פתיחה היום',todayCount:'פניות שנפתחו היום',name:'שם',number:'פנייה',subject:'נושא',room:'חדר',customer:'לקוח',issue:'תקלה',metric:'מדד',value:'ערך',count:'כמות',opened:'נפתחו',closed:'נסגרו',open:'פתוחות',slaRate:'עמידה ביעד',priority:'דחיפות',source:'מקור',average:'ממוצע במילישניות',median:'חציון במילישניות',visited:'התחברות',online:'חיבור כעת',active:'פעילות כעת',actions:'פעולות',last:'פעולה אחרונה',treated:'טופלו',edited:'עריכה',received:'קבלה',transferred:'העברה',breached:'חריגות',affected:'לקוחות',before:'תקופה קודמת',reason:'הסבר',rooms:'חדרים',created:'פתיחה',due:'יעד',handler:'מטפל',duration:'משך במילישניות',wait:'המתנה במילישניות'};
async function mail(ctx,c,data){
    const ids=[...new Set(ctx.selected.map(r=>r.environmentId))];
    if(ids.length!==1||deliveryPolicy().mode==='disabled')return 'CONFIG';
    const settings=await readEnvironmentMailSettings(ids[0]);
    const owner=await User.findOne({_id:ctx.userId,isActive:true}).select('+personalNumber').lean();
    const to=notificationRecipient(owner?.personalNumber,settings?.defaultEmailDomain);
    if(!to||!settings?.fromAddress)return 'CONFIG';
    const line=values=>'<tr>'+values.map(v=>'<td>'+escape(v instanceof Date?v.toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'}):v)+'</td>').join('')+'</tr>';
    const title=c.name.replace(/[\r\n]/g,' ');
    const html='<div dir="rtl"><h2>'+escape(title)+'</h2>'+data.period.from+' – '+data.period.to+
        '<table border="1">'+c.metrics.map(k=>line([reportTitles[k]||k,data.metrics[k]])).join('')+'</table><table border="1">'+
        line(c.columns.map(k=>reportTitles[k]||k))+data.rows.items.map(r=>line(c.columns.map(k=>Object.hasOwn(r,k)?r[k]:null))).join('')+'</table></div>';
    return (await Mail.deliverReport({from:settings.fromAddress,to,replyTo:settings.replyTo,subject:title,html},
        {messageId:'<'+randomUUID()+'@tamar.local>',eventAt:new Date(),text:title})).state;
}
const authorized=(doc,ctx)=>doc.rooms.every(k=>ctx.selected.some(r=>r.id===k))&&
    (!doc.config.filters.userId||ctx.users.some(u=>String(u._id)===doc.config.filters.userId));
async function reports(service,actor,input){
    check(input,['action','config','id','page']);
    if(input.page!==undefined&&(input.action!=='preview'||!['number','string'].includes(typeof input.page)||
        !/^[1-9]\d{0,5}$/.test(String(input.page))||Number(input.page)>100000))reject();
    const owner=String(actor),recordKind='CC_REPORT',at=new Date();
    const {action,config:c}=input;
    if(action==='library'){
        const base=await scope(service,owner);
        const records=await runtime().find({owner,recordKind}).sort({at:-1}).limit(200).toArray();
        return records.filter(row=>authorized(row,base)).map(({_id,at,config,kind,nextAt,state})=>({id:_id,at,config,kind,nextAt,state}));
    }
    if(action==='stop'){
        await scope(service,owner);
        if(typeof input.id!=='string'||!/^[a-f0-9]{24}$/.test(input.id))reject();
        await runtime().updateOne({owner,recordKind,_id:oid(input.id),kind:'schedule'},{$set:{kind:'stopped',nextAt:null}});
        return {};
    }
    if(!['preview','template','schedule','email','excel','pdf','print'].includes(action))reject();
    validate(c);
    const ctx=await scope(service,owner,c.filters);
    const rooms=ctx.roomIds.map(String);
    if(!rooms.length)reject(403);
    const doc={owner,recordKind,at,config:c,rooms,kind:action};
    if(action==='schedule'){
        if(!c.frequency||new Set(ctx.selected.map(r=>r.environmentId)).size!==1)reject();
        doc.nextAt=new Date(+at+(c.frequency==='weekly'?7:1)*86400000);
    }
    if(['template','schedule'].includes(action)){
        await runtime().insertOne(doc);
        return {state:'SAVED'};
    }
    // ExcelJS and raster PDF are built in the browser. Bound the entire
    // artifact, never silently deliver the first N rows. Preview is paged.
    const limits={excel:Math.min(50000,Math.floor(500000/c.columns.length)),
        pdf:Math.min(12000,Math.floor(180000/c.columns.length)),print:10000,email:10000};
    const data=await insights(ctx,{list:c.list,page:input.page,reportLimit:limits[action]||100});
    const next=await scope(service,owner,c.filters);
    if(!authorized(doc,next))reject(403);
    const total=data.rows.total;
    if(action==='preview')return {...data,limits};
    if(total>limits[action]){
        if(action==='email')await runtime().insertOne({...doc,state:'LIMIT',total,limit:limits[action]});
        return {state:'LIMIT',total,limit:limits[action],included:0};
    }
    if(action==='email')doc.state=await mail(next,c,data);
    await runtime().insertOne(doc);
    return action==='email'?{state:doc.state}:data;
}
async function runSchedules(service,now=new Date()){
    const due=runtime().find({recordKind:'CC_REPORT',kind:'schedule',nextAt:{$lte:now}}).limit(20);
    for await(const row of due){
        // Atomic advance before dispatch prevents duplicate emails across IIS workers.
        const nextAt=new Date(+now+(row.config.frequency==='weekly'?7:1)*86400000);
        const claim=await runtime().updateOne({_id:row._id,kind:'schedule',nextAt:row.nextAt},{$set:{nextAt,state:'RUNNING'}});
        if(!claim.modifiedCount)continue;
        let state='BLOCKED';
        try{
            state=await withActorDatabaseContext(row.owner,async()=>{
                const ctx=await scope(service,row.owner,row.config.filters);
                if(!authorized(row,ctx)||row.rooms.length!==ctx.selected.length)return 'BLOCKED';
                return (await reports(service,row.owner,{action:'email',config:row.config})).state;
            });
        }catch(error){state=error.statusCode===403?'BLOCKED':'FAILED';}
        await runtime().updateOne({_id:row._id},{$set:{state}});
    }
}
function schedule(service,logger){
    let pending;
    const timer=setInterval(()=>{
        if(!pending)pending=runSchedules(service).catch(()=>logger.warn('management.schedule.failed')).finally(()=>{pending=null;});
    },60000);
    timer.unref();
    return async()=>{clearInterval(timer);await pending;};
}
function handlers(service){
    return {
        pulse:(user,input)=>pulse(service,user,input),
        search:async(user,input)=>lookup(await scope(service,user,{roomId:input.roomId||''},true),input,true),
        reports:(user,input)=>reports(service,user,input),
        view:async(user,input)=>{
            check(input,['filters','query']);
            const q=input.query||{};
            scalar(q,['list','issue','group','profile','id','page','dimension','ticket']);
            if(q.profile&&!['customer','user'].includes(q.profile))reject();
            if(q.profile&&!q.id?.trim())reject();
            const f={...input.filters};
            if(q.profile==='customer')f.customer=q.id;
            if(q.profile==='user')f.userId=q.id;
            const ctx=await scope(service,user,f);
            if(q.ticket)return lookup(ctx,{ticket:q.ticket});
            return insights(ctx,q);
        }
    };
}
module.exports={handlers,insights,reports,runSchedules,schedule};
