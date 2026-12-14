'use strict';
const numeric = { bsonType: ['int', 'long', 'double'], minimum: 0 };
const optionalDate = { bsonType: ['date', 'null'] };
const optionalString = maxLength => ({ bsonType: ['string', 'null'], maxLength });
const customerEmailValidator = {
    bsonType: 'object', additionalProperties: false,
    required: ['_id', 'recordKind', 'schemaVersion', 'dedupKey', 'ticketId', 'storageEnvironmentId', 'systemId',
        'handlingEnvironmentId', 'handlingRoomId', 'eventId', 'eventType', 'eventSequence', 'eventAt', 'recipient',
        'deliveryMode', 'snapshot', 'templateVersion', 'messageId', 'state', 'attemptCount', 'maxAttempts', 'manualRetryCount', 'createdAt', 'updatedAt'],
    properties: {
        _id: { bsonType: 'string', pattern: '^customer-email:[a-f0-9]{64}$' }, recordKind: { enum: ['CUSTOMER_EMAIL'] },
        schemaVersion: { enum: [1] }, dedupKey: { bsonType: 'string', maxLength: 160 },
        ticketId: { bsonType: 'objectId' }, storageEnvironmentId: { bsonType: 'objectId' }, systemId: { bsonType: 'objectId' },
        handlingEnvironmentId: { bsonType: 'objectId' }, handlingRoomId: { bsonType: 'objectId' },
        eventId: { bsonType: 'string', maxLength: 160 }, eventType: { enum: ['OPENED', 'UPDATED', 'CLOSED'] },
        eventSequence: { ...numeric, minimum: 1 }, eventAt: { bsonType: 'date' }, recipient: optionalString(254),
        from: optionalString(254), replyTo: optionalString(254), deliveryMode: { enum: ['disabled', 'smtp', 'capture'] },
        snapshot: { bsonType: 'object', additionalProperties: false, required: ['customerName', 'ticketNumber', 'eventAt', 'status', 'handlingRoomName'],
            properties: { customerName: { bsonType: 'string', maxLength: 200 }, ticketNumber: { bsonType: 'string', maxLength: 200 },
                eventAt: { bsonType: 'date' }, status: { enum: ['OPEN', 'CLOSED'] }, handlingRoomName: { bsonType: 'string', maxLength: 200 } } },
        templateVersion: { enum: [1, 2] }, messageId: { bsonType: 'string', maxLength: 160 },
        state: { enum: ['QUEUED', 'RETRY', 'IN_FLIGHT', 'ACCEPTED', 'FAILED', 'UNKNOWN', 'SKIPPED'] },
        skipReason: { enum: ['MISSING_RECIPIENT', 'DELIVERY_DISABLED', null] },
        attemptCount: numeric, maxAttempts: { ...numeric, minimum: 1, maximum: 13 }, manualRetryCount: { ...numeric, maximum: 3 },
        nextAttemptAt: optionalDate, leaseOwner: optionalString(80), leaseUntil: optionalDate, attemptStartedAt: optionalDate,
        acceptedAt: optionalDate, completedAt: optionalDate, lastErrorCode: optionalString(64),
        lastResponseCode: { bsonType: ['int', 'long', 'double', 'null'] }, createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }
};
module.exports = { customerEmailValidator };
