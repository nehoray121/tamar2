import React from 'react';

export default function DraftRecoveryNotice({ draft }) {
    if (!draft?.blocked && !draft?.error) return null;
    return <div role={draft.error ? 'alert' : 'status'} className="my-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-sm text-[var(--color-text-primary)]">
        {draft.error || 'קיימת טיוטה מקומית. יש לשחזר או להשליך אותה לפני המשך העריכה.'}
        {draft.blocked && <button type="button" onClick={draft.offer} className="inquiry-control ms-3 rounded-lg px-3 py-1 font-bold">בחירת טיוטה</button>}
    </div>;
}
