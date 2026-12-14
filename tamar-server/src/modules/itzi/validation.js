const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const AppError = require('../../shared/errors/AppError.js');
const fail = (statusCode, code, message, fieldErrors) => { throw new AppError({ statusCode, code, message, fieldErrors }); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const plain = value => value && typeof value === 'object' && !Array.isArray(value) && [null, Object.prototype].includes(Object.getPrototypeOf(value));
function keys(value, allowed, label = 'body', unknownStatus = 400) {
    if (!plain(value)) fail(400, 'INVALID_ITZI_PAYLOAD', `${label} must be a JSON object`);
    for (const key of Object.keys(value)) if (!allowed.includes(key) || ['__proto__', 'prototype', 'constructor'].includes(key)) fail(unknownStatus, 'UNKNOWN_ITZI_FIELD', `Unknown ${label} field`, { [label]: 'Contains an unknown field' });
}
function text(value, max, field, required = true) {
    if (value === undefined && !required) return;
    if (typeof value !== 'string' || (required && !value.trim()) || value.length > max || /[\u0000]/u.test(value)) fail(422, 'INVALID_ITZI_FIELD', `Invalid ${field}`, { [field]: `Expected ${required ? 'non-empty ' : ''}string of at most ${max} UTF-16 code units` });
}
function headerKey(body, header) {
    if (typeof body?.externalRequestId !== 'string' || !UUID.test(body.externalRequestId) || header !== body.externalRequestId) fail(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key must match the lowercase UUID externalRequestId');
}
// IT-Zi PhoneFormat.Format groups Israeli numbers for display. Validate the
// ticket value without changing the frozen intake body used for replay.
function ticketPhone(value) {
    return typeof value === 'string' && /^(?:0[23489]|0[57][0-9])-[0-9]{3}-[0-9]{4}$/.test(value)
        ? value.replaceAll('-', '') : value;
}
function validatePayload(body, header, { legacyReplay = false, client4123 = false } = {}) {
    const payloadKeys = (value, allowed, label) => keys(value, allowed, label, 422);
    payloadKeys(body, ['schemaVersion', 'externalRequestId', 'ou', 'environmentName', 'subject', 'description', 'priority', 'reportedAt', 'requester', 'device', 'diagnostics', 'submission']);
    headerKey(body, header);
    if (body.schemaVersion !== 2) fail(422, 'UNSUPPORTED_SCHEMA_VERSION', 'schemaVersion must be the number 2');
    if (body.ou === undefined && !legacyReplay) fail(422, 'ITZI_OU_REQUIRED', 'New intake requests require ou as a string of 1-10 ASCII digits', { ou: 'Required for new intake requests' });
    if (body.ou !== undefined && (typeof body.ou !== 'string' || !/^[0-9]{1,10}$/.test(body.ou) || /[^0-9]/.test(body.ou))) fail(422, 'INVALID_ITZI_OU', 'ou must be a string of 1-10 ASCII digits, preserving leading zeros', { ou: 'Expected ^[0-9]{1,10}$ without whitespace or numeric conversion' });
    text(body.environmentName, 200, 'environmentName', false); text(body.subject, 200, 'subject'); text(body.description, 10000, 'description');
    if (!legacyReplay && /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(body.subject)) fail(422, 'INVALID_ITZI_FIELD', 'subject must contain one line without control characters', { subject: 'Expected one line without control characters' });
    if (!['LOW', 'MEDIUM', 'HIGH'].includes(body.priority) && !(legacyReplay && body.priority === undefined)) fail(422, body.priority === undefined ? 'FIELD_SET_2_REQUIRED' : 'INVALID_ITZI_FIELD', 'Field set 2 requires priority LOW, MEDIUM or HIGH');
    if (body.reportedAt === undefined && !legacyReplay) fail(422, 'INVALID_ITZI_FIELD', 'reportedAt is required for new intake requests', { reportedAt: 'Required ISO-8601 UTC timestamp' });
    if (body.reportedAt !== undefined && (typeof body.reportedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(body.reportedAt) || !Number.isFinite(Date.parse(body.reportedAt)))) fail(422, 'INVALID_ITZI_FIELD', 'reportedAt must be an ISO-8601 UTC timestamp', { reportedAt: 'Expected a calendar-valid UTC timestamp ending in Z' });
    if (body.reportedAt !== undefined && new Date(body.reportedAt).toISOString().slice(0, 19) !== body.reportedAt.slice(0, 19)) fail(422, 'INVALID_ITZI_FIELD', 'reportedAt must contain a valid calendar date and time', { reportedAt: 'Invalid calendar date or time' });
    if (body.requester !== undefined) {
        payloadKeys(body.requester, ['claimedPersonalNumber', 'displayName', 'phone'], 'requester');
        const p = body.requester.claimedPersonalNumber;
        const historicalNumber = legacyReplay && typeof p === 'string' && /^[A-Za-z0-9]{1,32}$/.test(p);
        const intakeNumber = typeof p === 'string' && (client4123 ? /^\s*[A-Za-z0-9]{1,32}\s*$/u : /^\s*[A-Za-z0-9]{1,10}\s*$/u).test(p);
        const numberLength = client4123 ? 32 : 10;
        if (p !== undefined && !intakeNumber && !historicalNumber) {
            fail(422, 'INVALID_ITZI_FIELD', 'claimedPersonalNumber must contain 1-' + numberLength + ' ASCII letters or digits',
                { 'requester.claimedPersonalNumber': 'Expected 1-' + numberLength + ' ASCII letters or digits; leading zeros and letter case are preserved' });
        }
        text(body.requester.displayName, 200, 'requester.displayName', false);
        if (body.requester.phone !== undefined) text(ticketPhone(body.requester.phone), legacyReplay || client4123 ? 32 : 10, 'requester.phone');
    }
    if (body.device !== undefined) {
        payloadKeys(body.device, ['hostname', 'os', 'appVersion'], 'device');
        for (const [key, max] of [['hostname', 255], ['os', 100], ['appVersion', 50]]) text(body.device[key], max, `device.${key}`, false);
    }
    if (body.diagnostics !== undefined) {
        if (!Array.isArray(body.diagnostics) || body.diagnostics.length > 50) fail(422, 'INVALID_ITZI_FIELD', 'diagnostics must contain at most 50 records');
        for (const entry of body.diagnostics) {
            payloadKeys(entry, ['code', 'result', 'summary'], 'diagnostics'); text(entry.code, 64, 'diagnostics.code'); text(entry.summary, 2000, 'diagnostics.summary', false);
            if (!['passed', 'failed', 'warning', 'not_run'].includes(entry.result)) fail(422, 'INVALID_ITZI_FIELD', 'Invalid diagnostic result');
        }
    }
    if (body.submission !== undefined) {
        payloadKeys(body.submission, ['mode', 'deviceRelationship', 'diagnosticsSource', 'sendingDevice'], 'submission');
        const submission = body.submission;
        if (!['SELF', 'ON_BEHALF'].includes(submission.mode)) fail(422, 'INVALID_ITZI_SUBMISSION', 'submission.mode must be SELF or ON_BEHALF');
        if (submission.mode === 'ON_BEHALF' || submission.deviceRelationship !== undefined) {
            if (!['SAME_DEVICE', 'OTHER_DEVICE', 'UNKNOWN'].includes(submission.deviceRelationship)) fail(422, 'INVALID_ITZI_SUBMISSION', 'An explicit deviceRelationship is required for ON_BEHALF');
        }
        if (submission.mode === 'ON_BEHALF' || submission.diagnosticsSource !== undefined) {
            if (!['AFFECTED_DEVICE', 'NOT_COLLECTED'].includes(submission.diagnosticsSource)) fail(422, 'INVALID_ITZI_SUBMISSION', 'An explicit diagnosticsSource is required for ON_BEHALF');
        }
        if (submission.diagnosticsSource === 'NOT_COLLECTED' && body.diagnostics?.some(entry => entry.result !== 'not_run')) fail(422, 'ITZI_DIAGNOSTIC_PROVENANCE_CONFLICT', 'Uncollected affected-device diagnostics cannot contain measured results');
        if (submission.sendingDevice !== undefined) {
            payloadKeys(submission.sendingDevice, ['hostname', 'os'], 'submission.sendingDevice');
            text(submission.sendingDevice.hostname, 255, 'submission.sendingDevice.hostname', false);
            text(submission.sendingDevice.os, 100, 'submission.sendingDevice.os', false);
            if (submission.deviceRelationship === 'SAME_DEVICE') for (const key of ['hostname', 'os']) {
                if (body.device?.[key] && submission.sendingDevice[key] && body.device[key] !== submission.sendingDevice[key]) fail(422, 'ITZI_DEVICE_PROVENANCE_CONFLICT', 'SAME_DEVICE cannot describe conflicting affected and sending devices');
            }
        }
    }
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 262144) fail(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large');
    return body;
}
const canonical = value => value && typeof value === 'object' ? Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
const fingerprint = value => createHash('sha256').update(canonical(value)).digest('hex');
const objectId = (value, label = 'id') => { if (typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value)) fail(400, 'INVALID_ITZI_ID', `Invalid ${label}`); return new mongoose.Types.ObjectId(value); };
function version(value) { if (!Number.isSafeInteger(value) || value < 0) fail(400, 'ITZI_VERSION_REQUIRED', 'A non-negative integer expectedVersion is required'); return value; }
function query(input = {}, publicMode = false) {
    keys(input, publicMode ? ['page', 'limit', 'status', 'search'] : ['page', 'limit', 'status', 'search', 'sortBy', 'sortDirection', 'priority', 'categoryId', 'categoryMode', 'pinMode', 'includeArchived']);
    const page = Number(input.page ?? 1), limit = Number(input.limit ?? 25);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail(400, 'INVALID_ITZI_PAGINATION', 'page must be positive and limit must be 1–100');
    if (input.search !== undefined) text(input.search, 200, 'search', false);
    if (input.sortDirection && !['asc', 'desc'].includes(input.sortDirection)) fail(400, 'INVALID_ITZI_SORT', 'Invalid sortDirection');
    if (input.sortBy && !['receivedAt', 'externalRequestId', 'createdAt', 'pinnedAt', 'name'].includes(input.sortBy)) fail(400, 'INVALID_ITZI_SORT', 'Invalid sortBy');
    if (input.categoryMode && !['ALL', 'CATEGORIZED', 'UNCATEGORIZED'].includes(input.categoryMode)) fail(400, 'INVALID_ITZI_FILTER', 'Invalid categoryMode');
    if (input.pinMode && !['ALL', 'PINNED', 'UNPINNED'].includes(input.pinMode)) fail(400, 'INVALID_ITZI_FILTER', 'Invalid pinMode');
    if (input.priority && !['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(input.priority)) fail(400, 'INVALID_ITZI_FILTER', 'Invalid priority');
    return { ...input, page, limit };
}
const pagination = (page, limit, totalItems) => ({ page, limit, totalItems, totalPages: Math.ceil(totalItems / limit), hasNextPage: page * limit < totalItems, hasPreviousPage: page > 1 });
const regex = value => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu');
module.exports = { UUID, fail, keys, text, plain, objectId, version, query, pagination, regex, headerKey, validatePayload, fingerprint, canonical, ticketPhone };
