import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { liveBoardCss, livePendingCss } from './liveBoardStyles.js';
import { ApprovalSourceCard, ApprovalSourceTag } from './ApprovalSource.jsx';
import LiveBoardHeader from './LiveBoardHeader.jsx';
import { SLA_LABELS } from '../../sla/slaPresentation.js';
import { attentionItems, boardPopulation, connectionState, dayInIsrael, duration, MINUTE, PRIORITY_COLOR, PRIORITY_LABEL, STATUS_COLOR, timeInIsrael, TZ } from './liveBoardModel.js';

const FRAME_DOCUMENT = '<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>תמר · לוח פניות</title></head><body></body></html>';
const Tag = ({ children, color = 'var(--tx2)' }) => <span className="tg" style={{ color, borderColor: `color-mix(in srgb,${color} 55%,transparent)`, background: `color-mix(in srgb,${color} 11%,transparent)` }}>{children}</span>;
const Priority = ({ ticket }) => <Tag color={PRIORITY_COLOR[ticket.urgency]}>{(ticket.urgency === 'CRITICAL' ? '⚠ ' : '') + 'דחיפות ' + (PRIORITY_LABEL[ticket.urgency] || ticket.urgency || 'לא צוינה')}</Tag>;
const Bell = () => <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></svg>;

export function BoardContents({ snapshot, lastOk = 0, connected = false, apiDown = false, error = '', pendingKnown = true, intakeEnabled = true, pendingMessage = 'בקשות ממתינות לקליטה: בודק זמינות', onFullscreen, extraControls, connectionOverride, footerNote = '', modeControl }) {
    const [now, setNow] = useState(Date.now);
    const [paused, setPaused] = useState(false);
    const [current, setCurrent] = useState(null);
    const [switching, setSwitching] = useState(false);
    const [sidePage, setSidePage] = useState(0);
    const [stripPage, setStripPage] = useState(0);
    const [stripCapacity, setStripCapacity] = useState(1);
    const [capacity, setCapacity] = useState(1);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [toasts, setToasts] = useState([]);
    const [toastVisible, setToastVisible] = useState(false);
    const visited = useRef(new Set()), seen = useRef(null), critical = useRef(new Set());
    const elapsed = useRef(0), nextSide = useRef(Date.now() + 8000), hideAt = useRef(Date.now() + 6000);
    const sideRef = useRef(null), stripRef = useRef(null), boardRef = useRef(null);
    const day = dayInIsrael(now);
    const population = useMemo(() => boardPopulation(snapshot, now), [snapshot, day]);
    const pendingMode = snapshot?.mode === 'PENDING_APPROVALS';
    const rotation = pendingMode ? population.pending : population.open;
    const ticket = rotation.find(item => item.key === current);
    const lastStripStart = Math.max(0, rotation.length - stripCapacity);
    const stripStart = stripPage % (lastStripStart + 1);
    const stripItems = rotation.slice(stripStart, stripStart + stripCapacity);
    const focusStarted = useRef(Date.now());
    const activeToast = snapshot ? toasts[0] : undefined;
    const [connection, connectionLabel] = connectionOverride || connectionState({ lastOk, connected, apiDown, error, now });
    const attention = useMemo(() => attentionItems(pendingMode ? [] : population.open, population.pending), [population, pendingMode]);
    const pageCount = Math.max(1, Math.ceil(attention.length / capacity));
    const page = sidePage % pageCount;
    const select = key => { if (key) visited.current.add(key); elapsed.current = 0; focusStarted.current = Date.now(); setCurrent(key); };
    const next = () => {
        let candidates = rotation.filter(item => !visited.current.has(item.key) && item.key !== current);
        if (!candidates.length) { visited.current.clear(); candidates = rotation.filter(item => item.key !== current); }
        return (candidates[0] || rotation[0])?.key || null;
    };

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(timer);
    }, []);
    useEffect(() => {
        const doc = boardRef.current.ownerDocument;
        const side = sideRef.current;
        let disposed = false;
        let measuredRow = null;
        // A queued resize can arrive between DOM removal and passive cleanup.
        const measure = () => {
            if (disposed || !side.isConnected) return;
            const row = side.querySelector('.ar');
            if (row !== measuredRow) {
                if (measuredRow) observer.unobserve(measuredRow);
                measuredRow = row;
                if (row) observer.observe(row);
            }
            // Measure the rendered row: layout units and text units are separate.
            const height = row?.getBoundingClientRect().height;
            if (height > 0) setCapacity(Math.max(1, Math.floor(side.clientHeight / height)));
        };
        const observer = new ResizeObserver(measure); observer.observe(side); measure();
        const content = new MutationObserver(measure); content.observe(side, { childList: true });
        const strip = stripRef.current;
        const measureStrip = () => {
            if (disposed || !strip.isConnected) return;
            const columns = doc.defaultView.getComputedStyle(strip).gridTemplateColumns.trim();
            setStripCapacity(columns === 'none' ? 1 : columns.split(/\s+/u).length);
        };
        const stripObserver = new ResizeObserver(measureStrip);
        stripObserver.observe(strip);
        measureStrip();
        const wake = () => { hideAt.current = Date.now() + 6000; setControlsVisible(true); };
        ['mousemove', 'keydown', 'click', 'focusin'].forEach(event => doc.addEventListener(event, wake));
        return () => {
            disposed = true;
            observer.disconnect();
            content.disconnect();
            stripObserver.disconnect();
            ['mousemove', 'keydown', 'click', 'focusin'].forEach(event => doc.removeEventListener(event, wake));
        };
    }, []);
    useEffect(() => {
        if (!snapshot) { seen.current = null; critical.current.clear(); visited.current.clear(); setToasts([]); setCurrent(null); return; }
        const all = pendingMode ? population.pending : snapshot.tickets;
        const eligible = item => pendingMode ? item.isPending : item.isOpen;
        const fresh = seen.current ? all.filter(item => eligible(item) && !seen.current.has(item.key)).sort((a, b) => a.created - b.created) : [];
        // Re-project queued content after every authorized snapshot, including
        // field-visibility changes. Closed or no-longer-visible items disappear.
        setToasts(previous => [...previous.flatMap(item => {
            const updated = all.find(candidate => candidate.key === item.key && eligible(candidate));
            return updated ? [{ ...updated, dismissed: item.dismissed }] : [];
        }), ...fresh]);
        const newlyCritical = seen.current && rotation.find(item => item.urgency === 'CRITICAL' && !critical.current.has(item.key));
        seen.current = new Set([...(seen.current || []), ...all.map(item => item.key)]);
        critical.current = new Set(rotation.filter(item => item.urgency === 'CRITICAL').map(item => item.key));
        if (newlyCritical) select(newlyCritical.key);
        else if (!rotation.some(item => item.key === current)) select(next());
    }, [snapshot]);
    useEffect(() => {
        setSwitching(rotation.length > 1);
        const timer = setTimeout(() => setSwitching(false), rotation.length > 1 ? 300 : 0);
        return () => clearTimeout(timer);
    }, [current]);
    useEffect(() => {
        if (!paused) elapsed.current += Math.max(0, now - focusStarted.current) / 1000;
        focusStarted.current = now;
        if (!paused && rotation.length > 1 && elapsed.current >= 14) select(next());
        if (now >= hideAt.current && !boardRef.current.ownerDocument.querySelector('#ctl:focus-within')) setControlsVisible(false);
        if (now < nextSide.current) return;
        nextSide.current = now + 8000; setSidePage(value => value + 1);
        if (lastStripStart) setStripPage(value => (value + 1) % (lastStripStart + 1));
    }, [now]);
    useEffect(() => {
        if (!activeToast) { setToastVisible(false); return; }
        const show = setTimeout(() => setToastVisible(true), 0);
        const close = setTimeout(() => setToastVisible(false), 5000);
        const advance = setTimeout(() => setToasts(previous => previous.slice(1)), 5550);
        return () => { clearTimeout(show); clearTimeout(close); clearTimeout(advance); };
    }, [activeToast?.key]);
    useEffect(() => {
        if (!activeToast || toastVisible) return;
        // A close button uses the same exit animation and queue delay as the source.
        if (!activeToast.dismissed) return;
        const timer = setTimeout(() => setToasts(previous => previous.slice(1)), 550);
        return () => clearTimeout(timer);
    }, [toastVisible, activeToast]);
    const dismissToast = () => { setToastVisible(false); setToasts(previous => previous.map((item, i) => i ? item : { ...item, dismissed: true })); };
    const kpis = [
        ['פניות פתוחות', 'כל הפניות הפעילות בחדר', snapshot ? population.open.length : '—', 'var(--ac)'],
        ...(intakeEnabled || population.pending.length ? [[
            'ממתינות לקליטה', intakeEnabled ? 'העברות נכנסות ובקשות IT‑Zi' : 'העברות נכנסות',
            snapshot && (!intakeEnabled || pendingKnown) ? population.pending.length : '—', 'var(--warn)'
        ]] : []),
        ['נפתחו היום', 'מאז חצות (שעון ישראל)', snapshot ? population.opened : '—', 'var(--ac)'],
        ['נסגרו היום', 'טופלו והושלמו', snapshot ? population.closed : '—', 'var(--ok)']
    ];
    const room = snapshot?.room;
    return <>
        <style>{pendingMode ? livePendingCss : liveBoardCss}</style>
        <div id="app" className={connection} data-live-content-mode={snapshot?.mode || 'OPEN_ONLY'} ref={boardRef}>
            <LiveBoardHeader room={room} now={now} connection={connection} connectionLabel={connectionLabel} modeControl={modeControl && (!activeToast || !toastVisible ? modeControl : <span />)} />
            <section id="kpi">{kpis.map(([label, detail, value, color]) => <div className="c k" key={label}><div><b><span style={{ color }}>●</span> {label}</b><small>{detail}</small></div><strong className="n">{value}</strong></div>)}</section>
            <section id="main">
                <div className="c" id="fc"><div className="top"><span data-learning-anchor="live-focus">{pendingMode ? 'בקשות ממתינות לקליטה' : 'פנייה במיקוד'}</span><span className="n" id="fi">{ticket ? `${pendingMode ? 'בקשה' : 'פנייה'} ${rotation.indexOf(ticket) + 1} מתוך ${rotation.length}` : ''}</span></div>
                    <div id="fb" className={switching ? 'sw' : ''}>{ticket ? <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}><div className="num n" title={ticket.id}>{pendingMode ? ticket.idLabel + ': ' : ''}<bdi dir="ltr">{ticket.id}</bdi></div></div>
                        <div className="sub" dir="auto" title={ticket.subject} style={{ fontSize: ticket.subject.length <= 26 ? 'var(--live-subject)' : ticket.subject.length <= 50 ? 'var(--live-subject-medium)' : 'var(--live-subject-long)' }}>{ticket.subject}</div><div className="ds" dir="auto" title={ticket.desc}>{ticket.desc}</div>
                        <div className="ib"><div><small>שם הפונה</small><strong dir="auto" title={ticket.reporter}>{ticket.reporter || 'לא צוין'}</strong><small>{ticket.actionLabel}: {ticket.actorName || 'פרטי המבצע לא נשמרו'}</small></div><div><small>{pendingMode && !ticket.phone && ticket.email ? 'דוא״ל' : 'מספר טלפון'}</small><strong className="n" dir="auto" title={ticket.phone || (pendingMode ? ticket.email : undefined)}>{ticket.phone || (pendingMode && ticket.email) || 'לא צוין'}</strong></div>{pendingMode ? <ApprovalSourceCard item={ticket} /> : <div><small>טכנאי מטפל</small><strong dir="auto" title={ticket.tech}>{ticket.tech || 'טרם שובץ'}</strong></div>}</div>
                        <div className="tgs"><Tag color={STATUS_COLOR[ticket.status]}>{ticket.status}</Tag>{(!pendingMode || ticket.urgency) && <Priority ticket={ticket} />}<Tag>{ticket.created === null ? pendingMode ? 'מועד הבקשה לקליטה לא צוין' : 'מועד פתיחה לא צוין' : (pendingMode ? 'זמן המתנה: ' : 'נפתחה לפני ') + duration(Math.max(0, (now - ticket.created) / MINUTE))}</Tag>{!pendingMode && (ticket.breached || ticket.nearDeadline) && <Tag color={ticket.breached ? 'var(--err)' : 'var(--warn)'}>⏱ {ticket.breached ? 'חריגת SLA' : SLA_LABELS.near}</Tag>}{!pendingMode && !ticket.tech && <Tag color="var(--warn)">ללא מטפל</Tag>}</div>
                    </> : <div className="em" style={{ margin: 'auto', fontSize: 'var(--live-heading)', fontWeight: 800, color: 'var(--tx)' }}>{snapshot ? pendingMode ? 'אין כרגע בקשות ממתינות לקליטה בחדר' : 'אין כרגע פניות פתוחות בחדר' : error ? 'הנתונים אינם זמינים' : 'טוען את נתוני החדר…'}</div>}</div>
                    <div id="pg" style={{ display: rotation.length > 1 ? '' : 'none' }}><i style={{ width: Math.min(100, elapsed.current / 14 * 100) + '%' }} /></div>
                </div>
                <div className="c q"><div className="h"><h2 data-learning-anchor="live-attention">דורש תשומת לב</h2><span className="cnt n" id="uc">{attention.length ? (pageCount > 1 ? `${page * capacity + 1}–${Math.min(attention.length, page * capacity + capacity)} מתוך ` : '') + attention.length : '0'}</span></div><div id="ad" ref={sideRef}>{attention.length ? attention.slice(page * capacity, page * capacity + capacity).map(item => <div className="ar" key={item.key}><div><span className="id n" title={item.id}>{pendingMode && item.source === 'ITZI' ? 'בקשה ' : ''}<bdi dir="ltr">{item.id}</bdi></span>{pendingMode ? <ApprovalSourceTag item={item} /> : <span className="rs">{item.reasons.slice(0, 2).map(([label, color]) => <Tag key={label} color={color}>{label}</Tag>)}</span>}</div><span className="t" title={item.subject}>{pendingMode ? 'ממתינה לקליטה · ' + item.pendingSubject : ''}{item.waitingSince != null && `${pendingMode ? ' · ' : ''}זמן המתנה: ${duration(Math.max(0, (now - item.waitingSince) / MINUTE))}${pendingMode ? '' : ' · '}`}{!pendingMode && item.subject}</span></div>) : <div className="em">{snapshot ? 'אין כרגע פריטים שדורשים תשומת לב' : 'טוען…'}</div>}</div></div>
            </section>
            <section className="c" id="sw">
                <div className="h"><h2>{pendingMode ? 'בקשות ממתינות לקליטה' : 'פניות פתוחות'}</h2><small>{pendingMode ? 'מספר בקשה / פנייה · נושא · מקור · זמן המתנה' : 'מספר תקלה · נושא · סטטוס · טכנאי'}</small></div>
                <div id="st" ref={stripRef}>{stripItems.length ? stripItems.map(item => (
                    <div className={'sc ' + (item.key === current ? 'on' : '')} key={item.key} style={{ '--strip-priority': PRIORITY_COLOR[item.urgency] }}>
                        <div>
                            <span className="id n" title={item.id}>{pendingMode && item.source === 'ITZI' ? 'בקשה ' : ''}<bdi dir="ltr">{item.id}</bdi></span>
                            {item.urgency === 'CRITICAL' && <span className="sc-critical">⚠ קריטית</span>}
                        </div>
                        {pendingMode && <ApprovalSourceTag item={item} />}
                        <div className="s" dir="auto" title={item.subject}>{item.subject}</div>
                        <small>{item.actionLabel}: {item.actorName || 'פרטי המבצע לא נשמרו'}</small>
                        <div className="m"><span aria-hidden="true" style={{ color: STATUS_COLOR[item.status] }}>●</span> {item.status} · {pendingMode ? (item.since == null ? 'מועד המתנה לא צוין' : 'זמן המתנה: ' + duration(Math.max(0, (now - item.since) / MINUTE))) : item.tech || 'טרם שובץ'}</div>
                    </div>
                )) : <div className="em">{snapshot ? pendingMode ? 'אין בקשות ממתינות לקליטה' : 'אין פניות פתוחות' : 'טוען…'}</div>}</div>
            </section>
            <footer className="ft"><div className={'ctl' + (controlsVisible ? '' : ' hide')} id="ctl"><select id="vw" aria-label="החדר הנבחר" value={room?.id || ''} onChange={() => {}}><option value={room?.id || ''}>{room?.name || 'טוען…'}</option></select><button id="bp" onClick={() => setPaused(value => !value)}>{paused ? 'המשך סבב' : 'השהיית סבב'}</button>{extraControls}<button id="bf" onClick={onFullscreen}>מסך מלא</button></div><span id="up" title={error || undefined}>{lastOk ? 'עודכן לאחרונה: ' + timeInIsrael(lastOk) : 'ממתין לנתוני החדר'}{footerNote ? ' · ' + footerNote : error ? ' · עדכון הנתונים נכשל' : intakeEnabled && !pendingKnown ? ' · ' + pendingMessage : ''}</span></footer>
        </div>
        <div id="toast" role="status" aria-live="polite" className={(activeToast?.urgency === 'CRITICAL' ? 'crit ' : '') + (toastVisible ? 'on' : '')}>{activeToast && <React.Fragment key={activeToast.key}><div className="th"><span className="ti"><Bell /></span><b>{pendingMode ? 'התקבלה בקשה חדשה לקליטה' : 'פנייה חדשה התקבלה'}</b>{modeControl && toastVisible && <div className="tamar-live-toast-mode">{modeControl}</div>}<button className="tx" aria-label="סגירה" onClick={dismissToast}>×</button></div><div className="tb"><div className="tn n">{pendingMode ? activeToast.idLabel + ': ' : ''}{activeToast.id}</div><div className="ts">{activeToast.subject}</div><div className="tm"><span>{activeToast.actionLabel}: <b>{activeToast.actorName || 'פרטי המבצע לא נשמרו'}</b></span>{pendingMode && <ApprovalSourceTag item={activeToast} />}{(!pendingMode || activeToast.urgency) && <Priority ticket={activeToast} />}</div></div><i className="tp" /></React.Fragment>}</div>
    </>;
}

// React owns all dynamic nodes. srcDoc is static and contains no data or script.
// The frame supplies the live profile's viewport. Its typography and geometry
// are isolated, so no body/html mutations reach the desktop application.
export default function LiveBoard(props) {
    const [body, setBody] = useState(null);
    return <><iframe title="לוח פניות — תצוגה רצה" className="tamar-live-board-frame" srcDoc={FRAME_DOCUMENT} onLoad={event => setBody(event.currentTarget.contentDocument.body)} />{body && createPortal(<BoardContents key={props.snapshot?.mode || 'OPEN_ONLY'} {...props} />, body)}</>;
}
