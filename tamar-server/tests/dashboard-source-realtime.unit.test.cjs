const test = require('node:test');
const assert = require('node:assert/strict');
const ItziService = require('../src/modules/itzi/ItziService.js');
const Publisher = require('../src/modules/organization/services/OrganizationRealtimePublisher.js');
const { parseQuery } = require('../src/api/controllers/AnalyticsController.js');

test('saved routing invalidation reaches system, environment, sub-environment and room audiences', () => {
    const events = [];
    const publisher = new Publisher({});
    publisher.setIo({ to(rooms) { return { emit(event, payload) { events.push({ rooms, event, payload }); } }; } });
    ItziService.prototype.publish.call({ realtimePublisher: publisher }, {
        systemId:'system-1', environmentId:'env-1', subEnvironmentId:'sub-1', roomId:'room-old', version:4,
        identityBinding:{secret:'DO NOT EMIT'}, rawPayload:{secret:'DO NOT EMIT'}
    });
    assert.deepEqual(events[0].rooms,['system:system-1','environment:env-1','subEnvironment:sub-1','room:room-old']);
    assert.equal(events[0].event,'itzi:changed'); assert.equal(events[0].payload.routingVersion,4);
    assert.equal(JSON.stringify(events).includes('DO NOT EMIT'),false);
});
test('dashboard source parser only accepts explicit creation sources', () => {
    for(const source of ['all','TAMAR','ITZI']) assert.equal(parseQuery({source}).source,source);
    for(const source of ['MANUAL','itzi',['ITZI'],{$ne:'TAMAR'}]) assert.throws(()=>parseQuery({source}));
});
