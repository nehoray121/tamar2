import LiveDisplayPreview from './LiveDisplayPreview.jsx';
import TableColumnMenu from './TableColumnMenu.jsx';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import InquiryFormCanvas from '../../inquiries/layout/InquiryFormCanvas.jsx';
import InquiryFormField from '../../inquiries/layout/InquiryFormField.jsx';
import { inquiryDetailLayout, isDefaultInquiryDetailField } from '../../inquiries/layout/inquiryDetailLayout.js';
import {
    applyInquiryFieldWidth,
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
const fieldVisible = (field) => field?.active !== false && field?.visible !== false;
// This list comes from persisted room settings, never the editor draft.
const isDisplayField = (field) => field?.id && fieldVisible(field);
const normalizeWidth = (width, fallback = 'חצי רוחב') => widthOptions.includes(width) ? width : fallback;
const draggedFieldFromEvent = (event, fallback) => {
    try { return JSON.parse(event.dataTransfer.getData('application/x-tamar-layout-field')) || fallback; }
    catch { return fallback; }
};

const sampleValue = (field) => {
    if (field.type === 'time') return '09:30';
    if (field.type === 'checkboxes') return (field.options || []).slice(0,2);
    if (field.type === 'date') return '2026-07-29';
    if (field.type === 'multiselect') return (field.options || []).slice(0, 2);
    if (field.type === 'select') return field.options?.[0] || '';
    if (field.type === 'link') return field.linkConfig?.url || 'https://example.com';
    if (field.type === 'phone') return 'טלפון לדוגמה';
    if (field.id === 'customerId') return '123456789';
    if (field.id === 'status') return 'פתוחה';
    return 'ערך לדוגמה';
};

const sanitizeIds = (ids, fields) => {
    const valid = new Set(fields.map((field) => field.id));
    const seen = new Set();
    return (Array.isArray(ids) ? ids : []).filter((id) => valid.has(id) && !seen.has(id) && seen.add(id));
};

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
    <div className="flex h-6 items-center rounded-md bg-[var(--color-surface-muted)] p-0.5" aria-label={`רוחב ${field.name}`}>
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
                    className={join(
                        'h-5 rounded px-1.5 text-[9px] font-black transition focus:outline-none focus:ring-2 focus:ring-blue-400/40 disabled:cursor-not-allowed disabled:opacity-30',
                        width === option ? 'bg-blue-600 text-white shadow-sm' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'
                    )}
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
    canEditManagedFields,
    onDragStart,
    onDragEnd,
    onDrop,
    onKeyboardMove
}) => (
    <div
        className={join(
            'group min-w-0 rounded-lg bg-[var(--color-surface-muted)] ring-1 ring-inset transition [&_input]:h-8 [&_select]:h-8 [&_textarea]:min-h-[54px] [&_textarea]:py-1',
            item.visible ? 'ring-[var(--color-border)]' : 'opacity-55 ring-[var(--color-border-strong)]'
        )}
        data-testid={`layout-field-${field.id}`}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => onDrop(event, section.id, item.itemIndex)}
    >
        <div className="tamar-layout-field-toolbar flex min-h-9 flex-wrap items-center justify-between gap-1.5 px-2 py-1">
            <span className="tamar-layout-field-name min-w-0 text-right text-[12px] font-black text-[var(--color-text-primary)]" dir="auto">{field.name}</span>
            {isDefaultInquiryDetailField(field) && <span className="tamar-layout-default-badge" title="שדה ברירת מחדל — ניתן להזזה ולסידור, תמיד מוצג">ברירת מחדל</span>}
            <div className="tamar-layout-field-actions flex flex-wrap items-center gap-1">
                <button
                    type="button"
                    draggable={field.ownerIntegration !== 'ITZI' || canEditManagedFields}
                    disabled={field.ownerIntegration === 'ITZI' && !canEditManagedFields}
                    onDragStart={(event) => onDragStart(event, section.id, item.itemIndex, item.id)}
                    onDragEnd={onDragEnd}
                    onKeyDown={(event) => onKeyboardMove(event, section.id, item.id)}
                    className="flex h-6 w-6 cursor-grab items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-blue-400/40"
                    aria-label={`גרירת ${field.name}; חיצים למעלה ולמטה משנים סדר`}
                >
                    <Icon name="grip" className="h-4 w-4" />
                </button>
                <WidthSelector field={field} width={width} disabled={field.ownerIntegration === 'ITZI' && !canEditManagedFields} onChange={(nextWidth) => onWidth(section.id, item.id, nextWidth)} />
                {!isDefaultInquiryDetailField(field) && field.ownerIntegration !== 'ITZI' && <button
                    type="button"
                    onClick={() => onToggleVisible(section.id, item.id)}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-text-muted)] transition hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-blue-400/40"
                    title={item.visible ? 'הסתרה בתצוגת משתמש' : 'הצגה בתצוגת משתמש'}
                >
                    <Icon name={item.visible ? 'eye' : 'close'} className="h-3.5 w-3.5" />
                </button>}
                {!isDefaultInquiryDetailField(field) && !field.locked && (
                    <button
                        type="button"
                        onClick={() => onRemove(section.id, item.id)}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-text-muted)] transition hover:bg-red-500/10 hover:text-red-400 focus:outline-none focus:ring-2 focus:ring-red-400/40"
                        title="הסרה מהתצוגה בלבד"
                    >
                        <Icon name="trash" className="h-3.5 w-3.5" />
                    </button>
                )}
            </div>
        </div>
        <InquiryFormField field={field} value={sampleValue(field)} preview hideLabel />
    </div>
);

const TableLayoutEditor = ({ fields, tableFields, setSettings, canEditManagedFields = false }) => {
    const normalized = sanitizeIds(tableFields, fields).slice(0, 6);
    const byId = new Map(fields.map((field) => [field.id, field]));
    const managedReadOnly = id => byId.get(id)?.ownerIntegration === 'ITZI' && !canEditManagedFields;
    const available = fields.filter((field) => !normalized.includes(field.id) && !managedReadOnly(field.id));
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

    const update = (next) => setSettings((current) => ({ ...current, tableFields: sanitizeIds(next, fields).slice(0, 6) }));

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
        <section className="tamar-table-layout-panel">
            <header className="tamar-table-layout-header">
                <div>
                    <h3 className="text-[16px] font-black text-[var(--color-text-primary)]">שדות בשורת פנייה</h3>
                    <p className="mt-0.5 text-[11px] font-semibold leading-4 text-[var(--color-text-muted)]">שנו את סדר העמודות באמצעות כפתורי ההזזה או גרירת הכרטיסים.</p>
                </div>
                <div className="tamar-table-layout-toolbar">
                    <span className="tamar-table-layout-count">{normalized.length} מתוך 6 עמודות</span>
                    <TableColumnMenu
                        anchorRef={addColumnRef}
                        fields={available}
                        atLimit={normalized.length === 6}
                        onAdd={(id) => {
                            pendingFocus.current = normalized.length === 5 ? id + ':remove' : 'add';
                            update([...normalized, id]);
                        }}
                    />
                </div>
            </header>

            {/* Horizontal Cards Editor */}
            <div className="tamar-table-layout-cards">
                {normalized.map((id, index) => {
                    const field = byId.get(id);
                    if (!field) return null;
                    return (
                        <div
                            key={id}
                            draggable={!managedReadOnly(id)}
                            onDragStart={() => setDraggedIndex(index)}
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
                            <span className="w-full truncate text-center text-[13px] font-black text-[var(--color-text-primary)]" title={field.name}>
                                {field.name}
                            </span>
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
    const detailLayout = useMemo(() => inquiryDetailLayout({ ...settings, fields, sections }), [settings, fields, sections]);
    const displayFields = detailLayout.fields;
    const rowFields = useMemo(() => fields.filter(field => isDisplayField(field) && field.showInRow !== false), [fields]);
    const byId = useMemo(() => new Map(displayFields.map((field) => [field.id, field])), [displayFields]);
    const normalizedSections = detailLayout.sections;
    const assignedIds = useMemo(() => new Set(normalizedSections.flatMap((section) => section.fields.map((item) => item.id))), [normalizedSections]);
    const previewValues = useMemo(() => Object.fromEntries(displayFields.map((field) => [field.id, sampleValue(field)])), [displayFields]);

    const updateSections = (updater) => setSettings((current) => {
        const { fields: currentFields, sections: base } = inquiryDetailLayout(current);
        const next = typeof updater === 'function' ? updater(base, currentFields) : updater;
        return { ...current, sections: inquiryDetailLayout({ ...current, sections: next }).sections };
    });

    const updateWidth = (_sectionId, fieldId, width) => (byId.get(fieldId)?.ownerIntegration !== 'ITZI' || canEditManagedFields) && setSettings((current) => (
        applyInquiryFieldWidth({ ...current, sections: inquiryDetailLayout(current).sections }, fieldId,
            isCanonicalIncidentDescriptionField(byId.get(fieldId)) ? 'רוחב מלא' : normalizeWidth(width))
    ));

    const toggleVisible = (sectionId, fieldId) => updateSections((current) => current.map((section) => section.id === sectionId
        ? { ...section, fields: section.fields.map((item) => item.id === fieldId && !isDefaultInquiryDetailField(fieldId) && byId.get(fieldId)?.ownerIntegration !== 'ITZI' ? { ...item, visible: !item.visible } : item) }
        : section));

    const removeField = (sectionId, fieldId) => updateSections((current) => current.map((section) => section.id === sectionId
        ? { ...section, fields: section.fields.filter((item) => item.id !== fieldId || isDefaultInquiryDetailField(fieldId) || byId.get(fieldId)?.ownerIntegration === 'ITZI') }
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
                        <h2 className="text-[17px] font-black leading-5 text-[var(--color-text-primary)]">עריכת תצורת פנייה</h2>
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

            <LiveDisplayPreview key={surface} surface={surface} fields={surface === 'table' ? rowFields : displayFields} sections={normalizedSections} tableFields={tableFields} values={previewValues} general={settings.general} layout={detailLayout} />
            <div className="tamar-inquiry-layout-compact-v4 tamar-display-editor">
            {surface === 'table' ? (
                <TableLayoutEditor fields={rowFields} tableFields={tableFields} setSettings={setSettings} canEditManagedFields={canEditManagedFields} />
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
                    fields={displayFields}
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
                                <button type="button" disabled={section.fields.some(item => isDefaultInquiryDetailField(item) || byId.get(item.id)?.ownerIntegration === 'ITZI')} onClick={() => updateSections((current) => current.filter((item) => item.id !== section.id || item.fields.some(field => isDefaultInquiryDetailField(field) || byId.get(field.id)?.ownerIntegration === 'ITZI')))} className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-red-500/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40" aria-label="מחיקת קבוצת שדות" title={section.fields.some(item => isDefaultInquiryDetailField(item) || byId.get(item.id)?.ownerIntegration === 'ITZI') ? 'יש להעביר את שדות ברירת המחדל לקבוצה אחרת לפני מחיקת הקבוצה' : 'מחיקת קבוצת שדות'}><Icon name="trash" className="h-3.5 w-3.5" /></button>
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
