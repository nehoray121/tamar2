'use strict';
const { withDatabaseContext } = require('../../../infrastructure/database/modelFactory.js');
const mongoose = require('mongoose');
const { performance } = require('node:perf_hooks');
const AppError = require('../../../shared/errors/AppError.js');
const { isEnvironmentDatabaseName } = require('../../../infrastructure/database/topology.js');

// Call only after authorization on the canonical ticket. This context is for
// exact same-System hierarchy references, never for general ticket payload reads.
function withTicketReferences(ticket, roomIds, work, session) {
    if (!ticket?.systemId) throw new TypeError('Validated canonical ticket System is required');
    return withDatabaseContext({ systemTask: 'TICKET_REFERENCES', systemIds: [String(ticket.systemId)],
        roomIds: [...new Set(roomIds.filter(Boolean).map(String))], session }, work);
}
// Exceptional negative classification only: the caller has already authorized
// transfer of the source ticket and failed its exact same-System target lookup.
// No foreign hierarchy object or payload leaves this function.
async function isForeignTransferRoom(roomId, sourceSystemId, { session } = {}) {
    if (typeof roomId === 'number' || typeof sourceSystemId === 'number'
        || !mongoose.isValidObjectId(roomId) || !mongoose.isValidObjectId(sourceSystemId)) return false;
    const sourceId = new mongoose.Types.ObjectId(String(sourceSystemId));
    const targetId = new mongoose.Types.ObjectId(String(roomId));
    const deadline = performance.now() + 2000;
    const busy = cause => new AppError({ statusCode: 503, code: 'TRANSFER_TARGET_LOOKUP_BUSY',
        message: 'Transfer target classification could not complete. Retry the request.', cause });
    const remaining = () => { const value = Math.floor(deadline - performance.now()); if (value < 1) throw busy(); return value; };
    const connection = require('../../../infrastructure/database/modelFactory.js').connectionFor('management');
    const cursor = connection.db.collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT', provisioningState: 'READY', systemId: { $ne: sourceId } },
        { session, timeoutMS: remaining(), maxTimeMS: remaining(), projection: { _id: 1, systemId: 1, databaseName: 1, connectionKey: 1, schemaVersion: 1 } }).sort({ _id: 1 }).batchSize(100);
    try {
        for await (const environment of cursor) {
            remaining();
            if (!isEnvironmentDatabaseName(environment.databaseName, environment._id)
                || environment.connectionKey !== 'primary' || environment.schemaVersion !== 1) throw busy();
            const found = await connection.getClient().db(environment.databaseName).collection('organizationNodes').findOne({
                _id: targetId, recordKind: 'ROOM', systemId: environment.systemId
            }, { session, timeoutMS: remaining(), maxTimeMS: remaining(), projection: { _id: 1, systemId: 1 } });
            remaining();
            if (found) return true;
        }
        remaining(); return false;
    } catch (error) {
        if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired' || error?.name === 'MongoOperationTimeoutError') throw busy(error);
        throw error;
    } finally {
        try { await cursor.close({ timeoutMS: Math.max(1, Math.floor(deadline - performance.now())) }); }
        catch (error) {
            if (error?.code === 50 || error?.name === 'MongoOperationTimeoutError') throw busy(error);
            throw error;
        }
    }
}
module.exports = { withTicketReferences, isForeignTransferRoom };
