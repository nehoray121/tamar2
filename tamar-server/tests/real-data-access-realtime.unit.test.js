const test = require('node:test');
const assert = require('node:assert/strict');
const AccessFlowRealtimePublisher = require('../src/modules/accessRequests/services/AccessFlowRealtimePublisher.js');
const { ROLES } = require('../src/shared/auth/policy/constants.js');

const createPublisher = () => {
    const emissions = [];
    const publisher = new AccessFlowRealtimePublisher({
        personalNumberService: { identityRoom: () => 'identity:requester' }
    });
    publisher.setIo({
        to(rooms) {
            return {
                emit(eventName, payload) {
                    emissions.push({ rooms: Array.isArray(rooms) ? rooms : [rooms], eventName, payload });
                }
            };
        }
    });
    return { emissions, publisher };
};

const emittedRooms = (emissions) => new Set(emissions.flatMap(({ rooms }) => rooms));

test('ROOM_USER access requests invalidate requester and every authorized reviewer scope', () => {
    const { emissions, publisher } = createPublisher();
    publisher.requestCreated({
        _id: 'request-1',
        status: 'PENDING',
        requestedRole: ROLES.ROOM_USER,
        systemId: 'system-1',
        subEnvironmentId: 'sub-1',
        roomId: 'room-1'
    }, { identity: {}, userId: 'user-1' });

    assert.deepEqual(
        emittedRooms(emissions),
        new Set(['identity:requester', 'user:user-1', 'reviewer:system:system-1', 'reviewer:subEnvironment:sub-1', 'reviewer:room:room-1'])
    );
    assert.equal(emissions.every(({ eventName }) => eventName === 'access-request:created'), true);
});

test('SYSTEM_ADMIN requests are visible only to the requester and System reviewers', () => {
    const { emissions, publisher } = createPublisher();
    publisher.requestUpdated({
        _id: 'request-2',
        status: 'APPROVED',
        requestedRole: ROLES.SYSTEM_ADMIN,
        systemId: 'system-1',
        subEnvironmentId: 'sub-1'
    }, { identity: {} });

    assert.deepEqual(
        emittedRooms(emissions),
        new Set(['identity:requester', 'reviewer:system:system-1'])
    );
});
