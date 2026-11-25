import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSessionStore } from '../../store/session.store.js';
import { useLearningStore, retryGuidance, exitTour, startGuidance } from './learning.store.js';
import { acknowledgeWelcome, hasWelcomeChoice, welcomeChoiceKey } from './welcomeChoice.js';
import './learning.css';

function LearningDialog({ id, title, onDismiss, children, catalog = false }) {
    const dialog = useRef(null);
    useLayoutEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);
    return createPortal(<dialog ref={dialog} className={'guide-panel guide-modal' + (catalog ? ' guide-catalog-dialog' : '')} dir="rtl" data-testid={id}
        aria-labelledby={id + '-title'} onCancel={event => { event.preventDefault(); onDismiss(); }}>
        <h2 id={id + '-title'}>{title}</h2>
        {children}
    </dialog>, document.body);
}

const readyAnchor = {
    dashboard: 'dashboard-title', hierarchy: 'directory-heading', new_complaint: 'new-form-title',
    my_tasks: 'list-heading', open_complaints: 'list-heading', history: 'list-heading',
    external: 'list-heading', intake_requests: 'list-heading', settings: 'settings-header',
    user_management: 'users-heading', super_admin: 'admin-heading'
};

export function WelcomeOffer({ userId, view }) {
    const [answered, setAnswered] = useState(() => hasWelcomeChoice(userId));
    const anchor = readyAnchor[view];
    const [surfaceReady, setSurfaceReady] = useState(!anchor);
    useLayoutEffect(() => {
        if (answered || surfaceReady) return;
        const surface = document.querySelector('[data-tamar-working-surface]');
        if (!surface) return;
        const check = () => {
            if (surface.querySelector('[data-learning-anchor="' + anchor + '"]')) setSurfaceReady(true);
        };
        check();
        const observer = new MutationObserver(check);
        observer.observe(surface, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-learning-anchor'] });
        return () => observer.disconnect();
    }, [anchor, answered, surfaceReady]);
    useEffect(() => {
        const readChoice = event => {
            if (event.key === null || event.key === welcomeChoiceKey(userId)) setAnswered(hasWelcomeChoice(userId));
        };
        window.addEventListener('storage', readChoice);
        return () => window.removeEventListener('storage', readChoice);
    }, [userId]);
    if (answered || !surfaceReady) return null;

    function choose(start) {
        acknowledgeWelcome(userId);
        setAnswered(true);
        if (start) startGuidance('intro', { restart: true });
    }

    return <LearningDialog id="learning-welcome" title="ברוכים הבאים לתמר!" onDismiss={() => choose(false)}>
        <p>האם תרצו לערוך סיור קצר באתר ולהכיר את האפשרויות הקיימות במערכת?</p>
        <div className="guide-actions">
            <button type="button" className="guide-primary" onClick={() => choose(true)}>כן, התחל סיור</button>
            <button type="button" onClick={() => choose(false)}>לא, תודה</button>
        </div>
    </LearningDialog>;
}

export default function LearningRequest() {
    const request = useLearningStore(state => state.request);
    const currentView = useSessionStore(state => state.currentView);
    const valid = request && currentView === request.origin;
    useEffect(() => {
        if (request && !valid && useLearningStore.getState().request === request) exitTour();
    }, [request, valid]);
    if (!valid) return null;

    const retry = () => {
        if (request.error?.kind === 'auth') {
            exitTour();
            useSessionStore.getState().initializeRuntimeContext({ force: true });
        } else retryGuidance();
    };

    return <LearningDialog id="learning-center" title={request.course ? 'פתיחת הדרכה' : 'מרכז ההדרכות'} onDismiss={exitTour} catalog={Boolean(request.catalog)}>
        {request.catalog ? <ul className="guide-catalog">
            {request.catalog.map(course => <li key={course.id}>
                <button type="button" data-course={course.id} onClick={() => startGuidance(course.id, { restart: course.id === 'intro' })}>
                    <strong>{course.title}</strong>
                    <span>{course.description} · {course.stepCount} שלבים</span>
                </button>
            </li>)}
        </ul> : <p role="status">{request.error?.message || 'טוענים את ההדרכה…'}</p>}
        <div className="guide-actions">
            {request.error && <button type="button" onClick={retry}>{request.error.kind === 'auth' ? 'חידוש התחברות' : 'ניסיון נוסף'}</button>}
            <button type="button" onClick={exitTour}>חזרה לעבודה</button>
        </div>
    </LearningDialog>;
}
