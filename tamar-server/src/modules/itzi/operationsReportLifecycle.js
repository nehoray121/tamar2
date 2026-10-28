const { assertExactKeys, requireObjectId, validationError } = require('../../shared/validation/strictValidation.js');
const v = require('./validation.js');

// A treatment cycle is the most recent committed reopen version, or zero for
// the initial open period. Clients receive it from the server, never predict a
// future closure version. It does not advance on report/presence writes.
async function treatmentCycle(ticket, { session } = {}) {
    if (!ticket) return null;
    const History = require('../tickets/models/TicketHistory.js');
    const row = await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_REOPENED' })
        .sort({ versionAfter: -1 }).session(session || null).select('versionAfter').lean();
    return row?.versionAfter ?? 0;
}

function parseTreatmentReportReference(input) {
    if (input === undefined) return undefined;
    assertExactKeys(input, ['id', 'version']);
    const id = requireObjectId(input.id, 'treatmentReport.id');
    if (!Number.isSafeInteger(input.version) || input.version < 1 || input.version >= Number.MAX_SAFE_INTEGER) {
        throw validationError('treatmentReport.version must be a positive safe integer');
    }
    return { id, version: input.version };
}

async function ticketReportResourceId(ticket, { session } = {}) {
    const factory = require('../../infrastructure/database/modelFactory.js');
    const directory = await factory.getDirectoryCollection().findOne({ _id: ticket._id }, session ? { session } : {});
    const environmentId = directory?.storageEnvironmentId || ticket.storageEnvironmentId;
    if (!environmentId) v.fail(503, 'OPERATIONS_RESOURCE_UNAVAILABLE', 'Canonical inquiry storage is unavailable');
    require('./models.js');
    const Link = await factory.modelForEnvironment('ItziIntegrationTicketLink', environmentId, { session });
    const link = await Link.findOne({ ticketId: ticket._id }).session(session || null).select('source intakeRequestId').lean();
    return link?.source === 'ITZI' && link.intakeRequestId ? `intake:${link.intakeRequestId}` : `manual:${ticket._id}`;
}

async function bindTreatmentReportForClose(ticket, input, { session } = {}) {
    const reference = parseTreatmentReportReference(input);
    // Summary-only closure is deliberately independent of report availability.
    if (!reference) return null;
    if (!session) throw new Error('Binding a report to closure requires a transaction');
    const { OperationsReport } = require('./OperationsReport.js');
    const resourceId = await ticketReportResourceId(ticket, { session });
    const cycle = await treatmentCycle(ticket, { session });
    const report = await OperationsReport.findOne({ _id: reference.id, resourceId, kind: 'TREATMENT_REPORT' })
        .session(session).lean();
    if (!report) v.fail(409, 'REPORT_VERSION_CONFLICT', 'The selected treatment report is unavailable; review the current file');
    if ((report.version ?? 1) !== reference.version) v.fail(409, 'REPORT_VERSION_CONFLICT', 'The selected treatment report was replaced; review its new version explicitly');
    if (report.treatmentCycle !== cycle) v.fail(409, 'REPORT_TREATMENT_CYCLE_CONFLICT', 'The report belongs to another treatment cycle');
    // Both uploads and Ticket mutations write the canonical directory row in
    // their transaction. This serializes close/upload without changing Ticket
    // version, SLA, timestamps or history as a side effect of report writes.
    const factory = require('../../infrastructure/database/modelFactory.js');
    const fence = await factory.getDirectoryCollection().updateOne({ _id: ticket._id, version: ticket.version,
        currentEnvironmentId: ticket.environmentId, currentRoomId: ticket.currentRoomId },
    { $inc: { operationsFence: 1 } }, { session });
    if (fence.modifiedCount !== 1) v.fail(409, 'VERSION_CONFLICT', 'The inquiry changed while selecting its treatment report');
    return { id: String(report._id), version: report.version ?? 1, sha256: report.sha256,
        treatmentCycle: cycle, originalBytes: report.originalBytes, storedBytes: report.storedBytes };
}

async function withReportContentAvailability(ticket, entries) {
    const references = entries.filter(entry => entry.metadata?.treatmentReport).map(entry => entry.metadata.treatmentReport);
    if (!references.length) return entries;
    const { OperationsReport } = require('./OperationsReport.js');
    const resourceId = await ticketReportResourceId(ticket);
    const ids = references.map(reference => reference.id).filter(id => /^[a-f0-9]{24}$/.test(String(id)));
    const reports = await OperationsReport.find({ _id: { $in: ids }, resourceId, kind: 'TREATMENT_REPORT' })
        .select('_id version sha256').lean();
    return entries.map(entry => {
        const reference = entry.metadata?.treatmentReport;
        if (!reference) return entry;
        const current = reports.find(report => String(report._id) === String(reference.id));
        return { ...entry, metadata: { ...entry.metadata, treatmentReport: { ...reference,
            contentAvailable: Boolean(current && (current.version ?? 1) === reference.version && current.sha256 === reference.sha256) } } };
    });
}

module.exports = { treatmentCycle, parseTreatmentReportReference, ticketReportResourceId,
    bindTreatmentReportForClose, withReportContentAvailability };
