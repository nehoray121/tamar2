import React, { useEffect, useId, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import SettingHelp from './SettingHelp.jsx';
import { DynamicField } from '../../inquiries/components/RoomFieldsCard.jsx';
import { availableFieldOptions, prunePreviewValues } from '../../inquiries/domain/fieldDependencies.js';
import { eligibleParents } from '../services/fieldEditorDraft.js';
import '../styles/fieldDependencyEditor.css';

const modes = [
    { dependent: false, title: 'אפשרויות קבועות', description: 'אותה רשימת אפשרויות תהיה זמינה בכל פנייה.' },
    { dependent: true, title: 'אפשרויות לפי שדה אחר', description: 'הרשימה תשתנה בהתאם לבחירה בשדה אחר בטופס.' }
];

function RuleCard({ parent, field, value, onChange }) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const options = field.options || [];
    const defined = Object.hasOwn(field.dependencyMap || {}, value);
    const selected = defined ? field.dependencyMap[value] : [];
    const searchable = options.length > 6;
    const matches = open && searchable ? options.filter(option => option.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) : options;
    const status = selected.length ? `${selected.length} מתוך ${options.length} נבחרו` : defined ? 'ללא אפשרויות' : 'טרם הוגדר';
    const toggle = (option) => {
        const next = selected.includes(option) ? selected.filter(item => item !== option)
            : options.filter(item => item === option || selected.includes(item));
        onChange({ ...field, dependencyMap: { ...field.dependencyMap, [value]: next } });
    };
    return <div className="tfd-rule" data-empty={!selected.length}>
        <button type="button" className="tfd-rule-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            <span className="tfd-rule-main"><strong>כאשר ב״{parent.name}״ בוחרים ״{value}״</strong>
                {selected.length > 0 && <span className="tfd-chips">{selected.map(option => <span key={option}>{option}</span>)}</span>}
            </span>
            <span className="tfd-rule-status">{status}<Icon name="chevronDown" className="tfd-chevron" /></span>
        </button>
        <div id={id} hidden={!open}>{open && <div className="tfd-rule-body">
            <h4 id={id + '-options'}>אילו אפשרויות יהיו זמינות ב״{field.name}״?</h4>
            {searchable && <input type="search" className="tfe-input" aria-label="חיפוש אפשרות" placeholder="חיפוש אפשרות"
                value={query} onChange={event => setQuery(event.target.value)} />}
            <div className="tfd-checkboxes" role="group" aria-labelledby={id + '-options'}>
                {matches.map(option => <label key={option}><input type="checkbox" checked={selected.includes(option)} onChange={() => toggle(option)} />{option}</label>)}
            </div>
            {!matches.length && <p>{options.length ? 'לא נמצאו אפשרויות מתאימות לחיפוש.' : 'רשימת האפשרויות של השדה ריקה.'}</p>}
            <p>{!defined ? 'עדיין לא נבחרה אף אפשרות. אם הכלל יישמר ריק, לא יהיו אפשרויות לבחירה בשדה הזה.'
                : selected.length ? `כאשר ב״${parent.name}״ ייבחר ״${value}״, יוצגו בשדה ״${field.name}״: ${selected.join(', ')}.`
                : `כאשר ב״${parent.name}״ ייבחר ״${value}״, לא יהיו אפשרויות לבחירה בשדה ״${field.name}״.`}</p>
        </div>}</div>
    </div>;
}

function DependencyPreview({ field, fields, parent }) {
    const [answers, setAnswers] = useState({});
    const values = prunePreviewValues(fields, answers);
    useEffect(() => setAnswers(current => prunePreviewValues(fields, current)), [fields]);
    const byId = new Map(fields.map(item => [item.id, item]));
    const chain = [field];
    const visited = new Set([field.id]);
    for (let item = parent; item && !visited.has(item.id); item = byId.get(item.parentId)) {
        chain.unshift(item);
        visited.add(item.id);
    }
    const change = (id, value) => setAnswers(prunePreviewValues(fields, { ...values, [id]: value }));
    const parentValue = values[parent.id];
    return <div className="tfd-preview">
        {chain.map(item => <DynamicField key={item.id} field={item} fieldsById={byId} values={values} value={values[item.id]} onChange={change} />)}
        <p aria-live="polite">{!parentValue?.length ? `עד שייבחר ערך ב״${parent.name}״, השדה ״${field.name}״ יהיה מושבת.`
            : !availableFieldOptions(field, values).length ? `אין אפשרויות לבחירה בשדה ״${field.name}״ עבור הבחירה הנוכחית.` : ''}</p>
    </div>;
}

export default function FieldDependencyEditor({ field, fields, dependent, onModeChange, onChange }) {
    const id = useId();
    const parents = eligibleParents(fields, field);
    const parent = fields.find(item => item.id === field.parentId);
    const values = parent?.options || [];
    const definedCount = values.filter(value => Object.hasOwn(field.dependencyMap || {}, value)).length;
    const changeParent = event => {
        const parentId = event.target.value || undefined;
        if (parentId !== field.parentId) onChange({ ...field, parentId, dependencyMap: {} });
    };
    return <div className="tfd-editor">
        <section className="tfd-panel">
            <div className="tamar-setting-heading"><h3 id={id + '-mode'}>איך נקבעות האפשרויות בשדה הזה?</h3>
                <SettingHelp label="בחירה קבועה או תלויה">בחרו אם האפשרויות תמיד זהות או משתנות לפי תשובה בשדה אחר.</SettingHelp>
            </div>
            <div className="tfd-modes" role="radiogroup" aria-labelledby={id + '-mode'}>
                {modes.map(mode => <label key={mode.title} className="tfd-mode">
                    <span className="tfd-mode-title"><input type="radio" name={id + '-mode'} aria-label={mode.title}
                        aria-describedby={id + mode.dependent} checked={mode.dependent === dependent} onChange={() => onModeChange(mode.dependent)} />
                        <strong>{mode.title}</strong>{mode.dependent === dependent && <small aria-hidden="true">✓ נבחר</small>}</span>
                    <span id={id + mode.dependent}>{mode.description}</span>
                </label>)}
            </div>
        </section>
        {dependent && <>
            <section className="tfd-panel">
                <div className="tamar-setting-heading"><h3 id={id + '-parent'}><span className="tfd-step">1</span>לפי איזה שדה ישתנו האפשרויות?</h3>
                    <SettingHelp label="בחירת השדה המשפיע">התשובה בשדה שתבחרו תקבע אילו אפשרויות יוצגו בשדה הנוכחי.</SettingHelp>
                </div>
                <select className="tfe-input" aria-labelledby={id + '-parent'} value={field.parentId || ''} onChange={changeParent}>
                    <option value="">בחרו שדה משפיע</option>
                    {parents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                {parent ? <p className="tfd-sentence">האפשרויות בשדה ״{field.name}״ ישתנו לפי הבחירה בשדה ״{parent.name}״.</p>
                    : !parents.length && <p>אין בחדר שדה בחירה זמין שיכול להשפיע על השדה הזה.</p>}
            </section>
            <section className="tfd-panel">
                <div className="tamar-setting-heading"><h3><span className="tfd-step">2</span>אילו אפשרויות יוצגו לכל בחירה?</h3>
                    <SettingHelp label="אפשרויות לכל בחירה">סמנו ערכים מהשדה הנוכחי עבור כל תשובה אפשרית בשדה המשפיע.</SettingHelp>
                </div>
                <p>כאן רק מסמנים אפשרויות שכבר קיימות ב״{field.name}״. כדי להוסיף או לשנות אפשרות, ערכו את רשימת האפשרויות של השדה למעלה.</p>
                {parent && <p className="tfd-progress"><strong>{definedCount}</strong> מתוך {values.length} כללים הוגדרו</p>}
                {!values.length && <p>{parent ? 'אין ערכים בשדה המשפיע.' : 'בחרו שדה משפיע כדי להגדיר כללים.'}</p>}
                <div key={parent?.id} className="tfd-rules">{values.map(value => <RuleCard key={value} parent={parent} field={field} value={value} onChange={onChange} />)}</div>
            </section>
            <section className="tfd-panel">
                <div className="tamar-setting-heading"><h3><span className="tfd-step">3</span>כך זה יעבוד בטופס פנייה<span className="tfd-badge">הדמיה</span></h3>
                    <SettingHelp label="הדמיית שדה תלוי">נסו בחירה וראו אילו אפשרויות יוצגו בטופס הפנייה.</SettingHelp>
                </div>
                <p>בחרו ערך בשדה הראשון כדי לבדוק אילו אפשרויות יופיעו בשדה השני. ההדמיה לא יוצרת פנייה ולא שומרת הגדרות.</p>
                {parent ? <DependencyPreview key={parent.id} field={field} fields={fields} parent={parent} />
                    : <p>ההדמיה תהיה זמינה לאחר בחירת שדה משפיע.</p>}
            </section>
        </>}
    </div>;
}
