'use strict';
const mongoose = require('mongoose');
async function main() {
    const args = process.argv.slice(2), apply = args.includes('--apply');
    if (args.some(arg => !['--apply', '--confirm-environment-ou-schema'].includes(arg))) throw new Error('Invalid migration option');
    if (!process.env.ENVIRONMENT_OU_MIGRATION_URI) throw new Error('Set explicit ENVIRONMENT_OU_MIGRATION_URI; the ordinary server connection is never assumed');
    if (apply && !args.includes('--confirm-environment-ou-schema')) throw new Error('--apply requires --confirm-environment-ou-schema');
    await mongoose.connect(process.env.ENVIRONMENT_OU_MIGRATION_URI, { dbName: 'tamar_management', autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
    try {
        const result = await require('../src/modules/organization/services/environmentOuMigration.js').runEnvironmentOuMigration({ dryRun: !apply });
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        if (!result.safeToApply) process.exitCode = 2;
    } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(error => {
    console.error(JSON.stringify({ error: error.code || 'ENVIRONMENT_OU_MIGRATION_FAILED', message: /^(Invalid|Set explicit|--apply)/.test(error.message) ? error.message : 'OU migration failed; no environment or inquiry values were changed' }));
    process.exitCode = 1;
});
module.exports = { main };
