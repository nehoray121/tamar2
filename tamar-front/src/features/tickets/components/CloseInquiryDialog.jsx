import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/common/Icon.jsx';
import { closeInquiryService } from '../services/closeInquiryService.js';
import { notificationSoundService } from '../services/notificationSoundService.js';
import { closureSummaryError } from '../domain/closureSummary.js';
import { useOperationsReports } from '../../itzi/operations/OperationsReports.jsx';
import { currentTreatmentReport, sameReportReference } from '../../itzi/operations/operationsReportCommands.js';

const CloseInquiryContent = ({ ticket, closeSound = 'off', onClose, onClosed }) => {
    const [summary, setSummary] = useState('');
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [uploading, setUploading] = useState(false), [treatmentReport, setTreatmentReport] = useState(null);
    const [expectedVersion] = useState(() => ticket.ticketVersion ?? ticket.version);
    const currentSound = useRef(closeSound);
    currentSound.current = closeSound;
    const sending = useRef(false), uploadBusy = useRef(false), summaryInput = useRef(null), active = useRef(true);
    const uploadStateChanged = value => { uploadBusy.current = value; setUploading(value); };
    const target = { type: 'inquiry', id: ticket.ticketId || ticket.id };
    const reports = useOperationsReports(target);
    const current = currentTreatmentReport(reports.items, reports.metadata?.currentCycle);
    const selectedStale = treatmentReport && !sameReportReference(treatmentReport, current);
    useEffect(() => { active.current = true; const previous = document.activeElement; summaryInput.current?.focus(); return () => { active.current = false; previous?.focus?.({ preventScroll: true }); }; }, []);
    const dismiss = () => { if (!sending.current && !uploadBusy.current) onClose(); };
    const keyboard = event => {
        if (event.key === 'Escape') { event.stopPropagation(); dismiss(); }
        if (event.key !== 'Tab' || reports.previewOpen) return;
        const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled),textarea:not(:disabled),input:not(:disabled):not([type=file]),[tabindex="0"]')].filter(element => element.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };

    const submit = async () => {
        if (sending.current || uploadBusy.current) return;
        const validationError = closureSummaryError(summary);
        if (validationError) {
            setError(validationError);
            return;
        }
        if (selectedStale) { setError('גרסת קובץ הטיפול שבחרתם השתנתה. בחרו במפורש את הגרסה הנוכחית או המשיכו ללא קובץ.'); return; }
        sending.current = true;
        setSubmitting(true);
        setError('');
        const preparedSound = notificationSoundService.prepare(closeSound);
        try {
            const closedTicket = await closeInquiryService.closeInquiry(target.id, { summary, treatmentReport }, expectedVersion);
            if (!active.current) return;
            void notificationSoundService.play(currentSound.current, preparedSound);
            onClosed?.(closedTicket);
            onClose();
        } catch (err) {
            if (active.current) setError(err.message || 'סגירת הפנייה נכשלה');
        } finally {
            sending.current = false; if (active.current) setSubmitting(false);
        }
    };

    return createPortal(
        <div data-tamar-inquiry-layer="close" className="inquiry-backdrop fixed inset-0 z-[100] flex items-center justify-center p-4" dir="rtl" onMouseDown={dismiss} onKeyDown={keyboard}>
            <div role="dialog" aria-modal="true" aria-label="סגירת פנייה" data-testid="close-inquiry-dialog" className="inquiry-overlay-panel max-h-[calc(100dvh-32px)] w-full max-w-md overflow-y-auto rounded-2xl p-4" onMouseDown={(event) => event.stopPropagation()}>
                <div className="mb-4 flex items-center justify-between">
                    <button type="button" onClick={dismiss} disabled={submitting || uploading} aria-label="ביטול סגירת פנייה" className="inquiry-control flex h-8 w-8 items-center justify-center rounded-lg p-0 inquiry-muted-text">
                        <Icon name="close" className="h-4 w-4" />
                    </button>
                    <h3 className="text-base font-black inquiry-primary-text">סגירת פנייה {ticket?.displayId || ticket?.ticketId || ticket?.id}</h3>
                </div>
                <label className="block text-sm font-black inquiry-primary-text">
                    סיכום טיפול / פתרון
                    <textarea ref={summaryInput} value={summary} disabled={submitting} onChange={(event) => setSummary(event.target.value)} className="inquiry-input-surface mt-2 h-28 w-full resize-none rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500" placeholder="תארו מה בוצע ואיך נסגרה הפנייה" />
                </label>
                <p className="mt-2 text-xs inquiry-muted-text">סיכום טיפול קצר הוא חובה. קובץ טיפול הוא רשות ואינו סוגר את הפנייה בעצמו.</p>
                {reports.renderKind('TREATMENT_REPORT')}
                {reports.renderUploader('TREATMENT_REPORT', { disabled: submitting, onBusyChange: uploadStateChanged, onAccepted: report => setTreatmentReport({ id: report.id, version: report.version }) })}
                {current && <label className="mt-3 flex items-start gap-2 text-xs inquiry-primary-text"><input type="checkbox" checked={sameReportReference(treatmentReport, current)} disabled={submitting || uploading} onChange={event => setTreatmentReport(event.target.checked ? { id: current.id, version: current.version } : null)} />קישור גרסה {current.version} של דוח הטיפול למחזור הסגירה הנוכחי (רשות)</label>}
                {selectedStale && <p role="alert" className="mt-2 text-xs text-amber-600">גרסת הדוח שנבחרה השתנתה. אין החלפה אוטומטית של הבחירה.</p>}
                {treatmentReport && <button type="button" className="operations-report-link" disabled={submitting || uploading} onClick={() => setTreatmentReport(null)}>המשך ללא קישור קובץ לסגירה</button>}
                {uploading && <p role="status" className="mt-2 text-xs inquiry-muted-text">יש להמתין לסיום פעולת הקובץ לפני סגירה.</p>}
                {error && <div role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-red-600 dark:bg-red-500/10 dark:text-red-300">{error}</div>}
                <div className="mt-4 flex justify-end gap-2">
                    <button type="button" onClick={dismiss} disabled={submitting || uploading} className="inquiry-control rounded-xl px-4 py-2 text-xs font-black">ביטול</button>
                    <button type="button" onClick={submit} disabled={submitting || uploading} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white disabled:opacity-50">{submitting ? 'סוגר...' : 'סגור פנייה'}</button>
                </div>
            </div>
            {reports.viewer}
        </div>,
        document.body
    );
};

export default function CloseInquiryDialog(props) { return props.open ? <CloseInquiryContent key={props.ticket?.ticketId || props.ticket?.id} {...props} /> : null; }
