const test = require('node:test');
const assert = require('node:assert/strict');
const { requireTicketDescription } = require('../src/modules/tickets/domain/ticketDescription.js');
const { parseCreateTicket, parseUpdateTicket } = require('../src/modules/tickets/validation/ticketValidation.js');
const { requireString } = require('../src/shared/validation/strictValidation.js');

const parse = (middleware, body) => {
    const request = { body };
    let failure;
    let called = false;
    middleware(request, null, (error) => { called = true; failure = error; });
    assert.equal(called, true);
    if (failure) throw failure;
    return request.ticketInput;
};
const createBody = (description, overrides = {}) => ({
    roomId: '507f1f77bcf86cd799439011', subject: 'Multiline inquiry', description, ...overrides
});

test('create and update request validators preserve description plus appended template line breaks', () => {
    for (const lineBreak of ['\n', '\r\n', '\r']) {
        const description = `תיאור מקורי${lineBreak}תוכן תבנית${lineBreak}${lineBreak}המשך טיפול`;
        assert.equal(parse(parseCreateTicket, createBody(description)).description, description);
        assert.equal(parse(parseUpdateTicket, { description }).description, description);
    }
});

test('description keeps existing NFKC and trim while retaining internal formatting', () => {
    assert.equal(requireTicketDescription('  Ａ\n  ב\nג  '), 'A\n  ב\nג');
});

test('create and update keep the exact 20000-character limit including newlines', () => {
    const limit = `${'x'.repeat(9999)}\n${'y'.repeat(10000)}`;
    assert.equal(limit.length, 20000);
    assert.equal(parse(parseCreateTicket, createBody(limit)).description, limit);
    assert.equal(parse(parseUpdateTicket, { description: limit }).description, limit);
    for (const middleware of [parseCreateTicket, parseUpdateTicket]) {
        const body = middleware === parseCreateTicket ? createBody(`${limit}z`) : { description: `${limit}z` };
        assert.throws(() => parse(middleware, body), { code: 'VALIDATION_ERROR', statusCode: 400 });
    }
});

test('description rejects empty, nonstring and other control characters at any position', () => {
    for (const invalid of ['', ' \n\r\n ', undefined, null, 1, {}, []]) {
        assert.throws(() => requireTicketDescription(invalid), { code: 'VALIDATION_ERROR', statusCode: 400 });
    }
    for (let point = 0; point <= 0x7f; point += 1) {
        if (point >= 0x20 && point !== 0x7f) continue;
        if (point === 0x0a || point === 0x0d) continue;
        for (const value of [`text${String.fromCharCode(point)}after`, `${String.fromCharCode(point)}text`, `text${String.fromCharCode(point)}`]) {
            assert.throws(() => requireTicketDescription(value), { code: 'VALIDATION_ERROR' }, `control U+${point.toString(16)}`);
        }
    }
});

test('multiline exception does not extend to subject, request identifiers or shared single-line validation', () => {
    assert.throws(() => parse(parseCreateTicket, createBody('safe\ntext', { subject: 'subject\ninjection' })), { code: 'VALIDATION_ERROR' });
    assert.throws(() => parse(parseCreateTicket, createBody('safe\ntext', { clientRequestId: 'request\ninjection' })), { code: 'VALIDATION_ERROR' });
    assert.throws(() => parse(parseUpdateTicket, { subject: 'subject\ninjection' }), { code: 'VALIDATION_ERROR' });
    assert.throws(() => requireString('user\nidentity', 'personalNumber'), { code: 'VALIDATION_ERROR' });
});
