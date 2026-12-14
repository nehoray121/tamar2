import React,{useEffect,useState} from 'react';
import {call,labels,columns,show} from './management.js';
import {Table,Trend,Heat,Window} from './ManagementViews.jsx';
import Icon from '../../components/common/TamarIcon.jsx';
const catalog=[
    ['summary','סיכום ניהולי','מדדי שירות, עומסים ועמידה ביעדים'],
    ['visited','נוכחות ופעילות','חיבורים ופעולות מתועדות לפי משתמש'],
    ['openers','משתמשים שפתחו פניות','פותחים ייחודיים וכמות הפניות'],
    ['assigned','ביצועי משתמשים','טיפול, סגירה, שיוך ועמידה ביעדים'],
    ['customers','לקוחות והיסטוריה','פניות חוזרות ופיזור השירות בין חדרים'],
    ['sla','SLA וחריגות','מצב הפניות, זמני יעד וסגירה'],
    ['issues','תקלות ומגמות','תקלות נפוצות ולקוחות שהושפעו'],
    ['loads','ביצועי חדרים','עומסים, העברות וזמני טיפול'],
    ['activity','דוח מותאם אישית','בחירת נתונים, עמודות וגרפים']
];
function Choose({values,selected,set}){
    return <div className="mc-strip">{values.map(k=><label key={k}><input type="checkbox" checked={selected.includes(k)}
        onChange={e=>set(e.target.checked?[...selected,k]:selected.filter(v=>v!==k))}/> {labels[k]}</label>)}</div>;
}
export default function Reports({data,filters}){
    const [library,setLibrary]=useState([]),[config,set]=useState(null),[preview,display]=useState(null);
    const [status,say]=useState(''),[busy,working]=useState(false);
    const refresh=()=>call('reports',{action:'library'}).then(setLibrary).catch(()=>say('לא ניתן לקרוא דוחות שמורים'));
    useEffect(()=>{refresh();},[data.at]);
    const update=change=>{display(null);say('');set({...config,...change});};
    const open=c=>{set(c);display(null);say('');};
    const run=async(action,id,page=1)=>{
        working(true);say('');
        try{
            const result=await call('reports',id?{action,id}:{action,config,...(action==='preview'?{page}:{})});
            if(result.state==='LIMIT'){
                say(`מגבלת ההפקה היא ${result.limit} שורות. נכללו 0 שורות מתוך ${result.total}. יש לצמצם את הסינון או לבחור פורמט אחר.`);
                return;
            }
            if(result.rows){
                if(action==='preview')display(result);
                else{
                    if(result.rows.items.length!==result.rows.total)throw new Error('Incomplete report');
                    if(action==='print')display(result);
                    try{await (await import('./managementExport.js')).output(action,config,result);}
                    finally{if(action==='print')display(preview);}
                    say(`הופקו כל ${result.rows.total} השורות לפי הנתונים בעת ההפקה.`);
                }
            }else if(action==='email')say(result.state==='ACCEPTED'?'שרת הדואר קיבל את הדוח לתור. מסירה טרם אומתה.':
                result.state==='CONFIG'?'נדרשת סביבה אחת עם כתובת שולח ודומיין מוגדרים.':'לא התקבל אישור משרת הדואר.');
            else say('השינויים נשמרו');
            await refresh();
        }catch{say('הפעולה לא הושלמה. יש לבדוק הרשאות, הגדרות וטווח תאריכים.');}
        finally{working(false);}
    };
    return <>
        <h2>קטלוג דוחות מפקדים</h2>
        <div className="mc-catalog">{catalog.map(([list,name,desc])=><button key={list} onClick={()=>open({list,name,filters,columns:columns(list),metrics:['opened','closed','slaRate'],frequency:'',chart:'trend'})}>
            <Icon name="fileText" className="h-5 w-5"/><h3>{name}</h3><p>{desc}</p><b>הגדרת דוח ←</b></button>)}</div>
        <section className="mc-box"><h3>תבניות, דוחות תקופתיים והיסטוריית הפקה</h3>
            {!library.length&&<p>עדיין אין דוחות שמורים</p>}
            {library.map(r=><div key={r.id} className="mc-strip"><button onClick={()=>open(r.config)}>{r.config.name} · הפקה חוזרת</button>
                {show('at',r.at)} · {({schedule:'דוח תקופתי',stopped:'הופסק',template:'תבנית',email:'דואר',print:'הדפסה'})[r.kind]||r.kind} {r.state}
                {r.nextAt&&<> · הפקה הבאה {show('at',r.nextAt)} <button disabled={busy} onClick={()=>run('stop',r.id)}>הפסקה</button></>}</div>)}
        </section>
        {!config&&status&&<p role="status">{status}</p>}
        {config&&<Window center title={config.name} close={()=>{if(!busy)open(null);}}>
            {!preview?<fieldset disabled={busy}>
                <p>הסינון נקבע במרכז השליטה לפני פתיחת הדוח. ניתן לקבוע סינון אחר באמצעות חזרה לקטלוג.</p>
                <div className="mc-strip"><label>שם הדוח <input maxLength={100} value={config.name} onChange={e=>update({name:e.target.value})}/></label>
                <select aria-label="סוג נתונים" value={config.list} onChange={e=>update({list:e.target.value,columns:columns(e.target.value)})}>
                    {[...catalog,['breached','חריגות בלבד'],['open','פתוחות'],['opened','נפתחו'],['closed','נסגרו']].map(([k,v])=><option key={k} value={k}>{v}</option>)}
                </select>
                <select value={config.filters.userId||''} aria-label="דוח למשתמש" onChange={e=>update({filters:{...config.filters,userId:e.target.value}})}>
                    <option value="">כל המשתמשים</option>{data.users.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select>
                <input placeholder="מספר אישי של לקוח" value={config.filters.customer||''} onChange={e=>update({filters:{...config.filters,customer:e.target.value}})}/>
                </div><h3>עמודות</h3><Choose values={columns(config.list)} selected={config.columns} set={v=>update({columns:v})}/>
                <h3>מדדים</h3><Choose values={Object.keys(data.metrics)} selected={config.metrics} set={v=>update({metrics:v})}/>
                <div className="mc-strip"><select aria-label="גרף" value={config.chart} onChange={e=>update({chart:e.target.value})}>
                    <option value="trend">מגמת פעילות</option><option value="heat">מפת חום</option><option value="none">ללא גרף</option></select>
                <select aria-label="תדירות" value={config.frequency} onChange={e=>update({frequency:e.target.value})}><option value="">ללא תזמון</option>
                    <option value="daily">כל יום</option><option value="weekly">כל שבוע</option></select></div>
                <footer><button disabled={!config.columns.length} onClick={()=>run('preview')}>תצוגה מקדימה</button>
                    <button onClick={()=>run('template')}>שמירת תבנית</button>{config.frequency&&<button onClick={()=>run('schedule')}>תזמון לדואר שלי</button>}</footer>
            </fieldset>:<>
                <div className="mc-print"><h2>{config.name}</h2>{preview.period.from} – {preview.period.to}
                <dl>{config.metrics.map(k=><div key={k}><dt>{labels[k]}</dt><dd>{show(k,preview.metrics[k])}</dd></div>)}</dl>
                {config.chart==='trend'?<Trend data={preview}/>:config.chart==='heat'?<Heat data={preview}/>:null}
                <p>מוצגות {preview.rows.items.length} מתוך {preview.rows.total} שורות. ההפקה כוללת את כל הנתונים בעת הבקשה.</p>
                {preview.limits&&Object.entries(preview.limits).filter(([,limit])=>limit<preview.rows.total).map(([k,limit])=>
                    <p key={k}>מגבלת {({excel:'Excel',pdf:'PDF',email:'דואר',print:'הדפסה'})[k]} היא {limit} שורות. לא יופק דוח חלקי.</p>)}
                <Table list={config.list} rows={preview.rows} fields={config.columns} onPage={p=>{if(!busy)run('preview',null,p);}}/></div>
                <footer><button disabled={busy} onClick={()=>display(null)}>חזרה</button>
                {Object.entries({excel:'Excel',pdf:'PDF',print:'הדפסה',email:'שליחה לדואר שלי'}).map(([k,v])=><button key={k} disabled={busy} onClick={()=>run(k)}>{v}</button>)}</footer>
            </>}
            <p role="status">{busy?'מפיק דוח…':status}</p>
        </Window>}
    </>;
}
