import React, { useEffect, useRef } from 'react';

export default function DeleteUserDialog({ preview, pending, error, needsRefresh, onCancel, onRefresh, onConfirm, returnFocusRef }) {
    const dialogRef = useRef(null);
    const cancelRef = useRef(null);
    useEffect(() => {
        const previous = returnFocusRef?.current || document.activeElement;
        cancelRef.current?.focus();
        return () => previous?.focus?.();
    }, [returnFocusRef]);

    const onKeyDown = (event) => {
        if (event.key === 'Escape' && !pending) {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
        }
        if (event.key !== 'Tab') return;
        const buttons = Array.from(dialogRef.current?.querySelectorAll('button:not(:disabled)') || []);
        const first = buttons[0];
        const last = buttons.at(-1);
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
        }
    };

    const counts = preview.counts || {};
    return (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4" dir="rtl">
            <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="delete-user-title" aria-describedby="delete-user-consequences" aria-busy={pending} onKeyDown={onKeyDown} className="w-full max-w-xl rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-5 shadow-2xl">
                <h2 id="delete-user-title" className="text-lg font-black text-[var(--color-text-primary)]">מחיקת משתמש לצמיתות</h2>
                <p className="mt-3 font-bold text-[var(--color-text-primary)]">{preview.displayName} · {preview.personalNumberMasked || preview.userId}</p>
                <div id="delete-user-consequences" className="mt-3 space-y-2 text-sm leading-6 text-[var(--color-text-secondary)]">
                    <p>החשבון יימחק לצמיתות והגישה למערכת תבוטל, כולל חיבורים פתוחים. לא ניתן לבטל פעולה זו.</p>
                    <ul className="list-inside list-disc">
                        <li>{counts.memberships ?? 0} שיוכים יוסרו.</li>
                        <li>{counts.pendingAccessRequests ?? 0} בקשות גישה ממתינות יוסרו.</li>
                        <li>{counts.activeAssignments ?? 0} שיוכי משימות יוסרו מתוך {counts.affectedTickets ?? 0} פניות. המשימות יישארו ללא שיוך למשתמש זה; לא ייבחר משתמש חלופי.</li>
                    </ul>
                    <p>פניות, הודעות, העברות ורשומות ביקורת יישמרו עם ייחוס היסטורי למשתמש שנמחק.</p>
                </div>
                {error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
                <div className="mt-5 flex flex-wrap justify-end gap-3">
                    <button ref={cancelRef} type="button" disabled={pending} onClick={onCancel} className="inquiry-control rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50">ביטול המחיקה</button>
                    {needsRefresh ? <button type="button" disabled={pending} onClick={onRefresh} className="inquiry-control rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50">רענן פרטי מחיקה</button> : <button type="button" disabled={pending} onClick={onConfirm} className="rounded-xl bg-red-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50">{pending ? 'מוחק...' : 'אישור מחיקה לצמיתות'}</button>}
                </div>
            </section>
        </div>
    );
}
