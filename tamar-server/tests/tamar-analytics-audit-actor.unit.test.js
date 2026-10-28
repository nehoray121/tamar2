const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { formatAuditActor } = require('../src/modules/analytics/AnalyticsService.js');

test('verified external closure has safe attribution without a local staff account or identity disclosure', () => {
    const externalActor = { source: 'ITZI', integrationClientId: new mongoose.Types.ObjectId(),
        identityKey: 'a'.repeat(64), linkId: new mongoose.Types.ObjectId() };
    const event = Object.freeze({ eventType: 'TICKET_CLOSED', actorUserId: null,
        actorRoleContext: 'EXTERNAL_REQUESTER', externalActor });
    assert.equal(formatAuditActor(event), 'מבקש הפנייה (IT-Zi)');
    assert.equal(formatAuditActor({ ...event, externalActor: { source: 'ITZI' } }), 'לא זמין');
    assert.equal(formatAuditActor({ ...event, eventType: 'TICKET_CREATED' }), 'לא זמין');
    assert.equal(formatAuditActor({ ...event, actorRoleContext: 'ROOM_MANAGER' }), 'לא זמין');
    assert.equal(event.actorUserId, null);
    assert.equal(event.externalActor, externalActor);
});

test('audit actor identifies known installation events without inventing a human identity', () => {
    for (const actorUserId of [undefined, null, '']) {
        assert.equal(formatAuditActor({ eventType: 'LOCAL_INSTALLATION_BOOTSTRAPPED', actorUserId }), 'מערכת');
        assert.equal(formatAuditActor({ eventType: 'TICKET_CREATED', actorUserId }), 'לא זמין');
    }
    assert.equal(formatAuditActor({ action: 'LOCAL_INSTALLATION_BOOTSTRAPPED' }), 'מערכת');
    assert.equal(formatAuditActor(), 'לא זמין');
});

test('audit actor preserves populated human names and unresolved canonical IDs', () => {
    const id = new mongoose.Types.ObjectId('444444444444444444444444');
    assert.equal(formatAuditActor({ actorUserId: { _id: id, displayName: 'נציג סינתטי' } }), 'נציג סינתטי');
    assert.equal(formatAuditActor({ actorUserId: { _id: id } }), String(id));
    assert.equal(formatAuditActor({ actorUserId: id }), String(id));
    assert.equal(formatAuditActor({ actorUserId: String(id) }), String(id));
    assert.equal(formatAuditActor({ eventType: 'LOCAL_INSTALLATION_BOOTSTRAPPED', actorUserId: { displayName: 'מנהל התקנה' } }), 'מנהל התקנה');
});

test('unavailable or malformed actor summaries have a meaningful display fallback without changing records', () => {
    for (const actorUserId of ['   ', 'undefined', 'null', {}, { displayName: '   ' }, { displayName: false }, [], false]) {
        const event = Object.freeze({ eventType: 'TICKET_CREATED', actorUserId });
        assert.equal(formatAuditActor(event), 'לא זמין');
        assert.equal(formatAuditActor({ ...event, eventType: 'LOCAL_INSTALLATION_BOOTSTRAPPED' }), 'מערכת');
        assert.equal(event.actorUserId, actorUserId);
    }
    assert.equal(formatAuditActor(null), 'לא זמין');
    assert.equal(formatAuditActor({ actorUserId: { _id: '444444444444444444444444', displayName: '  ' } }), '444444444444444444444444');
    assert.equal(formatAuditActor({ actorUserId: { displayName: '  נציג סינתטי  ' } }), 'נציג סינתטי');
});
