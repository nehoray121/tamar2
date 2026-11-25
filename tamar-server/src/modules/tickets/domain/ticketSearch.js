const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Existing free-text search remains substring based. Clients looking up a known
// number can opt into a selective indexed equality/prefix search explicitly.
function ticketSearch(search, mode = 'contains') {
    if (mode === 'number') return { ticketNumber: search };
    if (mode === 'numberPrefix') return { ticketNumber: new RegExp('^' + escapeRegex(search)) };
    const regex = new RegExp(escapeRegex(search), 'iu');
    return { $or: [{ ticketNumber: regex }, { subject: regex }, { description: regex }] };
}
module.exports = { ticketSearch };
