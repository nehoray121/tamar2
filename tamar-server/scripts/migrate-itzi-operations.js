// Explicit operator command. Default is read-only; never loads the normal .env.
const mongoose = require('mongoose');
async function main() {
    const apply = process.argv.includes('--apply');
    if (!process.env.ITZI_OPERATIONS_MIGRATION_URI) throw new Error('Set explicit ITZI_OPERATIONS_MIGRATION_URI; the ordinary server connection is never assumed');
    if (apply && !process.argv.includes('--confirm-additive-operations-schema')) throw new Error('--apply requires --confirm-additive-operations-schema');
    await mongoose.connect(process.env.ITZI_OPERATIONS_MIGRATION_URI, { dbName: 'tamar_management', autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
    try {
        const result = await require('../src/modules/itzi/operationsMigration.js').runOperationsMigration({ dryRun: !apply });
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        if (!result.safeToApply) process.exitCode = 2;
    } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(error => { console.error(JSON.stringify({ error: error.code || 'MIGRATION_FAILED', message: /^(Set explicit|--apply)/.test(error.message) ? error.message : 'Migration failed; inspect the target with dry-run before resuming. Earlier schema or metadata steps may already have completed.' })); process.exitCode = 1; });
module.exports = { main };
