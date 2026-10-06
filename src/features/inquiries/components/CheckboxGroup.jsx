import React, { useId } from 'react';
import { orderCheckboxValues } from '../domain/typedFieldValues.js';

export default function CheckboxGroup({field,value,onChange,readOnly=false,preview=false}) {
    const groupId = useId();
    const selected = Array.isArray(value) ? value : [];
    const current = field.options || [];
    const options = [...current,...selected.filter(option=>!current.includes(option))];
    return <fieldset aria-label={field.name} aria-required={Boolean(field.required)} className="inquiry-input-surface min-w-0 rounded-lg p-3">
        <legend className="px-1 text-xs font-black inquiry-primary-text">{field.name}{field.required?' *':''}</legend>
        {options.length ? <div className="flex flex-col gap-2">{options.map((option,index)=><label key={option} htmlFor={`${groupId}-${index}`} className="flex min-h-8 cursor-pointer items-start gap-2 text-xs inquiry-secondary-text [overflow-wrap:anywhere]">
            <input id={`${groupId}-${index}`} type="checkbox" checked={selected.includes(option)} disabled={readOnly} tabIndex={preview?-1:undefined} onChange={event=>onChange?.(orderCheckboxValues(current,event.target.checked?[...selected,option]:selected.filter(v=>v!==option)))} className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600" />
            <span dir="auto">{option}{!current.includes(option)&&<span className="block text-[10px] inquiry-muted-text">ערך היסטורי — אינו אפשרות חדשה</span>}</span>
        </label>)}</div>:<p className="text-xs inquiry-muted-text">לא הוגדרו אפשרויות</p>}
        {field.required&&<p className="mt-2 text-[10px] inquiry-muted-text">יש לבחור לפחות אפשרות אחת</p>}
    </fieldset>;
}
