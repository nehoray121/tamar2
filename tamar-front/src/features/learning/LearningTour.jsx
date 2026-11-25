import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSessionStore } from '../../store/session.store.js';
import { useLearningStore, identity, learningReady, showStep, exitTour } from './learning.store.js';
import { learningApi, tourProblem } from './learningApi.js';
import { placePanel } from './tourPlacement.js';
import { guideControls, isTourSpace } from './tourKeyboard.js';
import { subscribeOrganizationRealtime, subscribeRoomSettingsRealtime, subscribeItziRealtime } from '../tickets/boards/realtime/boardSocket.js';
import './learning.css';

function visibleAnchor(name, doc) {
    if (!name || !doc) return null;
    const selector = '[data-learning-anchor="' + CSS.escape(name) + '"]';
    return [...doc.querySelectorAll(selector)].find(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && el.ownerDocument.defaultView.getComputedStyle(el).visibility !== 'hidden';
    });
}

function clippedRect(target) {
    if (!target) return null;
    const win = target.ownerDocument.defaultView;
    let {left,right,top,bottom} = target.getBoundingClientRect();
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
        const css = win.getComputedStyle(parent);
        const box = parent.getBoundingClientRect();
        if (/auto|scroll|hidden|clip/.test(css.overflowX)) { left=Math.max(left,box.left);right=Math.min(right,box.right); }
        if (/auto|scroll|hidden|clip/.test(css.overflowY)) { top=Math.max(top,box.top);bottom=Math.min(bottom,box.bottom); }
    }
    left=Math.max(0,left);right=Math.min(win.innerWidth,right);
    top=Math.max(0,top);bottom=Math.min(win.innerHeight,bottom);
    if (right<=left || bottom<=top) return null;
    const frame = win.frameElement?.getBoundingClientRect();
    left=Math.max(1,left+(frame?.left||0)-3);top=Math.max(1,top+(frame?.top||0)-3);
    right=Math.min(window.innerWidth-1,right+(frame?.left||0)+3);
    bottom=Math.min(window.innerHeight-1,bottom+(frame?.top||0)+3);
    return right>left && bottom>top ? {left,top,width:right-left,height:bottom-top} : null;
}

function usePlacement(step, panel, textKey) {
    const [geometry, setGeometry] = useState(null);
    useLayoutEffect(() => {
        let lastTarget, lastMeasurement = '', waited = false, frameWindow;
        function measure() {
            const doc = step.tab === 'live'
                ? document.querySelector('iframe.tamar-live-board-frame')?.contentDocument || document : document;
            const main = visibleAnchor(step.anchor,doc) || visibleAnchor(step.mobileAnchor,doc);
            const target = main || visibleAnchor(step.fallbackAnchor,doc) || visibleAnchor(step.emptyAnchor,doc);
            if (target && (target !== lastTarget || !clippedRect(target))) {
                target.scrollIntoView({ block:'nearest', inline:'nearest', behavior:'instant' });
                lastTarget=target;
            }
            if (doc && doc !== document && doc.defaultView !== frameWindow) {
                frameWindow?.removeEventListener('scroll',measure,true);
                frameWindow=doc.defaultView;
                frameWindow.addEventListener('scroll',measure,true);
            }
            const bounds = clippedRect(target);
            const style = placePanel(bounds,document.documentElement.clientWidth,window.innerHeight,348,(panel.current?.scrollHeight || 198)+2);
            const measured = {id:step.id,bounds,style,fallback:!main && Boolean(bounds),anchor:target?.dataset.learningAnchor,waited};
            const serialized = JSON.stringify(measured);
            if (serialized !== lastMeasurement) { lastMeasurement=serialized;setGeometry(measured); }
        }
        measure();
        const timer=setInterval(measure,160);
        const timeout=setTimeout(()=>{waited=true;measure();},1800);
        const observer=new ResizeObserver(measure);
        if (panel.current) observer.observe(panel.current);
        window.addEventListener('resize',measure);window.addEventListener('scroll',measure,true);
        return () => {clearInterval(timer);clearTimeout(timeout);observer.disconnect();window.removeEventListener('resize',measure);window.removeEventListener('scroll',measure,true);frameWindow?.removeEventListener('scroll',measure,true);};
    },[step.id,step.anchor,step.mobileAnchor,step.fallbackAnchor,step.emptyAnchor,step.tab,panel,textKey]);
    return geometry?.id === step.id ? geometry : null;
}

export default function LearningTour() {
    const tour = useLearningStore(state => state.tour);
    const session = useSessionStore();
    const matches = tour && learningReady(session)
        && identity(session) === tour.identity && session.currentView === tour.origin;
    useEffect(() => {
        if (tour && !matches && useLearningStore.getState().tour === tour) exitTour();
    },[tour,matches]);
    return matches ? <Tour key={tour.identity} tour={tour}/> : null;
}

function Tour({ tour }) {
    const {step, steps} = tour;
    const index = steps.findIndex(item => item.id === step.id);
    const last = index === steps.length-1;
    const panel = useRef(null), overlay = useRef(null), nextButton = useRef(null), lock = useRef(false), alive = useRef(true);
    const [busy,setBusy] = useState(false), [error,setError] = useState(null);
    const reading = useRef(false);
    const activeSave = useRef(0);
    const geometry = usePlacement(step,panel,error?.kind);
    useLayoutEffect(() => {
        alive.current = true;
        const previous = document.activeElement;
        const siblings = new Map();
        function protectScreens() {
            for (const el of document.body.children) {
                if (el === overlay.current || !(el instanceof HTMLElement) || siblings.has(el)) continue;
                siblings.set(el,el.inert);
                el.inert = true;
            }
        }
        protectScreens();
        // Ticket details and the real template picker mount portals after the tour has started.
        const portals = new MutationObserver(protectScreens);
        portals.observe(document.body,{childList:true});
        panel.current?.focus({preventScroll:true});
        const keys = event => {
            if (event.key === 'Escape') { event.preventDefault();event.stopImmediatePropagation();exitTour();return; }
            if (nextButton.current && isTourSpace(event)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (!event.repeat) nextButton.current.click();
                return;
            }
            if (event.key === 'Tab') {
                event.preventDefault();event.stopImmediatePropagation();
                const controls = [...overlay.current.querySelectorAll(guideControls)].filter(el =>
                    el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
                if (!controls.length) return;
                const pos = controls.indexOf(document.activeElement);
                const next = pos < 0 ? (event.shiftKey ? controls.length - 1 : 0)
                    : (pos + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
                controls[next]?.focus();
            } else if (!overlay.current.contains(event.target) || ((event.ctrlKey || event.metaKey) && ['s','Enter'].includes(event.key))) {
                event.preventDefault();event.stopImmediatePropagation();
            }
        };
        window.addEventListener('keydown',keys,true);
        return () => { alive.current=false;portals.disconnect();siblings.forEach((inert,el)=>{el.inert=inert;});window.removeEventListener('keydown',keys,true);if(previous?.isConnected)previous.focus({preventScroll:true}); };
    },[]);
    useLayoutEffect(() => { panel.current?.focus({preventScroll:true}); },[step.id]);

    const refreshRef = useRef(null);
    refreshRef.current = async (restore = false, permissionsChanged = false) => {
        const start = useLearningStore.getState().tour;
        if (!start || lock.current || reading.current || (error && !restore && !permissionsChanged)) return;
        reading.current = true;
        const generation = activeSave.current;
        if (restore) setBusy(true);
        try {
            const fresh = await learningApi.tour(start.scope, start.course);
            if (!alive.current || generation !== activeSave.current || useLearningStore.getState().tour !== start) return;
            const exists = fresh.steps.some(s => s.id === start.step.id);
            if (!restore && exists && fresh.progress.revision !== start.progress.revision) {
                setError(tourProblem({ status: 409 }, 'load'));
                return;
            }
            const wanted = restore || !exists
                ? (fresh.progress.finished ? fresh.steps[0].id : fresh.progress.stepId) : start.step.id;
            showStep({ ...start, ...fresh },wanted);
            // A permission event may revalidate the current step while a failed write awaits a click.
            setError(previous => !restore && exists && previous?.kind === 'save' ? previous : null);
        } catch(e) {
            if (alive.current && generation === activeSave.current && useLearningStore.getState().tour === start) {
                setError(tourProblem(e, 'load'));
            }
        } finally {
            reading.current = false;
            if (restore && alive.current) setBusy(false);
        }
    };
    useEffect(() => {
        const update = () => refreshRef.current();
        const timer = setInterval(() => { if (!document.hidden) update(); },15000);
        const recheckPermissions = () => refreshRef.current(false, true);
        const cleanups = [subscribeOrganizationRealtime({onInvalidate:recheckPermissions})];
        if (tour.scope.roomId) {
            cleanups.push(subscribeRoomSettingsRealtime({roomId:tour.scope.roomId,onInvalidate:recheckPermissions}));
            cleanups.push(subscribeItziRealtime({roomId:tour.scope.roomId,onInvalidate:recheckPermissions}));
        }
        window.addEventListener('focus',update);
        return () => {clearInterval(timer);cleanups.forEach(fn=>fn());window.removeEventListener('focus',update);};
    },[tour.identity]);

    async function go(stepId, finished = false) {
        if (lock.current) return;
        activeSave.current++;
        lock.current=true;setBusy(true);
        try {
            const progress = await learningApi.save(tour.scope,tour.course,{ stepId, finished, version:tour.version, revision:tour.progress.revision });
            if (!alive.current || useLearningStore.getState().tour !== tour) return;
            setError(null);
            if (finished) exitTour();
            else showStep({...tour,progress,resumed:false},stepId);
        } catch(e) {
            if (alive.current && useLearningStore.getState().tour === tour) {
                const problem = tourProblem(e, 'save');
                setError({ ...problem, stepId, finished });
            }
        }
        finally {lock.current=false;if(alive.current)setBusy(false);}
    }
    function retry() {
        if (busy || !error) return;
        if (error.kind === 'auth') {
            exitTour();
            useSessionStore.getState().initializeRuntimeContext({ force: true });
        } else if (error.kind === 'save') {
            go(error.stepId, error.finished);
        } else {
            refreshRef.current(true);
        }
    }
    const canShowStep = (!error || error.kind === 'save') && Boolean(geometry?.bounds);
    const waiting = !error && !geometry?.bounds && !geometry?.waited;
    return createPortal(<div className="guide-overlay" ref={overlay} dir="rtl" data-testid="learning-tour" data-step={step.id}>
        {canShowStep && geometry?.bounds ? <div className="guide-highlight" aria-hidden="true" data-guide-target={geometry.anchor} style={geometry.bounds}/> : <div className="guide-shade" aria-hidden="true"/>}
        <section className="guide-panel" ref={panel} role="dialog" aria-modal="true" aria-labelledby="guide-title" aria-describedby="guide-body"
            tabIndex={-1} style={geometry?.style}>
            <header className="guide-meta"><span className="guide-kicker"><i aria-hidden="true"/>הדרכה בתמר</span><span aria-live="polite">שלב {index+1} מתוך {steps.length}</span></header>
            <div className="guide-track" aria-hidden="true"><i style={{width:(index+1)/steps.length*100+'%'}}/></div>
            <h2 id="guide-title">{error && !canShowStep ? 'עדכון ההדרכה' : step.title}</h2>
            <p id="guide-body">{error && !canShowStep ? error.message : geometry?.fallback && step.fallbackText ? step.fallbackText : step.text}</p>
            {!error && !geometry?.bounds && <small role="status">{waiting ? 'ממתינים לטעינת הרכיב…' : 'הרכיב אינו זמין במסך הזה. אפשר להמשיך בהדרכה.'}</small>}
            {step.practice && !error && <label className="guide-practice" htmlFor="guide-practice">תרגול כתיבת תיאור
                <textarea id="guide-practice" key={step.id} rows={2} placeholder="הקלידו תיאור לדוגמה" />
                <small>הטקסט בתרגול אינו נשמר.</small>
            </label>}
            {error?.kind === 'save' && <small role="status">{error.message}</small>}
            {tour.resumed && !error && <small>המשך מהמקום שבו עצרת</small>}
            <div className="guide-actions">
                {error ? <button className="guide-primary" disabled={busy} onClick={retry}>{error.kind === 'auth' ? 'חידוש התחברות' : error.kind === 'conflict' ? 'טעינת השלב השמור' : 'ניסיון נוסף'}</button> :
                <button ref={nextButton} className="guide-primary" disabled={busy} aria-describedby="guide-space"
                    onClick={()=>go(steps[last?index:index+1].id,last)}>{last ? 'סיום הדרכה' : 'הבא'}{!last && <span aria-hidden="true"> ←</span>}</button>}
                {index>0 && !error && <button disabled={busy} onClick={()=>go(steps[index-1].id)}>הקודם</button>}
                <button className="guide-exit" onClick={exitTour} aria-label="יציאה מההדרכה">סגירה</button>
                {!error && <span className="guide-space" id="guide-space">ניתן ללחוץ גם על רווח</span>}
            </div>
            {index>0 && !error && <button className="guide-restart" disabled={busy} onClick={()=>go(steps[0].id)}>התחלה מחדש</button>}
        </section></div>,document.body);
}
