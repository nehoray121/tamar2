import { availableInquiryTableColumns, inquiryTableFields, inquiryNumberColumn, normalizeTableFieldIds, normalizeTableColumnSettings, tableWidthOptions } from '../../inquiries/layout/inquiryTableLayout.js';
import LiveDisplayPreview from './LiveDisplayPreview.jsx';
import TableColumnMenu from './TableColumnMenu.jsx';
import SettingHelp from './SettingHelp.jsx';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import InquiryFormCanvas from '../../inquiries/layout/InquiryFormCanvas.jsx';
import InquiryFormField from '../../inquiries/layout/InquiryFormField.jsx';
import { applyDetailLabels, inquiryDetailReadLayout } from '../../inquiries/layout/inquiryDetailReadLayout.js';
import {
    inquiryWidthShortLabel,
    inquiryWidthToGridSpan
} from '../../inquiries/layout/inquiryLayout.js';
import {
    createDefaultSections,
    isCanonicalIncidentDescriptionField,
    widthOptions
} from '../constants/settingsDefaults.js';

const join = (...values) => values.filter(Boolean).join(' ');
const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const createId = (prefix) => `${prefix}-${globalThis.crypto.randomUUID()}`;
// This list comes from persisted room settings, never the editor draft.
const normalizeWidth = (width, fallback = 'חצי רוחב') => widthOptions.includes(width) ? width : fallback;
const draggedFieldFromEvent = (event, fallback) => {
    try { return JSON.parse(event.dataTransfer.getData('application/x-tamar-layout-field')) || fallback; }
    catch { return fallback; }
};

const sampleValue = (field) => {
    if (field.type === 'time') return '09:30';
    if (field.type === 'checkboxes') return (field.options || []).slice(0,2);
    if (field.type === 'date') return '2026-07-29';
    if (field.type === 'datetime') return '29.7.2026, 09:30';
    if (field.type === 'multiselect') return (field.options || []).slice(0, 2);
    if (field.type === 'select') return field.options?.[0] || '';
    if (field.type === 'link') return field.linkConfig?.url || 'https://example.com';
    if (field.type === 'phone') return 'טלפון לדוגמה';
    if (field.id === 'customerId') return '123456789';
    if (field.id === 'status') return 'פתוחה';
    return 'ערך לדוגמה';
};

const sanitizeIds = normalizeTableFieldIds;

const normalizeSections = (sections, fields) => {
    const valid = new Set(fields.map((field) => field.id));
    const byId = new Map(fields.map((field) => [field.id, field]));
    const seen = new Set();
    const source = Array.isArray(sections) ? sections : createDefaultSections(fields);
    return source.map((section, index) => ({
        id: String(section?.id || `display-section-${index + 1}`),
        title: typeof section?.title === 'string' ? section.title : `מקטע ${index + 1}`,
        fields: (Array.isArray(section?.fields) ? section.fields : [])
            .filter((item) => item?.id && valid.has(item.id) && !seen.has(item.id) && seen.add(item.id))
            .map((item) => ({
                id: item.id,
                visible: item.visible !== false,
                width: normalizeWidth(item.width, byId.get(item.id)?.width)
            }))
    }));
};

const WidthSelector = ({ field, width, onChange, disabled = false }) => (
    <div className="tamar-config-card-widths" role="group" aria-label={`רוחב ${field.name}`}>
        {widthOptions.map((option) => {
            const canonicalRestriction = isCanonicalIncidentDescriptionField(field) && option !== 'רוחב מלא';
            return (
                <button
                    key={option}
                    type="button"
                    disabled={canonicalRestriction || disabled}
                    aria-pressed={width === option}
                    data-testid={`layout-width-${field.id}-${inquiryWidthToGridSpan(option)}`}
                    onClick={() => onChange(option)}
                >
                    {inquiryWidthShortLabel(option)}
                </button>
            );
        })}
    </div>
);

const LayoutFieldEditor = ({
    field,
    item,
    section,
    width,
    onWidth,
    onToggleVisible,
    onRemove,
    onLabel,
    canEditManagedFields,
    onDragStart,
    onDragEnd,
    onDrop,
    onKeyboardMove
}) => (
    <div
        className="tamar-config-card"
        data-hidden-field={item.visible === false ? 'true' : undefined}
        data-testid={`layout-field-${field.id}`}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => onDrop(event, section.id, item.itemIndex)}
    >
        <div className="tamar-config-card-body">
            <div className="tamar-layout-field-toolbar">
                <button
                    type="button"
                    draggable={field.ownerIntegration !== 'ITZI' || canEditManagedFields}
                    disabled={field.ownerIntegration === 'ITZI' && !canEditManagedFields}
                    onDragStart={(event) => onDragStart(event, section.id, item.itemIndex, item.id)}
                    onDragEnd={onDragEnd}
                    onKeyDown={(event) => onKeyboardMove(event, section.id, item.id)}
                    className="tamar-config-card-square tamar-config-card-drag"
                    aria-label={`גרירת ${field.name}; חיצים למעלה ולמטה משנים סדר`}
                >
                    <Icon name="grip" />
                </button>
                <span className="tamar-layout-field-name" dir="auto">{field.name}</span>
                {field.isDefault && <span className="tamar-layout-default-badge"
                    title={field.visibilityLocked ? 'שדה מערכת · תמיד מוצג כאשר קיים ערך מתאים' : 'שדה מערכת · ניתן להסתיר בתצוגת הפרטים'}>שדה מערכת</span>}
            </div>
            {field.isDefault && (
                <label className="tamar-config-card-label">
                    <span>כותרת תצוגה</span>
                    <input
                        aria-label={`כותרת בתצוגת הפרטים: ${field.name}`}
                        placeholder={field.name}
                        maxLength={120}
                        value={item.label ?? ''}
                        onChange={event => onLabel(section.id, item.id, event.target.value)}
                        dir="auto"
                    />
                </label>
            )}
            <div className="tamar-config-card-controls">
                <WidthSelector field={field} width={width} disabled={field.ownerIntegration === 'ITZI' && !canEditManagedFields} onChange={(nextWidth) => onWidth(section.id, item.id, nextWidth)} />
                <div className="tamar-layout-field-actions">
                    {field.visibilityLocked && field.ownerIntegration !== 'ITZI' && (
                        <button type="button" disabled className="tamar-config-card-square tamar-config-card-visibility" aria-label="תמיד מוצג בתצוגת משתמש">
                            <Icon name="eye" />
                        </button>
                    )}
                    {!field.visibilityLocked && field.ownerIntegration !== 'ITZI' && <button
                        type="button"
                        onClick={() => onToggleVisible(section.id, item.id)}
                        className="tamar-config-card-square tamar-config-card-visibility"
                        aria-pressed={item.visible}
                        title={item.visible ? 'הסתרה בתצוגת משתמש' : 'הצגה בתצוגת משתמש'}
                    >
                        <Icon name={item.visible ?  'close':'eye' } />
                    </button>}
                    {!field.isDefault && !field.locked && field.ownerIntegration !== 'ITZI' && (
                        <button
                            type="button"
                            onClick={() => onRemove(section.id, item.id)}
                            className="tamar-config-card-square tamar-config-card-remove"
                            title="הסרה מהתצוגה בלבד"
                        >
                            <Icon name="trash" />
                        </button>
                    )}
                </div>
            </div>
        </div>
        <div hidden>
            <InquiryFormField field={field} value={sampleValue(field)} preview hideLabel />
        </div>
    </div>
);

const TableLayoutEditor = ({ catalog, tableFields, tableColumnSettings, setSettings, canEditManagedFields = false }) => {
    const normalized = normalizeTableFieldIds(tableFields, catalog);
    const columnSettings = normalizeTableColumnSettings(tableColumnSettings);
    const byId = new Map(catalog.map((field) => [field.id, field]));
    const managedReadOnly = id => byId.get(id)?.ownerIntegration === 'ITZI' && !canEditManagedFields;
    const available = availableInquiryTableColumns(catalog, normalized, canEditManagedFields);
    const [draggedIndex, setDraggedIndex] = useState(null);
    const controlRefs = useRef(new Map());
    const addColumnRef = useRef(null);
    const pendingFocus = useRef(null);
    const orderKey = JSON.stringify(normalized);

    useLayoutEffect(() => {
        const target = pendingFocus.current;
        if (!target) return;
        pendingFocus.current = null;
        const preferred = controlRefs.current.get(target);
        const fallback = controlRefs.current.get(target.replace(/:(next|previous)$/, ':remove'));
        (preferred && !preferred.disabled ? preferred : fallback || addColumnRef.current)?.focus();
    }, [orderKey]);

    const controlRef = (id, action) => (node) => {
        const key = id + ':' + action;
        if (node) controlRefs.current.set(key, node);
        else controlRefs.current.delete(key);
    };
    const remove = (id, index) => {
        if (managedReadOnly(id)) return;
        const remaining = normalized.filter((item) => item !== id);
        pendingFocus.current = remaining.length ? remaining[Math.min(index, remaining.length - 1)] + ':remove' : 'add';
        update(remaining);
    };

    const update = (next) => setSettings((current) => ({ ...current, tableFields: normalizeTableFieldIds(next, catalog) }));
    const editColumn = (id, patch) => !managedReadOnly(id) && setSettings(current => ({ ...current,
        tableColumnSettings: { ...current.tableColumnSettings, [id]: { ...columnSettings[id], ...patch } }
    }));

    const move = (index, delta) => {
        if (managedReadOnly(normalized[index]) || managedReadOnly(normalized[index + delta])) return;
        const target = index + delta;
        if (target < 0 || target >= normalized.length) return;
        const next = [...normalized];
        pendingFocus.current = normalized[index] + (delta > 0 ? ':next' : ':previous');
        [next[index], next[target]] = [next[target], next[index]];
        update(next);
    };

    const handleDrop = (e, targetIndex) => {
        e.preventDefault();
        if (draggedIndex === null || draggedIndex === targetIndex) return;
        if (managedReadOnly(normalized[draggedIndex]) || managedReadOnly(normalized[targetIndex])) return;
        const next = [...normalized];
        const [moved] = next.splice(draggedIndex, 1);
        next.splice(targetIndex, 0, moved);
        update(next);
        setDraggedIndex(null);
    };

    return (
        <section className="tamar-table-layout-panel" data-inquiry-table-version="3">
            <header className="tamar-table-layout-header">
                <div>
                    <div className="tamar-setting-heading">
                        <h3 className="text-[16px] font-black text-[var(--color-text-primary)]">שדות בשורת פנייה</h3>
                        <SettingHelp label="שדות בשורת פנייה">בחרו אילו עמודות יופיעו בטבלה וסדרו אותן.</SettingHelp>
                    </div>
                    <p className="mt-0.5 text-[11px] font-semibold leading-4 text-[var(--color-text-muted)]">שנו את סדר העמודות באמצעות כפתורי ההזזה או גרירת הכרטיסים.</p>
                </div>
                <div className="tamar-table-layout-toolbar">
                    <span className="tamar-table-layout-count">{normalized.length} עמודות להתאמה · מספר הפנייה קבוע</span>
                    <TableColumnMenu
                        anchorRef={addColumnRef}
                        fields={available}
                        onAdd={(id) => {
                            pendingFocus.current = 'add';
                            update([...normalized, id]);
                        }}
                    />
                </div>
            </header>

            {/* Horizontal Cards Editor */}
            <div className="tamar-table-layout-cards">
                <div className="tamar-table-layout-card tamar-table-number-card" data-column-id="ticketNumber" draggable={false}>
                    <strong>{inquiryNumberColumn.name}</strong><span>קבועה בצד ימין · תמיד מוצגת</span>
                </div>
                {normalized.map((id, index) => {
                    const field = byId.get(id);
                    const config = columnSettings[id] || {};
                    if (!field) return null;
                    return (
                        <div
                            key={id}
                            data-column-id={id}
                            draggable={!managedReadOnly(id)}
                            onDragStart={(event) => { event.dataTransfer.setData('text/plain', id); setDraggedIndex(index); }}
                            onDragEnd={() => setDraggedIndex(null)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => handleDrop(e, index)}
                            className="tamar-table-layout-card"
                        >
                            <span className="tamar-table-layout-position">
                                {index + 1}
                            </span>
                            <div className="tamar-table-layout-grip">
                                <Icon name="grip" className="h-5 w-5" />
                            </div>
                            <span className="tamar-table-column-name w-full truncate text-center text-[13px] font-black text-[var(--color-text-primary)]" title={field.name}>
                                {field.name}
                            </span>
                            <label className="tamar-table-column-setting">כותרת תצוגה
                                <input aria-label={`כותרת העמודה ${field.name}`} maxLength={120} value={config.title ?? ''} placeholder={field.name} disabled={managedReadOnly(id)} onChange={event => editColumn(id, { title: event.target.value })} />
                            </label>
                            <label className="tamar-table-column-setting">רוחב
                                <select aria-label={`רוחב העמודה ${field.name}`} value={config.width || 'auto'} disabled={managedReadOnly(id)} onChange={event => editColumn(id, { width: event.target.value })}>
                                    {Object.entries(tableWidthOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                </select>
                            </label>
                            <label className="tamar-table-column-check"><input type="checkbox" checked={config.visible !== false} disabled={managedReadOnly(id)} onChange={event => editColumn(id, { visible: event.target.checked })} />הצג עמודה</label>
                            <label className="tamar-table-column-check"><input type="checkbox" checked={config.wrap === true} disabled={managedReadOnly(id)} onChange={event => editColumn(id, { wrap: event.target.checked })} />גלישת טקסט</label>
                            <div className="tamar-table-layout-actions" dir="rtl">
                                <button ref={controlRef(id, 'previous')} type="button" aria-label={`העבר את העמודה ${field.name} למיקום הקודם`} title="הזז ימינה — למיקום הקודם" disabled={index === 0 || managedReadOnly(id) || managedReadOnly(normalized[index - 1])} onClick={() => move(index, -1)} className="tamar-table-layout-control p-1 text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] rounded"><Icon name="arrowRight" className="h-4 w-4" /></button>
                                <button ref={controlRef(id, 'remove')} type="button" aria-label={`הסר את העמודה ${field.name} מהטבלה`} disabled={managedReadOnly(id)} onClick={() => remove(id, index)} className="tamar-table-layout-control p-1 text-[var(--color-text-muted)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger-text)] rounded transition"><Icon name="trash" className="h-4 w-4" /></button>
                                <button ref={controlRef(id, 'next')} type="button" aria-label={`העבר את העמודה ${field.name} למיקום הבא`} title="הזז שמאלה — למיקום הבא" disabled={index === normalized.length - 1 || managedReadOnly(id) || managedReadOnly(normalized[index + 1])} onClick={() => move(index, 1)} className="tamar-table-layout-control p-1 text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] rounded"><Icon name="arrowLeft" className="h-4 w-4" /></button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </section>
    );
};

const InquiryLayoutBuilder = ({
    settings,
    setSettings,
    fields,
    tableFields,
    sections,
    saveStatus,
    canEditManagedFields = false
}) => {
    const [surface, setSurface] = useState('details');
    const [viewMode, setViewMode] = useState('edit');
    const [collapsedSections, setCollapsedSections] = useState(() => new Set());
    const [draggedField, setDraggedField] = useState(null);
    const [draggedSectionId, setDraggedSectionId] = useState('');
    const detailLayout = useMemo(() => inquiryDetailReadLayout({ ...settings, fields, sections }), [settings, fields, sections]);
    const displayFields = detailLayout.fields;
    const tableCatalog = useMemo(() => inquiryTableFields({ fields, general: settings.general }), [fields, settings.general]);
    const byId = useMemo(() => new Map(displayFields.map((field) => [field.id, field])), [displayFields]);
    const normalizedSections = detailLayout.sections;
    const assignedIds = useMemo(() => new Set(normalizedSections.flatMap((section) => section.fields.map((item) => item.id))), [normalizedSections]);
    const previewValues = useMemo(() => Object.fromEntries(displayFields.map((field) => [field.id, sampleValue(field)])), [displayFields]);
    const previewFields = useMemo(() => applyDetailLabels(displayFields, normalizedSections), [displayFields, normalizedSections]);
    const tablePreviewValues = useMemo(() => Object.fromEntries(
        tableCatalog.map(field => [field.id, sampleValue(field)])
    ), [tableCatalog]);

    const updateSections = (updater) => setSettings((current) => {
        const { fields: currentFields, sections: base } = inquiryDetailReadLayout(current);
        const next = typeof updater === 'function' ? updater(base, currentFields) : updater;
        return { ...current, inquiryDetailSections: next };
    });

    const updateReference = (sectionId, fieldId, update) => updateSections(current => current.map(section =>
        section.id === sectionId
            ? { ...section, fields: section.fields.map(item => item.id === fieldId ? update(item) : item) }
            : section
    ));

    const updateWidth = (sectionId, fieldId, width) => {
        const field = byId.get(fieldId);
        if (field.ownerIntegration === 'ITZI' && !canEditManagedFields) return;
        updateReference(sectionId, fieldId, item => ({
            ...item, width: isCanonicalIncidentDescriptionField(field) ? 'רוחב מלא' : normalizeWidth(width)
        }));
    };

    const toggleVisible = (sectionId, fieldId) => {
        const field = byId.get(fieldId);
        if (!field.visibilityLocked && field.ownerIntegration !== 'ITZI') {
            updateReference(sectionId, fieldId, item => ({ ...item, visible: !item.visible }));
        }
    };
    const updateLabel = (sectionId, fieldId, label) => updateReference(sectionId, fieldId, item => ({ ...item, label }));
    const protectedReference = ({ id }) => byId.get(id)?.isDefault || byId.get(id)?.ownerIntegration === 'ITZI';

    const removeField = (sectionId, fieldId) => updateSections((current) => current.map((section) => section.id === sectionId
        ? { ...section, fields: section.fields.filter(item => item.id !== fieldId || protectedReference(item) || byId.get(fieldId)?.locked) }
        : section));

    const moveField = (source, targetSectionId, targetIndex) => updateSections((current) => {
        if (byId.get(source.fieldId)?.ownerIntegration === 'ITZI' && !canEditManagedFields) return current;
        let moved;
        const withoutSource = current.map((section) => ({
            ...section,
            fields: section.fields.filter((item) => {
                if (section.id === source.sectionId && item.id === source.fieldId) {
                    moved = item;
                    return false;
                }
                return true;
            })
        }));
        if (!moved) return current;
        return withoutSource.map((section) => {
            if (section.id !== targetSectionId) return section;
            const fieldsInSection = [...section.fields];
            const index = Math.max(0, Math.min(targetIndex, fieldsInSection.length));
            fieldsInSection.splice(index, 0, moved);
            return { ...section, fields: fieldsInSection };
        });
    });

    const moveFieldByKeyboard = (event, sectionId, fieldId) => {
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const section = normalizedSections.find((item) => item.id === sectionId);
        const index = section?.fields.findIndex((item) => item.id === fieldId) ?? -1;
        const target = index + (event.key === 'ArrowUp' ? -1 : 1);
        if (index < 0) return;
        if (target >= 0 && target < section.fields.length) moveField({ sectionId, fieldId }, sectionId, target);
        else {
            const neighbor = normalizedSections[normalizedSections.indexOf(section) + (target < 0 ? -1 : 1)];
            if (neighbor) moveField({ sectionId, fieldId }, neighbor.id, target < 0 ? neighbor.fields.length : 0);
        }
    };

    const addSectionAfter = (index) => updateSections((current) => {
        const next = [...current];
        next.splice(index + 1, 0, { id: createId('section'), title: 'קבוצת שדות חדשה', fields: [] });
        return next;
    });

    const reorderSection = (targetId) => {
        if (!draggedSectionId || draggedSectionId === targetId) return;
        updateSections((current) => {
            const next = [...current];
            const from = next.findIndex((section) => section.id === draggedSectionId);
            const to = next.findIndex((section) => section.id === targetId);
            if (from < 0 || to < 0) return current;
            const [moved] = next.splice(from, 1);
            next.splice(to, 0, moved);
            return next;
        });
        setDraggedSectionId('');
    };

    const saveText = saveStatus === 'saving'
        ? 'שומר...'
        : saveStatus === 'error'
            ? 'השמירה נכשלה'
            : 'השינויים נשמרו באופן אוטומטי';

    return (
        <div className="tamar-display-workspace pb-2" data-surface={surface}>
            <section className="inquiry-panel mx-auto w-full max-w-[1240px] rounded-xl px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <div className="tamar-setting-heading">
                            <h2 className="text-[17px] font-black leading-5 text-[var(--color-text-primary)]">עריכת תצורת פנייה</h2>
                            <SettingHelp label="עריכת תצורת פנייה">קבעו איך יוצגו שדות החדר בפרטי הפנייה ובטבלת הפניות.</SettingHelp>
                        </div>
                        <p className="mt-1 text-[12px] font-semibold text-[var(--color-text-muted)]">ניהול מבנה השדות, הסדר והרוחב בקנה מידה זהה לחלון הפנייה.</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <button type="button" onClick={() => setViewMode('edit')} className={join('inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-black transition', viewMode === 'edit' ? 'border-blue-600 bg-blue-600 text-white' : 'border-[var(--color-border)] text-[var(--color-text-secondary)]')}><Icon name="settings" className="h-3.5 w-3.5" />עריכה פעילה</button>
                        <button type="button" onClick={() => setViewMode('user')} className={join('inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-black transition', viewMode === 'user' ? 'border-blue-600 bg-blue-600 text-white' : 'border-[var(--color-border)] text-[var(--color-text-secondary)]')}><Icon name="eye" className="h-3.5 w-3.5" />תצוגת משתמש</button>
                    </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                    <nav className="flex items-center gap-4">
                        <button type="button" onClick={() => setSurface('details')} className={join('relative pb-1.5 text-[11px] font-black', surface === 'details' ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-muted)]')}>תצורת פנייה{surface === 'details' && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600" />}</button>
                        <button type="button" onClick={() => setSurface('table')} className={join('relative pb-1.5 text-[11px] font-black', surface === 'table' ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-muted)]')}>פנייה בטבלה{surface === 'table' && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600" />}</button>
                    </nav>
                    <div className={join('flex items-center gap-2 text-[11px] font-bold', saveStatus === 'error' ? 'text-[var(--color-danger-text)]' : saveStatus === 'saving' ? 'text-[var(--color-primary)]' : 'text-[var(--color-success-text)]')}>
                        <Icon name={saveStatus === 'error' ? 'close' : saveStatus === 'saving' ? 'clock' : 'check'} className="h-3.5 w-3.5" />
                        {saveText}
                    </div>
                </div>
            </section>

            <LiveDisplayPreview key={surface} surface={surface} fields={fields} sections={normalizedSections} tableFields={tableFields} tableColumnSettings={settings.tableColumnSettings} values={surface === 'table' ? tablePreviewValues : previewValues} general={settings.general} layout={{ ...detailLayout, fields: previewFields }} />
            <div className="tamar-inquiry-layout-compact-v4 tamar-display-editor">
            {surface === 'table' ? (
                <TableLayoutEditor catalog={tableCatalog} tableFields={tableFields} tableColumnSettings={settings.tableColumnSettings} setSettings={setSettings} canEditManagedFields={canEditManagedFields} />
            ) : (
                <>
                {!assignedIds.size && <div className="tamar-display-empty" role="status">
                    <strong>לא נבחרו שדות חדר לתצוגה</strong>
                    <p>{displayFields.length ? 'הוסיפו קבוצה ובחרו את השדות שתרצו להציג.' : 'אין שדות זמינים בחדר. אפשר ליצור שדה בלשונית השדות.'}</p>
                    {!normalizedSections.length && <button type="button" className="tamar-ui-btn tamar-ui-btn--primary" onClick={() => addSectionAfter(-1)}>הוסף קבוצת שדות</button>}
                </div>}
                <InquiryFormCanvas
                    connectedSections
                    data-tamar-layout-compact
                    className={viewMode === 'edit'
                        ? '[&>div]:space-y-2 [&_[data-inquiry-grid]]:p-2 [&_[data-inquiry-grid]]:gap-2 [&_section]:rounded-xl'
                        : ''}
                    fields={viewMode === 'edit' ? displayFields : previewFields}
                    sections={normalizedSections}
                    values={previewValues}
                    preview
                    includeHidden={viewMode === 'edit'}
                    isSectionCollapsed={(sectionId) => viewMode === 'edit' && collapsedSections.has(sectionId)}
                    renderField={viewMode === 'edit' ? (item) => (
                        <LayoutFieldEditor
                            {...item}
                            canEditManagedFields={canEditManagedFields}
                            item={item}
                            onWidth={updateWidth}
                            onToggleVisible={toggleVisible}
                            onRemove={removeField}
                            onLabel={updateLabel}
                            onKeyboardMove={moveFieldByKeyboard}
                            onDragStart={(event, sectionId, itemIndex, fieldId) => {
                                const source = { sectionId, itemIndex, fieldId };
                                setDraggedSectionId('');
                                setDraggedField(source);
                                event.dataTransfer.effectAllowed = 'move';
                                event.dataTransfer.setData('application/x-tamar-layout-field', JSON.stringify(source));
                            }}
                            onDragEnd={() => setDraggedField(null)}
                            onDrop={(event, targetSectionId, targetIndex) => {
                                event.preventDefault();
                                const source = draggedFieldFromEvent(event, draggedField);
                                if (source) moveField(source, targetSectionId, targetIndex);
                                setDraggedField(null);
                            }}
                        />
                    ) : undefined}
                    renderSectionHeader={viewMode === 'edit' ? ({ section, sectionIndex, items }) => (
                        <header
                            className="flex min-h-9 items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-1"
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={(event) => {
                                event.preventDefault();
                                const source = draggedFieldFromEvent(event, draggedField);
                                if (source) moveField(source, section.id, 0);
                                else reorderSection(section.id);
                                setDraggedField(null);
                            }}
                        >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                                <button
                                    type="button"
                                    draggable
                                    onDragStart={() => { setDraggedField(null); setDraggedSectionId(section.id); }}
                                    onKeyDown={(event) => {
                                        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                                        event.preventDefault();
                                        const delta = event.key === 'ArrowUp' ? -1 : 1;
                                        updateSections((current) => {
                                            const next = [...current];
                                            const from = next.findIndex((item) => item.id === section.id);
                                            const target = from + delta;
                                            if (from < 0 || target < 0 || target >= next.length) return current;
                                            const [moved] = next.splice(from, 1);
                                            next.splice(target, 0, moved);
                                            return next;
                                        });
                                    }}
                                    className="flex h-6 w-6 cursor-grab items-center justify-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-blue-400/40"
                                    aria-label={`גרירת קבוצת השדות ${section.title}`}
                                >
                                    <Icon name="grip" className="h-4 w-4" />
                                </button>
                                <input
                                    value={section.title}
                                    onChange={(event) => updateSections((current) => current.map((item) => item.id === section.id ? { ...item, title: event.target.value } : item))}
                                    className="h-7 min-w-0 flex-1 bg-transparent text-right text-[13px] font-black text-[var(--color-text-primary)] outline-none focus:border-b focus:border-blue-500"
                                    aria-label="שם קבוצת שדות"
                                />
                                <span className="rounded-md bg-[var(--color-surface-muted)] px-1.5 py-0.5 text-[9px] font-black text-[var(--color-text-muted)]">{items.length} שדות</span>
                            </div>
                            <div className="flex items-center gap-1">
                                <button type="button" onClick={() => setCollapsedSections((current) => { const next = new Set(current); if (next.has(section.id)) next.delete(section.id); else next.add(section.id); return next; })} className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-primary)]" title="כיווץ או הרחבה"><Icon name="chevronDown" className={join('h-3.5 w-3.5 transition', collapsedSections.has(section.id) && 'rotate-180')} /></button>
                                <button type="button" disabled={section.fields.some(protectedReference)} onClick={() => updateSections(current => current.filter(item => item.id !== section.id || item.fields.some(protectedReference)))} className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-red-500/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40" aria-label="מחיקת קבוצת שדות" title={section.fields.some(protectedReference) ? 'יש להעביר את השדות המוגנים לקבוצה אחרת' : 'מחיקת קבוצת שדות'}><Icon name="trash" className="h-3.5 w-3.5" /></button>
                            </div>
                        </header>
                    ) : undefined}
                    renderSectionFooter={viewMode === 'edit' ? ({ section }) => {
                        const available = displayFields.filter((field) => !assignedIds.has(field.id));
                        if (collapsedSections.has(section.id)) return null;
                        return (
                            <div
                                className="border-t border-[var(--color-border)] px-3 py-1.5"
                                onDragOver={(event) => event.preventDefault()}
                                onDrop={(event) => {
                                    event.preventDefault();
                                    const source = draggedFieldFromEvent(event, draggedField);
                                    if (source) moveField(source, section.id, section.fields.length);
                                    setDraggedField(null);
                                }}
                            >
                                {available.length ? (
                                    <select
                                        aria-label={`הוסף שדה לקבוצה ${section.title}`}
                                        defaultValue=""
                                        onChange={(event) => {
                                            const field = byId.get(event.target.value);
                                            if (field) updateSections((current) => current.map((item) => item.id === section.id ? { ...item, fields: [...item.fields, { id: field.id, visible: true, width: field.width || 'חצי רוחב' }] } : item));
                                            event.target.value = '';
                                        }}
                                        className="h-8 w-full rounded-lg border border-dashed border-[var(--color-border-strong)] bg-transparent px-3 text-[11px] font-bold text-[var(--color-primary)] outline-none"
                                    >
                                        <option value="">הוסף שדה לקבוצה</option>
                                        {available.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}
                                    </select>
                                ) : <p className="text-center text-[10px] font-bold text-[var(--color-text-muted)]">אין שדות נוספים להוספה</p>}
                            </div>
                        );
                    } : undefined}
                    renderBetweenSections={viewMode === 'edit' ? ({ sectionIndex }) => (
                        <button type="button" onClick={() => addSectionAfter(sectionIndex)} className="mx-auto flex h-8 items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-3 text-[11px] font-bold text-[var(--color-text-secondary)] transition hover:border-blue-500 hover:text-blue-400"><Icon name="plus" className="h-3.5 w-3.5" />הוסף קבוצת שדות</button>
                    ) : undefined}
                />
                </>
            )}
            </div>
        </div>
    );
};

export {
    normalizeSections as normalizeInquiryLayoutSections,
    sanitizeIds as sanitizeInquiryTableFieldIds
};
export default InquiryLayoutBuilder;
