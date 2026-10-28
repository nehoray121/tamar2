import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SlaBadge, SlaFilter } from './SlaControls.jsx';
import { SLA_LABELS, formatTarget } from './slaPresentation.js';
import { slaApi } from './slaApi.js';
import { useSlaRefresh } from './useSlaRefresh.js';
export function SlaSummary({ summary, value, onFilter, onInspect, compact = false }) {
    if (!summary?.enabled && (!value || value === 'all')) return null;
    return <section className={`tamar-sla-summary${compact ? ' tamar-sla-summary--compact' : ''}`} aria-label="מדדי SLA">
        <SlaFilter value={value} onChange={onFilter} label="SLA — כל הגרפים" />
        {!compact && summary?.enabled && <><button type="button" className="tamar-sla-stat" onClick={() => onInspect('measured')}><span>עמידה ב־SLA</span><strong>{summary.percent === null ? 'אין נתונים' : `${summary.percent}%`}</strong><small>{summary.met} מתוך {summary.measured} סגירות שנמדדו בתקופה</small></button><button type="button" className="tamar-sla-stat tamar-sla-stat--danger" onClick={() => onInspect('breached')}><span>בחריגה עכשיו</span><strong>{summary.breached}</strong><small>כל הפניות הפתוחות בהיקף הנבחר</small></button><button type="button" className="tamar-sla-stat tamar-sla-stat--warning" onClick={() => onInspect('near')}><span>עד 6 שעות לסיום</span><strong>{summary.near}</strong><small>כולל פניות שנפתחו לפני תקופת הדוח</small></button>{(summary.missingOpen > 0 || summary.missingClosed > 0) && <div className="tamar-sla-missing"><button type="button" onClick={() => onInspect('missing')}>נתון חסר בפתוחות: {summary.missingOpen}</button><button type="button" onClick={() => onInspect('missing_closed')}>סגירות שלא נמדדו: {summary.missingClosed}</button></div>}</>}
        {!compact && <p className="tamar-sla-summary-note">אחוז העמידה נמדד לפי תאריך סגירה; מסנן תוצאת SLA אינו משנה את המכנה. מדדי מצב נוכחי אינם מוגבלים לתקופת הדוח.</p>}
    </section>;
}
export function SlaDrilldown({ selection, scope, onClose, onSelect, api = slaApi }) {
    const [page, setPage] = useState(1); const [data, setData] = useState(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
    const controller = useRef(null); const seq = useRef(0); const panel = useRef(null); const close = useRef(onClose); close.current = onClose;
    const load = async () => {
        if (!selection) return; controller.current?.abort(); const abort = new AbortController(); controller.current = abort; const request = ++seq.current;
        setBusy(true); setError(''); try { const result = await api.items(scope, selection, page, { signal: abort.signal }); if (request === seq.current) { setData(result.data); if (page > Math.max(1, result.data.totalPages)) setPage(Math.max(1, result.data.totalPages)); } }
        catch (err) { if (err.name !== 'AbortError' && request === seq.current) setError(err.message); }
        finally { if (request === seq.current) setBusy(false); }
    };
    useEffect(() => { load(); return () => { controller.current?.abort(); }; }, [selection, page, scope.roomId, scope.dateFrom, scope.dateTo, scope.slaStatus, scope.source]);
    useSlaRefresh(load, Boolean(selection));
    useEffect(() => {
        const previous = document.activeElement; const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; panel.current?.focus();
        const keydown = event => {
            if (event.key === 'Escape') { event.stopPropagation(); close.current(); }
            if (event.key !== 'Tab') return;
            const nodes = [...(panel.current?.querySelectorAll('button:not(:disabled),a[href],select:not(:disabled),input:not(:disabled),[tabindex="0"]') || [])].filter(node => node.offsetParent !== null);
            if (!nodes.length) { event.preventDefault(); panel.current?.focus(); return; }
            const first = nodes[0], last = nodes[nodes.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', keydown, true);
        return () => { document.removeEventListener('keydown', keydown, true); document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
    }, []);
    return createPortal(<div className="tamar-sla-modal-layer" dir="rtl" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tamar-sla-modal-title" className="tamar-sla-modal"><header><h2 id="tamar-sla-modal-title">{SLA_LABELS[selection]} — {data?.totalItems ?? '…'} פניות</h2><button type="button" aria-label="סגירת חלון SLA" onClick={onClose}>סגור</button></header><p className="tamar-sla-note">רשימה מלאה מהשרת, לפי אותן הרשאות ואותם כללי מדידה של הכרטיס.</p>{error && <p role="alert" className="tamar-sla-error">{error} <button type="button" onClick={load}>נסה שוב</button></p>}<div className="tamar-sla-modal-body" aria-busy={busy}>{!data && busy && <p role="status">טוען פניות…</p>}{data?.items.map(item => <button type="button" className="tamar-sla-result" key={item.ticketId} onClick={() => onSelect(item)}><strong>{item.id}</strong><span>{item.subject || item.description}</span><SlaBadge sla={item.sla} compact /><small>יעד: {formatTarget(item.sla?.dueAt)}</small></button>)}{data && !data.items.length && <p>אין פניות תואמות.</p>}</div><footer><button type="button" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>קודם</button><span>עמוד {page} מתוך {Math.max(1, data?.totalPages || 0)}</span><button type="button" disabled={busy || !data || page >= data.totalPages} onClick={() => setPage(page + 1)}>הבא</button></footer></section></div>, document.body);
}
