import React, { useEffect, useState } from 'react';
import { ticketsApi } from '../api/ticketsApi.js';
import { missingActor } from './TicketActors.jsx';
import { formatCheckboxNotes, hasCheckboxNotesValue } from '../../inquiries/domain/checkboxNotes.js';

const labels = {
    TICKET_CREATED: 'פתיחת פנייה', TICKET_UPDATED: 'עריכת פנייה', TICKET_CLOSED: 'סגירת פנייה',
    TICKET_REOPENED: 'פתיחה מחדש', TICKET_ASSIGNEES_UPDATED: 'שינוי שיוך מטפלים',
    TICKET_TRANSFER_INITIATED: 'שליחה לחדר', TICKET_TRANSFER_ACCEPTED: 'קבלת פנייה', TICKET_TRANSFER_CANCELLED: 'ביטול העברה'
};

const noteChanges = entry => {
    const change = entry.changes?.fieldValues;
    const before = change?.before || {};
    const after = change?.after || {};
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(id => {
        if (!hasCheckboxNotesValue(before[id]) && !hasCheckboxNotesValue(after[id])) return [];
        const old = formatCheckboxNotes(before[id]).join(', ');
        const next = formatCheckboxNotes(after[id]).join(', ');
        return old !== next ? [{ id, old, next }] : [];
    });
};

export default function TicketActionHistory({ ticketId, fields = [] }) {
    const [open, setOpen] = useState(false);
    const [page, setPage] = useState(1);
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState(null);
    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        setState(null);
        ticketsApi.history(ticketId, { page, limit: 25, sortDirection: 'desc' }, { signal: controller.signal })
            .then(({ data }) => { if (!controller.signal.aborted) setState(data); })
            .catch(() => { if (!controller.signal.aborted) setState({ error: true }); });
        return () => controller.abort();
    }, [ticketId, open, page, revision]);
    return <details className="inquiry-soft-panel rounded-xl p-4 text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer font-bold">היסטוריית פעולות</summary>
        {open && (state?.error ? <button onClick={() => setRevision(value => value + 1)}>טעינת ההיסטוריה נכשלה · ניסיון נוסף</button>
            : !state ? <p>טוען היסטוריה…</p> : <>
                {!state.items.length && <p>אין פעולות מתועדות</p>}
                <ol>{state.items.map(entry => <li key={entry.id} className="my-2 flex flex-wrap gap-x-3 [overflow-wrap:anywhere]">
                    <strong>{labels[entry.eventType] || entry.eventType}</strong>
                    <span dir="auto" className="min-w-0">{entry.actor?.displayName || missingActor}</span>
                    <time dateTime={entry.createdAt} className="min-w-0 tabular-nums"><bdi>{new Date(entry.createdAt).toLocaleString('he-IL')}</bdi></time>
                    {noteChanges(entry).map(({ id, old, next }) => <p key={id} className="w-full" dir="auto">
                        <strong>{fields.find(field => field.id === id)?.name || id}</strong> · {old || '—'} ← {next || '—'}
                    </p>)}
                </li>)}</ol>
                {page > 1 && <button onClick={() => setPage(page - 1)}>הקודם</button>}
                {state.pagination?.hasNext && <button onClick={() => setPage(page + 1)}>הבא</button>}
            </>)}
    </details>;
}
