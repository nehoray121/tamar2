import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import Icon from '../../components/common/TamarIcon.jsx';
import {labels,show,columns} from './management.js';
import './management.css';

export function Window({title,close,children,center=false}){
    const ref=useRef();
    useEffect(()=>{
        const d=ref.current;
        d.showModal();
        return ()=>d.close();
    },[]);
    return createPortal(<dialog ref={ref} className={'mc mc-dialog '+(center?'mc-center':'')} dir="rtl"
        aria-label={title} onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===ref.current)close();}}>
        <section><header><h2>{title}</h2><button onClick={close} aria-label="סגירה">×</button></header>{children}</section>
    </dialog>,document.body);
}
export function Cards({keys,metrics,drill,icon='fileText'}){
    return <div className="mc-grid">{keys.map(k=><button key={k} type="button" data-metric={k} onClick={()=>drill({list:k})}>
        <Icon name={['overdue','breached'].includes(k)?'alertTriangle':icon} className="h-4 w-4"/>
        <span>{labels[k]}</span><strong>{show(k,metrics[k])}</strong>
    </button>)}</div>;
}
export function Table({rows,list,fields=columns(list),go,onPage}){
    const [sort,setSort]=useState({});
    const items=[...(rows?.items||[])];
    if(sort.k)items.sort((a,b)=>sort.d*String(a[sort.k]??'').localeCompare(String(b[sort.k]??''),'he',{numeric:true}));
    if(!items.length)return <p className="mc-note">אין מידע להצגה בסינון הנוכחי</p>;
    return <><div className="mc-table"><table><thead><tr>{fields.map(k=><th key={k}><button onClick={()=>setSort({k,d:sort.k===k?-sort.d:1})}>
        {labels[k]} {sort.k===k?(sort.d===1?'↑':'↓'):''}</button></th>)}</tr></thead>
        <tbody>{items.map((r,i)=><tr key={i} onClick={go?()=>go(r):undefined}>{fields.map((k,j)=><td key={k}>
            {!j&&go?<button onClick={e=>{e.stopPropagation();go(r);}}>{show(k,r[k],r)}</button>:show(k,r[k],r)}</td>)}</tr>)}</tbody></table></div>
        {onPage&&rows.total>rows.limit&&<footer><button disabled={rows.page===1} onClick={()=>onPage(rows.page-1)}>הקודם</button>
            עמוד {rows.page} מתוך {Math.ceil(rows.total/rows.limit)} · {rows.total} תוצאות
            <button disabled={rows.page*rows.limit>=rows.total} onClick={()=>onPage(rows.page+1)}>הבא</button></footer>}</>;
}
export function Trend({data}){
    const n=data.trend.length, max=Math.max(1,...data.trend.flatMap(d=>[d.opened,d.closed]));
    const x=i=>n===1?300:32+i*535/(n-1),y=v=>166-145*v/max;
    return <section className="mc-box"><h3>מגמת פעילות · {n} ימים</h3>
        <div className="mc-note"><b style={{color:'var(--mc-orange)'}}>● נפתחו {data.metrics.opened}</b> · <b style={{color:'var(--color-primary)'}}>● נסגרו {data.metrics.closed}</b>
        {' · '}בתקופה הקודמת נפתחו {data.before.opened} ונסגרו {data.before.closed}</div>
        <svg viewBox="0 0 600 197" dir="ltr" role="img" aria-label="פתיחות וסגירות לפי יום">
            {[0,.5,1].map(v=><g key={v}><path d={'M32 '+y(max*v)+'h535'} stroke="var(--color-border)"/><text x="2" y={y(max*v)+4}>{max*v}</text></g>)}
            {['opened','closed'].map((k,j)=><g key={k} color={j?'var(--color-primary)':'var(--mc-orange)'}>
                <polyline fill="none" stroke="currentColor" strokeWidth="2.4" points={data.trend.map((d,i)=>x(i)+','+y(d[k])).join(' ')}/>
                {data.trend.map((d,i)=><circle key={i} cx={x(i)} cy={y(d[k])} r={n>60?1:3} fill="currentColor"><title>{d.date} · {labels[k]} {d[k]}</title></circle>)}
            </g>)}
            {data.trend.map((d,i)=>i%Math.ceil(n/8)===0&&<text key={i} x={x(i)} y="190" textAnchor="middle">{d.date.slice(5).split('-').reverse().join('/')}</text>)}
        </svg></section>;
}
export function Heat({data}){
    const max=Math.max(1,...data.heat.flat());
    return <section className="mc-box"><h3>עומסים לפי יום ושעת פתיחה</h3>
        {data.heat.map((day,i)=><div className="mc-heat" key={i}><span>{'אבגדהוש'[i]}</span>
            {day.map((v,h)=><span key={h} title={h+':00 · '+v+' פניות'} style={{background:'var(--color-primary)',opacity:.06+v/max*.94}}/>)}</div>)}
        <div className="mc-heat"><span/>{data.heat[0].map((_,i)=><span key={i}>{i%3?'':i}</span>)}</div></section>;
}
export function Ticket({data}){
    const t=data.items[0];
    return <><h3>{t.number} · {t.subject}</h3><dl>{['status','room','customer','name','phone','description','priority','created','closed','handler','treatment','sla','due'].map(k=>
        <div key={k}><dt>{labels[k]}</dt><dd>{show(k,t[k])}</dd></div>)}</dl>
        <h3>ציר זמן</h3><Table rows={{items:data.events}} list="events" fields={['at','name','room','action']}/></>;
}
