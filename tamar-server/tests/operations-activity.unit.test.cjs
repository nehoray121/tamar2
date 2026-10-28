'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { command, groupProfessionals } = require('../src/modules/itzi/operations/OperationsActivityService.js');
const { schemas } = require('../src/modules/itzi/operations/operationsActivityModels.js');
const validators = require('../src/modules/itzi/operations/operationsActivityValidators.js');
const OperationsRealtimePublisher = require('../src/modules/itzi/operations/OperationsRealtimePublisher.js');
test('presence commands require ordered server-issued semantics and explicit treatment mode', () => {
    const sessionId = randomUUID();
    assert.equal(command('open', null, { sessionId, sequence: 1 }).state, 'VIEWING');
    for (const value of [0, -1, 1.1, '1', Number.MAX_SAFE_INTEGER, Infinity]) assert.throws(() => command('heartbeat', sessionId, { sequence: value }), { code: 'INVALID_ACTIVITY_SEQUENCE' });
    assert.throws(() => command('open', null, { sessionId, sequence: 2 }), { code: 'INVALID_ACTIVITY_SEQUENCE' });
    assert.throws(() => command('state', sessionId, { sequence: 2, state: 'WORKING' }), { code: 'WORKING_REASON_REQUIRED' });
    assert.throws(() => command('state', sessionId, { sequence: 2, state: 'VIEWING', workingReason: 'EXPLICIT_TREATMENT_MODE' }), { code: 'INVALID_WORKING_REASON' });
    assert.throws(() => command('heartbeat', sessionId, { sequence: 2, name: 'forged' }), { code: 'UNKNOWN_ITZI_FIELD' });
    assert.equal(command('state', sessionId, { sequence: 2, state: 'WORKING', workingReason: 'EXPLICIT_TREATMENT_MODE' }).fingerprint,
        command('state', sessionId, { workingReason: 'EXPLICIT_TREATMENT_MODE', state: 'WORKING', sequence: 2 }).fingerprint);
});
test('realtime metadata is sent only to currently authorized sockets and authorization revision races fail closed', async () => {
    const emitted = [], resource = { linked: true, resourceId: 'intake:123', type: 'intake', id: '123' };
    let revision = 0;
    const publisher = new OperationsRealtimePublisher({ access: { async internal(userId) {
        if (userId === 'denied') throw Object.assign(new Error('Denied'), { statusCode: 403 });
        if (userId === 'raced') revision++;
        if (userId === 'unlinked') return { type: resource.type, id: resource.id, linked: false };
        return resource;
    } } });
    publisher.setIo({ operationsAuthorizationRevision: () => revision, sockets: { sockets: new Map(['allowed', 'denied', 'raced', 'unlinked'].map(userId => [userId, { connected: true, data: { userId }, emit: (event, payload) => emitted.push({ userId, event, payload }) }])) } });
    await publisher.publish({ event: 'itzi:activity-changed', resource });
    assert.deepEqual(emitted, ['allowed', 'unlinked'].map(userId => ({ userId, event: 'itzi:activity-changed', payload: { resourceId: 'intake:123', type: 'intake', id: '123' } })));
    publisher.stop();
});
test('multiple sessions collapse by verified identity; working wins and latest signed name wins', () => {
    const result = groupProfessionals([
        { identityKey: 'a', displayName: 'New trusted name', identity: { issuedAt: '2026-01-02' }, state: 'VIEWING' },
        { identityKey: 'a', displayName: 'Old trusted name', identity: { issuedAt: '2026-01-01' }, state: 'WORKING' },
        { identityKey: 'b', displayName: 'Second person', identity: { issuedAt: '2026-01-02' }, state: 'VIEWING' }
    ]);
    assert.equal(result.length, 2); assert.equal(result[0].displayName, 'New trusted name'); assert.equal(result[0].state, 'WORKING');
});
test('unique global person/resource views have no TTL; temporary session cleanup uses separate purge time', () => {
    const viewIndexes = schemas.viewSchema.indexes(), sessionIndexes = schemas.sessionSchema.indexes();
    assert(viewIndexes.some(([key, options]) => key.resourceId === 1 && key.identityKey === 1 && options.unique));
    assert(viewIndexes.every(([, options]) => options.expireAfterSeconds === undefined));
    assert(sessionIndexes.some(([key, options]) => key.purgeAt === 1 && options.expireAfterSeconds === 0));
    assert(sessionIndexes.every(([key, options]) => !key.expiresAt || options.expireAfterSeconds === undefined));
    assert.equal(validators.operationsSessions.$jsonSchema.additionalProperties, false);
});
