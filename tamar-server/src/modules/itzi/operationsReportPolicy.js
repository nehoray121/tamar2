const HARD_MAX_REPORT_BYTES = 8 * 1024 * 1024;
const REPORT_KINDS = Object.freeze(['ISSUE_REPORT', 'TREATMENT_REPORT']);
const number = minimum => ({ bsonType: ['int', 'long', 'double', 'decimal'], minimum, maximum: Number.MAX_SAFE_INTEGER - 1, multipleOf: 1 });
const uuid = { bsonType: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' };
const resource = { bsonType: 'string', pattern: '^(intake|manual):[a-f0-9]{24}$' };
const sha = { bsonType: 'string', pattern: '^[a-f0-9]{64}$' };
const originalBytes = { ...number(1), maximum: HARD_MAX_REPORT_BYTES }, storedBytes = { ...number(1), maximum: HARD_MAX_REPORT_BYTES + 65536 };
const uploadedBy = { bsonType: 'object', required: ['source'], additionalProperties: false, properties: {
    source: { enum: ['SUPPORT', 'OPERATIONS', 'TAMAR'] }, integrationClientId: { bsonType: 'objectId' }, identityKey: { bsonType: 'string', maxLength: 256 }, userId: { bsonType: 'objectId' }
} };
// New writes always provide version/currentOperationId. Their optionality allows
// existing files to remain readable until the explicit metadata-only migration.
const reportValidator = { $jsonSchema: {
    bsonType: 'object',
    required: ['resourceId', 'systemId', 'storageEnvironmentId', 'kind', 'source', 'contentType', 'encoding', 'sha256', 'originalBytes', 'storedBytes', 'content', 'createdAt'],
    properties: {
        resourceId: resource, systemId: { bsonType: 'objectId' }, storageEnvironmentId: { bsonType: 'objectId' },
        integrationClientId: { bsonType: 'objectId' }, externalReportId: uuid,
        kind: { enum: REPORT_KINDS }, source: { enum: ['ITZI_OPERATIONS', 'ITZI_SUPPORT', 'TAMAR'] },
        contentType: { enum: ['text/html; charset=utf-8'] }, encoding: { enum: ['gzip'] }, sha256: sha,
        originalBytes, storedBytes, content: { bsonType: 'binData' }, uploadedByIdentityKey: { bsonType: 'string', minLength: 1, maxLength: 256 },
        createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }, uploadedBy,
        version: number(1), currentOperationId: uuid, treatmentCycle: number(0),
        closureEventId: { bsonType: 'objectId' }, closureVersion: number(1), closureEventAt: { bsonType: 'date' }
    },
    oneOf: [
        { properties: { kind: { enum: ['ISSUE_REPORT'] } }, not: { anyOf: [{ required: ['treatmentCycle'] }, { required: ['closureEventId'] }, { required: ['closureVersion'] }, { required: ['closureEventAt'] }] } },
        { properties: { kind: { enum: ['TREATMENT_REPORT'] } }, anyOf: [{ required: ['treatmentCycle'] }, { required: ['closureEventId', 'closureVersion', 'closureEventAt'] }] }
    ]
} };
// Closed allowlist: a raw driver cannot put historical content/html/rawPayload
// into a receipt. Retain operation proof indefinitely, never previous files.
const receiptValidator = { $jsonSchema: {
    bsonType: 'object', additionalProperties: false,
    required: ['writeActorKey', 'operationId', 'resourceId', 'reportId', 'kind', 'expectedVersion', 'version', 'sha256', 'originalBytes', 'storedBytes', 'acceptedAt', 'uploadedBy', 'fingerprint'],
    properties: {
        _id: { bsonType: 'objectId' }, writeActorKey: { bsonType: 'string', pattern: '^(?:(?:integration|user):[a-f0-9]{24}|windows:[a-f0-9]{64})$' },
        operationId: uuid, resourceId: resource, reportId: { bsonType: 'objectId' }, kind: { enum: REPORT_KINDS },
        expectedVersion: number(0), version: number(1), sha256: sha, originalBytes, storedBytes,
        treatmentCycle: number(0), acceptedAt: { bsonType: 'date' }, uploadedBy, fingerprint: sha,
        legacy: { bsonType: 'bool' }, closureEventId: { bsonType: 'objectId' }, closureVersion: number(1), closureEventAt: { bsonType: 'date' }
    }
} };
module.exports = { reportValidator, receiptValidator, REPORT_KINDS, HARD_MAX_REPORT_BYTES };

