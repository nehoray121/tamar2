const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { ticketError } = require('./errors.js');
const fail = () => { throw ticketError(400, 'INVALID_TICKET_CURSOR', 'Cursor does not match this query'); };
const fields = new Set(['createdAt', 'updatedAt', 'ticketNumber', 'sequenceNumber']);
const fingerprint = query => crypto.createHash('sha256').update(JSON.stringify(Object.keys(query).sort()
    .filter(key => !['after', 'page', 'limit'].includes(key) && query[key] !== undefined)
    .map(key => [key, query[key]]))).digest('hex');
function decodeCursor(query) {
    if (query.paginationMode !== 'cursor') {
        if (query.after !== undefined) fail();
        return null;
    }
    if (!fields.has(query.sortBy) || query.page !== 1) fail();
    if (!query.after) return null;
    if (typeof query.after !== 'string' || query.after.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(query.after)) fail();
    let cursor;
    try { cursor = JSON.parse(Buffer.from(query.after, 'base64url').toString('utf8')); } catch { fail(); }
    if (!cursor || cursor.v !== 1 || cursor.query !== fingerprint(query) || !/^[a-f0-9]{24}$/.test(cursor.id || '')) fail();
    let value = cursor.value;
    if (query.sortBy.endsWith('At')) {
        if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value))) fail();
        value = new Date(value);
    } else if (query.sortBy === 'sequenceNumber') {
        if (!Number.isSafeInteger(value) || value < 0) fail();
    } else if (typeof value !== 'string' || value.length > 100) fail();
    const op = query.sortDirection === 'asc' ? '$gt' : '$lt';
    return { $or: [{ [query.sortBy]: { [op]: value } }, { [query.sortBy]: value, _id: { [op]: new mongoose.Types.ObjectId(cursor.id) } }] };
}
function encodeCursor(query, row) {
    if (!row || row[query.sortBy] == null) return null;
    return Buffer.from(JSON.stringify({ v: 1, query: fingerprint(query), id: String(row._id), value: row[query.sortBy] })).toString('base64url');
}
// On MongoDB 4.2 a union of these ranges can force a blocking sort.
// Read the rest of the boundary value first, then fetch only the remaining rows.
async function readCursorPage(filter, afterFilter, limit, find) {
    if (!afterFilter) return find(filter, limit);
    const [range, boundary] = afterFilter.$or;
    const sameValue = await find({ $and: [filter, boundary] }, limit);
    if (sameValue.length === limit) return sameValue;
    const filters = [filter, range];
    if (sameValue.length) filters.push({ _id: { $nin: sameValue.map(ticket => ticket._id) } });
    const nextValues = await find({ $and: filters }, limit - sameValue.length);
    return [...sameValue, ...nextValues];
}

module.exports = { decodeCursor, encodeCursor, readCursorPage };
