import useAppDialog from '../../components/common/useAppDialog.js';
import DraftRecoveryNotice from '../../features/drafts/DraftRecoveryNotice.jsx';
import CentralFieldEditor from '../../features/settings/components/CentralFieldEditor.jsx';
import { UnsavedFieldDialog } from '../../features/settings/components/FieldEditorDialog.jsx';
import { useFieldEditorDraft } from '../../features/settings/hooks/useFieldEditorDraft.js';
import { duplicateFieldInSections } from '../../features/settings/constants/settingsDefaults.js';
import SlaSettingsCard from '../../features/sla/SlaSettingsCard.jsx';
import InquiryCreationLayoutEditor from '../../features/settings/components/InquiryCreationLayoutEditor.jsx';
import SubmissionGuidelinesSettings from '../../features/settings/components/SubmissionGuidelinesSettings.jsx';
import SettingHelp from '../../features/settings/components/SettingHelp.jsx';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../../components/common/Icon.jsx';
import PortalMenu from '../../components/common/PortalMenu.jsx';
import { PageErrorState, PageLoadingState } from '../../components/common/PageLoadingState.jsx';
import { useRoomSettings } from '../../features/settings/hooks/useRoomSettings.js';
import { useSettingsAutosaveGuard } from '../../features/settings/hooks/useSettingsAutosaveGuard.js';
import InquiryLayoutBuilder from '../../features/settings/components/InquiryLayoutBuilder.jsx';
import '../../features/settings/styles/settingsFieldEditor.v4ao.css';
import './generalSettings.css';
import { useSessionStore } from '../../store/session.store.js';
import {
    cloneSettingsField,
    createDefaultSections,
    defaultInquiryFields,
    fieldTemplates,
    isCanonicalIncidentDescriptionField,
    summarizeIncidentTemplate,
    widthOptions
} from '../../features/settings/constants/settingsDefaults.js';
import { closeSoundOptions, notificationSoundService } from '../../features/tickets/services/notificationSoundService.js';

const tabs = [
    { id: 'fields', label: 'הגדרות פנייה' },
    { id: 'display', label: 'הגדרות תצוגה' },
    { id: 'general', label: 'הגדרות כלליות' }
];
const displayTabs = [{ id: 'row', label: 'שורת פנייה' }, { id: 'details', label: 'פרטי פנייה' }];
const compactFieldTemplates = [
    { type: 'time', name: 'שעה', example: 'שעות ודקות בלבד, ללא תאריך', icon: 'clock' },
    { type: 'checkboxes', name: 'קבוצת תיבות סימון', example: 'כמה בחירות באמצעות תיבות סימון נפרדות', icon: 'list' },
    { type: 'longtext', name: 'טקסט חופשי', example: 'לדוגמה: תיאור פנייה, דרך פתרון...', icon: 'list' },
    { type: 'select', name: 'בחירת אפשרות', example: 'לדוגמה: רשימת רשויות, יחידות...', icon: 'chevronDown' },
    { type: 'text', name: 'טקסט קצר', example: 'לדוגמה: שם פרטי, שם משפחה...', icon: 'filePlus' },
    { type: 'date', name: 'תאריך', example: 'לדוגמה: תאריך יעד, תאריך ביקור...', icon: 'calendar' }
];
const selectorTypes = new Set(['select', 'multiselect', 'checkboxes']);
const cn = (...values) => values.filter(Boolean).join(' ');
const typeById = Object.fromEntries(fieldTemplates.map((item) => [item.type, item]));
const inputClass = 'inquiry-input-surface h-9 w-full rounded-xl px-3 text-right text-[13px] font-bold outline-none transition focus:border-[var(--color-primary)]';
const textareaClass = 'inquiry-input-surface min-h-[76px] w-full resize-y rounded-xl px-3 py-2 text-right text-[13px] font-semibold leading-6 outline-none transition focus:border-[var(--color-primary)]';

const getTypeLabel = (field) => field?.typeLabel || typeById[field?.type]?.typeLabel || typeById[field?.type]?.name || 'שדה';
const fieldVisible = (field) => field?.active !== false && field?.visible !== false;
const getScopeLabel = (scope) => ({ system: 'כללי', environment: 'סביבה', subEnvironment: 'תת-סביבה', room: 'חדר' }[scope] || 'חדר');
const getGroupLabel = (group) => group === 'system' ? 'שדות קבועים' : 'שדות חדר';
const isValidParent = (field) => ['select','multiselect'].includes(field?.type) && fieldVisible(field);
const createsCycle = (fields, childId, parentId) => {
    let cursor = parentId;
    const visited = new Set();
    while (cursor) {
        if (cursor === childId || visited.has(cursor)) return true;
        visited.add(cursor);
        cursor = fields.find((field) => field.id === cursor)?.parentId;
    }
    return false;
};
const createRuntimeId = (prefix) => `${prefix}-${globalThis.crypto.randomUUID()}`;
const makeFieldId = (type) => createRuntimeId(`field-${type}`);
const getSampleValue = (field) => {
    if (!field) return '-';
    if (field.type === 'link') return field.linkConfig?.label || field.name;
    if (field.type === 'time') return '09:30';
    if (field.type === 'checkboxes') return (field.options || []).slice(0,2).join(' · ') || 'לא נבחרו אפשרויות';
    if (field.type === 'date') return 'תאריך לדוגמה';
    if (field.type === 'multiselect') return (field.options || []).slice(0, 2).join(', ') || 'אפשרות לדוגמה';
    if (field.type === 'select') return (field.options || [])[0] || 'אפשרות לדוגמה';
    return field.placeholder || 'ערך לדוגמה';
};

const ToolbarButton = ({ children, icon, onClick, tone = 'default', disabled, title }) => {
    const tones = {
        default: 'inquiry-control inquiry-secondary-text hover:border-[var(--color-primary)]',
        primary: 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700',
        danger: 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-300',
        soft: 'border-[var(--color-border-strong)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
    };
    return <button type="button" onClick={onClick} disabled={disabled} title={title} aria-label={title || (typeof children === 'string' ? children : undefined)} className={cn('inline-flex h-9 items-center justify-center gap-2 rounded-xl border px-3 text-[12px] font-black transition focus:outline-none focus:ring-2 focus:ring-blue-400/30 disabled:cursor-not-allowed disabled:opacity-45', tones[tone])}>{icon && <Icon name={icon} className="h-4 w-4" />}{children}</button>;
};

const CompactCheckbox = ({ checked, onChange, label, disabled }) => (
    <label className={cn('inline-flex items-center gap-2 text-[11px] font-bold text-[var(--color-text-secondary)]', disabled && 'cursor-not-allowed opacity-60')}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="h-3.5 w-3.5 rounded border-[var(--color-border-strong)] accent-blue-600" />
        <span>{label}</span>
    </label>
);

const ToggleSwitch = ({ checked, onChange, label, description, disabled, help }) => {
    const id = useId();
    return <div className={cn('tamar-settings-toggle', disabled && 'tamar-settings-toggle--disabled')}>
        <span className="tamar-settings-toggle__control">
            <input id={id} type="checkbox" checked={checked} disabled={disabled} aria-labelledby={`${id}-label`}
                aria-describedby={description ? `${id}-description` : undefined} onChange={(event) => onChange(event.target.checked)} className="sr-only" />
            <label htmlFor={id} className="tamar-ui-switch" aria-hidden="true" data-checked={checked}>
                <span className="tamar-ui-switch__knob" />
            </label>
        </span>
        <span className="tamar-settings-toggle__text">
            <span className={help ? 'tamar-setting-heading' : undefined}>
                <label id={`${id}-label`} htmlFor={id} className="cursor-[inherit]">{label}</label>
                {help && <SettingHelp label={label}>{help}</SettingHelp>}
            </span>
            {description && <small id={`${id}-description`}><label htmlFor={id} className="block cursor-[inherit]">{description}</label></small>}
        </span>
    </div>;
};

const SectionShell = ({ title, meta, help, children, className = '', actions, learningAnchor }) => (
    <section className={cn('inquiry-panel flex min-h-0 flex-col overflow-hidden rounded-2xl', className)}>
        <div className="flex min-h-[38px] shrink-0 items-center justify-between gap-3 border-b border-[var(--color-border)] px-3 py-2">
            <div className="min-w-0">
                <div className="tamar-setting-heading">
                    <h2 data-learning-anchor={learningAnchor} className="truncate text-[15px] font-black text-[var(--color-text-primary)]">{title}</h2>
                    {help && <SettingHelp label={title}>{help}</SettingHelp>}
                </div>
                {meta && <p className="mt-0.5 text-[11px] font-bold text-[var(--color-text-muted)]">{meta}</p>}
            </div>{actions}
        </div>
        {children}
    </section>
);


const EditorSection = ({ title, description, children }) => <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-2.5"><div className="mb-1.5"><h3 className="text-[14px] font-black text-[var(--color-text-primary)]">{title}</h3>{description && <p className="mt-0.5 text-[11px] font-semibold leading-5 text-[var(--color-text-muted)]">{description}</p>}</div>{children}</section>;
const FieldLabel = ({ label, help, children }) => <label className="block min-w-0 text-right"><span className="block text-[12px] font-black text-[var(--color-text-secondary)]">{label}</span>{help && <span className="mt-1 block text-[11px] font-semibold leading-5 text-[var(--color-text-muted)]">{help}</span>}<span className="mt-1.5 block">{children}</span></label>;
const EmptyState = ({ icon = 'settings', title, text }) => <div className="flex min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-muted)] p-5 text-center"><span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--color-primary-soft)] text-[var(--color-primary)]"><Icon name={icon} className="h-6 w-6" /></span><h3 className="text-[17px] font-black text-[var(--color-text-primary)]">{title}</h3><p className="mt-2 max-w-md text-[13px] font-semibold leading-6 text-[var(--color-text-muted)]">{text}</p></div>;

const ScopeControls = ({ settings, setSettings, compact = false }) => {
    const mode = settings.scope?.mode || 'local';
    const setMode = (nextMode) => setSettings((current) => ({ ...current, scope: { ...(current.scope || {}), level: 'room', inheritedFrom: 'subEnvironment', mode: nextMode } }));
    return <div className={cn('rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)]', compact ? 'p-2' : 'p-3')}><div className="flex flex-wrap items-center justify-between gap-2"><div><div className="text-[12px] font-black text-[var(--color-text-primary)]">טווח והורשה</div><div className="mt-1 text-[11px] font-semibold text-[var(--color-text-muted)]">{mode === 'inherit' ? 'בירושה מהתת-סביבה' : 'הגדרה מקומית לחדר מנדי'}</div></div><div className="flex gap-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-1"><button type="button" onClick={() => setMode('inherit')} className={cn('rounded-lg px-3 py-1.5 text-[11px] font-black transition', mode === 'inherit' ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]')}>השתמשו בהגדרת האב</button><button type="button" onClick={() => setMode('local')} className={cn('rounded-lg px-3 py-1.5 text-[11px] font-black transition', mode === 'local' ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]')}>יצירת התאמה מקומית</button></div></div></div>;
};

const TemplateCard = ({ template, onCreate, selected }) => (
    <button type="button" onClick={() => onCreate(template)} aria-pressed={selected} data-template-type={template.type} className={cn("w-full rounded-2xl border p-3 text-right shadow-sm transition hover:border-[var(--color-primary)] hover:bg-[var(--color-surface-muted)]", selected ? "border-[var(--color-primary)] bg-[var(--color-primary-soft)]" : "border-[var(--color-border)] bg-[var(--color-surface-raised)]")}>
        <div className="flex items-center justify-between gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-primary-soft)] text-[var(--color-primary)]"><Icon name={template.icon} className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
                <div className="text-[13px] font-black text-[var(--color-text-primary)]">{template.name}</div>
                <div className="mt-1 truncate text-[11px] font-semibold text-[var(--color-text-muted)]">{template.example}</div>
            </div>
        </div>
    </button>
);

const TemplatePanel = ({ onCreate, selectedType }) => (
    <SectionShell title="בחרו תבנית" help="בחרו את סוג המידע שתרצו לאסוף כדי ליצור שדה חדש." className="tamar-settings-side-panel">
        <div dir="rtl" className="tamar-settings-side-list space-y-1.5 p-1.5">
            {compactFieldTemplates.map((template) => <TemplateCard key={template.type} template={template} onCreate={onCreate} selected={selectedType === template.type} />)}
        </div>
    </SectionShell>
);

const FieldActionsMenu = ({ field, onDuplicate, onToggleActive, onDelete }) => {
    const [open, setOpen] = useState(false);
    const anchorRef = useRef(null);
    const menuRef = useRef(null);
    const closeMenu = useCallback(() => {
        setOpen(false);
        anchorRef.current?.focus({ preventScroll: true });
    }, []);
    useEffect(() => {
        if (open) (menuRef.current?.querySelector('button:not(:disabled)') || menuRef.current)?.focus();
    }, [open]);
    const handleMenuKeyDown = (event) => {
        event.stopPropagation();
        if (event.key === 'Escape' || event.key === 'Tab') {
            if (event.key === 'Escape') event.preventDefault();
            closeMenu();
            return;
        }
        const items = [...menuRef.current.querySelectorAll('button:not(:disabled)')];
        const index = items.indexOf(document.activeElement);
        let next;
        if (event.key === 'ArrowDown') next = (index + 1) % items.length;
        else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = items.length - 1;
        if (next !== undefined) { event.preventDefault(); items[next]?.focus(); }
    };
    return <div className="relative">
        <button ref={anchorRef} type="button" aria-haspopup="menu" aria-expanded={open}
            onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}
            onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); }
            }}
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--color-text-muted)] transition hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-primary)]" aria-label={`פעולות עבור ${field.name}`}>
            <Icon name="settings" className="h-4 w-4" />
        </button>
        <PortalMenu anchorRef={anchorRef} open={open} onClose={closeMenu}>
            <div ref={menuRef} role="menu" tabIndex={-1} aria-label={`פעולות עבור ${field.name}`} dir="rtl"
                className="inquiry-menu-surface w-44 rounded-2xl p-1 text-right shadow-xl" onKeyDown={handleMenuKeyDown}
                onBlur={(event) => {
                    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)
                        && event.relatedTarget !== anchorRef.current) setOpen(false);
                }}>
                <button type="button" role="menuitem" disabled={field.ownerIntegration === 'ITZI'} onClick={() => { closeMenu(); onDuplicate(field); }} className="inquiry-menu-item flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-[12px] font-black"><Icon name="copy" className="h-3.5 w-3.5" />שכפול</button>
                <button type="button" role="menuitem" disabled={field.ownerIntegration === 'ITZI'} onClick={() => { closeMenu(); onToggleActive(field); }} className="inquiry-menu-item flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-[12px] font-black"><Icon name={fieldVisible(field) ? 'eye' : 'close'} className="h-3.5 w-3.5" />{fieldVisible(field) ? 'הסתרה' : 'הצגה'}</button>
                <button type="button" role="menuitem" disabled={field.locked} title={field.locked ? 'שדה מוגן ואינו ניתן למחיקה' : 'מחיקה'} onClick={() => { closeMenu(); onDelete(field); }} className="inquiry-menu-item flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-[12px] font-black text-red-600 disabled:cursor-not-allowed disabled:opacity-45"><Icon name="trash" className="h-3.5 w-3.5" />מחיקה</button>
            </div>
        </PortalMenu>
    </div>;
};

const ActiveFieldCard = ({ field, fields, index, selected, canReorder = true, onSelect, onDragStart, onDrop, onMove, onDuplicate, onToggleActive, onDelete }) => {
    const parentField = field.parentId ? fields.find((candidate) => candidate.id === field.parentId) : null;
    const typeLabel = field.type === 'text'
        ? 'טקסט קצר'
        : field.type === 'longtext'
            ? 'טקסט ארוך'
            : getTypeLabel(field);
    const selectField = () => onSelect(field);
    const handleKeyboardSelect = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selectField();
        }
    };

    return (
        <div
            role="button"
            tabIndex={0}
            draggable={canReorder}
            onDragStart={onDragStart}
            onDragOver={(event) => event.preventDefault()}
            onDrop={onDrop}
            onClick={selectField}
            onKeyDown={handleKeyboardSelect}
            className={cn(
                'group grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-2 rounded-2xl border px-2.5 py-2 text-right transition focus:outline-none focus:ring-2 focus:ring-blue-400/30',
                selected ? 'border-blue-600 bg-[var(--color-primary-soft)] shadow-sm' : 'border-transparent bg-[var(--color-surface-raised)] hover:border-[var(--color-border-strong)]'
            )}
        >
            <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-black', selected ? 'bg-blue-600 text-white' : 'bg-[var(--color-surface-muted)] text-[var(--color-text-secondary)]')}>{index + 1}</span>
            <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-2">
                    {/* <Icon name="grip" className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" /> */}
                    <span title={field.name} className="truncate text-[13px] font-black text-[var(--color-text-primary)]">{field.name}</span>
                    {!fieldVisible(field) && <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[9px] font-black text-slate-500 dark:bg-slate-700 dark:text-slate-300">מוסתר</span>}
                    {field.locked && <span className="shrink-0 rounded-md bg-blue-50 px-1.5 py-0.5 text-[9px] font-black text-blue-600 dark:bg-blue-500/10 dark:text-blue-200">מוגן</span>}
                </span>
                <span className="mt-1 flex min-w-0 items-center gap-1.5 truncate text-[11px] font-bold text-[var(--color-text-muted)]">
                    {field.required
                        ? <span className="shrink-0 text-[var(--color-danger-text)]">חובה</span>
                        : <span className="shrink-0">רשות</span>}
                    <span className="shrink-0 opacity-50">•</span>
                    <span className="truncate">{typeLabel}</span>
                    {parentField && (
                        <>
                            <span className="shrink-0 opacity-50">•</span>
                            <span className="truncate">({'תלוי ב: ' + parentField.name})</span>
                        </>
                    )}
                </span>
            </span>
            <span className="flex items-center gap-1">
                {canReorder && <span className="hidden gap-0.5 opacity-0 transition group-hover:flex group-hover:opacity-100">
                    <span role="button" tabIndex={0} onClick={(event) => { event.stopPropagation(); onMove(field.id, -1); }} className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]" aria-label="העבר למעלה"><Icon name="arrowUpStraight" className="h-3.5 w-3.5" /></span>
                    <span role="button" tabIndex={0} onClick={(event) => { event.stopPropagation(); onMove(field.id, 1); }} className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]" aria-label="העבר למטה"><Icon name="arrowDownStraight" className="h-3.5 w-3.5" /></span>
                </span>}
                <FieldActionsMenu field={field} onDuplicate={onDuplicate} onToggleActive={onToggleActive} onDelete={onDelete} />
            </span>
        </div>
    );
};
const ActiveFieldsPanel = ({ fields, selectedId, query, setQuery, canEditManagedFields = false, previewAction, onSelect, onReorder, onMove, onDuplicate, onToggleActive, onDelete }) => {
    const [draggedId, setDraggedId] = useState(null);
    const filtered = fields.filter((field) => field.name.includes(query) || getTypeLabel(field).includes(query) || getGroupLabel(field.group).includes(query));
    return <SectionShell title="שדות פעילים" help="נהלו את שדות החדר ופתחו את התצוגה כדי לערוך את טופס פתיחת הפנייה." learningAnchor="settings-field-list" meta={`${fields.length} שדות`} className="tamar-settings-side-panel" actions={
        <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-full bg-[var(--color-primary-soft)] px-2.5 py-1 text-[11px] font-black text-[var(--color-primary)]">{filtered.length}</span>
            {previewAction}
        </div>
    }>
        {/* <div className="relative"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="חיפוש שדה" className={`${inputClass} pr-9`} /><Icon name="search" className="absolute right-3 top-3 h-4 w-4 text-[var(--color-primary)]" /></div> */}
        <div className="tamar-settings-side-list space-y-1 p-1.5">{filtered.map((field) => <ActiveFieldCard key={field.id} canReorder={field.ownerIntegration !== 'ITZI' || canEditManagedFields} field={field} fields={fields} index={fields.findIndex((item) => item.id === field.id)} selected={selectedId === field.id} onSelect={onSelect} onDragStart={() => setDraggedId(field.id)} onDrop={() => { onReorder(draggedId, field.id); setDraggedId(null); }} onMove={onMove} onDuplicate={onDuplicate} onToggleActive={onToggleActive} onDelete={onDelete} />)}{!filtered.length && <EmptyState icon="search" title="לא נמצאו שדות" text="נסו לחפש לפי שם, סוג או קבוצה." />}</div></SectionShell>;
};


const LinkSettings = ({ field, onChange }) => {
    const linkConfig = field.linkConfig || {};
    const url = linkConfig.url || '';
    const external = linkConfig.targetType !== 'internal';
    const invalid = url && external && !/^https?:\/\//i.test(url);
    const internalInvalid = url && !external && !url.startsWith('/');
    const update = (patch) => onChange({ ...field, linkConfig: { ...linkConfig, ...patch } });
    return <div className="space-y-3"><div className="grid gap-1.5 md:grid-cols-2"><FieldLabel label="תווית הקישור"><input value={linkConfig.label || ''} onChange={(event) => update({ label: event.target.value })} className={inputClass} placeholder="לדוגמה: פתיחת קישור" /></FieldLabel><FieldLabel label="כתובת היעד"><input value={url} onChange={(event) => update({ url: event.target.value })} className={cn(inputClass, (invalid || internalInvalid) && 'border-red-400')} placeholder={external ? 'https://example.com' : '/tickets/open'} /></FieldLabel><FieldLabel label="סוג היעד"><select aria-label="סוג היעד" value={linkConfig.targetType || 'external'} onChange={(event) => update({ targetType: event.target.value })} className={inputClass}><option value="internal">קישור פנימי</option><option value="external">קישור חיצוני</option></select></FieldLabel><FieldLabel label="אופן התצוגה"><select aria-label="אופן התצוגה" value={linkConfig.displayStyle || 'button'} onChange={(event) => update({ displayStyle: event.target.value })} className={inputClass}><option value="text">טקסט</option><option value="button">כפתור</option><option value="iconText">סמל וטקסט</option></select></FieldLabel></div><FieldLabel label="תיאור או טקסט מנחה"><textarea value={linkConfig.description || ''} onChange={(event) => update({ description: event.target.value })} className={textareaClass} placeholder="הסבר קצר על יעד הקישור" /></FieldLabel><ToggleSwitch checked={linkConfig.openInNewTab !== false} onChange={(value) => update({ openInNewTab: value })} label="פתיחה בלשונית חדשה" description="לקישורים חיצוניים יופעל מנגנון פתיחה בטוח עם noopener noreferrer." />{(invalid || internalInvalid) && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-bold text-red-700 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-300">יש להזין כתובת קישור תקינה.</div>}</div>;
};

const GeneralSettings = ({ settings, setSettings, roomId, saveStatus, settingsVersion, fields, commitRoomSetting, canManageRoomSettings }) => {
    const askDialog = useAppDialog(roomId);
    const closeSoundId = useId();
    const [selectedTemplateId, setSelectedTemplateId] = useState(settings.incidentDescriptionTemplates?.[0]?.id || '');
    const templates = settings.incidentDescriptionTemplates || [];
    const selectedTemplate = templates.find((template) => template.id === selectedTemplateId) || templates[0] || null;
    const pageSizes = [5, 7, 10, 15, 25];

    useEffect(() => {
        if (templates.length && !templates.some((template) => template.id === selectedTemplateId)) {
            setSelectedTemplateId(templates[0].id);
        }
    }, [selectedTemplateId, templates]);

    const update = (key, value) => setSettings((current) => ({ ...current, [key]: value }));
    const updateTemplates = (updater) => setSettings((current) => ({ ...current, incidentDescriptionTemplates: typeof updater === 'function' ? updater(current.incidentDescriptionTemplates || []) : updater }));
    const createTemplate = () => {
        const template = { id: createRuntimeId('incident-template'), title: 'תבנית חדשה', enabled: true, content: 'תיאור תקלה חדשה. ניתן לערוך בהמשך.' };
        updateTemplates((current) => [...current, template]);
        setSelectedTemplateId(template.id);
    };
    const patchTemplate = (id, patch) => updateTemplates((current) => current.map((template) => template.id === id ? { ...template, ...patch } : template));
    const deleteTemplate = async () => {
        if (!selectedTemplate || !await askDialog({ title: 'מחיקת תבנית', message: 'למחוק את התבנית?', confirmLabel: 'מחיקת התבנית', danger: true })) return;
        updateTemplates((current) => current.filter((template) => template.id !== selectedTemplate.id));
    };
    const moveTemplate = (id, delta) => updateTemplates((current) => {
        const next = [...current];
        const index = next.findIndex((template) => template.id === id);
        const target = index + delta;
        if (index < 0 || target < 0 || target >= next.length) return current;
        [next[index], next[target]] = [next[target], next[index]];
        return next;
    });

    return (
        <div className="tamar-general-settings">
            <div className="tamar-general-settings-top">
            <SectionShell title="התנהגות פניות" help="הגדרות השיוך, צליל הסגירה וגודל הדף ברשימות של החדר." meta="הגדרות כלליות של החדר." className="tamar-general-behavior overflow-visible">
                <div className="space-y-4 p-4">
                    <div className="grid gap-2">
                        <ToggleSwitch
                            checked={settings.userAssignmentEnabled !== false}
                            onChange={(value) => update('userAssignmentEnabled', value)}
                            label="הפעלת שיוך משתמשים"
                            help="קובע אם אפשר לבחור משתמש מהחדר לשיוך לפנייה."
                            description="מאפשר לבחור משתמשי חדר מתוך טאב שיוך המשתמשים בפנייה."
                        />
                        <ToggleSwitch
                            checked={Boolean(settings.automaticAssignmentEnabled)}
                            onChange={(value) => update('automaticAssignmentEnabled', value)}
                            label="שיוך אוטומטי"
                            help="מציע למנהל את הנציג הזכאי עם הכי מעט פניות פתוחות שמשויכות אליו."
                            description="כאשר שיוך משתמשים מופעל, מנהל יכול לאשר לפני הפרסום את הנציג הזכאי בעל מספר הפניות הפתוחות המשויכות הנמוך ביותר בחדר, או לפרסם ללא שיוך."
                        />
                    </div>
                    {/* <div className="grid gap-3 md:grid-cols-2">
                        <FieldLabel label="דחיפות ברירת מחדל">
                            <select value={settings.defaultPriority || 'נמוכה-3'} onChange={(event) => update('defaultPriority', event.target.value)} className={inputClass}>
                                <option>גבוהה-1</option>
                                <option>בינונית-2</option>
                                <option>נמוכה-3</option>
                            </select>
                        </FieldLabel>
                        <FieldLabel label="פורמט מספר פנייה">
                            <input value={settings.numberFormat || ''} onChange={(event) => update('numberFormat', event.target.value)} className={inputClass} />
                        </FieldLabel>
                    </div> */}
                    <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                        <div className="min-w-0">
                            <div className="tamar-setting-heading text-[12px] font-black text-[var(--color-text-secondary)]">
                                <label htmlFor={closeSoundId}>צליל סגירה</label>
                                <SettingHelp label="צליל סגירה">בחרו איזה צליל יושמע בעת סגירת פנייה, או כבו את הצליל.</SettingHelp>
                            </div>
                            <select id={closeSoundId} value={settings.closeSound || 'off'} onChange={(event) => update('closeSound', event.target.value)} className={`${inputClass} mt-1.5`}>
                                {closeSoundOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                        </div>
                        <ToolbarButton icon="volume" disabled={(settings.closeSound || 'off') === 'off'} onClick={() => notificationSoundService.play(settings.closeSound)}>השמע צליל התראה</ToolbarButton>
                    </div>
                    <div>
                        <div className="tamar-setting-heading mb-2 text-[12px] font-black text-[var(--color-text-secondary)]">
                            <span>כמות פניות בעמוד</span>
                            <SettingHelp label="כמות פניות בעמוד">מספר הפניות שמוצגות בכל עמוד ברשימה.</SettingHelp>
                        </div>
                        <div className="flex flex-wrap gap-2">{pageSizes.map((size) => <button key={size} type="button" onClick={() => update('inquiriesPerPage', size)} className={cn('h-9 min-w-12 rounded-xl border px-3 text-[12px] font-black transition', Number(settings.inquiriesPerPage) === size ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]' : 'border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] text-[var(--color-text-secondary)] hover:border-[var(--color-primary)]')}>{size}</button>)}</div>
                    </div>
                </div>
            </SectionShell>

            <SlaSettingsCard roomId={roomId} saveStatus={saveStatus} settingsVersion={settingsVersion}
                headingHelp={<SettingHelp label="SLA">קבעו תוך כמה זמן יש לסגור פנייה, לפי שדה שתבחרו בחדר.</SettingHelp>} />
            </div>

            <SectionShell title="הנחיות לפני שליחת פנייה" help="קבעו אילו הנחיות ובדיקות יוצגו למי ששולח פנייה לחדר.">
                <SubmissionGuidelinesSettings key={roomId} roomId={roomId} fields={fields} configured={settings.submissionGuidelines}
                    commit={commitRoomSetting} disabled={!canManageRoomSettings} />
            </SectionShell>

            <SectionShell title="תבניות תיאור תקלה" help="הכינו נוסחים שאפשר לבחור במקום להקליד תיאור מאפס." meta="מקור התבניות הקבוע של טופס פנייה חדשה." className="tamar-general-templates overflow-visible" actions={<ToolbarButton icon="plus" tone="primary" onClick={createTemplate}>תבנית חדשה</ToolbarButton>}>
                <div className="tamar-general-template-workspace">
                    <div className="tamar-general-template-list-region">
                        <div className="mb-3 flex items-center justify-between gap-2">
                            <div className="tamar-setting-heading text-[13px] font-black text-[var(--color-text-primary)]">
                                <span>תבניות</span>
                                <SettingHelp label="רשימת התבניות">בחרו תבנית לעריכה או השתמשו בחצים כדי לשנות את הסדר שלה.</SettingHelp>
                            </div>
                        </div>
                        <div className="tamar-general-template-list space-y-2 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-2">
                            {templates.map((template) => (
                                <div key={template.id} className={cn('tamar-incident-template grid w-full grid-cols-[minmax(0,1fr)_auto] items-center rounded-xl border transition', selectedTemplate?.id === template.id ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)]' : 'border-transparent bg-[var(--color-surface-raised)] hover:border-[var(--color-border-strong)]')}>
                                    <button type="button" onClick={() => setSelectedTemplateId(template.id)} className="tamar-incident-template__summary min-w-0 text-start">
                                        <span className="block text-[12px] font-black text-[var(--color-text-primary)]">{summarizeIncidentTemplate(template.content, template.title)}</span>
                                        <span className="block text-[11px] font-semibold text-[var(--color-text-secondary)]">{template.enabled === false ? 'כבויה' : 'פעילה'} · {template.content}</span>
                                    </button>
                                    <span className="flex gap-1">
                                        <button type="button" aria-label="הזזת תבנית למעלה" onClick={() => moveTemplate(template.id, -1)} className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"><Icon name="arrowUpStraight" className="tamar-icon-standard" /></button>
                                        <button type="button" aria-label="הזזת תבנית למטה" onClick={() => moveTemplate(template.id, 1)} className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"><Icon name="arrowDownStraight" className="tamar-icon-standard" /></button>
                                    </span>
                                </div>
                            ))}
                            {!templates.length && <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] p-5 text-center text-[12px] font-bold text-[var(--color-text-muted)]">לא הוגדרו תבניות עדיין.</div>}
                        </div>
                    </div>
                    <div className="tamar-general-template-editor rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4">
                        {selectedTemplate ? (
                            <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="tamar-setting-heading">
                                        <h3 className="text-[14px] font-black text-[var(--color-text-primary)]">עריכת תבנית</h3>
                                        <SettingHelp label="עריכת תבנית">ערכו את השם ואת נוסח התבנית ובחרו אם תהיה זמינה בטופס.</SettingHelp>
                                    </div>
                                    <ToolbarButton icon="trash" tone="danger" onClick={deleteTemplate}>מחק</ToolbarButton>
                                </div>
                                <FieldLabel label="שם התבנית">
                                    <input value={selectedTemplate.title || ''} onChange={(event) => patchTemplate(selectedTemplate.id, { title: event.target.value })} className={inputClass} />
                                </FieldLabel>
                                <FieldLabel label="תוכן התבנית">
                                    <textarea value={selectedTemplate.content || ''} onChange={(event) => patchTemplate(selectedTemplate.id, { content: event.target.value })} className="inquiry-input-surface min-h-[190px] w-full resize-y rounded-2xl px-3 py-3 text-right text-[13px] font-semibold leading-6 outline-none focus:border-[var(--color-primary)]" />
                                </FieldLabel>
                                <ToggleSwitch checked={selectedTemplate.enabled !== false} onChange={(value) => patchTemplate(selectedTemplate.id, { enabled: value })} label="תבנית פעילה" description="רק תבניות פעילות יופיעו בבורר התבניות בפנייה חדשה." />
                                <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-3">
                                    <div className="mb-1 text-[11px] font-black text-[var(--color-text-muted)]">תצוגה מקדימה</div>
                                    <p className="whitespace-pre-wrap text-[12px] font-semibold leading-6 text-[var(--color-text-primary)]">{selectedTemplate.content}</p>
                                </div>
                            </div>
                        ) : <EmptyState title="לא נבחרה תבנית" text="בחרו תבנית כדי לערוך את תוכנה." />}
                    </div>
                </div>
            </SectionShell>
        </div>
    );
};
const SettingsPage = ({ guidedTab } = {}) => {
    const selectedRoom = useSessionStore((state) => state.selectedRoom);
    const askDialog = useAppDialog(selectedRoom?.backendId || selectedRoom?.id);
    const [requestedTab, setActiveTab] = useState('fields');
    // A stale selection (including one retained by Fast Refresh) must never
    // leave the settings body blank after a tab has been removed.
    const activeTab = guidedTab || (tabs.some((tab) => tab.id === requestedTab) ? requestedTab : tabs[0].id);
    useEffect(() => {
        if (!guidedTab && requestedTab !== activeTab) setActiveTab(activeTab);
    }, [requestedTab, activeTab, guidedTab]);
    const { settings, setSettings, loaded, capabilities = {}, loadError, reload, saveStatus, settingsVersion, commitFieldDraft, commitRoomSetting,
        hasUnsavedSettings, retryAutosave, discardAutosave, recovery, restoredDraft, draftReady } = useRoomSettings(guidedTab ? { autosave: false } : { autosave: true, debounceMs: 450, draftTab: activeTab, onRestoreTab: setActiveTab });
    const autosaveGuard = useSettingsAutosaveGuard({ hasUnsavedSettings, retryAutosave, discardAutosave });
    const fields = settings.fields ?? defaultInquiryFields;
    const tableFields = settings.tableFields ?? fields.slice(0, 6).map((field) => field.id);
    const sections = settings.sections ?? createDefaultSections(fields);
    const [selectedFieldId, setSelectedFieldId] = useState('');
    const [fieldSearch, setFieldSearch] = useState('');
    const fieldById = useMemo(() => new Map(fields.map((field) => [field.id, field])), [fields]);
    // Enter without selecting an arbitrary existing field. Navigation alone
    // must not create a field or enqueue a settings save.
    const selectedField = loaded ? (fieldById.get(selectedFieldId) || null) : null;
    const selectedRoomId = String(selectedRoom?.backendId || selectedRoom?.id || '');
    const editor = useFieldEditorDraft({ settings, roomId: selectedRoomId, commit: commitFieldDraft, beforeRequest: autosaveGuard.request, ready: draftReady && !guidedTab });
    useEffect(() => { if (selectedField && editor.mode !== 'create' && selectedField.id !== editor.field?.id && !editor.dirty) editor.open(selectedField); }, [selectedFieldId, selectedField]);
    useEffect(() => { setSelectedFieldId(''); }, [selectedRoomId]);
    useEffect(() => {
        if (loaded && selectedFieldId && !fieldById.has(selectedFieldId)) setSelectedFieldId('');
    }, [loaded, fieldById, selectedFieldId]);
    const updateSettingsPart = (key, updater) => setSettings((current) => ({ ...current, [key]: typeof updater === 'function' ? updater(current[key] || []) : updater }));
    const setTableFields = (updater) => updateSettingsPart('tableFields', updater);
    const setSections = (updater) => updateSettingsPart('sections', updater);
    const setGeneralSettings = (updater) => setSettings((current) => ({ ...current, general: typeof updater === 'function' ? updater(current.general || {}) : updater }));
    const updateFields = (updater) => setSettings((current) => { const currentFields = current.fields ?? fields; const nextFields = typeof updater === 'function' ? updater(currentFields) : updater; return { ...current, fields: nextFields }; });
    const updateField = (field) => { const nextField = cloneSettingsField(field); delete nextField.isNew; setSelectedFieldId(nextField.id); setSettings((current) => { const currentFields = current.fields ?? fields; const nextFields = currentFields.map((item) => item.id === nextField.id ? nextField : item); const next = { ...current, fields: nextFields }; if (isCanonicalIncidentDescriptionField(nextField)) next.general = { ...(current.general || {}), incidentDescription: { ...(current.general?.incidentDescription || {}), label: nextField.name, placeholder: nextField.placeholder, helpText: nextField.helpText || current.general?.incidentDescription?.helpText || '', required: nextField.required } }; return next; }); };
    const createField = (template) => { const id = createRuntimeId('draft'); const newField = { id, name: 'שדה חדש', type: template.type, typeLabel: template.typeLabel || template.name, group: 'room', required: false, locked: false, active: true, visible: true, showInNewInquiry: true, showInRow: template.type !== 'longtext', showInDetails: true, width: 'חצי רוחב', scope: 'room', placeholder: template.example, helpText: '', options: selectorTypes.has(template.type) ? ['אפשרות 1', 'אפשרות 2'] : [], dependencyMap: {}, linkConfig: template.type === 'link' ? { label: 'פתיחת קישור', url: '', targetType: 'external', displayStyle: 'button', openInNewTab: true } : {} }; editor.open(newField, true); setSelectedFieldId(''); };
    const duplicateField = (field) => { if (field.ownerIntegration === 'ITZI') return; const copy = { ...cloneSettingsField(field), id: makeFieldId(field.type), name: `${field.name} - עותק`, locked: false, key: undefined, role: undefined }; setSettings((current) => { const currentFields = current.fields ?? fields; const index = currentFields.findIndex((item) => item.id === field.id); const nextFields = [...currentFields]; nextFields.splice(index + 1, 0, copy); return { ...current, fields: nextFields, sections: duplicateFieldInSections(current.sections || sections, field.id, copy) }; }); setSelectedFieldId(copy.id); };
    const toggleActive = (field) => field.ownerIntegration !== 'ITZI' && updateField({ ...field, active: !fieldVisible(field), visible: !fieldVisible(field), showInNewInquiry: !fieldVisible(field) });
    const deleteField = async (field) => { if (!field || field.locked || field.ownerIntegration === 'ITZI') return; if (!fields.some((item) => item.id === field.id)) { editor.clear(); setSelectedFieldId(''); return; } if (!await askDialog({ title: 'מחיקת שדה', message: 'למחוק את השדה? ההגדרה תישמר אוטומטית.', confirmLabel: 'מחיקת השדה', danger: true })) return; const deletedId = field.id; if (editor.field?.id === deletedId) editor.clear(); setSettings((current) => ({ ...current, fields: (current.fields || []).filter((item) => item.id !== deletedId).map((item) => item.parentId === deletedId ? { ...item, parentId: undefined, dependencyMap: {} } : item), tableFields: (current.tableFields || []).filter((id) => id !== deletedId), sections: (current.sections || []).map((section) => ({ ...section, fields: section.fields.filter((item) => item.id !== deletedId) })) })); setSelectedFieldId((current) => current === deletedId ? '' : current); };
    const reorderField = (draggedId, targetId) => { if (!draggedId || draggedId === targetId || (!capabilities.canEditManagedFields && [draggedId, targetId].some(id => fieldById.get(id)?.ownerIntegration === 'ITZI'))) return; updateFields((currentFields) => { const next = [...currentFields]; const from = next.findIndex((field) => field.id === draggedId); const to = next.findIndex((field) => field.id === targetId); if (from < 0 || to < 0) return currentFields; const [moved] = next.splice(from, 1); next.splice(to, 0, moved); return next; }); };
    const moveField = (fieldId, delta) => updateFields((currentFields) => { if (!capabilities.canEditManagedFields && fieldById.get(fieldId)?.ownerIntegration === 'ITZI') return currentFields; const next = [...currentFields]; const index = next.findIndex((field) => field.id === fieldId); const target = index + delta; if (index < 0 || target < 0 || target >= next.length) return currentFields;[next[index], next[target]] = [next[target], next[index]]; return next; });
    const status = activeTab === 'fields' && editor.saving ? 'saving'
        : activeTab === 'fields' && editor.dirty ? 'unsaved' : saveStatus;
    const saveLabel = !loaded ? 'טוען...' : status === 'draft' ? 'טיוטה משוחזרת — טרם נשמרה'
        : status === 'unsaved' ? 'שינויים שלא נשמרו' : status === 'saving' ? 'שומר...' : status === 'error' ? 'השמירה נכשלה'
        : activeTab === 'fields' ? 'ההגדרות מעודכנות' : 'שינוי נשמר';
    const saveClass = status === 'error' ? 'text-red-600 bg-red-50 dark:bg-red-500/10 dark:text-red-300'
        : status === 'unsaved' ? 'text-[var(--color-warning-text)] bg-[var(--color-warning-soft)]'
        : status === 'saving' ? 'text-blue-700 bg-blue-50 dark:bg-blue-500/10 dark:text-blue-200' : 'text-emerald-700 bg-emerald-50 dark:bg-emerald-500/10 dark:text-emerald-300';
    if (loadError) return <div className="tamar-settings-page inquiry-page-surface flex h-full min-h-0 flex-col p-3" dir="rtl"><PageErrorState onRetry={reload} /></div>;
    if (!loaded) return <div className="tamar-settings-page inquiry-page-surface flex h-full min-h-0 flex-col p-3" dir="rtl"><PageLoadingState /></div>;
    return <div className="tamar-settings-page inquiry-page-surface flex h-full min-h-0 flex-col p-3" dir="rtl"><header data-learning-anchor="settings-header" className="mb-3 shrink-0"><div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-[24px] font-bold [overflow-wrap:anywhere] text-[var(--color-text-primary)]">הגדרות - {selectedRoom?.name || ''}</h1><p className="mt-1 text-[13px] font-semibold text-[var(--color-text-secondary)]">בעמוד זה ניתן לערוך את השדות, התצוגה וההתנהגות של החדר.</p></div><span className={cn('rounded-full px-3 py-1 text-[12px] font-black', saveClass)}>{saveLabel}</span></div><nav data-learning-anchor="settings-tabs" className="mt-4 flex flex-wrap items-center gap-5 border-b border-[var(--color-border-strong)]">{tabs.map((tab) => <button key={tab.id} data-learning-anchor={activeTab === tab.id && loaded ? "settings-"+tab.id : undefined} type="button" onClick={() => editor.request(() => setActiveTab(tab.id))} className={cn('relative pb-2.5 text-[13px] font-black transition focus:outline-none  focus:ring-blue-400/25', activeTab === tab.id ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]')}>{tab.label}{activeTab === tab.id && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[var(--color-primary)]" />}</button>)}</nav></header><DraftRecoveryNotice draft={recovery} /><DraftRecoveryNotice draft={editor.recovery} />{restoredDraft && <div role="status" className="inquiry-panel mb-2 flex shrink-0 flex-wrap items-center gap-3 rounded-xl p-3 text-sm"><span>הטיוטה שוחזרה לעריכה בלבד.</span><button type="button" className="rounded-xl bg-[var(--color-primary)] px-4 py-2 text-sm font-black text-white disabled:opacity-50" disabled={saveStatus === 'saving'} onClick={() => void retryAutosave()}>שמירת הטיוטה המשוחזרת</button><button type="button" className="inquiry-control rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50" disabled={saveStatus === 'saving'} onClick={() => autosaveGuard.request(() => {})}>ביטול השינויים</button></div>}<main className="tamar-settings-content" data-settings-tab={activeTab}>{activeTab === 'fields' && <div dir="ltr" className="tamar-settings-fields-grid-v4ao"><div dir="rtl" className="tamar-settings-active-region"><ActiveFieldsPanel previewAction={
        <InquiryCreationLayoutEditor key={selectedRoomId} settings={settings} commit={commitRoomSetting} disabled={!capabilities.canManageRoomSettings} />
    } canEditManagedFields={capabilities.canEditManagedFields === true} fields={fields} selectedId={editor.selectedExistingFieldId} query={fieldSearch} setQuery={setFieldSearch} onSelect={(field) => { if (field.id !== editor.field?.id) editor.request(() => { setSelectedFieldId(field.id); editor.open(field); }); }} onReorder={(...args) => editor.request(() => reorderField(...args))} onMove={(...args) => editor.request(() => moveField(...args))} onDuplicate={(field) => editor.request(() => duplicateField(field))} onToggleActive={(field) => editor.request(() => toggleActive(field))} onDelete={(field) => editor.request(() => deleteField(field))} /></div><div dir="rtl" className="tamar-settings-editor-region"><CentralFieldEditor key={`${selectedRoomId}:${editor.field?.id || 'empty'}`} editor={editor} canEditManagedFields={capabilities.canEditManagedFields === true} onDelete={(field) => editor.request(() => deleteField(field))} renderTypeSettings={(field, onChange) => <LinkSettings field={field} onChange={onChange} />} /></div><div dir="rtl" className="tamar-settings-template-region"><TemplatePanel selectedType={editor.templateType} onCreate={(template) => { if (editor.mode === 'create' && editor.templateType === template.type) return; editor.request(() => createField(template)); }} /></div></div>}{activeTab === 'display' && <><InquiryLayoutBuilder key={selectedRoomId} settings={settings} setSettings={setSettings} fields={fields} tableFields={tableFields} sections={sections} saveStatus={saveStatus} canEditManagedFields={capabilities.canEditManagedFields === true} /></>}{activeTab === 'general' && <GeneralSettings settings={settings.general || {}} setSettings={setGeneralSettings} roomId={selectedRoom?.backendId || selectedRoom?.id} saveStatus={saveStatus} settingsVersion={settingsVersion} fields={fields} commitRoomSetting={commitRoomSetting} canManageRoomSettings={capabilities.canManageRoomSettings} />}</main><UnsavedFieldDialog editor={editor} /><UnsavedFieldDialog editor={autosaveGuard} message="לשמור את השינויים בהגדרות לפני המעבר?" /></div>;
};

export default SettingsPage;
