const mongoose = require('mongoose');
const topology = require('../../infrastructure/database/topology.js');
const { connectionFor } = require('../../infrastructure/database/modelFactory.js');
const validators = { ...require('./operationsActivityValidators.js'), operationsReports: require('./operationsReportPolicy.js').reportValidator,
    operationsReportReceipts: require('./operationsReportPolicy.js').receiptValidator, integrationClients: require('./storageContract.js').validators.integrationClients };
const { canonical } = require('./validation.js');
const addedCollections = Object.freeze({ management: ['integrationClients', 'operationsReports', 'operationsReportReceipts'], environment: ['operationsViews', 'operationsSessions', 'operationsActivity'] });
const same = (a, b) => String(a) === String(b);
const knownLegacyIndex = (collection, previous, expected) => collection === 'operationsReports'
    && previous.name === 'uniq_operations_external_report' && previous.unique === true && !previous.partialFilterExpression
    && !previous.sparse && !previous.hidden && !previous.collation && previous.expireAfterSeconds === undefined
    && canonical(previous.key) === canonical({ integrationClientId: 1, externalReportId: 1 })
    && canonical(expected.key) === canonical(previous.key)
    && canonical(expected.partialFilterExpression) === canonical({ integrationClientId: { $type: 'objectId' }, externalReportId: { $type: 'string' } });
async function legacyMetadata(report, environments, session) {
    if (!report.integrationClientId || !report.externalReportId || !report.uploadedByIdentityKey) throw new Error('LEGACY_REPORT_ATTRIBUTION_MISSING');
    const uploadedBy = { source: 'OPERATIONS', integrationClientId: report.integrationClientId, identityKey: report.uploadedByIdentityKey };
    let treatmentCycle;
    if (report.kind === 'TREATMENT_REPORT') {
        const environment = environments.find(row => same(row._id, report.storageEnvironmentId));
        if (!environment) throw new Error('LEGACY_REPORT_ENVIRONMENT_MISSING');
        const db = mongoose.connection.useDb(environment.databaseName, { useCache: true }).db;
        const event = await db.collection('events').findOne({ _id: report.closureEventId, recordKind: 'TICKET_HISTORY', eventType: 'TICKET_CLOSED', versionAfter: report.closureVersion }, { session });
        if (!event) throw new Error('LEGACY_REPORT_CLOSURE_MISSING');
        if (report.resourceId.startsWith('manual:')) {
            if (!same(event.ticketId, report.resourceId.slice(7))) throw new Error('LEGACY_REPORT_CLOSURE_TARGET_MISMATCH');
        } else {
            const intake = await db.collection('intakeRequests').findOne({ _id: new mongoose.Types.ObjectId(report.resourceId.slice(7)) }, { session, projection: { linkedInquiryId: 1 } });
            if (!intake || !same(intake.linkedInquiryId, event.ticketId)) throw new Error('LEGACY_REPORT_CLOSURE_TARGET_MISMATCH');
        }
        const reopen = await db.collection('events').find({ recordKind: 'TICKET_HISTORY', ticketId: event.ticketId, eventType: 'TICKET_REOPENED', versionAfter: { $lt: report.closureVersion } }, { session, projection: { versionAfter: 1 } }).sort({ versionAfter: -1 }).limit(1).next();
        treatmentCycle = reopen?.versionAfter ?? 0;
    }
    const source = { resourceId: report.resourceId, kind: report.kind, expectedVersion: 0,
        ...(treatmentCycle !== undefined ? { treatmentCycle } : {}), sha256: report.sha256, originalBytes: report.originalBytes };
    return { update: { version: 1, currentOperationId: report.externalReportId, updatedAt: report.createdAt, uploadedBy,
        ...(treatmentCycle !== undefined ? { treatmentCycle } : {}) },
    receipt: { writeActorKey: 'integration:' + report.integrationClientId, operationId: report.externalReportId,
        ...source, reportId: report._id, version: 1, storedBytes: report.storedBytes, acceptedAt: report.createdAt,
        uploadedBy, fingerprint: require('./OperationsReportService.js').receiptFingerprint(source), legacy: true,
        ...(report.closureEventId ? { closureEventId: report.closureEventId, closureVersion: report.closureVersion, closureEventAt: report.closureEventAt } : {}) } };
}
async function planOperationsMigration() {
    topology.loadModelCatalog();
    const environments = await connectionFor('management').collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT', provisioningState: 'READY' }, { projection: { _id: 1, databaseName: 1, connectionKey: 1, schemaVersion: 1 } }).toArray();
    const targets = [{ scope: 'management', database: topology.DATABASES.management }];
    for (const row of environments) {
        if (!topology.isEnvironmentDatabaseName(row.databaseName, row._id) || row.connectionKey !== 'primary' || row.schemaVersion !== 1) throw new Error('OPERATIONS_MIGRATION_INVALID_REGISTRY');
        targets.push({ scope: 'environment', database: row.databaseName });
    }
    const plan = [], conflicts = [];
    for (const target of targets) {
        const db = mongoose.connection.useDb(target.database, { useCache: true }).db;
        const existing = await db.listCollections({}, { nameOnly: false }).toArray();
        const indexes = topology.getIndexContracts(target.scope);
        for (const collection of addedCollections[target.scope]) {
            const prior = existing.find(row => row.name === collection), expected = indexes[collection];
            const actions = [];
            if (!prior) actions.push('CREATE_COLLECTION');
            else {
                const invalidCount = await db.collection(collection).countDocuments({ $nor: [validators[collection]] });
                if (invalidCount) conflicts.push({ database: target.database, collection, code: 'NONCONFORMING_RECORDS', count: invalidCount });
            }
            if (!prior || canonical(prior.options?.validator || {}) !== canonical(validators[collection])) actions.push('INSTALL_VALIDATOR');
            const present = prior ? await db.collection(collection).listIndexes().toArray() : [];
            for (const index of expected) {
                const previous = present.find(item => item.name === index.name);
                if (previous && (previous.expireAfterSeconds !== index.expireAfterSeconds || canonical(previous.key) !== canonical(index.key) || Boolean(previous.unique) !== Boolean(index.unique)
                    || Boolean(previous.sparse) !== Boolean(index.sparse) || Boolean(previous.hidden) !== Boolean(index.hidden)
                    || canonical(previous.collation || {}) !== canonical(index.collation || {}) || canonical(previous.partialFilterExpression || {}) !== canonical(index.partialFilterExpression || {}))) {
                    if (knownLegacyIndex(collection, previous, index)) actions.push(`REPLACE_LEGACY_INDEX:${index.name}`);
                    else conflicts.push({ database: target.database, collection, code: 'INDEX_NAME_CONFLICT', index: index.name });
                }
                if (!previous) {
                    if (prior && index.unique) {
                        const group = Object.fromEntries(Object.keys(index.key).map((key, i) => [`k${i}`, `$${key}`]));
                        const duplicates = await db.collection(collection).aggregate([{ $match: index.partialFilterExpression || {} }, { $group: { _id: group, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $limit: 1 }]).toArray();
                        if (duplicates.length) conflicts.push({ database: target.database, collection, code: 'DUPLICATE_UNIQUE_KEYS', index: index.name });
                    }
                    actions.push(`CREATE_INDEX:${index.name}`);
                }
            }
            plan.push({ ...target, collection, actions, indexes: expected });
        }
    }
    const management = connectionFor('management').db;
    const collections = await management.listCollections({}, { nameOnly: true }).toArray();
    const legacyReports = [];
    if (collections.some(row => row.name === 'operationsReports')) {
        const cursor = management.collection('operationsReports').find({ version: { $exists: false } }, { projection: { content: 0 } });
        for await (const report of cursor) {
            try {
                const metadata = await legacyMetadata(report, environments);
                const oldReceipt = collections.some(row => row.name === 'operationsReportReceipts') ? await management.collection('operationsReportReceipts').findOne({ writeActorKey: metadata.receipt.writeActorKey, operationId: metadata.receipt.operationId }) : null;
                if (oldReceipt && (!same(oldReceipt.reportId, report._id) || oldReceipt.fingerprint !== metadata.receipt.fingerprint)) throw new Error('LEGACY_REPORT_RECEIPT_CONFLICT');
                legacyReports.push({ id: String(report._id), resourceId: report.resourceId, kind: report.kind, version: 1 });
            } catch (error) { conflicts.push({ database: topology.DATABASES.management, collection: 'operationsReports', id: String(report._id), code: error.message }); }
        }
    }
    return { migration: 'itzi-operations-report-replacement-v2', safeToApply: !conflicts.length, conflicts, plan, legacyReports };
}
async function runOperationsMigration({ dryRun = true } = {}) {
    const result = await planOperationsMigration();
    if (dryRun || !result.safeToApply) return { ...result, dryRun, applied: false };
    // Preflight covers every target before the first additive DDL operation.
    // Re-running after interruption resumes safely. No content is removed. The
    // sole DDL replacement is the known legacy index's partial-filter upgrade.
    for (const row of result.plan) {
        const db = mongoose.connection.useDb(row.database, { useCache: true }).db;
        if (row.actions.includes('CREATE_COLLECTION')) {
            try { await db.createCollection(row.collection, { validator: validators[row.collection], validationLevel: 'strict', validationAction: 'error' }); }
            catch (error) { if (error.code !== 48) throw error; }
        }
        await db.command({ collMod: row.collection, validator: validators[row.collection], validationLevel: 'strict', validationAction: 'error' });
        for (const action of row.actions.filter(value => value.startsWith('REPLACE_LEGACY_INDEX:'))) {
            const name = action.slice('REPLACE_LEGACY_INDEX:'.length);
            const current = (await db.collection(row.collection).listIndexes().toArray()).find(index => index.name === name);
            const expected = row.indexes.find(index => index.name === name);
            if (current && knownLegacyIndex(row.collection, current, expected)) await db.collection(row.collection).dropIndex(name);
            else if (current && canonical(current.partialFilterExpression || {}) !== canonical(expected.partialFilterExpression || {})) throw new Error('OPERATIONS_MIGRATION_INDEX_CHANGED');
        }
        if (row.indexes.length) await db.collection(row.collection).createIndexes(row.indexes);
    }
    const management = connectionFor('management').db;
    const environments = await management.collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT', provisioningState: 'READY' }).toArray();
    let upgradedReports = 0;
    for (const legacy of result.legacyReports) {
        const session = await mongoose.startSession();
        try { const upgraded = await session.withTransaction(async () => {
            const report = await management.collection('operationsReports').findOne({ _id: new mongoose.Types.ObjectId(legacy.id), version: { $exists: false } }, { session, projection: { content: 0 } });
            if (!report) return false;
            const metadata = await legacyMetadata(report, environments, session);
            const previous = await management.collection('operationsReportReceipts').findOne({ writeActorKey: metadata.receipt.writeActorKey, operationId: metadata.receipt.operationId }, { session });
            if (previous && (!same(previous.reportId, report._id) || previous.fingerprint !== metadata.receipt.fingerprint)) throw new Error('LEGACY_REPORT_RECEIPT_CONFLICT');
            if (!previous) await management.collection('operationsReportReceipts').insertOne(metadata.receipt, { session });
            const changed = await management.collection('operationsReports').updateOne({ _id: report._id, version: { $exists: false } }, { $set: metadata.update }, { session });
            if (changed.modifiedCount !== 1) throw new Error('LEGACY_REPORT_CHANGED');
            return true;
        }); if (upgraded) upgradedReports += 1; } finally { await session.endSession(); }
    }
    return { ...result, dryRun: false, applied: true, upgradedReports };
}
module.exports = { addedCollections, planOperationsMigration, runOperationsMigration, legacyMetadata };
