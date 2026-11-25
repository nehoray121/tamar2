import React, { useEffect, useRef } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import InquirySendButton from './InquirySendButton.jsx';

const PublishPopover = ({ label, onClose, className, children }) => {
    const panel = useRef(null);
    useEffect(() => {
        const previousFocus = document.activeElement;
        const element = panel.current;
        const firstControl = element?.querySelector('textarea:not(:disabled), input:not(:disabled), select:not(:disabled), button:not(:disabled)');
        (firstControl || element)?.focus({ preventScroll: true });
        return () => {
            if (previousFocus?.isConnected && (document.activeElement === document.body || element?.contains(document.activeElement))) {
                previousFocus.focus({ preventScroll: true });
            }
        };
    }, []);

    return <div ref={panel} role="dialog" aria-label={label} tabIndex={-1} className={className} dir="rtl" onKeyDown={event => {
        // Nested controls may consume their first Escape to dismiss their own menu.
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing
            || event.target.closest('[role="dialog"]') !== panel.current) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
    }}>{children}</div>;
};

const PublishActions = ({
    sending = false,
    closureSummary = '',
    setClosureSummary,
    treatmentRequired = false,
    treatmentField,
    treatmentMode = '',
    setTreatmentMode,
    isShortcutsOpen,
    setIsShortcutsOpen,
    isPublishConfirmOpen,
    setIsPublishConfirmOpen,
    isClearConfirmOpen,
    setIsClearConfirmOpen,
    onClearContent,
    onPublish,
    onPublishAndClose,
    onRequestPublishAndClose,
    publishing
}) => (
    <div className="inquiry-publish-actions">
        <div className="inquiry-publish-actions__controls relative flex items-center" dir="ltr">
            {isShortcutsOpen && (
                <PublishPopover label="קיצורי מקלדת" onClose={() => setIsShortcutsOpen(false)} className="inquiry-publish-actions__popover inquiry-menu-surface absolute bottom-16 left-12 w-64 rounded-2xl p-3 text-right">
                    <div className="mb-2 text-sm font-black inquiry-primary-text">קיצורי מקלדת</div>
                    <div className="space-y-2 text-xs font-bold inquiry-secondary-text">
                        <div className="flex justify-between"><span>{sending ? 'שלח פנייה' : 'פרסום פנייה'}</span><kbd className="rounded bg-[var(--color-surface-muted)] px-2 py-0.5">Ctrl Enter</kbd></div>
                        <div className="flex justify-between"><span>{sending ? 'שלח פנייה' : 'שמירה וסגירה'}</span><kbd className="rounded bg-[var(--color-surface-muted)] px-2 py-0.5">Ctrl S</kbd></div>
                        <div className="flex justify-between"><span>פתיחת תבניות</span><kbd className="rounded bg-[var(--color-surface-muted)] px-2 py-0.5">/</kbd></div>
                    </div>
                </PublishPopover>
            )}

            {isClearConfirmOpen && (
                <PublishPopover label="ניקוי תוכן הפנייה" onClose={() => setIsClearConfirmOpen(false)} className="inquiry-publish-actions__popover inquiry-menu-surface absolute bottom-16 left-0 w-80 rounded-2xl p-3 text-right">
                    <div className="text-sm font-black text-red-600 dark:text-red-300">לנקות את תוכן הפנייה?</div>
                    <p className="mt-1 text-xs font-semibold inquiry-secondary-text">כל השדות שמולאו והטיוטה המקומית של החדר הנוכחי יימחקו. טיוטות של חדרים אחרים לא יושפעו.</p>
                    <div className="mt-3 flex justify-start gap-2">
                        <button type="button" onClick={() => setIsClearConfirmOpen(false)} className="inquiry-control h-8 rounded-lg px-3 text-xs font-black">ביטול</button>
                        <button type="button" onClick={onClearContent} className="h-8 rounded-lg bg-red-600 px-4 text-xs font-black text-white shadow-sm shadow-red-200/60 dark:shadow-none">נקה תוכן</button>
                    </div>
                </PublishPopover>
            )}

            {!sending && isPublishConfirmOpen && (
                <PublishPopover label="פרסום וסגירת פנייה" onClose={() => setIsPublishConfirmOpen(false)} className="inquiry-publish-actions__popover inquiry-menu-surface absolute bottom-16 left-24 w-72 rounded-2xl p-3 text-right">
                    <div className="text-sm font-black inquiry-primary-text">לפרסם ולסגור?</div>
                    <p className="mt-1 text-xs font-semibold inquiry-secondary-text">הפנייה תפורסם במצב סגור.</p>
                    {treatmentField && <label className="mt-2 block text-xs font-bold inquiry-primary-text">
                        אופן טיפול בפנייה {treatmentRequired ? '*' : '(אופציונלי)'}
                        {treatmentField.type === 'select' && treatmentField.options?.length ? (
                            <select aria-label="אופן טיפול לסגירה" value={treatmentMode} onChange={(event) => setTreatmentMode?.(event.target.value)} className="inquiry-input-surface mt-1 h-8 w-full rounded-lg px-2 text-right text-xs font-semibold">
                                <option value="">בחירת אופן טיפול</option>
                                {treatmentMode && !treatmentField.options.includes(treatmentMode) && <option value={treatmentMode} disabled>{treatmentMode} (יש לבחור ערך מהרשימה)</option>}
                                {treatmentField.options.map(option => <option key={option} value={option}>{option}</option>)}
                            </select>
                        ) : <input aria-label="אופן טיפול לסגירה" value={treatmentMode} onChange={(event) => setTreatmentMode?.(event.target.value)} className="inquiry-input-surface mt-1 h-8 w-full rounded-lg px-2 text-right text-xs font-semibold" />}
                    </label>}
                    <label className="mt-2 block text-xs font-bold inquiry-primary-text">
                        סיכום טיפול פנימי *
                        <textarea aria-label="סיכום טיפול פנימי" value={closureSummary} onChange={(event) => setClosureSummary?.(event.target.value)} maxLength={5000} rows={3} className="inquiry-input-surface mt-1 w-full resize-y rounded-lg p-2 text-right text-xs font-semibold" />
                    </label>
                    <p className="mt-1 text-[11px] inquiry-muted-text">3–5,000 תווים. הסיכום מיועד לצוות.</p>
                    <div className="mt-3 flex justify-start gap-2">
                        <button type="button" onClick={() => setIsPublishConfirmOpen(false)} className="inquiry-control h-8 rounded-lg px-3 text-xs font-black">ביטול</button>
                        <button type="button" onClick={onPublishAndClose} disabled={publishing} className="h-8 rounded-lg bg-blue-700 px-4 text-xs font-black text-white">אישור</button>
                    </div>
                </PublishPopover>
            )}


            {sending ? <InquirySendButton data-learning-anchor="form-publish" onClick={onPublish} busy={publishing}>שלח פנייה</InquirySendButton>
                : <button type="button" data-learning-anchor="form-publish" onClick={onPublish} disabled={publishing} className="inline-flex h-[38px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-blue-700 bg-blue-700 px-6 text-[13px] font-black leading-none text-white shadow-sm shadow-blue-200" dir="rtl">
                    פרסם פנייה
                </button>}

            {!sending && <button type="button" data-learning-anchor="form-publish-close" disabled={publishing} aria-haspopup="dialog" aria-expanded={Boolean(isPublishConfirmOpen)} onClick={onRequestPublishAndClose} className="inquiry-control inline-flex h-[38px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl px-4 text-[13px] font-black leading-none inquiry-primary-text shadow-sm" dir="rtl">
                פרסם וסגור
            </button>}

            <button type="button" aria-haspopup="dialog" aria-expanded={Boolean(isShortcutsOpen)} onClick={() => setIsShortcutsOpen((value) => !value)} className="inquiry-control flex w-[38px] shrink-0 items-center justify-center rounded-xl p-0 text-[var(--color-primary)]" aria-label="קיצורי מקלדת">
                <Icon name="keyboard" className="h-[18px] w-[18px] shrink-0" />
            </button>
            <button type="button" disabled={publishing} aria-haspopup="dialog" aria-expanded={Boolean(isClearConfirmOpen)} onClick={() => setIsClearConfirmOpen(true)} className="inline-flex h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-red-200 bg-red-50 px-3 text-[12px] font-black leading-none text-red-700 shadow-sm transition hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-400/30 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/15" dir="rtl">
                <Icon name="trash" className="h-3.5 w-3.5" />
                נקה תוכן
            </button>
        </div>
    </div>
);

export default PublishActions;
