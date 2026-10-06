import React, { useEffect, useState } from 'react';
import { organizationHierarchyApi } from '../../features/rooms/services/organizationHierarchyApi.js';

export default function RoomFieldCopyPicker({subEnvironmentId, value, onChange, disabled}) {
    const [enabled,setEnabled]=useState(false),[sources,setSources]=useState([]),[status,setStatus]=useState('idle'),[error,setError]=useState(''),[revision,setRevision]=useState(0);
    useEffect(()=>{
        if(!enabled || !subEnvironmentId)return;
        const controller=new AbortController();setStatus('loading');setError('');onChange([]);
        organizationHierarchyApi.listFieldCopySources({subEnvironmentId,signal:controller.signal}).then(result=>{setSources(result.data||[]);setStatus('ready');}).catch(e=>{if(e.name!=='AbortError'){setError(e.message||'טעינת המקורות נכשלה');setStatus('error');}});
        return()=>controller.abort();
    },[enabled,subEnvironmentId,revision]);
    const selected=(source,field)=>value.find(item=>item.roomId===source.roomId&&item.fieldId===field.id);
    const change=(source,field,patch)=>onChange(value.map(item=>item.roomId===source.roomId&&item.fieldId===field.id?{...item,...patch}:item));
    return <section className="space-y-3 rounded-xl border border-[var(--color-border)] p-3" aria-label="העתקת הגדרות שדות">
        <label className="flex items-center gap-2 font-bold"><input type="checkbox" disabled={disabled} checked={enabled} onChange={e=>{setEnabled(e.target.checked);onChange([]);}}/>העתקת שדות נבחרים מחדרים בניהולי (רשות)</label>
        {enabled&&<>
            <p className="text-xs">מועתקות הגדרות השדות הנבחרים בלבד. שדות המערכת הקבועים זמינים בטופס ואינם מועתקים. שמות היעד מוצגים לאישור ואפשר לערוך אותם.</p>
            <button type="button" className="inquiry-control rounded-lg px-3 py-2" disabled={disabled||status==='loading'} onClick={()=>setRevision(n=>n+1)}>רענון מקורות ובחירה מחדש</button>
            {status==='loading'&&<p role="status">טוען חדרים מורשים…</p>}
            {error&&<p role="alert">{error}</p>}
            {status==='ready'&&!sources.length&&<p>אין חדרי מקור עם הרשאת ניהול.</p>}
            {status==='ready'&&sources.map(source=><fieldset key={source.roomId} className="space-y-2 border-t border-[var(--color-border)] pt-2"><legend className="font-black">{source.name}</legend>
                {source.fields.map(field=>{const item=selected(source,field);const parent=source.fields.find(f=>f.id===field.parentId);return <div key={field.id} className="rounded-lg bg-[var(--color-surface-muted)] p-2">
                    <label className="flex items-start gap-2"><input type="checkbox" disabled={disabled||!field.copyable} checked={!!item} onChange={e=>onChange(e.target.checked?[...value,{roomId:source.roomId,fieldId:field.id,version:source.version,destinationName:`${field.name} (עותק)`,unlinkParent:false}]:value.filter(v=>v!==item))}/><span>{field.name} · {field.typeLabel||field.type} · {field.required?'חובה':'רשות'}{field.protected?' · שדה מערכת מוגן':!field.copyable?' · אינו ניתן להעתקה':''}</span></label>
                    {field.parentId&&<p className="text-xs">שדה מסנן: {parent?.name||field.parentId}. המיפוי מסנן אפשרויות ואינו בוחר ערך.</p>}
                    {item&&<div className="mt-2 space-y-2"><label className="block text-xs">שם ביעד<input className="inquiry-input-surface block h-10 w-full rounded-lg px-2" disabled={disabled} aria-label={`שם ביעד: ${field.name}`} value={item.destinationName} onChange={e=>change(source,field,{destinationName:e.target.value})}/></label>
                        {field.parentId&&<label className="flex gap-2 text-xs"><input type="checkbox" disabled={disabled} checked={item.unlinkParent} onChange={e=>change(source,field,{unlinkParent:e.target.checked})}/>ניתוק מפורש מהשדה המסנן (אחרת יש לבחור גם אותו)</label>}
                        {field.parentId&&!item.unlinkParent&&!selected(source,parent||{id:field.parentId})&&<p role="alert" className="text-sm text-red-600 dark:text-red-300">יש לבחור במפורש גם את {parent?.name||'השדה המסנן'} או לנתק את התלות.</p>}
                    </div>}
                </div>})}
            </fieldset>)}
            <div aria-label="תצוגה מקדימה של שדות היעד"><strong>שדות נוספים ביעד: {value.length}</strong><ul>{value.map(item=><li key={`${item.roomId}:${item.fieldId}`}>{item.destinationName}{item.unlinkParent?' · ללא תלות':''}</li>)}</ul></div>
        </>}
    </section>;
}
