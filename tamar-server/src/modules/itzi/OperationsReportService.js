const { OperationsReport, OperationsReportReceipt, REPORT_KINDS } = require('./OperationsReport.js');
const { modelForEnvironment } = require('../../infrastructure/database/modelFactory.js');
const { treatmentCycle } = require('./operationsReportLifecycle.js');
const v = require('./validation.js');
const content = require('./operationsReportContent.js');
require('../tickets/models/TicketHistory.js');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const versionOf = row => row.version ?? 1;
const receiptFingerprint = input => v.fingerprint({
    resourceId: input.resourceId, kind: input.kind, expectedVersion: input.expectedVersion,
    treatmentCycle: input.treatmentCycle ?? null, sha256: input.sha256,
    originalBytes: input.originalBytes, contentType: 'text/html; charset=utf-8'
});
const operationMetadata = row => ({
    id: row.operationId, reportId: String(row.reportId), kind: row.kind, version: row.version,
    sha256: row.sha256, originalBytes: row.originalBytes, storedBytes: row.storedBytes,
    treatmentCycle: row.treatmentCycle ?? null, acceptedAt: row.acceptedAt
});
function publicMetadata(row, latestClosure, ticket, currentCycle) {
    const reference = latestClosure?.treatmentReport;
    const associated = reference ? String(reference.id) === String(row._id) && reference.version === versionOf(row) && reference.sha256 === row.sha256
        : row.closureVersion !== undefined && latestClosure?.version === row.closureVersion;
    return {
        id: String(row._id), kind: row.kind, source: row.source, contentType: row.contentType,
        sha256: row.sha256, originalBytes: row.originalBytes, storedBytes: row.storedBytes,
        version: versionOf(row), createdAt: row.createdAt, updatedAt: row.updatedAt || row.createdAt,
        uploadedBy: { source: row.uploadedBy?.source || 'OPERATIONS' },
        treatmentCycle: row.treatmentCycle ?? null,
        isCurrentTreatmentCycle: row.kind === 'TREATMENT_REPORT' ? row.treatmentCycle !== undefined && row.treatmentCycle === currentCycle : null,
        closureEventId: row.closureEventId ? String(row.closureEventId) : associated ? latestClosure.eventId : null,
        closureVersion: row.closureVersion ?? (associated ? latestClosure.version : null),
        closedAt: row.closureEventAt ?? (associated ? latestClosure.closedAt : null),
        isCurrentClosure: row.kind === 'TREATMENT_REPORT' ? ticket?.status === 'CLOSED' && Boolean(associated) : null
    };
}
class OperationsReportService {
    constructor({ accessService, maxBytes } = {}) {
        if (!accessService) throw new Error('OperationsReportService requires the shared Operations access service');
        this.access = accessService; this.maxBytes = content.maxReportBytes(maxBytes);
    }
    async getClosureMetadata(resource, { session } = {}) {
        if (!resource.ticket) return null;
        return this.access.run(resource, async () => {
            const History = await modelForEnvironment('TicketHistory', resource.storageEnvironmentId, { session });
            const row = await History.findOne({ ticketId: resource.ticket._id, eventType: 'TICKET_CLOSED' })
                .sort({ versionAfter: -1 }).session(session || null).select('_id versionAfter createdAt metadata.treatmentReport').lean();
            return row ? { eventId: String(row._id), version: row.versionAfter, closedAt: row.createdAt, treatmentReport: row.metadata?.treatmentReport || null } : null;
        });
    }
    cycle(resource, session) { return this.access.run(resource, () => treatmentCycle(resource.ticket, { session })); }
    async describe(row, resource, session) {
        return publicMetadata(row, await this.getClosureMetadata(resource, { session }), resource.ticket, await this.cycle(resource, session));
    }
    assertKindAccess(resource, kind) {
        if (!resource.allowedReportKinds?.includes(kind)) v.fail(403, 'REPORT_KIND_FORBIDDEN', 'This actor is not authorized for this report kind');
    }
    async upload(context, type, targetId, kind, options, buffer) {
        v.keys(options, ['externalReportId', 'expectedVersion', 'treatmentCycle', 'contentType'], 'report metadata');
        if (!REPORT_KINDS.includes(kind)) v.fail(422, 'INVALID_REPORT_KIND', 'Report kind must be ISSUE_REPORT or TREATMENT_REPORT');
        if (typeof options.externalReportId !== 'string' || !UUID.test(options.externalReportId)) v.fail(400, 'INVALID_EXTERNAL_REPORT_ID', 'X-ITZI-Report-Id must be a lowercase operation UUID');
        if (!Number.isSafeInteger(options.expectedVersion) || options.expectedVersion < 0 || options.expectedVersion >= Number.MAX_SAFE_INTEGER - 1) v.fail(400, 'REPORT_VERSION_REQUIRED', 'X-ITZI-Report-Version must be a nonnegative safe integer');
        if (kind === 'TREATMENT_REPORT' && (!Number.isSafeInteger(options.treatmentCycle) || options.treatmentCycle < 0 || options.treatmentCycle >= Number.MAX_SAFE_INTEGER)) v.fail(400, 'REPORT_TREATMENT_CYCLE_REQUIRED', 'X-ITZI-Treatment-Cycle must be the server-provided nonnegative cycle');
        if (kind === 'ISSUE_REPORT' && options.treatmentCycle !== undefined) v.fail(400, 'UNEXPECTED_REPORT_TREATMENT_CYCLE', 'Issue reports do not have a treatment cycle');
        const original = content.validateReportBody(buffer, options.contentType, this.maxBytes);
        const authorized = await this.access.reportWriter(context, type, targetId);
        this.assertKindAccess(authorized, kind);
        const compressed = await content.compressReport(buffer);
        const execute = () => this.access.reportTransaction(context, type, targetId,
            (resource, session) => this.storeAuthorized(resource, kind, options, original, compressed, session));
        try { return await execute(); }
        catch (error) { if (error.code !== 11000) throw error; return await execute(); }
    }
    async storeAuthorized(resource, kind, options, original, compressed, session) {
        if (!session) throw new Error('Report storage requires a transaction session');
        this.assertKindAccess(resource, kind);
        const operationKey = { writeActorKey: resource.writeActorKey, operationId: options.externalReportId };
        const fingerprint = receiptFingerprint({ resourceId: resource.resourceId, kind, expectedVersion: options.expectedVersion, treatmentCycle: options.treatmentCycle, ...original });
        const prior = await OperationsReportReceipt.findOne(operationKey).session(session).lean();
        const current = await OperationsReport.findOne({ resourceId: resource.resourceId, kind }).session(session).lean();
        if (prior) {
            if (prior.fingerprint !== fingerprint) v.fail(409, 'EXTERNAL_REPORT_ID_CONFLICT', 'This operation ID was accepted for a different target, version, cycle or content');
            if (!current || String(current._id) !== String(prior.reportId)) v.fail(503, 'REPORT_RECEIPT_TARGET_UNAVAILABLE', 'The accepted operation exists but its current report slot is unavailable');
            return { operation: operationMetadata(prior), current: await this.describe(current, resource, session), replayed: true,
                superseded: versionOf(current) !== prior.version || current.sha256 !== prior.sha256 };
        }
        // Receipt replay above may succeed after close. A new write may not.
        if (!resource.canWrite?.[kind]) v.fail(409, 'REPORT_RESOURCE_STATE_CONFLICT', 'New report writes require a pending intake or open inquiry; treatment requires an open inquiry');
        const cycle = await this.cycle(resource, session);
        if (kind === 'TREATMENT_REPORT' && options.treatmentCycle !== cycle) v.fail(409, 'REPORT_TREATMENT_CYCLE_CONFLICT', 'The inquiry was reopened; review the current treatment cycle');
        if (current && current.version === undefined) v.fail(503, 'REPORT_MIGRATION_REQUIRED', 'Existing report metadata must be migrated before replacement');
        if ((current ? versionOf(current) : 0) !== options.expectedVersion) v.fail(409, 'REPORT_VERSION_CONFLICT', 'The report changed; review the current file before a new operation');
        const now = new Date(), nextVersion = options.expectedVersion + 1;
        const values = { source: resource.uploadedBy.source === 'TAMAR' ? 'TAMAR' : resource.uploadedBy.source === 'SUPPORT' ? 'ITZI_SUPPORT' : 'ITZI_OPERATIONS',
            contentType: 'text/html; charset=utf-8', encoding: 'gzip', ...original, storedBytes: compressed.length, content: compressed,
            version: nextVersion, currentOperationId: options.externalReportId, uploadedBy: resource.uploadedBy, updatedAt: now,
            ...(kind === 'TREATMENT_REPORT' ? { treatmentCycle: cycle } : {}) };
        let stored;
        if (!current) {
            const [created] = await OperationsReport.create([{ resourceId: resource.resourceId, systemId: resource.systemId, storageEnvironmentId: resource.storageEnvironmentId, kind,
                ...(resource.uploadedBy.integrationClientId ? { integrationClientId: resource.uploadedBy.integrationClientId, externalReportId: options.externalReportId } : {}), ...values }], { session });
            stored = created.toObject();
        } else {
            stored = await OperationsReport.findOneAndUpdate({ _id: current._id, resourceId: resource.resourceId, kind, version: options.expectedVersion },
                { $set: values, $unset: { closureEventId: 1, closureVersion: 1, closureEventAt: 1, uploadedByIdentityKey: 1 } },
                { session, returnDocument: 'after', runValidators: true }).lean();
            if (!stored) v.fail(409, 'REPORT_VERSION_CONFLICT', 'The report changed; review the current file before a new operation');
        }
        const [receipt] = await OperationsReportReceipt.create([{ ...operationKey, resourceId: resource.resourceId, reportId: stored._id, kind,
            expectedVersion: options.expectedVersion, version: nextVersion, ...original, storedBytes: compressed.length,
            ...(kind === 'TREATMENT_REPORT' ? { treatmentCycle: cycle } : {}), acceptedAt: now, uploadedBy: resource.uploadedBy, fingerprint }], { session });
        return { operation: operationMetadata(receipt), current: await this.describe(stored, resource, session), replayed: false, superseded: false };
    }
    async replacedClosures(resource, report, session) {
        if (!resource.ticket) return [];
        return this.access.run(resource, async () => {
            const History = await modelForEnvironment('TicketHistory', resource.storageEnvironmentId, { session });
            const events = await History.find({ ticketId: resource.ticket._id, eventType: 'TICKET_CLOSED', 'metadata.treatmentReport': { $exists: true } })
                .sort({ versionAfter: -1 }).limit(20).session(session || null).select('_id createdAt metadata.treatmentReport').lean();
            const unavailable = events.filter(event => {
                const ref = event.metadata.treatmentReport;
                return !report || String(ref.id) !== String(report._id) || ref.version !== versionOf(report) || ref.sha256 !== report.sha256;
            }).map(event => ({ eventId: String(event._id), closedAt: event.createdAt, reportId: String(event.metadata.treatmentReport.id),
                version: event.metadata.treatmentReport.version, sha256: event.metadata.treatmentReport.sha256, contentAvailable: false }));
            const legacy = await OperationsReportReceipt.find({ resourceId: resource.resourceId, kind: 'TREATMENT_REPORT', legacy: true, closureEventId: { $exists: true } })
                .sort({ closureEventAt: -1 }).limit(20).session(session || null).lean();
            for (const row of legacy) if ((!report || String(row.reportId) !== String(report._id) || row.version !== versionOf(report) || row.sha256 !== report.sha256) && !unavailable.some(event => event.eventId === String(row.closureEventId))) {
                unavailable.push({ eventId: String(row.closureEventId), closedAt: row.closureEventAt, reportId: String(row.reportId), version: row.version, sha256: row.sha256, contentAvailable: false });
            }
            return unavailable.sort((a, b) => new Date(b.closedAt) - new Date(a.closedAt)).slice(0, 20);
        });
    }
    async metadataFor(resource) {
        return this.access.run(resource, async () => {
            const rows = await OperationsReport.find({ resourceId: resource.resourceId, kind: { $in: resource.allowedReportKinds || REPORT_KINDS } }).sort({ kind: 1 }).lean();
            const cycle = await this.cycle(resource), closure = await this.getClosureMetadata(resource);
            const allowTreatment = resource.allowedReportKinds?.includes('TREATMENT_REPORT');
            return { items: rows.map(row => publicMetadata(row, closure, resource.ticket, cycle)), currentCycle: allowTreatment ? cycle : null,
                status: resource.ticket?.status || resource.intake?.status, canWrite: resource.canWrite, maxOriginalBytes: this.maxBytes,
                replacedClosures: allowTreatment ? await this.replacedClosures(resource, rows.find(row => row.kind === 'TREATMENT_REPORT')) : [] };
        });
    }
    async metadata(actorId, type, targetId) { return this.metadataFor(await this.access.internalReport(actorId, type, targetId)); }
    async writerMetadata(context, type, targetId) { return this.metadataFor(await this.access.reportWriter(context, type, targetId)); }
    async authorizedReport(actorId, type, targetId, reportId, version) {
        if (!Number.isSafeInteger(version) || version < 1 || version >= Number.MAX_SAFE_INTEGER) v.fail(400, 'REPORT_VERSION_REQUIRED', 'Pin the requested report version');
        const reportObjectId = v.objectId(reportId, 'reportId');
        const resource = await this.access.internalReport(actorId, type, targetId);
        return this.access.run(resource, async () => {
            const report = await OperationsReport.findOne({ _id: reportObjectId, resourceId: resource.resourceId }).select('+content').lean();
            if (!report) v.fail(404, 'REPORT_NOT_FOUND', 'The report was not found');
            if (versionOf(report) !== version) v.fail(409, 'REPORT_VERSION_CONFLICT', 'This report version was replaced and its content is no longer available');
            return { resource, report };
        });
    }
    async readFile(actorId, type, targetId, reportId, version, preview) {
        const { resource, report } = await this.authorizedReport(actorId, type, targetId, reportId, version);
        const buffer = await content.originalReport(report);
        const refreshed = await this.access.internalReport(actorId, type, targetId);
        if (refreshed.resourceId !== resource.resourceId) v.fail(404, 'REPORT_NOT_FOUND', 'The report was not found');
        const latest = await OperationsReport.findOne({ _id: report._id, resourceId: refreshed.resourceId }).select('version sha256').lean();
        if (!latest || versionOf(latest) !== version || latest.sha256 !== report.sha256) v.fail(409, 'REPORT_VERSION_CONFLICT', 'This report version was replaced and its content is no longer available');
        return { ...(preview ? { html: content.renderSafeReport(buffer) } : { buffer }), headers: { ...content.securityHeaders,
            'Content-Type': preview ? 'text/html; charset=utf-8' : 'application/octet-stream',
            ...(preview ? {} : { 'Content-Disposition': 'attachment; filename="operations-' + String(report._id) + '-v' + version + '.html"' }) },
            metadata: await this.describe(report, refreshed) };
    }
    preview(actorId, type, targetId, reportId, version) { return this.readFile(actorId, type, targetId, reportId, version, true); }
    source(actorId, type, targetId, reportId, version) { return this.readFile(actorId, type, targetId, reportId, version, false); }
}
module.exports = OperationsReportService;
module.exports.publicMetadata = publicMetadata;
module.exports.receiptFingerprint = receiptFingerprint;

