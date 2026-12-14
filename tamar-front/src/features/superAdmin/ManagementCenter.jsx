import React,{useEffect,useState} from 'react';
import {SUPER_ADMIN_TABS} from './constants.js';
import {subscribeSystemRealtime} from '../tickets/boards/realtime/boardSocket.js';
import {call,labels,show,ticketKeys,customerKeys,userKeys} from './management.js';
import {Cards,Table,Window,Ticket,Trend,Heat} from './ManagementViews.jsx';
import Reports from './ManagementReports.jsx';
import {israelToday} from './services/metricPresentation.js';

const periods=[['7','7 ימים'],['14','14 ימים'],['30','30 ימים'],['today','היום'],['yesterday','אתמול'],['month','החודש'],['day','יום מסוים'],['custom','טווח מותאם']];
function Select({title,value,values,set}){
    return <select aria-label={title} value={value||''} onChange={e=>set(e.target.value)}>
        <option value="">{title} · הכל</option>{[...new Map(values)].map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>;
}
export function Filters({data,f,update,reset}){
    const rooms=data.rooms.filter(r=>!f.environmentId||r.environmentId===f.environmentId);
    const children=rooms.filter(r=>!f.subEnvironmentId||r.subEnvironmentId===f.subEnvironmentId);
    const date=k=><input aria-label={k==='from'?'מתאריך':'עד תאריך'} type="date" max={israelToday()} value={f[k]||''}
        onChange={e=>update({[k]:e.target.value})}/>;
    return <div className="mc-box mc-strip"><span>סינון</span>
        <Select title="סביבה" value={f.environmentId} values={data.rooms.map(r=>[r.environmentId,r.environment])}
            set={v=>update({environmentId:v,subEnvironmentId:'',roomId:'',userId:''})}/>
        <Select title="תת־סביבה" value={f.subEnvironmentId} values={rooms.map(r=>[r.subEnvironmentId,r.subEnvironment])}
            set={v=>update({subEnvironmentId:v,roomId:'',userId:''})}/>
        <Select title="חדר" value={f.roomId} values={children.map(r=>[r.id,r.room])} set={v=>update({roomId:v,userId:''})}/>
        {periods.map(([k,v])=><button key={k} aria-pressed={k===f.period} onClick={()=>update({period:k,from:f.from||israelToday(),to:f.to||israelToday()})}>{v}</button>)}
        {['day','custom'].includes(f.period)&&date('from')}{f.period==='custom'&&date('to')}
        <button onClick={reset}>איפוס</button>
        <details><summary>סינון נוסף</summary><div className="mc-strip">
            <Select title="מקור" values={['TAMAR','ITZI'].map(v=>[v,show('source',v)])} value={f.source} set={source=>update({source})}/>
            <Select title="דחיפות" values={['LOW','MEDIUM','HIGH','CRITICAL'].map(v=>[v,show('priority',v)])} value={f.priority} set={priority=>update({priority})}/>
            <Select title="משתמש" values={data.users.map(r=>[r.id,r.name])} value={f.userId} set={userId=>update({userId})}/>
        </div></details>
        <small>{data.period.from} – {data.period.to} · שעון ישראל</small>
    </div>;
}
function useView(filters,query,revision,enabled=true){
    const key=JSON.stringify({filters,query});
    const [result,set]=useState({});
    useEffect(()=>{
        if(!enabled)return;
        const controller=new AbortController();
        const timer=setTimeout(()=>call('view',JSON.parse(key),controller.signal).then(data=>{
            if(!controller.signal.aborted)set({data,key});
        }).catch(()=>{if(!controller.signal.aborted)set({key,error:'אין גישה לנתונים או שהסינון אינו תקין.'});}),65);
        return ()=>{clearTimeout(timer);controller.abort();};
    },[key,revision,enabled]);
    return enabled&&result.key===key?result:{};
}
function Drill({stack,setStack,filters,revision}){
    const q=stack.at(-1);
    const {data,error}=useView(filters,q,revision);
    const next=entry=>setStack([...stack,entry]);
    const title=q.ticket?'פרטי פנייה':q.profile==='customer'?'כרטיס לקוח':q.profile?'פעילות משתמש':q.issue||labels[q.list]||'פניות';
    const person=data?.person;
    return <Window title={title} close={()=>setStack([])}>
        {stack.length>1&&<button onClick={()=>setStack(stack.slice(0,-1))}>חזרה</button>}
        {!data?<p>{error||'טוען נתונים…'}</p>:q.ticket?<Ticket data={data}/>:<>
        {person&&<><h2>{person.name} {person.customer}</h2>
            <dl>{(q.profile==='customer'?['rooms','count','open','closed','repeat','latest']:['visited','online','active','todayCount','todayRooms','opened','openingRooms','closed','treated','open','slaRate','last']).map(k=>
            <div key={k}><dt>{labels[k]}</dt><dd>{show(k,person[k])}</dd></div>)}</dl><Trend data={data}/>
            <h3>{q.profile==='user'?'פעולות בתקופה':'כל הפניות בתחום הנבחר'}</h3></>}
        <Table list={q.profile==='user'?'events':q.profile?'open':q.list} rows={data.rows} go={r=>{if(!r.number||r.id)next(target(r));}}
            onPage={p=>setStack([...stack.slice(0,-1),{...q,page:String(p)}])}/>
        {data.events&&<><h3>פעולות בתקופה</h3><Table list="events" rows={{items:data.events}} go={r=>next({ticket:r.id})}/></>}
        </>}
    </Window>;
}
function target(r,dimension){
    if(r.number)return {ticket:r.id};
    if(r.customer)return {profile:'customer',id:r.customer};
    if(r.issue)return {list:'issue',issue:r.issue};
    if(r.key)return {list:'group',group:r.key,dimension};
    return {profile:'user',id:r.id};
}
function Summary({data,drill}){
    const [expanded,set]=useState(false);
    return <>
        <h4>מדדי פניות · תמונת מצב והיום</h4>
        <Cards keys={expanded?ticketKeys:ticketKeys.slice(0,7)} metrics={data.metrics} drill={drill}/>
        <button className="mc-more" onClick={()=>set(!expanded)} aria-expanded={expanded}>{expanded?'פחות מדדים':'עוד מדדי פניות'}</button>
        <h4>לקוחות · היום, התקופה ומצב נוכחי</h4>
        <Cards keys={customerKeys} metrics={data.metrics} drill={drill} icon="user"/>
        <h4>משתמשים · היום ומצב נוכחי</h4>
        <Cards keys={userKeys} metrics={data.metrics} drill={drill} icon="users"/>
        <div className="mc-pair"><section className="mc-box"><h3>דורש תשומת לב</h3>
            {['unassigned','pending','near','breached'].map(k=><button className="mc-result" key={k} onClick={()=>drill({list:k})}>{labels[k]}<b>{data.metrics[k]}</b></button>)}
            {data.issues.filter(i=>i.possible).map(i=><button className="mc-result" key={i.issue} onClick={()=>drill(target(i))}>חשד לתקלה רוחבית · {i.issue}</button>)}</section>
            <Trend data={data}/></div>
        <div className="mc-pair">{[['עומס בחדרים',data.loads,'open'],['תקלות נפוצות',data.issues,'count']].map(([label,rows,k])=>
            <section key={k} className="mc-box"><h3>{label}</h3>{!rows.length&&<p>אין נתונים בתקופה</p>}{rows.map(r=>
                <button className="mc-bar" key={r.key||r.issue} onClick={()=>drill(target(r))}><span>{r.name||r.issue}</span>
                <i style={{width:100*r[k]/Math.max(1,rows[0][k])+'%'}}/><b>{r[k]}</b></button>)}</section>)}</div></>;
}
function Panel({activeTab,scope,setScope,admin,classic}){
    const [filter,setFilter]=useState({period:'14'}),[rev,setRev]=useState(0),[dimension,setDim]=useState('roomId');
    const [stack,setStack]=useState([]),[choice,setChoice]=useState({});
    const [pagination,setPage]=useState(1);
    const f={...scope,...filter};
    const list=choice[activeTab]||({customers:'customers',presence:'assigned',operations:'loads',incidents:'issues'}[activeTab]||'open');
    const {data,error}=useView(f,{list,page:String(pagination),dimension:list==='loads'?dimension:'roomId'},rev);
    useEffect(()=>{
        let timer;
        const refresh=()=>{clearTimeout(timer);timer=setTimeout(()=>setRev(v=>v+1),350);};
        const off=subscribeSystemRealtime({onInvalidate:refresh});
        const interval=setInterval(()=>{if(!document.hidden)refresh();},30000);
        window.addEventListener('focus',refresh);
        return ()=>{off?.();clearTimeout(timer);clearInterval(interval);window.removeEventListener('focus',refresh);};
    },[]);
    useEffect(()=>{setPage(1);setStack([]);},[activeTab,scope]);
    const drill=q=>setStack([q]);
    function update(values){
        setPage(1);
        const {roomId,subEnvironmentId,environmentId,...rest}=values;
        if(roomId!==undefined)setScope({...scope,roomId,subEnvironmentId:subEnvironmentId??scope.subEnvironmentId,environmentId:environmentId??scope.environmentId});
        setFilter({...filter,...rest});
    }
    const reset=()=>{setFilter({period:'14'});setPage(1);setScope({roomId:'',subEnvironmentId:'',environmentId:''});};
    if(!data)return <section className="mc-box" role="status">{error||'טוען נתוני מרכז שליטה…'} {error&&<button onClick={reset}>איפוס סינון</button>}</section>;
    const pick=k=>{setPage(1);setChoice({...choice,[activeTab]:k});};
    const tabs=activeTab==='presence'?['assigned','visited','openers','noActions']:activeTab==='operations'?['loads','assigned']:[];
    return <>
        <Filters data={data} f={f} update={update} reset={reset}/>
        {activeTab==='overview'?<Summary data={data} drill={drill}/>:activeTab==='reports'?<Reports data={data} filters={f}/>:<>
            {activeTab==='customers'&&<Cards keys={customerKeys} metrics={data.metrics} drill={drill} icon="user"/>}
            {activeTab==='presence'&&<><Cards keys={userKeys} metrics={data.metrics} drill={drill} icon="users"/>
                <p className="mc-note">חיבור הוא גישה מתועדת לתמר. פעילות כעת מבוססת על שימוש בלשונית גלויה. אין בכך עדות לנוכחות פיזית. נתוני חיבור זמינים מתחילת התיעוד בלבד.</p></>}
            {activeTab==='operations'&&<Cards keys={['opened','closed','inProgress','received','reopened','average','slaRate','breached']} metrics={data.metrics} drill={drill}/>}
            {activeTab==='incidents'&&<section className="mc-box"><h3>תקלות רוחביות אפשריות</h3>
                <p>הזיהוי מבוסס על סיווג השדה או דמיון בתיאור, לפחות שלושה לקוחות ועלייה של פי שניים לפחות מול התקופה הקודמת. נדרש אימות.</p>
                {data.issues.filter(i=>i.possible).map(i=><button key={i.issue} className="mc-result" onClick={()=>drill(target(i))}>{i.issue} · {i.affected} לקוחות</button>)}</section>}
            <section className="mc-box"><div className="mc-strip"><h3>{labels[list]}</h3>
                {tabs.map(k=><button key={k} aria-pressed={k===list} onClick={()=>pick(k)}>{labels[k]}</button>)}
                {list==='loads'&&<select aria-label="פילוח" value={dimension} onChange={e=>{setDim(e.target.value);setPage(1);}}>
                    {Object.entries({roomId:'חדר',subEnvironmentId:'תת־סביבה',environmentId:'סביבה',source:'מקור',priority:'דחיפות'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>}</div>
                <Table list={list} rows={data.rows} onPage={setPage} go={r=>drill(target(r,dimension))}/></section>
            <div className="mc-pair"><Trend data={data}/><Heat data={data}/></div>
        </>}
        {stack.length>0&&<Drill {...{stack,setStack,filters:f,revision:rev}}/>}
        {admin&&['overview','operations'].includes(activeTab)&&<button className="mc-more" onClick={classic}>תצוגה מפורטת קודמת</button>}
    </>;
}
export default function ManagementCenter({navigation,admin,legacy}){
    const {activeTab,setActiveTab}=navigation;
    const [classic,setClassic]=useState(false);
    const settings=SUPER_ADMIN_TABS.slice(6).some(t=>t.id===activeTab);
    const old=admin&&(settings||classic&&['overview','operations'].includes(activeTab));
    if(old)return <div className="flex flex-col h-full min-h-0">
        <div className="mc mc-strip"><button onClick={()=>{setClassic(false);setActiveTab('overview');}}>מידע ניהולי</button>
        <button aria-pressed={settings} onClick={()=>setActiveTab('organization')}>ניהול והגדרות</button></div>{legacy}</div>;
    return <div dir="rtl" className="mc tamar-control-center-page inquiry-page-surface h-full min-h-0">
        <header><div><h1 data-learning-anchor="admin-heading">מרכז שליטה מערכתי</h1><small>תמונת מצב עבור החדרים שבאחריותך</small></div>
        <span className="mc-role">{admin?'מנהל־על':'ניהול בתחום ההרשאה'}</span></header>
        <div className="mc-group"><button aria-pressed="true" onClick={()=>setActiveTab('overview')}>מידע ניהולי</button>
            {admin&&<button onClick={()=>setActiveTab('organization')}>ניהול והגדרות</button>}</div>
        <nav aria-label="טאבי מרכז שליטה">{SUPER_ADMIN_TABS.slice(0,6).map(t=><button key={t.id} aria-current={activeTab===t.id?'page':undefined}
            data-learning-anchor={'admin-'+t.id} onClick={()=>setActiveTab(t.id)}>{t.label}</button>)}</nav>
        {settings?<p role="alert">אין הרשאה לניהול המערכת</p>:<Panel {...navigation} admin={admin} classic={()=>setClassic(true)}/>}
    </div>;
}
