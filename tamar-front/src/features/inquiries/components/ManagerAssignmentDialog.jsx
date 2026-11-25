import React, {useEffect, useRef} from 'react';

export default function ManagerAssignmentDialog({state,onChoose,onRetry}) {
    const dialog=useRef(null);
    useEffect(()=>{
        if(!state)return;
        const before=document.activeElement;
        dialog.current?.focus();
        const key=event=>{
            if(event.key==='Escape'){event.preventDefault();onChoose({cancel:true});}
            if(event.key==='Tab'){
                const controls=[...dialog.current.querySelectorAll('button:not(:disabled)')];
                if(!controls.length){event.preventDefault();return;}
                const first=controls[0],last=controls.at(-1);
                if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialog.current)){event.preventDefault();last.focus();}
                else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===dialog.current)){event.preventDefault();first.focus();}
            }
        };
        document.addEventListener('keydown',key);
        return()=>{document.removeEventListener('keydown',key);before?.focus?.();};
    },[Boolean(state),onChoose]);
    if(!state)return null;
    return <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/40 p-4" dir="rtl">
        <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="assignment-recommendation-title" className="inquiry-overlay-panel w-full max-w-md rounded-2xl p-5 shadow-xl">
            <h2 id="assignment-recommendation-title" className="text-lg font-black">המלצת שיוך לפני פרסום</h2>
            {state.loading?<p role="status">מחשב עומס נציגים...</p>:state.error?<p role="alert">{state.error}</p>:state.candidate?<p className="my-4">הנציג המומלץ: <strong>{state.candidate.name}</strong> · {state.candidate.total} פניות פתוחות משויכות. לנציג יש הרשאת טיפול בחדר, הוא פתח או סגר פנייה ב־168 השעות האחרונות ועומס הפניות שלו הוא הנמוך בין הזכאים.</p>:<p className="my-4">אין בחדר נציג זכאי לשיוך. נדרשים הרשאת טיפול בחדר ופתיחה או סגירה של פנייה ב־168 השעות האחרונות. ניתן לפרסם ללא שיוך.</p>}
            <div className="mt-4 flex flex-wrap gap-2">
                {state.candidate&&!state.error&&<button type="button" className="inquiry-control px-3 py-2" onClick={()=>onChoose({token:state.confirmationToken})}>אישור שיוך ופרסום</button>}
                {!state.loading&&<button type="button" className="inquiry-control px-3 py-2" onClick={()=>onChoose({unassigned:true})}>פרסום ללא שיוך</button>}
                {state.error&&<button type="button" className="inquiry-control px-3 py-2" onClick={onRetry}>נסה שוב</button>}
                <button type="button" className="inquiry-control px-3 py-2" onClick={()=>onChoose({cancel:true})}>חזרה לטיוטה</button>
            </div>
        </section>
    </div>;
}
