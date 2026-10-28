// Explicit operator command. Default is read-only; never loads the normal .env.
const mongoose = require('mongoose');
async function main() {
    const apply = process.argv.includes('--apply');
    if (!process.env.ITZI_MIGRATION_URI) throw new Error('Set explicit ITZI_MIGRATION_URI; the ordinary server connection is never assumed');
    if (apply && !process.argv.includes('--confirm-additive-itzi-schema')) throw new Error('--apply requires --confirm-additive-itzi-schema');
    await mongoose.connect(process.env.ITZI_MIGRATION_URI, { dbName: 'tamar_management', autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
    try {
        const result = await require('../src/modules/itzi/migration.js').runItziMigration({ dryRun: !apply });
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        if (!result.safeToApply) process.exitCode = 2;
    } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(error => { console.error(JSON.stringify({ error: error.code || 'MIGRATION_FAILED', message: /^(Set explicit|--apply)/.test(error.message) ? error.message : 'Migration failed; no records or indexes were deleted' })); process.exitCode = 1; });
module.exports = { main };
