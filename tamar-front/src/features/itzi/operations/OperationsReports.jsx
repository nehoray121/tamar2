import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/common/Icon.jsx';
import { useSessionStore } from '../../../store/session.store.js';
import { subscribeOperationsRealtime } from '../../tickets/boards/realtime/boardSocket.js';
import { operationsApi } from './operationsApi.js';
import { reportLabel, targetKey } from './operationsPresentation.js';
import { acceptedCurrentReport, prepareReportCommand } from './operationsReportCommands.js';
import './operations.css';

function ReportPreview({ target, report, superseded, onClose }) {
    const dialog = useRef(null), close = useRef(null);
    const [content, setContent] = useState(null), [error, setError] = useState('');
    const [downloading, setDownloading] = useState(false), [downloadError, setDownloadError] = useState('');
    const downloadRequest = useRef(null), downloadBusy = useRef(false);
    useEffect(() => () => downloadRequest.current?.abort(), []);
    const download = async () => {
        if (downloadBusy.current || superseded) return;
        downloadBusy.current = true; setDownloading(true); setDownloadError('');
        const controller = new AbortController(); downloadRequest.current = controller;
        try {
            const bytes = await operationsApi.source(target, report.id, report.version, controller.signal);
            if (controller.signal.aborted) return;
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
            const anchor = document.createElement('a'); anchor.href = url; anchor.download = `operations-${report.id}-v${report.version}.html`;
            document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (cause) { if (!controller.signal.aborted) setDownloadError(cause.status === 409 ? 'גרסת הקובץ הוחלפה. יש לפתוח במפורש את הדוח הנוכחי לפני הורדה.' : 'לא ניתן להוריד את הקובץ בהרשאות הנוכחיות. אפשר לנסות שוב.'); }
        finally { downloadBusy.current = false; if (!controller.signal.aborted) setDownloading(false); }
    };
    useEffect(() => {
        const previous = document.activeElement;
        dialog.current?.showModal(); close.current?.focus();
        return () => { dialog.current?.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        setContent(null); setError('');
        if (superseded) { setError('גרסת הדוח שנפתחה הוחלפה ותוכנה אינו זמין. סגרו את החלונית ופתחו את הדוח הנוכחי.'); return undefined; }
        operationsApi.preview(target, report.id, report.version, controller.signal).then(html => {
            if (!controller.signal.aborted) setContent(html);
        }).catch(cause => { if (!controller.signal.aborted) setError(cause.status === 409 ? 'גרסת הדוח שנפתחה הוחלפה ותוכנה אינו זמין. סגרו את החלונית ופתחו את הדוח הנוכחי.' : cause.message || 'לא ניתן לטעון את הדוח'); });
        return () => controller.abort();
    }, [targetKey(target), report.id, report.version, superseded]);
    return createPortal(<dialog ref={dialog} className="operations-report-dialog" aria-label={reportLabel(report)} onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); onClose(); }}>
        <div className="operations-report-viewer" dir="rtl" data-testid="operations-report-viewer">
            <header><h2>{reportLabel(report)} · גרסה {report.version}</h2><div className="operations-report-actions"><button type="button" onClick={download} disabled={downloading || superseded}>{downloading ? 'מוריד קובץ…' : 'הורדת קובץ HTML'}</button><button ref={close} type="button" onClick={onClose}><Icon name="close" />סגירת הדוח</button></div></header>
            {downloadError && <p role="alert">{downloadError}</p>}
            {error || superseded ? <p role="alert">{error || 'הדוח הוחלף. גרסה זו אינה זמינה עוד.'}</p> : content === null ? <p role="status">טוען דוח מאובטח…</p>
                : <iframe title={reportLabel(report)} sandbox="" referrerPolicy="no-referrer" srcDoc={content} />}
        </div>
    </dialog>, document.body);
}

export function OperationsReportUploader({ target, kind, current, metadata, onSaved, onAccepted, onBusyChange, disabled = false }) {
    const inputId = useId(), input = useRef(null), inFlight = useRef(false), pending = useRef(null), controller = useRef(null), mounted = useRef(true);
    const [stage, setStage] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [retryable, setRetryable] = useState(false);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); onBusyChange?.(false); }; }, []);
    const busy = Boolean(stage);
    const send = async command => {
        controller.current = new AbortController();
        const timeout = setTimeout(() => controller.current?.abort(), 30000);
        try {
            setStage('מעלה ושומר קובץ…');
            const result = await operationsApi.writeReport(target, command, controller.current.signal);
            if (!mounted.current) return;
            const accepted = acceptedCurrentReport(result);
            setNotice(result.superseded ? 'הפעולה התקבלה בעבר, אך קובץ מאוחר יותר הוא הנוכחי. התוכן הישן לא הוחזר.' : `הקובץ נשמר · גרסה ${result.current.version}`);
            setRetryable(false); pending.current = null;
            onSaved?.(result); if (accepted) onAccepted?.(accepted);
        } catch (cause) {
            if (!mounted.current) return;
            const unknown = !cause.status || cause.status >= 500 || cause.code === 'API_INVALID_RESPONSE' || cause.name === 'AbortError';
            setRetryable(unknown);
            const detail = cause.status === 413 ? 'הקובץ גדול מהמותר.' : cause.status === 415 ? 'נדרש קובץ HTML בקידוד UTF-8.'
                : cause.status === 422 ? 'תוכן הקובץ אינו תקין.' : [401, 403].includes(cause.status) ? 'אין הרשאה להעלות קובץ למשאב זה.' : 'לא ניתן לשמור את הקובץ כעת.';
            setError(unknown ? 'תוצאת ההעלאה אינה ידועה. אפשר לנסות שוב את אותה פעולה; אין צורך ליצור פנייה חדשה.'
                : cause.status === 409 ? 'הקובץ או מחזור הטיפול השתנו. הקובץ שבחרתם לא החליף את הנוכחי. בדקו את הגרסה המעודכנת לפני בחירה מפורשת חדשה.'
                    : `ההעלאה נדחתה. ${command.expectedVersion > 0 ? 'הקובץ הקודם נשאר זמין והסיכום לא השתנה.' : 'לא נשמר קובץ והסיכום לא השתנה.'} ${detail}`);
            onSaved?.();
        } finally { clearTimeout(timeout); if (mounted.current) setStage(''); inFlight.current = false; onBusyChange?.(false); }
    };
    const selectFile = async file => {
        if (!file || inFlight.current || disabled) return;
        inFlight.current = true; onBusyChange?.(true); setStage('בודק קובץ…'); setError(''); setNotice(''); setRetryable(false);
        try {
            const command = await prepareReportCommand({ kind, file, current, currentCycle: metadata.currentCycle, maxOriginalBytes: metadata.maxOriginalBytes });
            if (!mounted.current) return;
            pending.current = command; await send(command);
        } catch (cause) { if (mounted.current) { setError(cause.message); setStage(''); } inFlight.current = false; onBusyChange?.(false); }
        finally { if (input.current) input.current.value = ''; }
    };
    const retry = () => { if (inFlight.current || !pending.current || disabled) return; inFlight.current = true; onBusyChange?.(true); setError(''); send(pending.current); };
    return <section className="operations-upload" aria-label={kind === 'ISSUE_REPORT' ? 'קובץ תקלה — רשות' : 'קובץ טיפול — רשות'} data-testid={`operations-upload-${kind}`}>
        <label htmlFor={inputId}>{kind === 'ISSUE_REPORT' ? 'קובץ תקלה' : 'קובץ טיפול'} <strong>— רשות</strong></label>
        <p>{current ? `קיים קובץ בגרסה ${current.version}. החלפה מעדכנת את הקובץ הנוכחי; תוכנו הקודם לא יישמר כגרסה נוספת.` : 'אפשר להמשיך ללא קובץ. העלאת קובץ אינה סוגרת את הפנייה.'}</p>
        <input ref={input} id={inputId} type="file" tabIndex={-1} accept=".html,.htm,text/html" disabled={busy || disabled} onChange={event => selectFile(event.target.files?.[0])} />
        <button type="button" className="inquiry-control" disabled={busy || disabled} onClick={() => input.current?.click()}>{current ? 'החלפת קובץ' : 'העלאת קובץ HTML'}</button>
        {busy && <div role="status"><progress aria-label="התקדמות העלאת קובץ" /> {stage}</div>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {retryable && <button type="button" className="inquiry-control" disabled={busy || disabled} onClick={retry}>ניסיון חוזר של אותה העלאה</button>}
    </section>;
}

// Metadata is loaded once for the open detail, and HTML only after an explicit click.
export function useOperationsReports(target) {
    const user = useSessionStore(state => state.currentUser);
    const key = targetKey(target);
    const [snapshot, setSnapshot] = useState(null), [selected, setSelected] = useState(null);
    const [refreshRevision, setRefreshRevision] = useState(0);
    const refresh = () => setRefreshRevision(value => value + 1);
    const saved = result => {
        if (result?.current) setSnapshot(previous => previous?.key === key && previous?.user === user ? { ...previous, items: [...previous.items.filter(item => item.kind !== result.current.kind), result.current] } : previous);
        refresh();
    };
    useEffect(() => {
        let disposed = false, controller, sequence = 0;
        const load = async () => {
            controller?.abort(); controller = new AbortController();
            const request = ++sequence;
            try {
                const data = await operationsApi.reports(target, controller.signal);
                if (!disposed && request === sequence) {
                    setSnapshot({ key, user, ...data, items: data.items || [] });
                    setSelected(previous => previous && data.items?.some(item => item.id === previous.id) ? previous : null);
                }
            } catch (error) {
                if (!disposed && request === sequence && error.name !== 'AbortError' && [401, 403, 404].includes(error.status)) { setSnapshot(null); setSelected(null); }
            }
        };
        load();
        const unsubscribe = subscribeOperationsRealtime({ onInvalidate: event => {
            if (/^(permissions:|user-management:|transfer:)/u.test(event?.eventType || '')) { setSnapshot(null); setSelected(null); }
            load();
        }, onConnectionChange: connected => { if (connected) load(); } });
        return () => { disposed = true; sequence++; controller?.abort(); unsubscribe(); };
    }, [key, user, refreshRevision]);
    useEffect(() => { setSelected(null); }, [key, user]);
    const metadata = snapshot?.key === key && snapshot?.user === user ? snapshot : null;
    const items = snapshot?.key === key && snapshot?.user === user ? snapshot.items : [];
    const visibleSelected = metadata && selected ? selected : null;
    const renderKind = (kind) => {
        const reports = kind ? items.filter(item => item.kind === kind) : [];
        if (!reports.length) return null;
        return reports.map(report => <div key={report.id}>
            <button type="button" className="operations-report-link" data-testid={`operations-report-${kind}`} onClick={() => setSelected(report)}><Icon name="filePlus" className="h-4 w-4" />{reportLabel(report)}</button>
            {report.isCurrentTreatmentCycle === false && <p className="operations-report-note">דוח ממחזור טיפול קודם; אינו משויך אוטומטית לסגירה הנוכחית{report.closedAt ? ` · ${new Date(report.closedAt).toLocaleString('he-IL')}` : ''}</p>}
            {kind === 'TREATMENT_REPORT' && Boolean(metadata?.replacedClosures?.length) && <details className="operations-report-note"><summary>דוחות סגירה שהוחלפו</summary><ul>{metadata.replacedClosures.map(previous => <li key={previous.eventId}>גרסת דוח {previous.version} מסגירה {previous.closedAt ? new Date(previous.closedAt).toLocaleString('he-IL') : 'קודמת'} הוחלפה ותוכנה אינו זמין.</li>)}</ul></details>}
        </div>);
    };
    const renderFieldFooter = ({ field }) => renderKind(field.id === 'description' ? 'ISSUE_REPORT' : field.id === 'treatment' ? 'TREATMENT_REPORT' : null);
    return {
        renderFieldFooter,
        renderKind,
        metadata,
        items,
        refresh,
        renderUploader: (kind, options = {}) => metadata?.canWrite?.[kind] ? <OperationsReportUploader key={`${key}:${kind}`} target={target} kind={kind} current={items.find(item => item.kind === kind)} metadata={metadata} onSaved={saved} {...options} /> : null,
        previewOpen: Boolean(visibleSelected),
        viewer: visibleSelected ? <ReportPreview target={target} report={visibleSelected} superseded={!items.some(item => item.id === selected.id && item.version === selected.version)} onClose={() => setSelected(null)} /> : null
    };
}
