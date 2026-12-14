import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import SystemFieldsCard from '../../inquiries/components/SystemFieldsCard.jsx';
import RoomFieldsCard from '../../inquiries/components/RoomFieldsCard.jsx';
import Icon from '../../../components/common/Icon.jsx';
import { useSessionStore } from '../../../store/session.store.js';
import { canEditCreationVisibility, normalizeIncidentDescriptionSettings } from '../../inquiries/domain/inquiryFormFields.js';
import { inquiryFieldDefault } from '../../inquiries/domain/inquiryDraftValues.js';
import { resolveCreationRoomFields } from '../../inquiries/layout/inquiryCreationLayout.js';
import { INQUIRY_WIDTH_GRID_SPANS } from '../../inquiries/layout/inquiryLayout.js';
import '../../../pages/NewInquiryPage/newInquiryLayout.css';
import '../../inquiries/components/roomFieldsCard.css';
import './inquiryCreationLayoutEditor.css';

const button = 'inquiry-control min-h-9 rounded-lg px-3 text-sm font-semibold disabled:opacity-50';
const title = 'עיצוב טופס פתיחת פנייה';
const noChange = () => {};

function Editor({ settings, commit, onClose }) {
    const base = useRef(settings.inquiryCreationLayout ?? null);
    const [draft, setDraft] = useState(base.current);
    const [visibilityChanges, setVisibilityChanges] = useState([]);
    const [deleted, setDeleted] = useState([]);
    const [confirmation, setConfirmation] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const dialog = useRef(null);
    const closeButton = useRef(null);
    const scrollport = useRef(null);
    const confirmationBack = useRef(null);
    const confirmationOpener = useRef(null);
    const dragged = useRef(null);
    const layoutDirty = JSON.stringify(draft) !== JSON.stringify(base.current);
    const dirty = deleted.length > 0 || visibilityChanges.length > 0 || layoutDirty;
    const deletedIds = new Set(deleted.map(field => field.id));
    const ordered = resolveCreationRoomFields(settings.fields.filter(field => !deletedIds.has(field.id)), draft?.room, { includeHidden: true });
    const dynamicFields = ordered.filter(field => field.id !== 'treatment');
    const fieldsById = new Map(settings.fields.map(field => [field.id, field]));
    const descriptionSettings = normalizeIncidentDescriptionSettings(settings.general, settings.fields);
    const fieldNames = new Map(dynamicFields.map(field => [field.id, field.name]));
    const visibilityById = new Map(visibilityChanges.map(change => [change.id, change.visible]));
    const isShown = field => visibilityById.get(field.id) ?? (field.showInNewInquiry !== false);
    fieldNames.set('treatment', 'אופן טיפול בפנייה');
    const displayName = useSessionStore(state => state.currentUser?.displayName);
    const values = { personalId: '', customerName: '', phone: '', priority: settings.general.defaultPriority, description: '', treatmentMode: '',
        ...Object.fromEntries(dynamicFields.map(field => [field.id, inquiryFieldDefault(field)])) };

    useLayoutEffect(() => {
        const element = dialog.current;
        const opener = document.activeElement;
        element.showModal();
        document.documentElement.classList.add('tamar-creation-modal-open');
        closeButton.current.focus({ preventScroll: true });
        scrollport.current.scrollTop = 0;
        return () => {
            element.close();
            document.documentElement.classList.remove('tamar-creation-modal-open');
            if (opener?.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);

    useLayoutEffect(() => {
        if (confirmation) confirmationBack.current?.focus({ preventScroll: true });
        else if (confirmationOpener.current) {
            const trigger = confirmationOpener.current;
            confirmationOpener.current = null;
            (trigger.isConnected && !trigger.disabled ? trigger : closeButton.current)?.focus({ preventScroll: true });
        }
    }, [confirmation]);

    const confirm = value => {
        confirmationOpener.current = document.activeElement;
        setConfirmation(value);
    };
    const placementFor = fields => ({ room: fields.map(({ id, width }) => ({ id, width })) });
    const change = room => { setDraft(placementFor(room)); setError(''); };
    const toggleVisibility = field => {
        const before = field.showInNewInquiry !== false;
        setVisibilityChanges(previous => previous.some(change => change.id === field.id)
            ? previous.filter(change => change.id !== field.id)
            : [...previous, { id: field.id, before, visible: !before }]);
        setError('');
    };
    const move = (id, index) => {
        const items = [...ordered];
        const from = items.findIndex(item => item.id === id);
        if (from < 0 || from === index || index < 0 || index >= items.length) return;
        items.splice(index, 0, ...items.splice(from, 1));
        change(items);
    };
    const requestClose = () => {
        if (saving) return;
        if (confirmation) setConfirmation('');
        else if (dirty) confirm('cancel');
        else onClose();
    };
    const save = async () => {
        setSaving(true);
        setError('');
        const placement = draft && (layoutDirty || deleted.length) ? placementFor(ordered) : draft;
        try { await commit('inquiryCreationLayout', base.current, placement, { deleted, visibilityChanges }); onClose(); }
        catch (failure) { setError(failure.message); setSaving(false); }
    };
    const decorateField = ({ id }, children) => {
        const index = ordered.findIndex(item => item.id === id);
        const name = fieldNames.get(id);
        const fixed = id === 'treatment';
        const definition = fieldsById.get(id);
        const canDelete = definition && !definition.locked && definition.ownerIntegration !== 'ITZI';
        const canToggleVisibility = canEditCreationVisibility(definition);
        const shown = fixed || isShown(definition);
        const up = `הקדמת ${name}`, down = `הזזת ${name} בהמשך`;
        const drag = {
            draggable: !saving && !confirmation,
            onDragStart: event => { dragged.current = id; event.dataTransfer.setData('text/plain', id); event.dataTransfer.effectAllowed = 'move'; },
            onDragEnd: () => { dragged.current = null; }
        };
        return <div className="tamar-creation-field" data-layout-field={id} data-hidden-in-form={!shown || undefined}
            data-visibility-control={canToggleVisibility || undefined}
            onDragOver={event => { if (dragged.current) event.preventDefault(); }}
            onDrop={event => {
                if (!dragged.current || confirmation || saving) return;
                event.preventDefault(); move(dragged.current, index); dragged.current = null;
            }}>
            <div className="tamar-creation-field-preview" inert="" aria-hidden="true">{children}</div>
            <div className="tamar-creation-tools">
                {fixed ? <span {...drag} className="tamar-creation-lock" title={`גרירת ${name}`}><Icon name="lock" />שדה קבוע</span>
                    : <details className="tamar-creation-width">
                        <summary {...drag} className="inquiry-control" title={`רוחב או גרירת ${name}`} aria-label={`רוחב או גרירת ${name}`}><Icon name="edit" /><span>עריכה</span></summary>
                        <select className="inquiry-input-surface" aria-label={`רוחב ${name}`} value={ordered[index].width} onChange={event => {
                            change(ordered.map(item => item.id === id ? { ...item, width: event.target.value } : item));
                            event.currentTarget.closest('details').open = false;
                        }}>
                            {Object.keys(INQUIRY_WIDTH_GRID_SPANS).map(option => <option key={option}>{option}</option>)}
                        </select>
                    </details>}
                <button type="button" className="inquiry-control" disabled={index === 0} onClick={() => move(id, index - 1)} title={up} aria-label={up}><Icon name="chevronDown" className="rotate-180" /></button>
                <button type="button" className="inquiry-control" disabled={index === ordered.length - 1} onClick={() => move(id, index + 1)} title={down} aria-label={down}><Icon name="chevronDown" /></button>
                {canToggleVisibility && <button type="button" className="inquiry-control tamar-creation-visibility"
                    aria-label={`הצגת ${name} בטופס פתיחת פנייה`} aria-pressed={shown}
                    title={shown ? `הסתרת ${name} בטופס פתיחת פנייה` : `הצגת ${name} בטופס פתיחת פנייה`}
                    onClick={() => toggleVisibility(definition)}><Icon name={shown ? 'eye' : 'eyeOff'} /></button>}
                {canDelete && <button type="button" className="inquiry-control tamar-creation-delete" onClick={() => confirm({ field: definition })}
                    aria-label={`מחיקת ${name}`} title={`מחיקת ${name}`}><Icon name="trash" /></button>}
            </div>
        </div>;
    };

    return createPortal(<dialog ref={dialog} dir="rtl" aria-labelledby="tamar-creation-title"
        className="tamar-creation-editor inquiry-page-surface inquiry-workspace"
        onCancel={event => { event.preventDefault(); requestClose(); }}>
        <header className="tamar-creation-header">
            <h2 id="tamar-creation-title" className="tamar-page-heading">{title}</h2>
            <button ref={closeButton} type="button" className={button} disabled={saving || Boolean(confirmation)} onClick={requestClose}
                aria-label="סגירת עורך הפריסה"><Icon name="close" /></button>
        </header>
        <fieldset ref={scrollport} disabled={saving || Boolean(confirmation)} className="inquiry-workspace__scroll">
            <div className="inquiry-room-form">
                <SystemFieldsCard inquiryId="TAMAR-00000000" fields={values} setField={noChange} templates={[]} setIsTemplateOpen={noChange}
                        incidentDescriptionSettings={descriptionSettings} openedBy={displayName} preview />
                <RoomFieldsCard fields={values} dynamicFields={dynamicFields} setField={noChange} placement={draft?.room}
                    decorateField={decorateField} requiredDone={0}
                    requiredTotal={4 + Number(descriptionSettings.required) + dynamicFields.filter(field => field.required && isShown(field)).length} preview />
            </div>
        </fieldset>
        {error && <p role="alert" className="tamar-creation-message text-[var(--color-danger-text)]">{error}</p>}
        {dirty && <span role="status" className="sr-only">יש שינויים שלא נשמרו</span>}
        <footer className="tamar-creation-footer">
            <button type="button" className={button} disabled={!draft || saving || Boolean(confirmation)} onClick={() => confirm('reset')}><Icon name="refresh" />איפוס עיצוב לברירת מחדל</button>
            <div>
                <button type="button" className={button} disabled={saving || Boolean(confirmation)} onClick={requestClose}>ביטול</button>
                <button type="button" className={`${button} tamar-creation-save`} disabled={!dirty || saving || Boolean(confirmation)} onClick={save}><Icon name="check" />שמירת שינויים</button>
            </div>
        </footer>
        {confirmation && <div className="tamar-creation-message flex flex-wrap items-center gap-2" role="group" aria-label="אישור שינוי תצורה">
            <p className="inquiry-primary-text">{confirmation.field ? `למחוק את השדה ${confirmation.field.name} עם שמירת השינויים?`
                : confirmation === 'reset' ? 'לשחזר את תצוגת ברירת המחדל?' : 'לסגור בלי לשמור את השינויים?'}</p>
            <button type="button" className={button} onClick={() => {
                if (confirmation === 'cancel') onClose();
                else {
                    if (confirmation.field) {
                        setDeleted([...deleted, confirmation.field]);
                        setVisibilityChanges(previous => previous.filter(change => change.id !== confirmation.field.id));
                        if (draft) change(ordered.filter(item => item.id !== confirmation.field.id));
                    } else setDraft(null);
                    setConfirmation('');
                }
            }}>אישור</button>
            <button ref={confirmationBack} type="button" className={button} onClick={() => setConfirmation('')}>חזרה לעריכה</button>
        </div>}
    </dialog>, document.fullscreenElement || document.body);
}

export default function InquiryCreationLayoutEditor({ settings, commit, disabled }) {
    const [open, setOpen] = useState(false);
    return <>
        <button type="button" className="inquiry-control tamar-creation-preview-button rounded-lg disabled:opacity-50"
            aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>
            <Icon name="eye" />תצוגה
        </button>
        {open && <Editor settings={settings} commit={commit} onClose={() => setOpen(false)} />}
    </>;
}
