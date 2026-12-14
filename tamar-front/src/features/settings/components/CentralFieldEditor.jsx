import React, { useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import { canDepend, editOption } from '../services/fieldEditorDraft.js';
import { fieldTemplates } from '../constants/settingsDefaults.js';
import FieldDependencyEditor from './FieldDependencyEditor.jsx';
import FieldOptionTiles from './FieldOptionTiles.jsx';
import SettingHelp from './SettingHelp.jsx';
import CheckboxNotesSettings from './CheckboxNotesSettings.jsx';
import '../styles/centralFieldEditor.css';

const missingParent = 'יש לבחור שדה משפיע או לבחור באפשרויות קבועות.';

function Section({ id, title, open, onToggle, children, extra, icon }) {
    return <section className="tfe-section" data-editor-section={id}>
        <h3><button type="button" className="tfe-section-toggle" aria-expanded={open} aria-controls={`tfe-${id}`} onClick={onToggle}>
            <span className="tfe-section-title">{icon && <Icon name={icon} className="h-4 w-4" />}{title}{extra && <span className="tfe-help">{extra}</span>}</span>
            <Icon name="chevronDown" className={`h-4 w-4 ${open ? 'tfe-chevron-open' : ''}`} />
        </button></h3>
        <div id={`tfe-${id}`} hidden={!open} className="tfe-section-content">{children}</div>
    </section>;
}

export default function CentralFieldEditor({ editor, onDelete, renderTypeSettings, canEditManagedFields = false }) {
    const { field, fields } = editor;
    const [optionsOpen, setOptionsOpen] = useState(Boolean(editor.ui?.options));
    const dependent = editor.ui?.dependent ?? Boolean(field?.parentId);
    const cachedDependency = editor.ui?.cachedDependency;
    if (!field) return <div className="tamar-settings-editor-empty-v1" role="status"><div className="inquiry-panel flex flex-col items-center justify-center rounded-2xl p-5 text-center"><Icon name="settings" className="mb-3 h-7 w-7 text-[var(--color-primary)]" /><h3 className="text-[17px] font-black">בחר תבנית</h3><p className="mt-2 text-[13px] text-[var(--color-text-muted)]">בחר תבנית מהצד ליצירת שדה חדש, או שדה קיים מהרשימה לעריכה.</p></div></div>;
    const choice = ['select', 'multiselect', 'checkboxes'].includes(field.type);
    const managed = field.ownerIntegration === 'ITZI';
    const readOnlyManaged = managed && !canEditManagedFields;
    const changeMode = (enabled) => {
        if (enabled) {
            if (cachedDependency) editor.change({ ...field, ...cachedDependency });
            editor.setValidationError(cachedDependency?.parentId ? '' : missingParent);
            editor.setUi({ dependent: true });
        } else {
            editor.setValidationError('');
            editor.change({ ...field, parentId: undefined, dependencyMap: {} });
            editor.setUi({ dependent: false, cachedDependency: { parentId: field.parentId, dependencyMap: field.dependencyMap } });
        }
    };
    const typeLabel = field.typeLabel || fieldTemplates.find((template) => template.type === field.type)?.typeLabel || field.type;
    const changeOption = (operation) => {
        editor.option(operation);
        if (!dependent && cachedDependency) {
            const [updated] = editOption([{ ...field, ...cachedDependency }], field.id, operation);
            editor.setUi({ cachedDependency: { parentId: updated.parentId, dependencyMap: updated.dependencyMap } });
        }
    };
    const save = () => {
        if (dependent && !field.parentId) { editor.setValidationError(missingParent); return; }
        void editor.save();
    };
    return <article className="tamar-central-field-editor inquiry-panel" aria-labelledby="tfe-title" aria-busy={editor.saving} dir="rtl"
        data-editor-mode={editor.mode} data-field-type={field.type} data-field-id={field.id}>
        <header className="tfe-header"><div><div className="tamar-setting-heading">
            <h2 id="tfe-title">{editor.mode === 'create' ? 'יצירת שדה חדש' : `עריכת שדה: ${field.name}`}</h2>
            <SettingHelp label="עורך השדה">כאן עורכים את השם, הטקסט המנחה והאפשרויות של השדה.</SettingHelp>
        </div><p className="tfe-help">{typeLabel}</p></div>
            <label className="tfe-required"><input type="checkbox" checked={Boolean(field.required)} disabled={editor.saving || managed || field.locked && field.required}
                onChange={(event) => editor.change({ ...field, required: event.target.checked })} /><span>שדה חובה</span></label></header>
        <div className="tfe-body">{managed && <p role="note" className="px-3 py-2 text-xs text-[var(--color-text-secondary)]">שדה IT‑Zi מוגן ממחיקה. {readOnlyManaged ? 'עריכת ההגדרה זמינה למנהל־על מורשה.' : 'ניתן לערוך שם ותצוגה תוך שמירת המיפוי.'}</p>}<fieldset className="tfe-editable" disabled={editor.saving || readOnlyManaged}>
            <div className="tfe-basics"><label><span className="tfe-label">שם השדה</span><input className="tfe-input" value={field.name || ''} onChange={(event) => editor.change({ ...field, name: event.target.value })} /></label>
                <label><span className="tfe-label">טקסט מנחה</span><input className="tfe-input" value={field.placeholder || ''} onChange={(event) => editor.change({ ...field, placeholder: event.target.value })} /></label></div>
            {choice && <Section id="options" title="אפשרויות בחירה" extra={String(field.options?.length || 0)} open={optionsOpen} onToggle={() => setOptionsOpen(open => !open)}>
                <FieldOptionTiles field={field} onOperation={changeOption} onPendingChange={editor.setInputPending} draftState={editor.ui?.options} onDraftStateChange={options => editor.setUi({ options })} />
            </Section>}
            {field.type === 'checkboxes' && <CheckboxNotesSettings field={field} onChange={editor.change} />}
            {canDepend(field) && <FieldDependencyEditor field={field} fields={fields} dependent={dependent} onModeChange={changeMode}
                onChange={next => {
                    editor.setValidationError(next.parentId ? '' : missingParent);
                    editor.change(next);
                }} />}
            {field.type === 'link' && <section className="tfe-type-settings"><div className="tamar-setting-heading"><h3>הגדרות קישור</h3>
                <SettingHelp label="הגדרות קישור">בחרו לאן יוביל הקישור ואיך הוא יוצג בפנייה.</SettingHelp>
            </div>{renderTypeSettings(field, editor.change)}</section>}
        </fieldset></div>
        <footer className="tfe-footer"><button type="button" className="tfe-button tfe-delete" disabled={editor.saving || field.locked} onClick={() => onDelete(field)} title={field.locked ? 'שדה מוגן ואינו ניתן למחיקה' : undefined}><Icon name="trash" className="h-4 w-4" />{editor.mode === 'create' ? 'ביטול יצירת שדה' : 'מחיקת שדה'}</button>
            <span className="tfe-feedback" role="status">{editor.saving ? 'שומר…' : editor.dirty ? 'שינויים שלא נשמרו' : editor.saved ? 'השינויים נשמרו' : ''}</span>
            <button type="button" className="tfe-button tfe-primary" disabled={!editor.canSave || editor.saving || readOnlyManaged} onClick={save}>שמירה</button>
            {editor.error && <p className="tfe-error" role="alert">{editor.error}</p>}
        </footer>
    </article>;
}
