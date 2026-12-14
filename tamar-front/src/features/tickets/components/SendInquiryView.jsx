import React, { useCallback, useEffect, useRef, useState } from 'react';
import InquiryDestinationFields from '../../inquiries/components/InquiryDestinationFields.jsx';
import InquirySendButton from '../../inquiries/components/InquirySendButton.jsx';
import SubmissionGuidelinesDialog from '../../inquiries/components/SubmissionGuidelinesDialog.jsx';
import { guidelineFieldErrors, inquirySubmissionError } from '../../inquiries/domain/submissionGuidelines.js';
import { legacyInquiryFields } from '../../settings/constants/settingsDefaults.js';
import { DynamicField } from '../../inquiries/components/RoomFieldsCard.jsx';
import { isDependencyUnavailable, reconcileDependentDraft, requiredInquiryFieldIds } from '../../inquiries/domain/dependentRequiredness.js';
import { transferDestinationOptions } from '../../inquiries/domain/inquiryDestinationOptions.js';
import { acceptsInquiryFieldValue, inquiryFieldDefault } from '../../inquiries/domain/inquiryDraftValues.js';
import { firstCreationFieldError, isNewInquiryVisibleField, normalizeIncidentDescriptionSettings } from '../../inquiries/domain/inquiryFormFields.js';
import { inquirySystemControls } from '../../inquiries/domain/inquirySystemControls.js';
import InquiryFormCanvas from '../../inquiries/layout/InquiryFormCanvas.jsx';
import InquiryFormField from '../../inquiries/layout/InquiryFormField.jsx';
import { arrangeCreationFields } from '../../inquiries/layout/inquiryCreationLayout.js';
import { ticketsApi } from '../api/ticketsApi.js';
import { filledFieldValue } from '../../inquiries/domain/checkboxNotes.js';

const customerFields = [
    inquirySystemControls.customerId,
    { ...inquirySystemControls.customerName, maxLength: 200 },
    inquirySystemControls.phone
];
const priorityOption = { LOW: 'נמוכה-3', MEDIUM: 'בינונית-2', HIGH: 'גבוהה-1', CRITICAL: 'גבוהה-1' };
const messageClass = 'rounded-xl border border-red-400/25 bg-red-500/10 px-3 py-2 text-xs font-bold text-[var(--color-danger-text)]';
const secondaryButton = 'inquiry-control min-h-9 rounded-lg px-3 text-sm font-semibold disabled:opacity-50';

async function loadTargets(ticketId, signal) {
    const targets = [];
    for (let page = 1; ; page += 1) {
        const { data } = await ticketsApi.getTransferTargets(ticketId, { page, limit: 100 }, { signal });
        targets.push(...data.items);
        if (!data.pagination?.hasNextPage) return transferDestinationOptions(targets);
    }
}

function destinationDraft(settings, ticket) {
    const settingsFields = settings.fields;
    const treatment = { ...legacyInquiryFields.find(field => field.id === 'treatment'), ...settingsFields.find(field => field.id === 'treatment'), required: false };
    const customFields = [treatment, ...settingsFields.filter(isNewInquiryVisibleField)];
    const description = normalizeIncidentDescriptionSettings(settings.general, settingsFields);
    const systemFields = [
        inquirySystemControls.priority,
        ...customerFields,
        { ...inquirySystemControls.description, name: description.label, required: description.required }
    ];
    const source = ticket.fieldValues || {};
    const values = {
        // Dependencies use the same priority labels as the new-inquiry form.
        priority: priorityOption[ticket.priority] || '',
        description: ticket.description || ''
    };
    for (const field of [...customerFields, ...customFields]) {
        const value = source[field.id];
        const optional = { ...field, required: false };
        values[field.id] = acceptsInquiryFieldValue(field, value)
            && !firstCreationFieldError([optional], { [field.id]: value })
            ? value : inquiryFieldDefault(field);
    }
    return { systemFields, customFields, layout: settings.inquiryCreationLayout, values: reconcileDependentDraft(customFields, values) };
}

function DestinationForm({ ticket, room, draft, saving, onDraft, onRetry, showErrors }) {
    const [errorMessage, setErrorMessage] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        ticketsApi.getTransferTargetSettings(ticket.id, room.id, { signal: controller.signal }).then(({ data }) => {
            if (controller.signal.aborted) return;
            if (data?.value?.roomId !== room.id || !Array.isArray(data.value.fields)) {
                throw new Error('השרת החזיר תצורת שדות שאינה תואמת לחדר היעד.');
            }
            onDraft({ roomId: room.id, ticketVersion: ticket.version, ...destinationDraft(data.value, ticket) });
        }).catch(error => {
            if (!controller.signal.aborted) setErrorMessage(error.message || 'לא ניתן לטעון את שדות חדר היעד.');
        });
        return () => controller.abort();
    }, [ticket, room, onDraft]);

    if (errorMessage) return <div className={messageClass} role="alert">
        {errorMessage} <button type="button" className={secondaryButton} onClick={onRetry}>טעינה מחדש</button>
    </div>;
    if (!draft) return <p role="status" className="inquiry-muted-text">טוען את שדות חדר היעד…</p>;

    const { systemFields, customFields, layout, values } = draft;
    const setField = (id, value) => {
        onDraft({ ...draft, values: reconcileDependentDraft(customFields, { ...values, [id]: value }) });
    };
    const fields = [...systemFields, ...customFields];
    const fieldsById = new Map(fields.map(field => [field.id, field]));
    const sections = [
        { id: 'system', title: 'שדות מערכת', fields: systemFields },
        { id: 'room', title: 'שדות חדר היעד', fields: arrangeCreationFields(customFields, layout?.room) }
    ];
    return (
        <fieldset disabled={saving} className="inquiry-transfer-form min-w-0" aria-label="טופס חדר היעד">
            <InquiryFormCanvas fields={fields} sections={sections} compact connectedSections renderField={({ field }) => (
                field.id === 'priority' || field.id === 'description'
                    ? <InquiryFormField field={field} value={field.id === 'priority' ? ticket.priority : values[field.id]} />
                    : <DynamicField field={field} value={values[field.id]} onChange={setField} values={values} fieldsById={fieldsById} enhancedSelect showErrors={showErrors} />
            )} />
        </fieldset>
    );
}

export default function SendInquiryView({ ticket, onTransferred, onCancel, onPendingChange }) {
    const [environments, setEnvironments] = useState(null);
    const [catalogError, setCatalogError] = useState('');
    const [catalogAttempt, setCatalogAttempt] = useState(0);
    const [selection, setSelection] = useState({});
    const [formAttempt, setFormAttempt] = useState(0);
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [draft, setDraft] = useState(null);
    const [guidelinesDialog, setGuidelinesDialog] = useState(null);
    const inFlight = useRef(false);
    const currentView = useRef(true);
    const [sourceTicket] = useState(ticket);
    const updateDraft = useCallback(next => {
        setDraft(next);
        setError('');
    }, []);

    useEffect(() => {
        currentView.current = true;
        return () => { currentView.current = false; };
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        setCatalogError('');
        loadTargets(ticket.id, controller.signal).then(options => {
            if (!controller.signal.aborted) setEnvironments(options);
        }).catch(loadError => {
            if (!controller.signal.aborted) setCatalogError(loadError.message || 'לא ניתן לטעון את יעדי השליחה.');
        });
        return () => controller.abort();
    }, [ticket.id, catalogAttempt]);

    const selectedEnvironment = environments?.find(item => item.id === selection.environmentId);
    const selectedSubEnvironment = selectedEnvironment?.subEnvironments.find(item => item.id === selection.subEnvironmentId);
    const selectedRoom = selectedSubEnvironment?.rooms.find(item => item.id === selection.roomId);
    const select = next => {
        if (inFlight.current || (next.environmentId === selection.environmentId
            && next.subEnvironmentId === selection.subEnvironmentId && next.roomId === selection.roomId)) return;
        setDraft(null);
        setGuidelinesDialog(null);
        setError('');
        setSelection(next);
    };
    const destinationSelection = {
        environments, selectedEnvironment, selectedSubEnvironment, selectedRoom,
        setEnvironmentId: environmentId => select({ environmentId }),
        setSubEnvironmentId: subEnvironmentId => select({ environmentId: selection.environmentId, subEnvironmentId }),
        setRoomId: roomId => select({ ...selection, roomId })
    };

    const formReady = Boolean(selectedRoom && draft?.roomId === selectedRoom.id);
    const submitTransfer = async (guidelinesVersion) => {
        if (inFlight.current || !formReady) return;
        const { systemFields, customFields, values, roomId, ticketVersion } = draft;
        if (ticket.version !== ticketVersion) {
            setError('הפנייה השתנתה. יש לחזור לפרטי הפנייה ולפתוח מחדש את לשונית השליחה.');
            return;
        }
        const editable = [...customerFields, ...customFields.filter(field => field.type !== 'link')];
        const missing = requiredInquiryFieldIds([...systemFields, ...customFields.filter(field => field.type !== 'link')], values)
            .find(id => !filledFieldValue(values[id]));
        const typedError = firstCreationFieldError(editable, values);
        if (missing || typedError || reason.trim().length < 3) {
            setError(missing ? `יש למלא ${[...systemFields, ...customFields].find(field => field.id === missing).name}.`
                : typedError || 'יש להזין סיבת העברה באורך של שלושה תווים לפחות.');
            return;
        }
        const fieldValues = Object.fromEntries(editable.filter(field => !isDependencyUnavailable(field, values))
            .map(field => [field.id, customerFields.includes(field) ? values[field.id].trim() : values[field.id]]));
        inFlight.current = true;
        setSaving(true);
        setError('');
        onPendingChange(true);
        try {
            if (!guidelinesVersion) {
                const response = await ticketsApi.getTransferTargetSettings(ticket.id, roomId);
                if (!currentView.current) return;
                if (response.data?.value?.roomId !== roomId) throw new Error('השרת החזיר הגדרות לחדר אחר.');
                const settings = response.data.value;
                const updated = destinationDraft(settings, sourceTicket);
                if (JSON.stringify([systemFields, customFields]) !== JSON.stringify([updated.systemFields, updated.customFields])) {
                    const retained = Object.fromEntries([...customerFields, ...updated.customFields]
                        .filter(field => acceptsInquiryFieldValue(field, values[field.id])).map(field => [field.id, values[field.id]]));
                    setDraft({ ...draft, ...updated, values: reconcileDependentDraft(updated.customFields, { ...updated.values, ...retained }) });
                    setError('טופס חדר היעד עודכן. בדקו את השדות לפני השליחה.');
                    return;
                }
                const guidelines = settings.submissionGuidelines;
                if (guidelines?.items.length) {
                    setGuidelinesDialog({ guidelines, errors: guidelineFieldErrors(guidelines, {
                        ...fieldValues, priority: ticket.priority, description: ticket.description
                    }) });
                    return;
                }
            }
            setGuidelinesDialog(null);
            const { data } = await ticketsApi.initiateTransfer(ticket.id, {
                destinationRoomId: roomId, reason: reason.trim(), fieldValues, guidelinesVersion
            }, ticketVersion, { notifyOnError: false });
            if (currentView.current) onTransferred(data);
        } catch (failure) {
            if (currentView.current) {
                setError(inquirySubmissionError(failure, 'לא ניתן להעביר את הפנייה.'));
            }
        } finally {
            onPendingChange(false);
            if (currentView.current) {
                inFlight.current = false;
                setSaving(false);
            }
        }
    };

    return (
        <div className="space-y-4">
            <div className="inquiry-panel rounded-xl shadow-sm">
                {catalogError ? <div className={messageClass} role="alert">{catalogError} <button type="button" className={secondaryButton}
                    onClick={() => setCatalogAttempt(attempt => attempt + 1)}>טעינה מחדש</button></div>
                    : !environments ? <p role="status" className="inquiry-room-hierarchy">טוען את יעדי השליחה…</p>
                        : environments.length ? <InquiryDestinationFields selection={destinationSelection} disabled={saving} className="md:grid-cols-3" />
                            : <p role="status" className="inquiry-room-hierarchy">אין חדרי יעד זמינים</p>}
                <label className="inquiry-room-hierarchy__field px-3 pb-3">
                    סיבת העברה *
                    <input value={reason} onChange={event => { setReason(event.target.value); setError(''); }} disabled={saving} maxLength={5000}
                        className="inquiry-input-surface h-9 w-full rounded-lg px-3 text-xs font-semibold" placeholder="הסיבה להעברת הפנייה" />
                </label>
            </div>
            {selectedRoom && <DestinationForm key={`${selectedRoom.id}:${formAttempt}`} ticket={sourceTicket} room={selectedRoom} showErrors={Boolean(error)}
                draft={formReady ? draft : null} saving={saving} onDraft={updateDraft} onRetry={() => setFormAttempt(attempt => attempt + 1)} />}
            {error && <div role="alert" className={messageClass}>{error}</div>}
            <div className="flex justify-center gap-2 border-t border-[var(--color-border)] pt-3">
                <InquirySendButton disabled={!formReady} busy={saving} onClick={() => submitTransfer()}>שליחת הפנייה</InquirySendButton>
                <button type="button" className={secondaryButton} disabled={saving} onClick={onCancel}>ביטול</button>
            </div>
            {guidelinesDialog && <SubmissionGuidelinesDialog {...guidelinesDialog} busy={saving}
                onBack={() => setGuidelinesDialog(null)} onConfirm={submitTransfer} />}
        </div>
    );
}
