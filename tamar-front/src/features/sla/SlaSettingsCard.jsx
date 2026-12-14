import React, { useEffect, useRef, useState } from 'react';
import { slaApi } from './slaApi.js';
import { policyDraft, dateExample, policyValidationMessage, slaOptionLabel } from './slaPresentation.js';
import { useSlaRefresh } from './useSlaRefresh.js';
import './sla.css';
const units = [{ value: 'minutes', label: 'דקות' }, { value: 'hours', label: 'שעות' }, { value: 'days', label: 'ימים' }, { value: 'weeks', label: 'שבועות' }];
const Duration = ({ value, onChange, dateOnly, disabled, label }) => <div className="tamar-sla-duration"><input type="number" min="1" max="5270400" step="1" aria-label={`משך SLA — ${label}`} value={value?.value ?? ''} disabled={disabled} onChange={event => onChange({ ...value, value: event.target.value === '' ? '' : Number(event.target.value) })} /><select aria-label={`יחידת זמן — ${label}`} value={value?.unit || 'days'} disabled={disabled} onChange={event => onChange({ ...value, unit: event.target.value })}>{units.filter(unit => !dateOnly || ['days', 'weeks'].includes(unit.value)).map(unit => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</select></div>;
export default function SlaSettingsCard({ roomId, saveStatus, settingsVersion, headingHelp, api = slaApi }) {
    const [meta, setMeta] = useState(null); const [draft, setDraft] = useState({ mode: 'disabled' });
    const [preview, setPreview] = useState(null); const [confirmed, setConfirmed] = useState(false);
    const [busy, setBusy] = useState(false); const lock = useRef(null);
    const [error, setError] = useState(''); const [message, setMessage] = useState('');
    const generation = useRef(0); const previewRevision = useRef(0);
    const requestedSettingsVersion = useRef(null);
    const context = useRef({ roomId, api }); context.current = { roomId, api };
    const pendingSettings = ['saving', 'pending', 'dirty', 'draft', 'error'].includes(saveStatus);
    const isCurrent = operation => operation.generation === generation.current
        && operation.roomId === context.current.roomId && operation.api === context.current.api;
    const begin = () => {
        const operation = { generation: generation.current, roomId, api };
        lock.current = operation; setBusy(true); setError(''); setMessage('');
        return operation;
    };
    const finish = operation => {
        if (lock.current === operation) { lock.current = null; setBusy(false); }
    };
    const invalidatePreview = () => { previewRevision.current++; setPreview(null); setConfirmed(false); };
    const load = async ({ preserveDraft = false } = {}) => {
        if (!roomId || lock.current) return;
        invalidatePreview(); const operation = begin();
        try { const response = await api.get(roomId, { notifyOnError: false }); if (!isCurrent(operation)) return;
            const keepDraft = preserveDraft && meta && JSON.stringify(policyDraft(draft)) !== JSON.stringify(policyDraft(meta.policy));
            setMeta(response.data);
            if (!keepDraft) setDraft(policyDraft(response.data.policy));
        } catch (err) { if (isCurrent(operation)) {
            setError(err.message || 'טעינת הגדרות SLA נכשלה');
            if (err.status === 403) setMeta(null);
        } } finally { finish(operation); }
    };
    useEffect(() => {
        requestedSettingsVersion.current = null;
        setMeta(null); setDraft({ mode: 'disabled' }); setError(''); setMessage(''); setBusy(false);
        load();
        return () => { generation.current++; lock.current = null; };
    }, [roomId, api]);
    useEffect(() => { if (pendingSettings) invalidatePreview(); }, [pendingSettings]);
    const metadataStale = Number.isSafeInteger(settingsVersion) && Boolean(meta) && settingsVersion > meta.settingsVersion;
    useEffect(() => {
        if (metadataStale && !busy && !pendingSettings && requestedSettingsVersion.current !== settingsVersion) {
            requestedSettingsVersion.current = settingsVersion;
            void load({ preserveDraft: true });
        }
    }, [metadataStale, settingsVersion, busy, pendingSettings]);
    useSlaRefresh(async () => {
        if (lock.current) return;
        const operation = { generation: generation.current, roomId, api };
        const { data } = await api.get(roomId, { notifyOnError: false });
        if (isCurrent(operation) && !lock.current) {
            // Health checks must not invalidate a policy preview or replace a draft.
            setMeta(previous => previous && { ...previous, worker: data.worker, canManage: data.canManage });
        }
    }, Boolean(roomId && meta?.canManage));
    const disabled = busy || !meta?.canManage || pendingSettings || metadataStale;
    const validation = meta ? policyValidationMessage(draft, meta.fields) : '';
    const selectedField = meta?.fields.find(field => field.id === draft.fieldId);
    const unconfigured = meta?.policy.version === 0 && draft.mode === 'disabled';
    const changed = meta && JSON.stringify(policyDraft(draft)) !== JSON.stringify(policyDraft(meta.policy));
    const blockedReason = busy ? 'הבקשה נבדקת בשרת…'
        : !meta?.canManage ? 'שינוי המדיניות דורש הרשאת ניהול בחדר.'
        : pendingSettings ? (saveStatus === 'error' ? 'שמירת הגדרות החדר נכשלה. יש לתקן את השגיאה לפני הפעלת SLA.' : 'יש להמתין להשלמת שמירת הגדרות החדר.')
        : metadataStale ? 'הגדרות החדר השתנו. יש לטעון את ההגדרות השמורות לפני הפעלת SLA.'
        : validation || (unconfigured ? 'בחרו שדה והגדירו זמן לכל אפשרות כדי להפעיל SLA.'
        : preview && !confirmed ? 'כדי להשלים את ההפעלה, סמנו את אישור החלת המדיניות בסיכום שלמעלה.'
        : preview ? 'המדיניות מוכנה להפעלה לאחר האישור שלכם.' : 'לחצו על הפעלת מדיניות להצגת סיכום השפעה. המדיניות תישמר רק לאחר סימון האישור ולחיצה נוספת על הפעלה.');
    const modify = next => { if (disabled) return; setDraft(next); invalidatePreview(); setMessage(''); setError(''); };
    const choose = id => {
        const field = meta.fields.find(item => item.id === id);
        modify(!field ? { mode: 'disabled' } : field.type === 'date'
            ? { mode: 'date', fieldId: id, duration: { value: 7, unit: 'days' } }
            : { mode: 'select', fieldId: id, options: field.options.map(value => ({ value, duration: { value: '', unit: 'hours' } })) });
    };
    const perform = async activate => {
        if (lock.current || disabled || validation || unconfigured || (activate && (!preview || !confirmed))) return;
        const candidate = activate ? preview.draft : policyDraft(draft);
        const operation = begin();
        if (!activate) invalidatePreview();
        const revision = previewRevision.current;
        try {
            if (!activate) {
                const result = await api.preview(roomId, candidate);
                if (isCurrent(operation) && revision === previewRevision.current) {
                    setPreview({ ...result.data, draft: candidate }); setConfirmed(false);
                }
            } else {
                const result = await api.activate(roomId, { policy: candidate, expectedVersion: preview.expectedVersion, settingsVersion: preview.settingsVersion, previewToken: preview.previewToken });
                if (isCurrent(operation)) {
                    setMeta(previous => ({ ...previous, policy: result.data.policy }));
                    setDraft(policyDraft(result.data.policy)); invalidatePreview();
                    setMessage(`מדיניות SLA נשמרה. עודכנו ${result.data.affectedOpen} פניות פתוחות.`);
                }
            }
        } catch (err) { if (isCurrent(operation)) {
            setError(err.message || 'לא ניתן לשמור SLA'); invalidatePreview();
            if (err.status === 403) setMeta(previous => previous && ({ ...previous, canManage: false }));
        } } finally { finish(operation); }
    };
    return <section className="tamar-sla-card" data-testid="sla-settings-card" dir="rtl" aria-busy={busy}>
        <header><div className="tamar-setting-heading"><h2>SLA — זמן יעד לסגירת פנייה</h2>{headingHelp}</div><p>כלל אחד לחדר. השינויים כאן מופעלים רק לאחר תצוגה מקדימה ואישור מנהל.</p></header>
        <div className="tamar-sla-body">
            {!meta && !error && <p role="status">טוען מדיניות SLA…</p>}
            {error && <div role="alert" className="tamar-sla-error">{error}</div>}
            {meta && <>
                {!meta.canManage && <p>הצפייה מותרת; שינוי המדיניות זמין למנהל החדר בלבד.</p>}
                <p className="tamar-sla-note" data-testid="sla-policy-version">{meta.policy.version === 0 ? 'טרם הופעלה מדיניות SLA' : `מדיניות שמורה ${meta.policy.mode === 'disabled' ? '(כבויה)' : '(פעילה)'} — גרסה ${meta.policy.version}`}</p>
                {changed && <p className="tamar-sla-note" data-testid="sla-unsaved-draft">השינויים בטופס טרם הופעלו.</p>}
                <label className="tamar-sla-field">השדה שלפיו נקבע SLA<select data-testid="sla-field-choice" data-learning-anchor="sla-field" value={draft.fieldId || ''} disabled={disabled} onChange={event => choose(event.target.value)}><option value="">ללא SLA</option>{meta.fields.map(field => <option key={field.id} value={field.id}>{field.name} — {field.source === 'system' ? 'שדה מערכת' : field.type === 'date' ? 'תאריך' : 'בחירה יחידה'}</option>)}</select></label>
                {draft.mode === 'disabled' && <p className="tamar-sla-note">אין מעקב פעיל. הפעלה של מצב זה מפסיקה את המעקב בפניות הפתוחות, אך אינה מוחקת היסטוריה של פניות סגורות.</p>}
                {draft.mode === 'date' && <div className="tamar-sla-config"><label>משך הזמן אחרי התאריך שבפנייה</label><Duration label="תאריך" dateOnly value={draft.duration} disabled={disabled} onChange={duration => modify({ ...draft, duration })} /><p><strong>שעה קבועה: 08:00</strong> לפי שעון ישראל. ימים ושבועות מחושבים כתאריכים, גם במעבר שעון.</p><p className="tamar-sla-example">דוגמה לתאריך של היום: <bdi>{dateExample(draft.duration)}</bdi></p></div>}
                {draft.mode === 'select' && <div className="tamar-sla-config"><p>יש להגדיר זמן לכל אפשרות. הספירה מתחילה במועד הפתיחה המקורי. יום הוא 24 שעות; שבוע הוא 168 שעות.</p><div className="tamar-sla-option-list">{draft.options.map((item, index) => <div className="tamar-sla-option" key={item.value}><span>{slaOptionLabel(selectedField, item.value)}</span><Duration label={slaOptionLabel(selectedField, item.value)} disabled={disabled} value={item.duration} onChange={duration => modify({ ...draft, options: draft.options.map((option, i) => i === index ? { ...option, duration } : option) })} /></div>)}</div>{!draft.options.length && <p role="alert">אין אפשרויות בשדה. יש להוסיף ולשמור אותן לפני הגדרת SLA.</p>}</div>}
                <p className="tamar-sla-note">בדיקת רקע כל 5 דקות. אזהרת SLA כללית חלה כשנותרו עד 6 שעות. פנייה פתוחה תיכנס לטיפול מיידי כשנותרו עד שעתיים (כולל), כשהיא בחריגה או כשהיא דחופה. שינויים חלים גם על פניות פתוחות שמקורן בחדר זה; העברה לחדר אחר אינה מאפסת את הזמן.</p>
                {meta.canManage && (!meta.worker || meta.worker.stale) && <p className="tamar-sla-warning">{!meta.worker ? 'טרם התקבל דיווח מבודק הרקע.' : 'בודק הרקע לא דיווח על הצלחה ב־15 הדקות האחרונות.'} זמני היעד ממשיכים להימדד; יש לבדוק שהשרת פועל.</p>}
                {preview && <div className="tamar-sla-preview" data-testid="sla-policy-preview"><h3>תצוגה מקדימה — {preview.affectedOpen} פניות פתוחות</h3><div className="tamar-sla-preview-counts"><span>בתוך הזמן: {preview.within}</span><span>עד 6 שעות: {preview.near}</span><span>בחריגה: {preview.breached}</span><span>נתון חסר: {preview.missing}</span><span>ללא SLA: {preview.none}</span></div><p>הזמנים ממשיכים להתקדם. אם הנתונים או ההגדרות משתנים, תידרש תצוגה מקדימה חדשה.</p><label className="tamar-sla-confirm"><input type="checkbox" checked={confirmed} disabled={disabled} onChange={event => setConfirmed(event.target.checked)} /> אני מאשר להחיל את הכלל על פניות חדשות ועל הפניות הפתוחות שמוצגות בסיכום.</label></div>}
                {message && <p role="status" className="tamar-sla-success">{message}</p>}
                <p className="tamar-sla-note" role="status" id={`sla-activation-help-${roomId}`} data-testid="sla-activation-help">{blockedReason}</p>
                <div className="tamar-sla-actions"><button type="button" data-learning-anchor="sla-actions" disabled={disabled || Boolean(validation) || unconfigured} onClick={() => perform(false)}>תצוגה מקדימה</button><button type="button" className="tamar-sla-primary" aria-describedby={`sla-activation-help-${roomId}`} disabled={disabled || Boolean(validation) || unconfigured || (Boolean(preview) && !confirmed)} onClick={() => perform(Boolean(preview))}>הפעלת מדיניות</button><button type="button" disabled={busy || pendingSettings} onClick={load}>טעינת ההגדרות השמורות</button></div>
            </>}
            {!meta && error && <button type="button" disabled={busy} onClick={load}>נסה שוב</button>}
        </div>
    </section>;
}
