import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import { DynamicField } from '../../inquiries/components/RoomFieldsCard.jsx';
import { prunePreviewValues } from '../../inquiries/domain/fieldDependencies.js';
import { canDepend, editOption, eligibleParents } from '../services/fieldEditorDraft.js';
import { fieldTemplates } from '../constants/settingsDefaults.js';
import FieldOptionTiles from './FieldOptionTiles.jsx';
import '../styles/centralFieldEditor.css';

const PARENT_VALUES_PER_PAGE = 5;

// A viewport limit, never a requested height. Short cards remain intrinsic;
// when even the header/footer leave too little room, the existing page scrolls.
function useEditorViewport(ref, fieldId) {
    useLayoutEffect(() => {
        const node = ref.current;
        const viewport = node?.closest('main');
        if (!node || !viewport) return;
        let frame;
        const fit = () => {
            const visible = window.visualViewport;
            const bounds = viewport.getBoundingClientRect();
            const top = Math.max(node.getBoundingClientRect().top, bounds.top, visible?.offsetTop || 0);
            const bottom = Math.min(bounds.bottom, (visible?.offsetTop || 0) + (visible?.height || window.innerHeight));
            const available = Math.max(0, Math.floor(bottom - top - 12));
            const chrome = node.querySelector('.tfe-header').getBoundingClientRect().height
                + node.querySelector('.tfe-footer').getBoundingClientRect().height + 2;
            node.style.setProperty('--tfe-available-height', available >= chrome + 120 ? `${available}px` : 'none');
        };
        const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
        const observer = new ResizeObserver(schedule);
        [viewport, node.querySelector('.tfe-header'), node.querySelector('.tfe-footer')].forEach(element => observer.observe(element));
        fit();
        window.addEventListener('resize', schedule);
        document.addEventListener('scroll', schedule, true);
        window.visualViewport?.addEventListener('resize', schedule);
        window.visualViewport?.addEventListener('scroll', schedule);
        return () => {
            cancelAnimationFrame(frame); observer.disconnect();
            window.removeEventListener('resize', schedule);
            document.removeEventListener('scroll', schedule, true);
            window.visualViewport?.removeEventListener('resize', schedule);
            window.visualViewport?.removeEventListener('scroll', schedule);
        };
    }, [ref, fieldId]);
}

function Section({ id, title, open, onToggle, children, extra, icon }) {
    return <section className="tfe-section" data-editor-section={id}>
        <h3><button type="button" className="tfe-section-toggle" aria-expanded={open} aria-controls={`tfe-${id}`} onClick={onToggle}>
            <span className="tfe-section-title">{icon && <Icon name={icon} className="h-4 w-4" />}{title}{extra && <span className="tfe-help">{extra}</span>}</span>
            <Icon name="chevronDown" className={`h-4 w-4 ${open ? 'tfe-chevron-open' : ''}`} />
        </button></h3>
        <div id={`tfe-${id}`} hidden={!open} className="tfe-section-content">{children}</div>
    </section>;
}

function ArrowNavigation({ index, count, onChange, previousLabel, nextLabel, children, label }) {
    return <div className="tfe-arrow-navigation" role="group" aria-label={label}>
        <button type="button" aria-label={previousLabel} title={previousLabel} disabled={index <= 0} onClick={() => onChange(index - 1)}><Icon name="chevronDown" className="tfe-arrow-previous" /></button>
        <span className="tfe-navigation-value" aria-live="polite">{children}</span>
        <button type="button" aria-label={nextLabel} title={nextLabel} disabled={index >= count - 1} onClick={() => onChange(index + 1)}><Icon name="chevronDown" className="tfe-arrow-next" /></button>
    </div>;
}

function ParentValues({ options, value, onChange }) {
    const index = Math.max(0, options.indexOf(value));
    const page = Math.floor(index / PARENT_VALUES_PER_PAGE);
    const start = page * PARENT_VALUES_PER_PAGE;
    const visible = options.slice(start, start + PARENT_VALUES_PER_PAGE);
    const paginated = options.length > PARENT_VALUES_PER_PAGE;
    const keyDown = (event, tabIndex) => {
        const next = { ArrowLeft: tabIndex + 1, ArrowRight: tabIndex - 1, Home: 0, End: visible.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const target = Math.max(0, Math.min(visible.length - 1, next));
        onChange(visible[target]);
        event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[target].focus();
    };
    return <div className="tfe-parent-values">
        <span className="tfe-parent-caption"><span className="tfe-label">כאשר הערך הוא</span>
            {paginated && <span className="tfe-help"><bdi dir="ltr">{start + 1}–{start + visible.length}</bdi> מתוך {options.length}</span>}</span>
        <div className="tfe-parent-navigation">
            {paginated && <button type="button" className="tfe-nav-arrow" aria-label="קבוצת ערכי האב הקודמת" title="קבוצת ערכי האב הקודמת" disabled={page === 0}
                onClick={() => onChange(options[start - PARENT_VALUES_PER_PAGE])}><Icon name="chevronDown" className="tfe-arrow-previous" /></button>}
            {visible.length ? <div className="tfe-parent-tabs" role="tablist" aria-label="ערכי שדה האב למיפוי">
                {visible.map((option, tabIndex) => <button type="button" role="tab" key={option} className="tfe-parent-tab"
                    aria-selected={option === value} tabIndex={option === value ? 0 : -1} aria-label={option} title={option}
                    onClick={() => onChange(option)} onKeyDown={event => keyDown(event, tabIndex)}><span>{option}</span></button>)}
            </div> : <span className="tfe-help">אין ערכים</span>}
            {paginated && <button type="button" className="tfe-nav-arrow" aria-label="קבוצת ערכי האב הבאה" title="קבוצת ערכי האב הבאה" disabled={start + PARENT_VALUES_PER_PAGE >= options.length}
                onClick={() => onChange(options[start + PARENT_VALUES_PER_PAGE])}><Icon name="chevronDown" className="tfe-arrow-next" /></button>}
        </div>
    </div>;
}

function DependencyConfiguration({ field, fields, onChange }) {
    const parent = fields.find((item) => item.id === field.parentId);
    const parentOptions = parent?.options || [];
    const [selectedParent, setSelectedParent] = useState(parentOptions[0] || '');
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(0);
    useEffect(() => {
        if (!parentOptions.includes(selectedParent)) setSelectedParent(parentOptions[0] || '');
    }, [parentOptions, selectedParent]);
    const options = field.options || [];
    const value = parentOptions.includes(selectedParent) ? selectedParent : parentOptions[0] || '';
    const selected = field.dependencyMap?.[value] || [];
    const results = options.filter((option) => option.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    const large = options.length > 12;
    const pages = Math.max(1, Math.ceil(results.length / 12));
    const currentPage = Math.min(page, pages - 1);
    const visible = large ? results.slice(currentPage * 12, currentPage * 12 + 12) : options;
    const toggle = (option) => onChange({ ...field, dependencyMap: { ...(field.dependencyMap || {}),
        [value]: selected.includes(option) ? selected.filter((item) => item !== option) : options.filter((item) => item === option || selected.includes(item)) } });
    return <div className="tfe-dependency">
        <label className="tfe-parent-field"><span className="tfe-label">שדה אב</span><select className="tfe-input" value={field.parentId || ''}
            onChange={(event) => {
                if (event.target.value === (field.parentId || '')) return;
                onChange({ ...field, parentId: event.target.value || undefined, dependencyMap: {} }); setSelectedParent(''); setPage(0);
            }}>
            <option value="">בחירת שדה אב</option>
            {eligibleParents(fields, field).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        {parent && <>
            <ParentValues options={parentOptions} value={value} onChange={(next) => { setSelectedParent(next); setPage(0); }} />
            <div className="tfe-mapping-heading"><h4>האפשרויות שיוצגו בשדה הנוכחי</h4><span className="tfe-help">{selected.length} נבחרו מתוך {options.length}</span></div>
            {large && <div className="tfe-mapping-search"><input className="tfe-input" type="search" aria-label="חיפוש אפשרויות למיפוי" placeholder="חיפוש אפשרויות" value={query}
                onChange={(event) => { setQuery(event.target.value); setPage(0); }} /><span className="tfe-help">{results.length} תוצאות · {results.filter((item) => selected.includes(item)).length} נבחרו בתוצאות</span></div>}
            <div className="tfe-mapping" role="group" aria-label="אפשרויות למיפוי">
                {visible.map((option) => <label key={option}><input type="checkbox" disabled={!value} checked={selected.includes(option)} onChange={() => toggle(option)} /><span>{option}</span></label>)}
            </div>
            {large && <div className="tfe-pagination"><ArrowNavigation index={currentPage} count={pages} onChange={setPage}
                previousLabel="הקודם" nextLabel="הבא" label="עמודי אפשרויות למיפוי">עמוד {currentPage + 1} מתוך {pages}</ArrowNavigation></div>}
            <p className="tfe-help tfe-mapping-summary">{value ? <>כאשר <strong>{parent.name} = {value}</strong>, בשדה ״{field.name}״ יוצגו {selected.length} אפשרויות.</> : 'אין ערכים בשדה האב.'}</p>
            {value && selected.length === 0 && <p className="tfe-help">אין אפשרויות זמינות לערך זה. מיפוי ריק נשמר כפי שהוגדר.</p>}
        </>}
    </div>;
}

function DependencyPreview({ field, fields }) {
    const [answers, setAnswers] = useState({});
    const values = prunePreviewValues(fields, answers);
    const byId = new Map(fields.map((item) => [item.id, item]));
    const ancestors = [];
    const visited = new Set([field.id]);
    for (let parent = byId.get(field.parentId); parent && !visited.has(parent.id); parent = byId.get(parent.parentId)) {
        ancestors.unshift(parent); visited.add(parent.id);
    }
    const change = (id, value) => setAnswers(prunePreviewValues(fields, { ...values, [id]: value }));
    useEffect(() => setAnswers((current) => prunePreviewValues(fields, current)), [fields]);
    const control = (item) => <div key={item.id} className="tfe-preview-control"><DynamicField field={item} value={values[item.id]} values={values} fieldsById={byId} onChange={change} /></div>;
    return <div className="tfe-preview">
        <p className="tfe-help">אפשר לנסות את הבחירות כאן. הן אינן נשמרות בטופס או בהגדרות.</p>
        {ancestors.length > 1 && <div className="tfe-preview-prerequisites">{ancestors.slice(0, -1).map(control)}</div>}
        <div className="tfe-preview-controls">
            {[ancestors.at(-1), field].filter(Boolean).map(control)}
        </div>
    </div>;
}

export default function CentralFieldEditor({ editor, onDelete, renderTypeSettings, canEditManagedFields = false }) {
    const { field, fields } = editor;
    const frame = useRef(null);
    useEditorViewport(frame, field?.id);
    const [section, setSection] = useState(field?.parentId ? 'dependency' : null);
    const [dependent, setDependent] = useState(Boolean(field?.parentId));
    const cachedDependency = useRef(null);
    useEffect(() => { if (!editor.dirty) setDependent(Boolean(field?.parentId)); }, [field?.parentId, editor.dirty]);
    if (!field) return <div className="tamar-settings-editor-empty-v1" role="status"><div className="inquiry-panel flex flex-col items-center justify-center rounded-2xl p-5 text-center"><Icon name="settings" className="mb-3 h-7 w-7 text-[var(--color-primary)]" /><h3 className="text-[17px] font-black">בחר תבנית</h3><p className="mt-2 text-[13px] text-[var(--color-text-muted)]">בחר תבנית מהצד ליצירת שדה חדש, או שדה קיים מהרשימה לעריכה.</p></div></div>;
    const choice = ['select', 'multiselect', 'checkboxes'].includes(field.type);
    const managed = field.ownerIntegration === 'ITZI';
    const readOnlyManaged = managed && !canEditManagedFields;
    const toggleSection = (id) => setSection((current) => current === id ? null : id);
    const changeMode = (enabled) => {
        if (enabled === dependent) return;
        setDependent(enabled);
        if (enabled) {
            if (cachedDependency.current) editor.change({ ...field, ...cachedDependency.current });
            editor.setValidationError(cachedDependency.current?.parentId ? '' : 'יש לבחור שדה אב או לעבור למצב ללא תלות.');
            setSection('dependency');
        } else {
            editor.setValidationError('');
            cachedDependency.current = { parentId: field.parentId, dependencyMap: field.dependencyMap };
            editor.change({ ...field, parentId: undefined, dependencyMap: {} });
            setSection((current) => current === 'options' ? current : null);
        }
    };
    const typeLabel = field.typeLabel || fieldTemplates.find((template) => template.type === field.type)?.typeLabel || field.type;
    const changeOption = (operation) => {
        editor.option(operation);
        if (!dependent && cachedDependency.current) {
            const [updated] = editOption([{ ...field, ...cachedDependency.current }], field.id, operation);
            cachedDependency.current = { parentId: updated.parentId, dependencyMap: updated.dependencyMap };
        }
    };
    const save = () => {
        if (dependent && !field.parentId) { editor.setValidationError('יש לבחור שדה אב או לעבור למצב ללא תלות.'); return; }
        void editor.save();
    };
    return <article ref={frame} className="tamar-central-field-editor inquiry-panel" aria-labelledby="tfe-title" aria-busy={editor.saving} dir="rtl"
        data-editor-mode={editor.mode} data-field-type={field.type} data-field-id={field.id}>
        <header className="tfe-header"><div><h2 id="tfe-title">{editor.mode === 'create' ? 'יצירת שדה חדש' : `עריכת שדה: ${field.name}`}</h2><p className="tfe-help">{typeLabel}</p></div>
            <label className="tfe-required"><input type="checkbox" checked={Boolean(field.required)} disabled={editor.saving || managed || field.locked && field.required}
                onChange={(event) => editor.change({ ...field, required: event.target.checked })} /><span>שדה חובה</span></label></header>
        <div className="tfe-body">{managed && <p role="note" className="px-3 py-2 text-xs text-[var(--color-text-secondary)]">שדה IT‑Zi מוגן ממחיקה. {readOnlyManaged ? 'עריכת ההגדרה זמינה למנהל־על מורשה.' : 'ניתן לערוך שם ותצוגה תוך שמירת המיפוי.'}</p>}<fieldset className="tfe-editable" disabled={editor.saving || readOnlyManaged}>
            <div className="tfe-basics"><label><span className="tfe-label">שם השדה</span><input className="tfe-input" value={field.name || ''} onChange={(event) => editor.change({ ...field, name: event.target.value })} /></label>
                <label><span className="tfe-label">טקסט מנחה</span><input className="tfe-input" value={field.placeholder || ''} onChange={(event) => editor.change({ ...field, placeholder: event.target.value })} /></label></div>
            {choice && <Section id="options" title="אפשרויות בחירה" extra={String(field.options?.length || 0)} open={section === 'options'} onToggle={() => toggleSection('options')}>
                <FieldOptionTiles field={field} onOperation={changeOption} onPendingChange={editor.setInputPending} />
            </Section>}
            {canDepend(field) && <div className="tfe-mode"><span className="tfe-label" id="tfe-mode-label">מצב השדה</span><div className="tfe-mode-toggle" role="radiogroup" aria-labelledby="tfe-mode-label">
                <label><input type="radio" name="tfe-mode" checked={!dependent} onChange={() => changeMode(false)} />ללא תלות</label>
                <label><input type="radio" name="tfe-mode" checked={dependent} onChange={() => changeMode(true)} />תלוי בשדה אחר</label>
            </div></div>}
            {canDepend(field) && dependent && <>
                <Section id="dependency" title="תלות בין שדות" open={section === 'dependency'} onToggle={() => toggleSection('dependency')}>
                    <DependencyConfiguration field={field} fields={fields} onChange={(next) => { editor.setValidationError(next.parentId ? '' : 'יש לבחור שדה אב או לעבור למצב ללא תלות.'); editor.change(next); }} />
                </Section>
                <Section id="preview" title="תצוגה מקדימה" icon="eye" open={section === 'preview'} onToggle={() => toggleSection('preview')}>
                    <DependencyPreview field={field} fields={fields} />
                </Section>
            </>}
            {field.type === 'link' && <section className="tfe-type-settings"><h3>הגדרות קישור</h3>{renderTypeSettings(field, editor.change)}</section>}
        </fieldset></div>
        <footer className="tfe-footer"><button type="button" className="tfe-button tfe-delete" disabled={editor.saving || field.locked} onClick={() => onDelete(field)} title={field.locked ? 'שדה מוגן ואינו ניתן למחיקה' : undefined}><Icon name="trash" className="h-4 w-4" />{editor.mode === 'create' ? 'ביטול יצירת שדה' : 'מחיקת שדה'}</button>
            <span className="tfe-feedback" role="status">{editor.saving ? 'שומר…' : editor.saved ? 'השינויים נשמרו' : editor.dirty ? 'שינויים שלא נשמרו' : ''}</span>
            <button type="button" className="tfe-button tfe-primary" disabled={!editor.canSave || editor.saving || readOnlyManaged} onClick={save}>שמירה</button>
            {editor.error && <p className="tfe-error" role="alert">{editor.error}</p>}
        </footer>
    </article>;
}
