const {localDateString,TIME_ZONE}=require('../sla/slaCore.js');
const {shift,reject}=require('./managementScope.js');
const {page}=require('./managementData.js');
const hours=new Intl.DateTimeFormat('en-GB',{timeZone:TIME_ZONE,hour:'2-digit',hourCycle:'h23'});
const ratio=(a,b)=>b?Math.round(100*a/b):null;
const avg=values=>values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length):null;
function median(values){
    if(!values.length)return null;
    const sorted=values.slice().sort((a,b)=>a-b),n=sorted.length;
    return (sorted[Math.floor(n/2)]+sorted[Math.floor((n-1)/2)])/2;
}
function groups(list,key){
    const result=new Map();
    for(const row of list){
        const name=key(row);
        if(!result.has(name))result.set(name,[]);
        result.get(name).push(row);
    }
    return result;
}
function publicUser({events,days,...row}){
    return {...row,slaRate:ratio(row.met,row.measured),actions:events.length};
}
function calculate(ctx,{tickets,users},q) {
    const p=ctx.period;
    const within=d=>d>=p.start&&d<p.end;
    const prior=d=>d>=p.previous&&d<p.start;
    const today=d=>d>=p.midnight&&d<=ctx.now;
    const opened=tickets.filter(t=>within(t.created)),closed=tickets.filter(t=>within(t.closed));
    const current=tickets.filter(t=>t.open);
    const handling=closed.filter(t=>t.duration!=null);
    const measured=closed.filter(t=>t.sla==='closed_met'||t.sla==='closed_breached');
    const activity=tickets.filter(t=>within(t.created)||within(t.closed)||t.received||t.reopened);
    const byCustomer=groups(tickets.filter(t=>t.customer),t=>t.customer);
    const customers=[];
    for(const [customer,rows] of byCustomer){
        const range=rows.filter(t=>within(t.created)||within(t.closed));
        const open=rows.filter(t=>t.open).length;
        const recent=rows.slice().sort((a,b)=>b.created-a.created)[0];
        customers.push({customer,name:recent.name,open,count:range.length,opened:range.filter(t=>within(t.created)).length,
            closed:range.filter(t=>within(t.closed)).length,latest:recent.created,served:rows.some(t=>today(t.created)||today(t.closed)),
            repeat:[...groups(range,t=>t.issue).values()].some(g=>g.length>1),rooms:[...new Set(rows.map(t=>t.room))].join(', ')});
    }
    const periodCustomers=customers.filter(c=>c.count);
    const lists={
        open:current,openedToday:tickets.filter(t=>today(t.created)),closedToday:tickets.filter(t=>today(t.closed)),
        unassigned:current.filter(t=>t.unassigned),overdue:current.filter(t=>t.created&&ctx.now-t.created>=48*3600000),
        pending:tickets.filter(t=>t.pending),near:current.filter(t=>t.sla==='near'),received:tickets.filter(t=>t.received),
        itzi:opened.filter(t=>t.source==='ITZI'),average:handling,median:handling,slaRate:measured,
        customers:periodCustomers,served:customers.filter(c=>c.served),withOpen:customers.filter(c=>c.open),
        returning:periodCustomers.filter(c=>c.count>1),repeat:periodCustomers.filter(c=>c.repeat),multiple:customers.filter(c=>c.open>1),
        assigned:users,loginToday:users.filter(u=>u.loginToday),online:users.filter(u=>u.online),active:users.filter(u=>u.active),
        openersToday:users.filter(u=>u.openedToday),closersToday:users.filter(u=>u.closedToday),
        treatedToday:users.filter(u=>u.treatedToday),inactive:users.filter(u=>!u.today),
        opened,closed,openers:users.filter(u=>u.opened),visited:users.filter(u=>u.visited),noActions:users.filter(u=>!u.last),
        breached:[...current.filter(t=>t.sla==='breached'),...closed.filter(t=>t.sla==='closed_breached')],
        sla:[...current,...closed].filter(t=>t.sla!=='none'),reopened:tickets.filter(t=>t.reopened),
        activity,inProgress:current.filter(t=>!t.unassigned)
    };
    const metrics=Object.fromEntries(Object.entries(lists).map(([k,v])=>[k,v.length]));
    metrics.average=avg(handling.map(t=>t.duration));
    metrics.median=median(handling.map(t=>t.duration));
    metrics.slaRate=ratio(measured.filter(t=>t.sla==='closed_met').length,measured.length);
    const previous=tickets.filter(t=>prior(t.created));
    const previousIssues=groups(previous,t=>t.issue);
    const issues=[...groups(opened,t=>t.issue)].map(([issue,items])=>{
        const affected=new Set(items.map(t=>t.customer).filter(Boolean)).size;
        const before=previousIssues.get(issue)?.length||0;
        const spike=items.length>=Math.max(3,2*before);
        return {issue,count:items.length,affected,before,repeat:items.filter(t=>t.customer).length>affected,
            possible:affected>=3&&spike,reason:spike?'לפחות 3 פניות ולפחות פי שניים מהתקופה הקודמת':'קיבוץ לפי קטגוריה, מילות מפתח או תיאור דומה'};
    }).sort((a,b)=>b.count-a.count);
    const rooms=new Map(ctx.selected.map(r=>[r.id,r]));
    const dimension=q.dimension||'roomId';
    if(!['roomId','environmentId','subEnvironmentId','source','priority'].includes(dimension))reject();
    const dim=t=>t[dimension]||rooms.get(t.roomId)?.[dimension];
    const loads=[...groups(tickets,dim)].map(([key,items])=>{
        const room=rooms.get(items[0].roomId);
        const done=items.filter(t=>within(t.closed));
        const met=done.filter(t=>t.sla==='closed_met').length;
        const late=done.filter(t=>t.sla==='closed_breached').length;
        return {key,name:room[dimension.replace('Id','')]||key,open:items.filter(t=>t.open).length,opened:items.filter(t=>within(t.created)).length,
            closed:done.length,before:items.filter(t=>prior(t.created)).length,received:items.filter(t=>t.received).length,
            reopened:items.filter(t=>t.reopened).length,breached:late+items.filter(t=>t.open&&t.sla==='breached').length,
            slaRate:ratio(met,met+late),average:avg(done.map(t=>t.duration).filter(v=>v!=null)),
            wait:avg(items.filter(t=>within(t.created)&&t.wait!=null).map(t=>t.wait))};
    }).sort((a,b)=>b.open-a.open);
    const trend=Array.from({length:p.length},(_,i)=>({date:shift(p.from,i),opened:0,closed:0}));
    const heat=Array.from({length:7},()=>new Array(24).fill(0));
    const dayIndex=new Map(trend.map((d,i)=>[d.date,i]));
    const cache=new Map();
    function day(d){
        const minute=Math.floor(d/60000);
        if(!cache.has(minute)) cache.set(minute,[localDateString(d),Number(hours.format(d))]);
        return cache.get(minute);
    }
    for(const t of opened){
        const [date,h]=day(t.created);
        trend[dayIndex.get(date)].opened++;
        heat[new Date(date).getUTCDay()][h]++;
    }
    for(const t of closed)trend[dayIndex.get(day(t.closed)[0])].closed++;
    const base={metrics,trend,heat,issues:issues.slice(0,10),loads:loads.slice(0,10),
        before:{opened:previous.length,closed:tickets.filter(t=>prior(t.closed)).length}};
    if(q.profile==='customer'){
        const rows=byCustomer.get(q.id);
        if(!rows)reject(403);
        const events=users.flatMap(u=>u.events).filter(e=>rows.some(t=>e.key===t.id||e.id===t.id)).sort((a,b)=>b.at-a.at);
        return {...base,person:customers.find(c=>c.customer===q.id),events:events.slice(0,100),rows:page(rows.sort((a,b)=>b.created-a.created),q)};
    }
    if(q.profile==='user'){
        const u=users.find(v=>v.id===q.id);
        if(!u)reject(403);
        return {...base,person:publicUser(u),rows:page(u.events.sort((a,b)=>b.at-a.at),q)};
    }
    const list=q.list||'open';
    if(q.issue)lists.issue=opened.filter(t=>t.issue===q.issue);
    if(q.group)lists.group=tickets.filter(t=>dim(t)===q.group&&(t.open||within(t.created)||within(t.closed)||t.received||t.reopened));
    lists.issues=issues;
    lists.loads=loads;
    lists.summary=Object.entries(metrics).map(([metric,value])=>({metric,value}));
    if(!Object.hasOwn(lists,list))reject();
    const rows=lists[list];
    if(rows[0]?.events)lists[list]=rows.map(publicUser);
    if(q.reportLimit&&!rows[0]?.number)lists[list]=lists[list].slice().sort((a,b)=>String(a.id??a.customer??a.key??a.issue??"").localeCompare(String(b.id??b.customer??b.key??b.issue??"")));
    if(rows[0]?.number)rows.sort((a,b)=>b.created-a.created||a.id.localeCompare(b.id));
    return {...base,rows:page(lists[list],q,q.reportLimit||25)};
}
module.exports={calculate};
