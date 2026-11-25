import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/common/Icon.jsx';
import InquiryDrawerShell from '../../inquiries/components/InquiryDrawerShell.jsx';
import InquiryFormCanvas from '../../inquiries/layout/InquiryFormCanvas.jsx';
import InquiryFormField from '../../inquiries/layout/InquiryFormField.jsx';
import { DynamicField } from '../../inquiries/components/RoomFieldsCard.jsx';
import { itziApi } from '../api/itziApi.js';
import { createIntakeDraft, intakeDependencyValues, intakeDraftError, intakeReviewFields, INTAKE_STATUS_LABELS, updateIntakeDraft } from '../domain/intakePresentation.js';
import { subscribeItziRealtime } from '../../tickets/boards/realtime/boardSocket.js';
import { ticketsApi } from '../../tickets/api/ticketsApi.js';
import { adaptTicketListItem } from '../../tickets/domain/ticketListAdapter.js';
import TicketModal from '../../../pages/TicketListPage/TicketModal.jsx';
import { useSessionStore } from '../../../store/session.store.js';
import '../itzi.css';
import { OperationsActivityProvider, OperationsActivityIndicator } from '../operations/OperationsActivity.jsx';
import { useOperationsReports } from '../operations/OperationsReports.jsx';
import { ItziRequestContext } from './ItziRequestContext.jsx';

const formatDate = value => value ? new Date(value).toLocaleString('he-IL') : 'לא זמין';
const buttonClass = 'inquiry-control inline-flex min-h-9 items-center justify-center gap-2 rounded-xl px-3 py-2 text-[12px] font-black disabled:cursor-not-allowed disabled:opacity-50';
const errorText = error => error?.status === 409
    ? 'הבקשה, השדות או יעד הקליטה השתנו. יש לרענן ולבדוק את הגרסה העדכנית לפני פעולה נוספת.'
    : [401, 403, 404].includes(error?.status)
        ? 'הבקשה אינה זמינה בהרשאות הנוכחיות. ייתכן שיעד הקליטה או ההרשאות השתנו.'
        : error?.status === 422 ? 'יש להשלים או לתקן את השדות לפני האישור.'
            : error?.message || 'לא ניתן להשלים את הפעולה. אפשר לנסות שוב.';

function IntakeReviewContent({ intakeId, onClose, onChanged, guided }) {
    const operationsTarget = { type: 'intake', id: intakeId };
    const operationsReports = useOperationsReports(operationsTarget);
    const [reportUploading, setReportUploading] = useState(false);
    const [bindingBusy, setBindingBusy] = useState(false);
    const knownRooms = useSessionStore(state => state.organizationHierarchy?.rooms || []);
    const [intake, setIntake] = useState(null);
    const [draft, setDraft] = useState(null);
    const [savedDraft, setSavedDraft] = useState('');
    const [preservedLocalDraft, setPreservedLocalDraft] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [stale, setStale] = useState(false);
    const [error, setError] = useState('');
    const [fieldErrors, setFieldErrors] = useState(null);
    const [notice, setNotice] = useState('');
    const [reason, setReason] = useState('');
    const [rejecting, setRejecting] = useState(false);
    const [linkedTicket, setLinkedTicket] = useState(null);
    const root = useRef(null);
    const requestRef = useRef(null);
    const draftRef = useRef(null);
    const savedRef = useRef('');
    const currentRef = useRef(null);
    const mountedRef = useRef(true);
    draftRef.current = draft;
    savedRef.current = savedDraft;
    currentRef.current = intake;
    const dirty = draft && JSON.stringify(draft) !== savedDraft;
    const roomName = knownRooms.find(room => String(room.backendId || room.id) === String(intake?.roomId))?.name;

    const accept = useCallback((value, { preserve = false } = {}) => {
        if (preserve && draftRef.current && JSON.stringify(draftRef.current) !== savedRef.current) {
            setPreservedLocalDraft(draftRef.current);
            setNotice('הגרסה העדכנית נטענה. השינויים המקומיים שלא נשמרו מוצגים בנפרד להעתקה ובדיקה; הם לא הוחלו אוטומטית.');
        }
        const next = createIntakeDraft(value);
        draftRef.current = next; savedRef.current = JSON.stringify(next); currentRef.current = value;
        setIntake(value); setDraft(next); setSavedDraft(JSON.stringify(next));
        setStale(false); setLoading(false);
    }, []);

    const load = useCallback(async ({ preserve = false } = {}) => {
        requestRef.current?.abort();
        const controller = new AbortController(); requestRef.current = controller;
        setLoading(true); setStale(true); setError(''); setFieldErrors(null);
        try {
            const response = await itziApi.getIntake({ id: intakeId, signal: controller.signal });
            if (!controller.signal.aborted && mountedRef.current) accept(response.data, { preserve });
        } catch (nextError) {
            if (controller.signal.aborted || !mountedRef.current) return;
            setError(errorText(nextError));
            if ([401, 403, 404].includes(nextError.status)) {
                setIntake(null); setDraft(null); setPreservedLocalDraft(null);
            }
        } finally { if (!controller.signal.aborted && mountedRef.current) setLoading(false); }
    }, [intakeId, accept]);

    useEffect(() => {
        mountedRef.current = true;
        load();
        return () => { mountedRef.current = false; requestRef.current?.abort(); };
    }, [load]);

    useEffect(() => subscribeItziRealtime({
        onInvalidate: payload => {
            const current = currentRef.current;
            if (current && payload.environmentId && String(current.environmentId) !== String(payload.environmentId)) return;
            load({ preserve: true });
        }
    }), [load]);

    useEffect(() => {
        const previous = document.activeElement;
        if (guided || linkedTicket || operationsReports.previewOpen) return undefined;
        const focusable = () => [...(root.current?.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]') || [])]
            .filter(element => element.getClientRects().length > 0);
        if (!root.current?.contains(document.activeElement)) focusable()[0]?.focus();
        const trap = event => {
            if (event.key !== 'Tab') return;
            const elements = focusable(); const first = elements[0]; const last = elements.at(-1);
            if (!first) { event.preventDefault(); return; }
            if (event.shiftKey && (document.activeElement === first || !root.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || !root.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', trap);
        return () => { document.removeEventListener('keydown', trap); previous?.focus?.(); };
    }, [guided, linkedTicket, operationsReports.previewOpen]);

    const fields = useMemo(() => intakeReviewFields(intake?.fields || []), [intake?.fields]);
    const byId = useMemo(() => new Map(fields.map(field => [field.id, field])), [fields]);
    const sections = useMemo(() => [
        { id: 'itzi-request', title: 'פרטי הבקשה לאישור', fields: fields.slice(0, 5).map(field => ({ id: field.id, width: field.width || 'חצי רוחב' })) },
        { id: 'itzi-room-fields', title: 'שדות חדר ונתוני IT-Zi', fields: fields.slice(5).map(field => ({ id: field.id, width: field.width || 'חצי רוחב' })) }
    ], [fields]);
    const values = { ...draft?.fieldValues, description: draft?.description || '', priority: 'LOW' };
    const canEdit = intake?.status === 'PENDING' && intake?.capabilities?.canReview && !busy && !bindingBusy && !stale && !loading && !reportUploading;

    const changed = value => {
        onChanged?.(value);
        window.dispatchEvent(new CustomEvent('tamar:itzi-invalidated', { detail: { environmentId: value.environmentId, roomId: value.roomId } }));
    };

    const mutate = async action => {
        if (guided || !intake || busy || bindingBusy || stale || loading) return;
        if (action === 'approve') {
            const validation = intakeDraftError(draft, fields);
            if (validation) { setError(validation); return; }
        }
        if (action === 'reject' && !reason.trim()) { setError('יש להזין סיבת דחייה.'); return; }
        setBusy(true); setError(''); setFieldErrors(null); setNotice('');
        const input = { expectedVersion: intake.version, routingVersion: intake.routingVersion,
            ...(action === 'reject' ? { reason: reason.trim() } : { reviewDraft: draft }) };
        try {
            const response = await itziApi[action === 'save' ? 'saveDraft' : action]({ id: intakeId, input });
            if (!mountedRef.current) return;
            accept(response.data); setPreservedLocalDraft(null); setRejecting(false);
            setNotice(action === 'approve' ? 'הבקשה אושרה ונוצרה פנייה בתמר.' : action === 'reject' ? 'הבקשה נדחתה.' : 'הטיוטה נשמרה.');
            changed(response.data);
        } catch (nextError) {
            if (!mountedRef.current) return;
            setError(errorText(nextError)); setFieldErrors(nextError.fieldErrors);
            if (nextError.status === 409) setStale(true);
            if ([401, 403, 404].includes(nextError.status)) { setIntake(null); setDraft(null); setPreservedLocalDraft(null); }
        } finally { if (mountedRef.current) setBusy(false); }
    };

    const openLinked = async () => {
        setBusy(true); setError('');
        try {
            // The normal Ticket API checks current destination access before its viewer opens.
            const response = await ticketsApi.get(intake.linkedInquiryId);
            if (mountedRef.current) setLinkedTicket(adaptTicketListItem(response.data));
        } catch (nextError) { if (mountedRef.current) setError(errorText(nextError)); }
        finally { if (mountedRef.current) setBusy(false); }
    };

    return createPortal(
        <div className={`itzi-review-root fixed inset-0 z-[180] ${linkedTicket ? 'invisible pointer-events-none' : ''}`} ref={root} role="dialog" aria-modal={!linkedTicket ? 'true' : undefined} aria-hidden={Boolean(linkedTicket)} aria-label="בדיקת בקשת IT-Zi" data-testid="intake-review-dialog" dir="rtl">
            <InquiryDrawerShell open onClose={linkedTicket ? () => setLinkedTicket(null) : busy || bindingBusy ? () => {} : onClose} title="בדיקת בקשת IT-Zi" subtitle={intake?.externalRequestId} icon="inbox"
                widthClass="itzi-review-panel" bodyClassName="overflow-y-auto p-3"
                headerMeta={intake && <span className="flex flex-wrap items-center gap-2 text-xs font-black">{INTAKE_STATUS_LABELS[intake.status]}<OperationsActivityIndicator target={operationsTarget} detailed /></span>}
                footer={<div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold inquiry-muted-text">{busy ? 'שומר…' : dirty ? 'שינויים שלא נשמרו' : 'המקור נשמר ללא שינוי'}</span>
                    <div className="flex flex-wrap gap-2">
                        {intake?.linkedInquiryId && intake.capabilities?.canOpenLinkedInquiry && <button type="button" className={buttonClass} disabled={busy || bindingBusy} onClick={openLinked} data-testid="intake-open-linked">פתיחת פנייה {intake.linkedInquiryNumber}</button>}
                        {intake?.status === 'PENDING' && <>
                            {intake.capabilities?.canReject && <button type="button" className={buttonClass} disabled={busy || bindingBusy || stale || loading} onClick={() => setRejecting(value => !value)} data-testid="intake-reject">דחייה</button>}
                            {intake.capabilities?.canReview && <button type="button" data-learning-anchor="intake-review" className={buttonClass} disabled={!canEdit} onClick={() => mutate('save')} data-testid="intake-save-draft">שמירת טיוטה</button>}
                            {intake.capabilities?.canApprove && <button type="button" className={`${buttonClass} !bg-blue-600 !text-white`} disabled={!canEdit || intake.routeStatus !== 'RESOLVED'} onClick={() => mutate('approve')} data-testid="intake-approve"><Icon name="check" className="h-4 w-4" />אישור ויצירת פנייה</button>}
                        </>}
                    </div>
                </div>}>
                {error && <div role="alert" className="mb-3 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm font-bold text-red-700 dark:text-red-200">
                    {error}
                    {fieldErrors && <pre className="mt-2 whitespace-pre-wrap break-words text-xs">{JSON.stringify(fieldErrors, null, 2)}</pre>}
                    <button type="button" className="mr-3 underline" disabled={busy || loading} onClick={() => load({ preserve: true })}>רענון הבקשה</button>
                </div>}
                {notice && <p role="status" className="mb-3 rounded-lg bg-[var(--color-primary-soft)] p-3 text-xs font-bold">{notice}</p>}
                {loading && <p role="status" className="p-4 text-center text-sm font-bold">טוען בקשה…</p>}
                {intake && draft && !loading && <>
                    <div className="mb-3 grid gap-2 text-xs font-semibold inquiry-secondary-text sm:grid-cols-2">
                        <div className="break-words">כותרת המקור: {intake.rawPayload?.subject}</div>
                        <div>התקבלה: {formatDate(intake.receivedAt)}</div>
                        <div>יעד: {intake.roomName || roomName || intake.roomId || 'ממתינה להגדרת יעד'}</div>
                        {!intake.requestContext && <div>קישור לזהות חיצונית: {intake.identityLinked ? 'מאומת' : 'טרם הושלם'}</div>}
                        <div>דחיפות אפקטיבית: נמוכה</div>
                        <div>דחיפות שדווחה: {intake.rawPayload?.priority || 'לא דווחה'}</div>
                    </div>
                    <ItziRequestContext key={intakeId} context={intake.requestContext} disabled={busy || stale || loading || reportUploading} onBusyChange={setBindingBusy}
                        onRefresh={() => load({ preserve: true })} onChanged={context => { setIntake(current => current && ({ ...current, version: context.intakeVersion, identityLinked: context.requesterVerification.status === 'VERIFIED', requestContext: context })); onChanged?.(context); }} />
                    {intake.routeStatus !== 'RESOLVED' && <p className="mb-3 rounded-lg bg-amber-500/10 p-3 text-xs font-bold" role="status">הבקשה ממתינה להגדרת יעד. מנהל־על יכול לבחור חדר קליטה בניהול הסביבה.</p>}
                    {intake.linkedInquiryId && !intake.capabilities?.canOpenLinkedInquiry && <p className="mb-3 rounded-lg bg-[var(--color-surface-muted)] p-3 text-xs font-bold">נוצרה פנייה {intake.linkedInquiryNumber}. אין כרגע הרשאה לצפות בפנייה בחדר היעד.</p>}
                    {rejecting && <div className="mb-3 rounded-xl border border-red-400/40 p-3">
                        <label htmlFor="itzi-reject-reason" className="mb-2 block text-xs font-black">סיבת דחייה פנימית</label>
                        <textarea id="itzi-reject-reason" data-testid="intake-rejection-reason" className="inquiry-input-surface w-full rounded-lg p-2" value={reason} maxLength={2000} onChange={event => setReason(event.target.value)} />
                        <button type="button" className={buttonClass} disabled={busy || stale || !reason.trim()} onClick={() => mutate('reject')} data-testid="intake-confirm-reject">אישור דחייה</button>
                    </div>}
                    <InquiryFormCanvas fields={fields} sections={sections} values={values} compact
                        renderFieldFooter={item => { const link = operationsReports.renderFieldFooter(item); const upload = item.field.id === 'description' && intake?.status === 'PENDING' && operationsReports.renderUploader('ISSUE_REPORT', { disabled: busy || stale || loading, onBusyChange: setReportUploading }); return link || upload ? <>{link}{upload}</> : null; }}
                        renderField={({ field }) => canEdit && field.id !== 'priority'
                            ? <DynamicField field={field} value={values[field.id]} values={intakeDependencyValues(values)} fieldsById={byId} onChange={(id, value) => setDraft(current => updateIntakeDraft(current, fields, id, value))} />
                            : <InquiryFormField field={field} value={values[field.id]} />} />
                    {preservedLocalDraft && <details className="mt-3 rounded-xl border border-amber-400/40 p-3" open><summary className="cursor-pointer text-xs font-black">שינויים מקומיים שלא הוחלו</summary><pre className="mt-2 whitespace-pre-wrap break-words text-xs">{JSON.stringify(preservedLocalDraft, null, 2)}</pre></details>}
                    <details className="mt-3 rounded-xl border border-[var(--color-border)] p-3"><summary className="cursor-pointer text-xs font-black">נתוני המקור המלאים</summary><pre className="mt-2 whitespace-pre-wrap break-words text-xs" dir="auto">{JSON.stringify(intake.rawPayload, null, 2)}</pre></details>
                    {Boolean(intake.preservedDrafts?.length) && <details className="mt-3 rounded-xl border border-[var(--color-border)] p-3"><summary className="cursor-pointer text-xs font-black">טיוטות ושדות שנשמרו מחדרים קודמים ({intake.preservedDrafts.length})</summary><pre className="mt-2 whitespace-pre-wrap break-words text-xs" dir="auto">{JSON.stringify(intake.preservedDrafts, null, 2)}</pre></details>}
                    {Boolean(intake.audit?.length) && <details className="mt-3 rounded-xl border p-3"><summary>היסטוריית פעולות</summary>
                        <ol>{intake.audit.map((entry, index) => <li key={entry.version || index}>
                            {{ RECEIVED: 'קליטה מ־IT-Zi', DRAFT: 'עדכון טיוטה', APPROVE: 'אישור בקשה', REJECT: 'דחיית בקשה',
                                REQUESTER_BINDING_REVOKED: 'ביטול שיוך פונה', REQUESTER_BINDING_VERIFIED: 'אימות שיוך פונה' }[entry.action] || entry.action}
                            {' · '}{entry.action === 'RECEIVED' ? 'מערכת' : entry.actorDisplayName || 'פרטי המבצע לא נשמרו'}
                            {' · '}{new Date(entry.at).toLocaleString('he-IL')}
                        </li>)}</ol></details>}
                    {Boolean(intake.routeHistory?.length) && <details className="mt-3 rounded-xl border border-[var(--color-border)] p-3"><summary className="cursor-pointer text-xs font-black">היסטוריית שינוי יעד</summary><pre className="mt-2 whitespace-pre-wrap break-words text-xs" dir="auto">{JSON.stringify(intake.routeHistory, null, 2)}</pre></details>}
                    {intake.rejectionReason && <p className="mt-3 whitespace-pre-wrap break-words text-xs font-bold">סיבת דחייה: {intake.rejectionReason}</p>}
                </>}
            </InquiryDrawerShell>
            {linkedTicket && <TicketModal ticket={linkedTicket} viewType={linkedTicket.status === 'closed' ? 'history' : 'open'} onClose={() => setLinkedTicket(null)} onUpdated={() => {}} />}
            {operationsReports.viewer}
        </div>, document.body
    );
}

export default function IntakeReviewDialog(props) {
    return <OperationsActivityProvider targets={props.guided ? [] : [{ type: 'intake', id: props.intakeId }]}><IntakeReviewContent key={props.intakeId} {...props} /></OperationsActivityProvider>;
}
