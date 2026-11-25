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
module.exports = { decodeCursor, encodeCursor };
