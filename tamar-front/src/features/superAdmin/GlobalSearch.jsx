import React,{useState,useEffect} from 'react';
import Icon from '../../components/common/TamarIcon.jsx';
import {Window,Ticket} from './ManagementViews.jsx';
import {call} from './management.js';
function usePresence(user,roomId){
    useEffect(()=>{
        if(!user)return;
        let active=performance.now(),pending=false,ended=false;
        const tab=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
        const touched=()=>{active=performance.now();};
        const send=async()=>{
            if(pending||ended)return;
            pending=true;
            try{await call('pulse',{tab,roomId:roomId||'',active:!document.hidden&&performance.now()-active<120000?'1':'0'});}
            catch{/* A disconnected tab expires on the server. */}
            finally{pending=false;if(ended)end();}
        };
        const end=()=>call('pulse',{tab,end:'1'}).catch(()=>{});
        const timer=setInterval(send,30000);
        send();
        window.addEventListener('pointerdown',touched);
        window.addEventListener('keydown',touched);
        window.addEventListener('pagehide',end);
        return ()=>{ended=true;clearInterval(timer);window.removeEventListener('pointerdown',touched);
            window.removeEventListener('keydown',touched);window.removeEventListener('pagehide',end);if(!pending)end();};
    },[user,roomId]);
}
export function SearchDialog({roomId,close,initialCustomer}){
    const [term,setTerm]=useState(''),[local,setLocal]=useState(false),[page,setPage]=useState(1);
    const [customer,setCustomer]=useState(initialCustomer),[ticket,setTicket]=useState('');
    const [state,setState]=useState({});
    const key=JSON.stringify({roomId:local&&roomId||'',page:String(page),...(ticket?{ticket}:customer?{customer}:{query:term.trim()})});
    const valid=ticket||customer||term.trim().length>=2;
    useEffect(()=>{
        if(!valid)return;
        const controller=new AbortController();
        const timer=setTimeout(()=>call('search',JSON.parse(key),controller.signal).then(data=>{
            if(!controller.signal.aborted)setState({key,data});
        }).catch(()=>{if(!controller.signal.aborted)setState({key,error:true});}),ticket||customer?0:280);
        return ()=>{clearTimeout(timer);controller.abort();};
    },[key,valid,customer,ticket]);
    const back=()=>{if(ticket)setTicket('');else if(customer&&!initialCustomer){setCustomer('');setPage(1);}else close();};
    const data=valid&&state.key===key&&state.data;
    return <Window center title={ticket?'פרטי פנייה':customer?'היסטוריית לקוח · '+customer:'חיפוש בכל תמר'} close={close}>
        {!customer&&!ticket?<><input autoFocus placeholder="מספר פנייה, לקוח, משתמש או תוכן פנייה" aria-label="חיפוש בכל תמר"
            maxLength={150} value={term} onChange={e=>{setPage(1);setTerm(e.target.value);}}/>
            <div className="mc-strip"><button aria-pressed={!local} onClick={()=>{setPage(1);setLocal(false);}}>כל החדרים המורשים</button>
            {roomId&&<button aria-pressed={local} onClick={()=>{setPage(1);setLocal(true);}}>החדר הנוכחי</button>}</div></>:
            <button onClick={back}>חזרה</button>}
        {!valid?<p>הקלידו לפחות שני תווים</p>:!data?<p>{state.key===key&&state.error?'לא ניתן לטעון תוצאות':'מחפש…'}</p>:
            ticket?<Ticket data={data}/>:<>
            <p role="status">{data.total} תוצאות</p>
            {data.items.map((r,i)=>r.kind==='user'?<div key={i} className="mc-result">משתמש · {r.name} · {r.room}</div>:
                <button key={i} className="mc-result" onClick={()=>{if(r.kind==='ticket')setTicket(r.id);else{setCustomer(r.customer);setPage(1);}}}>
                    <b>{r.number||'לקוח'} · {r.subject||r.name}</b> {r.room} {r.customer} {r.status==='CLOSED'?'סגורה':r.status==='OPEN'?'פתוחה':''}</button>)}
            {data.total>data.limit&&<footer><button disabled={page===1} onClick={()=>setPage(page-1)}>הקודם</button>{page}
                <button disabled={page*data.limit>=data.total} onClick={()=>setPage(page+1)}>הבא</button></footer>}</>}
    </Window>;
}
export default function GlobalSearch({userId,roomId}){
    const [open,set]=useState(false);
    usePresence(userId,roomId);
    useEffect(()=>{
        const key=e=>{if(e.ctrlKey&&e.code==='KeyK'){e.preventDefault();set(true);}};
        window.addEventListener('keydown',key);
        return ()=>window.removeEventListener('keydown',key);
    },[]);
    return <><button type="button" className="mc-search" onClick={()=>set(true)} aria-keyshortcuts="Control+k">
        <Icon name="search" className="h-4 w-4"/>חיפוש בכל תמר<kbd>Ctrl+K</kbd></button>
        {open&&<SearchDialog roomId={roomId} close={()=>set(false)}/>}</>;
}
