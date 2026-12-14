import React, { useEffect, useId, useRef } from 'react';
import { guidelinesTitle } from '../domain/submissionGuidelines.js';

const button = 'inquiry-control min-h-9 rounded-lg px-3 text-sm font-semibold disabled:opacity-50';

export default function SubmissionGuidelinesDialog({ guidelines, errors = [], busy, onBack, onConfirm }) {
    const dialog = useRef(null);
    const titleId = useId();
    const disclosureId = useId();
    useEffect(() => {
        const element = dialog.current;
        const opener = document.activeElement;
        element.showModal();
        return () => {
            element.close();
            if (opener?.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);
    return <dialog ref={dialog} dir="rtl" aria-labelledby={titleId} aria-describedby={onConfirm ? disclosureId : undefined}
        className="inquiry-panel m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-auto overscroll-contain rounded-2xl p-5 shadow-xl backdrop:bg-black/45"
        onCancel={event => { event.preventDefault(); if (!busy) onBack(); }}>
        <h2 id={titleId} className="inquiry-primary-text break-words text-[length:var(--type-section)] font-bold" dir="auto">{guidelines.title || guidelinesTitle}</h2>
        {guidelines.description && <p className="inquiry-secondary-text mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]" dir="auto">{guidelines.description}</p>}
        <ol className="inquiry-primary-text my-4 list-decimal space-y-2 ps-6">
            {guidelines.items.map(item => <li key={item.id} className="whitespace-pre-wrap [overflow-wrap:anywhere]"><span dir="auto">{item.text}</span></li>)}
        </ol>
        {errors.length > 0 && <ul role="alert" className="my-4 list-disc space-y-1 ps-6 text-sm font-semibold text-[var(--color-danger-text)]">
            {[...new Set(errors)].map(error => <li key={error}>{error}</li>)}
        </ul>}
        {onConfirm && <p id={disclosureId} className="inquiry-secondary-text border-t border-[var(--color-border)] pt-3 text-sm">בלחיצה על אישור ושליחה, הנך מאשר שקראת את כלל ההנחיות והסכמת להן</p>}
        <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" autoFocus className={button} disabled={busy} onClick={onBack}>{onConfirm ? 'חזרה לפנייה' : 'סגירת תצוגה מקדימה'}</button>
            {onConfirm && <button type="button" className="min-h-9 rounded-lg bg-[var(--color-primary)] px-3 text-sm font-bold text-[var(--color-on-primary)] disabled:opacity-50"
                disabled={busy || errors.length > 0} onClick={() => onConfirm(guidelines.version)}>אישור ושליחת פנייה</button>}
        </div>
    </dialog>;
}
