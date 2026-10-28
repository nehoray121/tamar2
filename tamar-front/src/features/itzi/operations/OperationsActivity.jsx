import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import PortalMenu from '../../../components/common/PortalMenu.jsx';
import { useSessionStore } from '../../../store/session.store.js';
import { subscribeOperationsRealtime } from '../../tickets/boards/realtime/boardSocket.js';
import { operationsApi } from './operationsApi.js';
import { activityPresentation, targetKey, uniqueTargets } from './operationsPresentation.js';
import './operations.css';

const ActivityContext = createContext(null);
export function OperationsActivityProvider({ targets, scopeKey = '', children }) {
    const user = useSessionStore(state => state.currentUser);
    const targetsJson = JSON.stringify(uniqueTargets(targets));
    const stateKey = `${scopeKey}:${targetsJson}`;
    const [snapshot, setSnapshot] = useState({});
    useEffect(() => {
        const requested = JSON.parse(targetsJson);
        let disposed = false, controller, timer, sequence = 0, connected = false;
        const refresh = async () => {
            const request = ++sequence;
            controller?.abort(); clearTimeout(timer);
            controller = new AbortController();
            if (!requested.length) return;
            try {
                const pages = [];
                for (let offset = 0; offset < requested.length; offset += 100) {
                    pages.push(operationsApi.summaries(requested.slice(offset, offset + 100), controller.signal));
                }
                const responses = await Promise.all(pages);
                if (disposed || request !== sequence) return;
                const items = responses.flatMap(response => response.items || []);
                setSnapshot({ stateKey, user, connected, revision: request, items: new Map(items.map(item => [targetKey(item), item])) });
                const expiries = items.map(item => Date.parse(item.nextExpiryAt)).filter(Number.isFinite);
                // Server remains authoritative for expiry, even when no other person sends an event.
                const delay = expiries.length ? Math.max(250, Math.min(...expiries) - Date.now() + 150) : 30000;
                timer = setTimeout(refresh, Math.min(30000, delay));
            } catch (error) {
                if (disposed || request !== sequence || error.name === 'AbortError') return;
                setSnapshot(previous => ({ stateKey, user, connected: false, revision: request,
                    items: ![401, 403, 404].includes(error.status) && previous.stateKey === stateKey && previous.user === user ? previous.items : new Map() }));
                timer = setTimeout(refresh, 15000);
            }
        };
        const unsubscribe = subscribeOperationsRealtime({
            onInvalidate: event => {
                if (/^(permissions:|user-management:|transfer:)/u.test(event?.eventType || '')) setSnapshot({});
                refresh();
            },
            onConnectionChange: value => {
                connected = value;
                setSnapshot(previous => ({ ...previous, connected: false }));
                if (value) refresh();
            }
        });
        refresh();
        return () => { disposed = true; sequence++; controller?.abort(); clearTimeout(timer); unsubscribe(); };
    }, [targetsJson, scopeKey, user]);
    const value = snapshot.stateKey === stateKey && snapshot.user === user ? snapshot : null;
    return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>;
}

export function OperationsActivityIndicator({ target, detailed = false }) {
    const context = useContext(ActivityContext);
    const summary = context?.items?.get(targetKey(target));
    const presentation = activityPresentation(summary, context?.connected);
    const anchor = useRef(null), close = useRef(null);
    const id = useId();
    const [open, setOpen] = useState(false);
    const [detail, setDetail] = useState(null);
    const [error, setError] = useState('');
    const key = targetKey(target);
    useEffect(() => { setOpen(false); setDetail(null); }, [key]);
    useEffect(() => {
        setDetail(null); setError('');
        if (!open || !context?.connected || !summary?.available) return undefined;
        const controller = new AbortController();
        operationsApi.activity(target, controller.signal).then(data => {
            if (!controller.signal.aborted) setDetail(data);
        }).catch(cause => { if (!controller.signal.aborted) setError(cause.message || 'לא ניתן לטעון פעילות'); });
        return () => controller.abort();
    }, [open, key, context?.connected, context?.revision, summary?.available]);
    useEffect(() => { if (open) close.current?.focus(); }, [open]);
    if (!presentation.visible) return null;
    const stop = event => event.stopPropagation();
    const closePopover = () => { setOpen(false); anchor.current?.focus({ preventScroll: true }); };
    const handleKeyDown = event => {
        if (open && (event.key === 'Escape' || event.key === 'Tab')) {
            event.preventDefault(); event.stopPropagation(); closePopover();
        } else if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        // Closed indicators must let the containing dialog handle Escape and focus trapping.
    };
    return <span className="operations-activity" data-row-no-open="true" onPointerDown={stop} onDoubleClick={stop} onKeyDown={handleKeyDown} onClick={stop}>
        <button type="button" ref={anchor} className="operations-activity-button" data-testid="operations-activity" aria-label={presentation.label}
            title={presentation.label} aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>
            <Icon name="users" className="h-3.5 w-3.5" /><span className="operations-count">{presentation.count}</span>
            <span aria-hidden="true" className={`operations-dot${presentation.live ? ' operations-dot--live' : ''}`} />
        </button>
        {detailed && <span className="operations-total">{presentation.total === null ? 'טרם נאסף מידע מ־Operations' : `${presentation.total} אנשי מקצוע צפו ב־Operations`}</span>}
        <PortalMenu anchorRef={anchor} open={open} onClose={closePopover}>
            <div id={id} role="dialog" aria-label="פעילות אנשי מקצוע ב־Operations" dir="rtl" className="operations-popover" onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); closePopover(); } }}>
                <div className="operations-popover-heading"><strong>פעילות ב־Operations</strong><button ref={close} type="button" onClick={closePopover} aria-label="סגירת פעילות"><Icon name="close" /></button></div>
                <p>{presentation.label}</p>
                {!context?.connected || !summary?.available ? null : error ? <p role="alert">{error}</p> : !detail ? <p role="status">טוען אנשי מקצוע…</p> : <>
                    {detail.professionals?.length ? <ul>{detail.professionals.map((person, index) => <li key={index}><b dir="auto">{person.displayName}</b><span>{person.state === 'WORKING' ? 'בטיפול' : 'צופה'}</span></li>)}</ul> : <p>אין אנשי מקצוע פעילים כעת</p>}
                </>}
            </div>
        </PortalMenu>
    </span>;
}
