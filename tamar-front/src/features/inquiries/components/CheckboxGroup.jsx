import React, { useId, useState } from 'react';
import { orderCheckboxValues } from '../domain/typedFieldValues.js';
import { checkboxRows, hasCheckboxNotesValue, packCheckboxChoices } from '../domain/checkboxNotes.js';
import RoomFieldSelect from './RoomFieldSelect.jsx';

function CheckboxNotesGroup({ field, value, onChange, readOnly, preview, showErrors, settingsPreview }) {
    const [touched, setTouched] = useState({});
    const groupId = useId();
    const config = field.checkboxNotes;
    const enabled = config?.enabled === true;
    const rows = checkboxRows(field, value);
    const title = config?.title || 'הערה';
    const placeholder = config?.placeholder || 'בחרו הערה…';
    const update = (index, patch) => onChange?.(packCheckboxChoices(rows.map((row, i) => index === i ? { ...row, ...patch } : row)));

    return <fieldset aria-label={field.name} className="inquiry-input-surface tamar-checkbox-notes min-w-0 rounded-lg p-3">
        <legend className="px-1 text-xs font-black inquiry-primary-text">{field.name}{field.required ? ' *' : ''}</legend>
        {enabled && !readOnly && <div className="tamar-checkbox-notes-row tamar-checkbox-notes-heading">
            <span>{settingsPreview ? '' : field.placeholder}</span><span>{title}</span>
        </div>}
        {rows.length ? rows.map((row, index) => {
            if (readOnly && !row.checked && !row.note && row.historical) return null;
            const key = row.id || row.label;
            const disabled = row.historical || config?.onlyChecked !== false && !row.checked || !config?.values.length;
            const missing = enabled && !row.historical && config.required && row.checked && !row.note;
            const error = !readOnly && missing && (showErrors || touched[key]);
            const errorId = `${groupId}-${index}-error`;
            const toggle = checked => {
                setTouched(current => ({ ...current, [key]: false }));
                update(index, { checked, ...(!checked && enabled && config.clearOnUncheck ? { note: '' } : {}) });
            };
            return <div key={key} className={`tamar-checkbox-notes-row${enabled || readOnly ? '' : ' tamar-checkbox-notes-row--plain'}`}>
                <label className="tamar-checkbox-notes-label">
                    <input type="checkbox" checked={row.checked} disabled={readOnly || row.historical && !row.checked} tabIndex={preview ? -1 : undefined}
                        onChange={event => toggle(event.target.checked)} className="h-4 w-4 shrink-0 accent-blue-600" />
                    <span dir="auto">{row.label}{row.historical && <small className="block inquiry-muted-text">אפשרות היסטורית</small>}</span>
                </label>
                {readOnly || row.historical ? <span className="tamar-checkbox-note-read" dir="auto">{row.note ? <span className="tamar-checkbox-note-badge">{row.note}</span> : '—'}</span>
                    : enabled && <div className="min-w-0" onBlur={event => {
                        if (!event.currentTarget.contains(event.relatedTarget)) setTouched(current => ({ ...current, [key]: true }));
                    }}>
                        <RoomFieldSelect customOnTouch value={row.note} displayValue={row.note || placeholder} onChange={event => update(index, { note: event.target.value })}
                            disabled={disabled} aria-label={`${title} עבור ${row.label}`} tabIndex={preview ? -1 : undefined}
                            aria-invalid={error || undefined} aria-describedby={error ? errorId : undefined} className="tamar-checkbox-note-select">
                            <option value="">{placeholder}</option>
                            {row.note && !config.values.includes(row.note) && <option value={row.note} disabled>{row.note}</option>}
                            {config.values.map(note => <option value={note} key={note}>{note}</option>)}
                        </RoomFieldSelect>
                        {error && <small id={errorId} className="tamar-checkbox-note-error">יש לבחור הערה</small>}
                    </div>}
            </div>;
        }) : <p className="text-xs inquiry-muted-text">לא הוגדרו אפשרויות</p>}
        {enabled && !readOnly && !config.values.length && <p className="text-xs inquiry-muted-text">טרם הוגדרו ערכי הערה</p>}
        {field.required && !readOnly && <p className="mt-2 text-[10px] inquiry-muted-text">יש לבחור לפחות אפשרות אחת</p>}
    </fieldset>;
}

export default function CheckboxGroup({field,value,onChange,readOnly=false,preview=false,showErrors=false,settingsPreview=false}) {
    const groupId = useId();
    if (field.type === 'checkboxes' && (field.checkboxNotes?.enabled || hasCheckboxNotesValue(value))) {
        return <CheckboxNotesGroup {...{ field, value, onChange, readOnly, preview, showErrors, settingsPreview }} />;
    }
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
