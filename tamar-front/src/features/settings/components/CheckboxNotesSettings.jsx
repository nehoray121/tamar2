import React, { useId, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import CheckboxGroup from '../../inquiries/components/CheckboxGroup.jsx';
import SettingHelp from './SettingHelp.jsx';

const defaults = { enabled: false, title: 'הערה', placeholder: 'בחרו הערה…', values: [], onlyChecked: true, required: true, clearOnUncheck: true };

export default function CheckboxNotesSettings({ field, onChange }) {
    const [open, setOpen] = useState(true);
    const [entry, setEntry] = useState('');
    const [problem, setProblem] = useState('');
    const [example, setExample] = useState([]);
    const [keyboardMove, setKeyboardMove] = useState(null);
    const [announcement, setAnnouncement] = useState('');
    const dragged = useRef(null);
    const id = useId();
    const config = field.checkboxNotes || defaults;
    const change = patch => onChange({ ...field, checkboxNotes: { ...config,
        options: config.options || (field.options || []).map(label => ({ id: globalThis.crypto.randomUUID(), label })), ...patch } });
    const add = () => {
        const text = entry.trim();
        if (!text || config.values.includes(text)) { setProblem(text ? 'ערך ההערה כבר קיים.' : 'יש להזין ערך הערה.'); return; }
        change({ values: [...config.values, text] });
        setEntry(''); setProblem('');
    };
    const move = (value, position) => {
        const values = config.values.filter(item => item !== value);
        values.splice(position, 0, value);
        change({ values });
        setAnnouncement(`${value}, מיקום ${position + 1} מתוך ${values.length}`);
    };
    const reorderByKeyboard = (event, value, index) => {
        if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            if (keyboardMove?.value === value) { move(value, keyboardMove.position); setKeyboardMove(null); }
            else { setKeyboardMove({ value, position: index }); setAnnouncement(`${value} נבחר להזזה. השתמשו בחצים.`); }
            return;
        }
        if (keyboardMove?.value !== value) return;
        if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation(); setKeyboardMove(null); setAnnouncement('ההזזה בוטלה.');
        } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            const position = event.key === 'Home' ? 0 : event.key === 'End' ? config.values.length - 1
                : Math.min(config.values.length - 1, Math.max(0, keyboardMove.position + (['ArrowLeft', 'ArrowDown'].includes(event.key) ? 1 : -1)));
            setKeyboardMove({ value, position });
            setAnnouncement(`מיקום ${position + 1} מתוך ${config.values.length}`);
        }
    };
    return <section className="tfe-section tamar-checkbox-notes-settings" data-editor-section="checkbox-notes">
        <div className="tamar-setting-heading">
            <h3 className="min-w-0 flex-1"><button type="button" className="tfe-section-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(current => !current)}>
                <span className="tfe-section-title">הערה לכל אפשרות <span className="tfe-help">{config.values.length} ערכים</span></span>
                <Icon name="chevronDown" className={`h-4 w-4${open ? ' tfe-chevron-open' : ''}`} />
            </button></h3>
            <SettingHelp label="הערה לכל אפשרות">הוסיפו בורר הערה נפרד ליד כל תיבת סימון.</SettingHelp>
        </div>
        {open && <div id={id} className="tamar-checkbox-notes-settings-grid">
            <div className="tamar-checkbox-notes-options">
                <label className="tamar-checkbox-notes-toggle">
                    <span className="tamar-checkbox-notes-toggle-copy"><strong id={`${id}-enabled`}>הצגת הערה לצד כל אפשרות</strong>
                        <small>בטופס יופיע תפריט בחירה (SELECT) משמאל לכל אפשרות, עם הערכים שתגדירו כאן.</small></span>
                    <input type="checkbox" role="switch" aria-labelledby={`${id}-enabled`} className="sr-only" checked={config.enabled} onChange={event => change({ enabled: event.target.checked })} />
                    <span className="tamar-ui-switch" aria-hidden="true" data-checked={config.enabled}><span className="tamar-ui-switch__knob" /></span>
                </label>
                <fieldset className="min-w-0" disabled={!config.enabled}>
                    <div className="tfe-basics">
                        <label><span className="tfe-label">כותרת ההערה</span><input className="tfe-input" maxLength={100} value={config.title} onChange={event => change({ title: event.target.value })} /></label>
                        <label><span className="tfe-label">טקסט ברירת מחדל ב־SELECT</span><input className="tfe-input" maxLength={100} value={config.placeholder} onChange={event => change({ placeholder: event.target.value })} /></label>
                    </div>
                    <h4>ערכי ההערה</h4>
                    <p className="tfe-help">הערכים שיופיעו ב־SELECT ליד כל אפשרות. גררו לסידור.</p>
                    <span id={`${id}-reorder`} className="sr-only">לחצו רווח, הזיזו עם החצים ולחצו רווח לאישור. Escape מבטל.</span>
                    {config.values.length ? <ul className="tfe-tiles tamar-checkbox-note-values">{config.values.map((value, index) => <li key={value} className="tfe-option" draggable={config.enabled}
                        data-note-target={keyboardMove?.position === index || undefined}
                        onDragStart={event => { setKeyboardMove(null); dragged.current = value; event.dataTransfer.setData('text/plain', value); event.dataTransfer.effectAllowed = 'move'; }}
                        onDragOver={event => { if (dragged.current) event.preventDefault(); }} onDragEnd={() => { dragged.current = null; }}
                        onDrop={event => { event.preventDefault(); if (dragged.current) move(dragged.current, index); dragged.current = null; }}>
                        <span role="button" tabIndex={config.enabled ? 0 : -1} aria-disabled={!config.enabled || undefined}
                            aria-label={`סידור הערך ${value}`} aria-describedby={`${id}-reorder`} aria-pressed={keyboardMove?.value === value}
                            onBlur={() => setKeyboardMove(null)} onKeyDown={event => { if (config.enabled) reorderByKeyboard(event, value, index); }}>{value}</span>
                        <button type="button" aria-label={`מחיקת ערך ההערה ${value}`} onClick={() => change({ values: config.values.filter(item => item !== value) })}><Icon name="close" className="h-3.5 w-3.5" /></button>
                    </li>)}</ul> : <p className="tfe-help">טרם הוגדרו ערכי הערה.</p>}
                    <div className="tfe-add-option tamar-checkbox-note-add"><input className="tfe-input" aria-label="ערך הערה חדש" placeholder="ערך הערה חדש" maxLength={200} value={entry}
                        onChange={event => { setEntry(event.target.value); setProblem(''); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
                        <button type="button" className="tfe-button" onClick={add}>הוספה</button></div>
                    {problem && <p className="tfe-error" role="alert">{problem}</p>}
                    <span role="status" className="sr-only">{announcement}</span>
                </fieldset>
            </div>
            <aside className="tamar-checkbox-notes-demo" aria-label="תצוגה מקדימה של ההערות">
                <h4><Icon name="eye" className="h-4 w-4" />תצוגה מקדימה בטופס</h4>
                <CheckboxGroup field={field} value={example} onChange={setExample} showErrors settingsPreview />
                <p className="tfe-help">אפשר לסמן ולבחור כאן כדי לבדוק את ההתנהגות</p>
            </aside>
        </div>}
    </section>;
}
