// Physical Mongo validators deliberately do not load Mongoose/model routing.
const resource = {
    _id: { bsonType: 'objectId' },
    resourceId: { bsonType: 'string', pattern: '^(intake|manual):[a-f0-9]{24}$' },
    environmentId: { bsonType: 'objectId' }, systemId: { bsonType: 'objectId' }, storageEnvironmentId: { bsonType: 'objectId' }
};
const identityKey = { bsonType: 'string', pattern: '^[a-f0-9]{64}$' };
const date = { bsonType: 'date' };
const number = minimum => ({ bsonType: ['double', 'int', 'long', 'decimal'], minimum });
function validator(properties, required) {
    return { $jsonSchema: { bsonType: 'object', additionalProperties: false,
        required: ['resourceId', 'environmentId', 'systemId', ...required], properties: { ...resource, ...properties } } };
}
module.exports = {
    operationsViews: validator({ identityKey, firstOpenedAt: date }, ['identityKey', 'firstOpenedAt']),
    operationsSessions: validator({ sessionId: { bsonType: 'string', pattern: '^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' },
        integrationClientId: { bsonType: 'objectId' }, identityKey, identity: { bsonType: 'object' },
        displayName: { bsonType: 'string', minLength: 1, maxLength: 200 }, state: { enum: ['VIEWING', 'WORKING'] },
        status: { enum: ['ACTIVE', 'LEFT', 'EXPIRED', 'REVOKED'] }, sequence: number(1),
        lastFingerprint: identityKey, openedAt: date, expiresAt: date, endedAt: date, purgeAt: date
    }, ['sessionId', 'integrationClientId', 'identityKey', 'identity', 'displayName', 'state', 'status', 'sequence', 'lastFingerprint', 'openedAt', 'expiresAt', 'purgeAt']),
    operationsActivity: validator({ type: { enum: ['intake', 'inquiry'] }, targetId: { bsonType: 'objectId' },
        version: number(0), fence: number(0), fingerprint: { bsonType: 'string' }, totalUniqueProfessionals: number(0), activeCount: number(0),
        nextExpiryAt: { bsonType: ['date', 'null'] }, updatedAt: date
    }, ['type', 'targetId', 'version', 'fence', 'totalUniqueProfessionals', 'activeCount', 'updatedAt'])
};
