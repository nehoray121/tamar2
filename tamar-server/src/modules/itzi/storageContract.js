const object = (required, properties, extra = {}) => ({ $jsonSchema: { bsonType: 'object', required, properties, ...extra } });
const oid = { bsonType: 'objectId' }, number = { bsonType: ['int', 'long', 'double'], minimum: 0 };
const person = { bsonType: 'object', required: ['key', 'issuer', 'subject'], properties: { key: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' }, issuer: { bsonType: 'string' }, subject: { bsonType: 'string' }, provider: { bsonType: 'string' }, displayName: { bsonType: 'string' }, userId: oid }, additionalProperties: false };
const validators = {
    integrationClients: object(['name', 'active', 'credentialHash', 'scopes', 'environmentIds', 'version'], { active: { bsonType: 'bool' }, credentialHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' }, environmentIds: { bsonType: 'array', items: oid }, scopes: { bsonType: 'array', items: { enum: require('./scopes.js').CLIENT_SCOPES } }, version: number, operationFence: number }),
    intakeDirectory: object(['integrationClientId', 'externalRequestId', 'environmentId', 'intakeRequestId', 'payloadFingerprint'], { integrationClientId: oid, environmentId: oid, intakeRequestId: oid, externalRequestId: { bsonType: 'string' }, payloadFingerprint: { bsonType: 'string' } }),
    itziRouting: object(['environmentId', 'systemId', 'version', 'fence', 'readiness'], { environmentId: oid, systemId: oid, version: number, fence: number, readiness: { enum: ['NOT_CONFIGURED', 'READY'] }, roomId: { bsonType: ['objectId', 'null'] }, subEnvironmentId: { bsonType: ['objectId', 'null'] } }),
    intakeRequests: object(['integrationClientId', 'externalRequestId', 'rawPayload', 'payloadFingerprint', 'receivedAt', 'systemId', 'environmentId', 'status', 'routeStatus', 'routingVersion', 'effectivePriority', 'version'], {
        integrationClientId: oid, environmentId: oid, systemId: oid, rawPayload: { bsonType: 'object' }, payloadFingerprint: { bsonType: 'string' }, receivedAt: { bsonType: 'date' },
        status: { enum: ['PENDING', 'APPROVED', 'REJECTED'] }, routeStatus: { enum: ['RESOLVED', 'NEEDS_CONFIGURATION'] }, effectivePriority: { enum: ['LOW'] }, version: number, routingVersion: number,
        submittedBy: person, requesterBinding: person, requesterBindingActive: { bsonType: 'bool' }
    }, { oneOf: [
        { properties: { status: { enum: ['PENDING'] }, linkedInquiryId: { bsonType: 'null' } } },
        { required: ['linkedInquiryId', 'linkedInquiryNumber', 'reviewedBy', 'reviewedAt'], properties: { status: { enum: ['APPROVED'] }, linkedInquiryId: oid, linkedInquiryNumber: { bsonType: 'string', minLength: 1 } } },
        { required: ['rejectionReason', 'reviewedBy', 'reviewedAt'], properties: { status: { enum: ['REJECTED'] }, linkedInquiryId: { bsonType: 'null' }, rejectionReason: { bsonType: 'string', minLength: 1 } } }
    ] }),
    integrationTicketLinks: object(['systemId', 'environmentId', 'integrationClientId', 'ticketId', 'publicSubject', 'publicDescription', 'isPublic', 'source', 'version'], { environmentId: oid, intakeRequestId: oid, ticketId: oid, isPublic: { bsonType: 'bool' }, source: { enum: ['ITZI', 'MANUAL'] }, version: number }, { oneOf: [
        { required: ['intakeRequestId'], properties: { source: { enum: ['ITZI'] } } },
        { required: ['identityBinding'], properties: { source: { enum: ['MANUAL'] }, identityBinding: { bsonType: 'object' } }, not: { required: ['intakeRequestId'] } }
    ] }),
    intakeCategories: object(['environmentId', 'systemId', 'roomId', 'name', 'normalizedName', 'boardType', 'isActive', 'version'], { environmentId: oid, roomId: oid, boardType: { enum: ['INTAKE'] }, isActive: { bsonType: 'bool' }, version: number })
};
validators.integrationTicketLinks.$jsonSchema.properties.lastSelfClose = {
    bsonType: 'object', required: ['expectedVersion', 'closedVersion', 'payloadFingerprint', 'closedAt'],
    properties: {
        expectedVersion: { ...number, minimum: 1, multipleOf: 1 }, closedVersion: { ...number, minimum: 2, multipleOf: 1 },
        payloadFingerprint: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' }, closedAt: { bsonType: 'date' }
    }, additionalProperties: false
};
validators.integrationTicketLinks.$jsonSchema.properties.requesterBinding = person;
module.exports = { validators };
