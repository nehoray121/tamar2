import React, { useEffect, useId, useRef, useState } from 'react';
import { itziApi } from '../api/itziApi.js';
import { useSessionStore } from '../../../store/session.store.js';
import { deviceRelationshipLabel, diagnosticsSourceLabel, requesterBindingError, requesterBindingVersions, requesterStatusLabel } from '../domain/requestContextPresentation.js';
import '../itzi.css';

const Value = ({ label, value }) => <div><dt>{label}</dt><dd dir="auto">{value || 'לא נמסר'}</dd></div>;
const Identity = ({ identity }) => identity ? <dl><Value label="שם זהות מאומתת" value={identity.displayName} /><Value label="מזהה אצל ספק הזהות" value={identity.subject} /><Value label="ספק זהות" value={identity.provider} /></dl> : <p>לא נמסרה זהות אדם מאומתת</p>;

export function ItziRequestContext({ context, onChanged, onRefresh, disabled = false, onBusyChange }) {
    const [proof, setProof] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const pending = useRef(false), active = useRef(true), controller = useRef(null), inputId = useId();
    useEffect(() => { active.current = true; return () => { active.current = false; controller.current?.abort(); onBusyChange?.(false); }; }, []);
    useEffect(() => { setProof(''); setError(''); setNotice(''); }, [context?.intakeId]);
    useEffect(() => { setProof(''); }, [context?.intakeVersion, context?.ticketVersion]);
    if (!context) return null;
    const { requester = {}, device = {}, submission, requesterVerification = {}, capabilities = {} } = context;
    const perform = async revoke => {
        if (pending.current || disabled || !capabilities.canManageRequesterBinding || (!revoke && !proof.trim())) return;
        pending.current = true; setBusy(true); setError(''); setNotice(''); onBusyChange?.(true);
        const personToken = proof.trim(); setProof(''); controller.current = new AbortController();
        try {
            const response = await itziApi[revoke ? 'revokeRequester' : 'bindRequester']({ id: context.intakeId, input: requesterBindingVersions(context), ...(revoke ? {} : { personToken }), signal: controller.current.signal });
            if (!active.current) return;
            onChanged?.(response.data); setNotice(revoke ? 'שיוך הפונה בוטל. הגישה האישית תיבדק מחדש בכל בקשה.' : 'זהות הפונה אומתה בשרת והשיוך נשמר.');
        } catch (cause) { if (active.current && cause.name !== 'AbortError') setError(requesterBindingError(cause)); }
        finally { pending.current = false; if (active.current) { setBusy(false); setProof(''); onBusyChange?.(false); } }
    };
    return <section className="itzi-request-context inquiry-soft-panel" aria-label="מקור הבקשה וזהות הפונה" data-testid="itzi-request-context">
        <h3>{context.mode === 'ON_BEHALF' ? 'דיווח עבור אדם אחר — IT‑Zi' : 'מקור הבקשה — IT‑Zi'}</h3>
        <div className="itzi-context-grid">
            {['APPROVED', 'REJECTED'].includes(context.status) && <section><h4>{context.status === 'APPROVED' ? 'אושרה על ידי' : 'נדחתה על ידי'}</h4><p>{context.reviewer?.displayName || 'פרטי המבצע לא נשמרו'}</p>
                {context.reviewedAt && <time dateTime={context.reviewedAt}>{new Date(context.reviewedAt).toLocaleString('he-IL')}</time>}</section>}
            <section><h4>מגיש הבקשה</h4><Identity identity={context.submittedBy} /></section>
            <section><h4>הפונה — פרטים מדווחים</h4><dl><Value label="שם מדווח" value={requester.displayName} /><Value label="מספר אישי מדווח" value={requester.claimedPersonalNumber} /><Value label="טלפון הפונה המדווח" value={requester.phone} /></dl><p>פרטים אלה נמסרו על ידי הלקוח; שם או מספר אישי אינם הוכחת זהות.</p></section>
            <section><h4>מחשב התקלה — פרטים מדווחים</h4><dl><Value label="שם מחשב התקלה" value={device.hostname} /><Value label="מערכת הפעלה של מחשב התקלה" value={device.os} /></dl><p>{diagnosticsSourceLabel(submission?.diagnosticsSource)}</p></section>
            <section><h4>מחשב השליחה ויישום IT‑Zi</h4><p>{deviceRelationshipLabel(submission?.deviceRelationship)}</p><dl><Value label="שם מחשב השליחה" value={submission?.sendingDevice?.hostname} /><Value label="מערכת הפעלה של מחשב השליחה" value={submission?.sendingDevice?.os} /><Value label="גרסת לקוח IT‑Zi השולח" value={device.appVersion} /></dl><p>נתוני המחשבים מדווחים על ידי הלקוח; תמר לא ביצעה בדיקה מרחוק.</p></section>
        </div>
        <section className="itzi-requester-verification" data-testid="itzi-requester-verification"><h4>{requesterStatusLabel(requesterVerification.status)}</h4>
            {requesterVerification.identity && <Identity identity={requesterVerification.identity} />}
            {requesterVerification.status !== 'VERIFIED' && <p>אישור יצירת פנייה אינו מעניק גישה ב״הפניות שלי״. נדרש שיוך לפונה באמצעות זהות מאומתת.</p>}
        </section>
        {capabilities.canManageRequesterBinding && <details className="itzi-binding-controls"><summary>ניהול שיוך מאומת לפונה</summary>
            <p>יש לספק אסימון חתום של הפונה ממקור הזהות המוגדר. אין להזין מספר אישי או להסתמך על חיפוש שם. שיוך חדש מחליף את הפונה המשויך הנוכחי.</p>
            <label htmlFor={inputId}>אסימון זהות חתום של הפונה</label><input id={inputId} type="password" autoComplete="off" spellCheck={false} value={proof} onChange={event => setProof(event.target.value)} disabled={busy || disabled} className="inquiry-input-surface" />
            <div className="itzi-binding-actions"><button type="button" className="inquiry-control" disabled={busy || disabled || !proof.trim()} onClick={() => perform(false)}>אימות ושיוך הפונה</button>
                {requesterVerification.status === 'VERIFIED' && <button type="button" className="inquiry-control" disabled={busy || disabled} onClick={() => perform(true)}>ביטול שיוך הפונה</button>}</div>
        </details>}
        {busy && <p role="status">מאמת ושומר שיוך…</p>}{notice && <p role="status">{notice}</p>}
        {error && <div role="alert"><p>{error}</p>{onRefresh && <button type="button" className="inquiry-control" disabled={busy || disabled} onClick={onRefresh}>רענון מצב השיוך</button>}</div>}
    </section>;
}

export function InquiryRequestContext({ inquiryId, version, onChanged, onBusyChange }) {
    const user = useSessionStore(state => state.currentUser), [state, setState] = useState(null), [revision, setRevision] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        // A version refresh must not tear down an open proof form. Keep only
        // this resource and authenticated scope visible, with writes blocked.
        setState(previous => ({ inquiryId, user, version, loading: true, context: previous?.inquiryId === inquiryId && previous?.user === user ? previous.context : null }));
        itziApi.getRequestContext({ id: inquiryId, signal: controller.signal }).then(response => { if (!controller.signal.aborted) setState({ inquiryId, user, version, context: response.data }); }).catch(error => {
            if (!controller.signal.aborted) setState(previous => [401, 403, 404].includes(error.status) ? null : { inquiryId, user, version, context: previous?.inquiryId === inquiryId && previous?.user === user ? previous.context : null, error: true });
        });
        return () => controller.abort();
    }, [inquiryId, version, user, revision]);
    const context = state?.inquiryId === inquiryId && state?.user === user ? state.context : null;
    const failed = state?.inquiryId === inquiryId && state?.user === user && state.error;
    return <>
        {failed && <section className="itzi-request-context inquiry-soft-panel" data-testid="itzi-context-load-error" role="alert"><p>לא ניתן לטעון את מקור הבקשה ואת מצב שיוך הפונה כעת.</p><button type="button" className="inquiry-control" onClick={() => setRevision(value => value + 1)}>טעינה מחדש של מקור הבקשה</button></section>}
        <ItziRequestContext key={inquiryId} context={context} disabled={Boolean(state?.loading || failed || state?.version !== version)} onBusyChange={onBusyChange} onChanged={next => { setState({ inquiryId, user, version, context: next }); onChanged?.(next); }} onRefresh={() => setRevision(value => value + 1)} />
    </>;
}
