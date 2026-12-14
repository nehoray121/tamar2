import React from 'react';

export default function DashboardModeSwitch({ mode, onChange, initialPosition }) {
    const change = (event, next) => {
        // The alert temporarily hosts the control; it must not replace the
        // shared header anchor when returning to the dashboard from an alert.
        const doc = event.currentTarget.ownerDocument;
        if (event.currentTarget.closest('.tamar-live-toast-mode') || doc.defaultView.matchMedia('(max-width: 900px)').matches) {
            onChange(next);
            return;
        }
        const rect = event.currentTarget.parentElement.getBoundingClientRect();
        const reference = doc.querySelector('.tamar-mode-layout-reference');
        onChange(next, { x: rect.x, y: rect.y - (reference?.getBoundingClientRect().top || 0), width: rect.width, height: rect.height });
    };
    const style = initialPosition ? { '--initial-mode-x': `${initialPosition.x}px`, '--initial-mode-y': `${initialPosition.y}px`, '--initial-mode-width': `${initialPosition.width}px`, '--initial-mode-height': `${initialPosition.height}px` } : undefined;
    return <div data-learning-anchor="dashboard-mode" className="tamar-dashboard-mode-switch" data-anchored={Boolean(initialPosition)} style={style} role="group" aria-label="תצוגת הדאשבורד">
        <button type="button" aria-pressed={mode === 'data'} onClick={event => change(event, 'data')}>תצוגת נתונים</button>
        <button type="button" aria-pressed={mode === 'live'} onClick={event => change(event, 'live')}>תצוגה רצה</button>
    </div>;
}
