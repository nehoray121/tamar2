import React from 'react';

// Only the safe ticket DTO is presented here; external identity/binding keys
// are never needed to explain who closed the inquiry.
export default function TicketClosureSummary({ ticket }) {
    if (ticket?.status !== 'CLOSED' || !ticket.closure) return null;
    const { closure } = ticket;
    const external = closure.source === 'ITZI' && closure.actor?.kind === 'EXTERNAL_REQUESTER';
    const professional = closure.actor?.kind === 'EXTERNAL_PROFESSIONAL';
    const actor = external ? 'מבקש הפנייה (IT-Zi)' : closure.actor?.displayName || (professional ? 'איש מקצוע (Operations)' : 'משתמש תמר');
    const date = closure.closedAt ? new Date(closure.closedAt) : null;
    const validDate = date && Number.isFinite(date.getTime());
    return (
        <section data-testid="ticket-closure-summary" aria-label="פרטי הסגירה" className="inquiry-soft-panel rounded-xl p-4 text-sm inquiry-primary-text">
            <h3 className="mb-2 font-black">פרטי הסגירה</h3>
            <dl className="space-y-2">
                <div><dt className="inline font-bold">נסגרה על ידי: </dt><dd className="inline" data-testid="ticket-closure-actor">{actor}</dd></div>
                <div><dt className="inline font-bold">מועד הסגירה: </dt><dd className="inline"><time dateTime={validDate ? date.toISOString() : undefined}>{validDate ? new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'medium' }).format(date) : 'לא זמין'}</time></dd></div>
                <div><dt className="font-bold">סיכום הסגירה</dt><dd className="whitespace-pre-wrap break-words" dir="auto">{closure.summary || 'לא הוזן סיכום'}</dd></div>
            </dl>
        </section>
    );
}
