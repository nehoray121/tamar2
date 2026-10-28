const topology = require('../../../infrastructure/database/topology.js');
const { connectionFor } = require('../../../infrastructure/database/modelFactory.js');
const { requireEnvironmentOu, ENVIRONMENT_OU_INDEX } = require('../domain/environmentOu.js');
const canonical = value => JSON.stringify(value, (_key, nested) => nested && typeof nested === 'object' && !Array.isArray(nested)
    ? Object.fromEntries(Object.keys(nested).sort().map(key => [key, nested[key]])) : nested);
const indexShape = index => ({ key: index.key, unique: Boolean(index.unique), partialFilterExpression: index.partialFilterExpression || {} });

async function planEnvironmentOuMigration() {
    const db = connectionFor('management').db, collection = 'organizationRegistry';
    const info = (await db.listCollections({ name: collection }).toArray())[0];
    if (!info) return { migration: 'environment-ou-20261027', safeToApply: false, conflicts: [{ code: 'ORGANIZATION_REGISTRY_MISSING' }], actions: [] };
    const expectedIndex = topology.getIndexContracts('management')[collection].find(index => index.name === ENVIRONMENT_OU_INDEX);
    const indexes = await db.collection(collection).listIndexes().toArray();
    const previousIndex = indexes.find(index => index.name === ENVIRONMENT_OU_INDEX);
    const conflicts = [], seen = new Map(); let environmentCount = 0, missingOuCount = 0;
    const cursor = db.collection(collection).find({ recordKind: 'ENVIRONMENT' }, { projection: { _id: 1, ou: 1, ouVersion: 1 } });
    for await (const row of cursor) {
        environmentCount += 1;
        if (row.ouVersion !== undefined && (!Number.isSafeInteger(row.ouVersion) || row.ouVersion < 0)) conflicts.push({ code: 'INVALID_ENVIRONMENT_OU_VERSION', environmentId: String(row._id) });
        if (!Object.hasOwn(row, 'ou')) { missingOuCount += 1; continue; }
        try { requireEnvironmentOu(row.ou); }
        catch { conflicts.push({ code: 'INVALID_ENVIRONMENT_OU', environmentId: String(row._id) }); continue; }
        if (seen.has(row.ou)) conflicts.push({ code: 'DUPLICATE_ENVIRONMENT_OU', environmentIds: [seen.get(row.ou), String(row._id)] });
        else seen.set(row.ou, String(row._id));
    }
    if (previousIndex && canonical(indexShape(previousIndex)) !== canonical(indexShape(expectedIndex))) conflicts.push({ code: 'INDEX_NAME_CONFLICT', index: ENVIRONMENT_OU_INDEX });
    for (const index of indexes) if (index.name !== ENVIRONMENT_OU_INDEX && canonical(index.key) === canonical(expectedIndex.key)) conflicts.push({ code: 'INDEX_KEY_CONFLICT', index: index.name });
    const validator = topology.validatorFor('management', collection), actions = [];
    if (!previousIndex) actions.push('CREATE_GLOBAL_PARTIAL_UNIQUE_OU_INDEX');
    if (canonical(info.options?.validator || {}) !== canonical(validator)) actions.push('INSTALL_OPTIONAL_OU_VALIDATOR');
    return { migration: 'environment-ou-20261027', database: db.databaseName, collection, safeToApply: conflicts.length === 0,
        environmentCount, missingOuCount, assignedOuCount: environmentCount - missingOuCount, conflicts, actions, index: expectedIndex, validator };
}
async function runEnvironmentOuMigration({ dryRun = true } = {}) {
    const plan = await planEnvironmentOuMigration();
    if (dryRun || !plan.safeToApply) return { ...plan, dryRun, applied: false };
    const db = connectionFor('management').db;
    // Additive metadata only. Never assign OU values, rename environments, drop
    // indexes/records, or traverse per-environment databases.
    if (plan.actions.includes('CREATE_GLOBAL_PARTIAL_UNIQUE_OU_INDEX')) await db.collection(plan.collection).createIndexes([plan.index]);
    if (plan.actions.includes('INSTALL_OPTIONAL_OU_VALIDATOR')) await db.command({ collMod: plan.collection, validator: plan.validator, validationLevel: 'strict', validationAction: 'error' });
    return { ...plan, dryRun: false, applied: plan.actions.length > 0 };
}
module.exports = { planEnvironmentOuMigration, runEnvironmentOuMigration };
