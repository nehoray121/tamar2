import React, { useEffect, useState } from 'react';
import { settingsApi } from '../api/settingsApi.js';
import './customerEmailPreview.css';

export default function CustomerEmailPreview({ roomId }) {
    const [type, setType] = useState('OPENED');
    const [width, setWidth] = useState('desktop');
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    useEffect(() => {
        const controller = new AbortController();
        let active = true;
        setLoading(true);
        setResult(null);
        setError('');
        settingsApi.previewCustomerEmail(roomId, type, { signal: controller.signal }).then(response => {
            if (active) setResult({ roomId, type, data: response.data });
        }).catch(failure => {
            if (active && failure?.name !== 'AbortError') setError(failure?.status === 403
                ? 'התצוגה זמינה למנהלי חדר מורשים בלבד.' : 'לא ניתן לטעון את התצוגה המקדימה. אפשר לנסות שוב.');
        }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; controller.abort(); };
    }, [roomId, type, revision]);
    // Also hide stale data during the render before the effect aborts a request.
    const preview = result?.roomId === roomId && result?.type === type ? result.data : null;
    return <section className="customer-email-preview inquiry-panel" dir="rtl" aria-labelledby="email-preview-title" data-testid="customer-email-preview">
        <header className="customer-email-preview-header">
            <div><h2 id="email-preview-title">תצוגה מקדימה לדוא״ל</h2><p>תצוגה מקדימה בלבד — לא נשלח אימייל</p></div>
            <button type="button" onClick={() => setRevision(value => value + 1)} disabled={loading}>רענון תצוגה</button>
        </header>
        <div className="customer-email-preview-controls">
            <label>סוג הודעה<select value={type} onChange={event => setType(event.target.value)}>
                <option value="OPENED">אימייל פתיחת פנייה</option>
                <option value="CLOSED">אימייל סגירת פנייה</option>
            </select></label>
            <div role="group" aria-label="רוחב התצוגה" className="customer-email-preview-width">
                <button type="button" aria-pressed={width === 'desktop'} onClick={() => setWidth('desktop')}>מחשב</button>
                <button type="button" aria-pressed={width === 'mobile'} onClick={() => setWidth('mobile')}>נייד</button>
            </div>
        </div>
        {error && <p className="customer-email-preview-error" role="alert">{error}</p>}
        {loading && <p role="status" className="customer-email-preview-loading">טוען תצוגה מקדימה…</p>}
        {preview && <>
            <dl className="customer-email-preview-metadata">
                <div><dt>נושא</dt><dd data-testid="email-preview-subject">{preview.subject}</dd></div>
                <div><dt>מאת</dt><dd>{preview.from ? <bdi dir="ltr">{preview.from}</bdi> : 'לא הוגדר שולח'}</dd></div>
                <div><dt>אל (נמען לדוגמה)</dt><dd><bdi dir="ltr">{preview.recipient}</bdi></dd></div>
                <div><dt>תבנית</dt><dd><bdi dir="ltr">{preview.eventType}</bdi> · גרסה {preview.templateVersion}</dd></div>
            </dl>
            <div className="customer-email-preview-stage" data-width={width}>
                <iframe title="גוף אימייל לדוגמה" srcDoc={preview.html} sandbox="" referrerPolicy="no-referrer"
                    csp="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
                    className="customer-email-preview-frame" />
            </div>
            <details className="customer-email-preview-text"><summary>הצגת גרסת טקסט רגיל</summary><pre dir="rtl">{preview.text}</pre></details>
        </>}
    </section>;
}
