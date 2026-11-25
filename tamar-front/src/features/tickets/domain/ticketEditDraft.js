export const ticketDraftKey = (actorId, roomId, ticketId) =>
    actorId && ticketId ? `tamar:ticket-edit:v1:${actorId}:${roomId || ''}:${ticketId}` : null;
export function readTicketDraft(storage, key) {
    try {
        const value = key && JSON.parse(storage?.getItem(key) || 'null');
        return value && value.draft && Number.isSafeInteger(value.version) ? value : null;
    } catch { return null; }
}
export function writeTicketDraft(storage, key, draft, version) {
    if (!key) return;
    try {
        if (draft && Number.isSafeInteger(version)) storage?.setItem(key, JSON.stringify({ draft, version }));
        else storage?.removeItem(key);
    } catch { /* Storage may be disabled; in-memory editing still works. */ }
}
