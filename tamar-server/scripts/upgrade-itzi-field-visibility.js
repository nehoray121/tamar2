'use strict';

// Operator-only, single-room repair. Default is dry-run; never reads .env,
// discovers a target, provisions fields, or changes routing/inquiry values.
const mongoose = require('mongoose');
function parseArguments(args) {
    const values = {}, flags = new Set();
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (['--apply', '--confirm-itzi-field-visibility'].includes(argument)) {
            if (flags.has(argument)) throw new Error('Invalid duplicate option');
            flags.add(argument);
        } else if (['--actor-id', '--environment-id', '--room-id', '--expected-version'].includes(argument)) {
            if (Object.hasOwn(values, argument) || args[index + 1] === undefined) throw new Error('Invalid option value');
            values[argument] = args[++index];
        } else throw new Error('Invalid option');
    }
    for (const key of ['--actor-id', '--environment-id', '--room-id']) if (!/^[a-fA-F0-9]{24}$/.test(values[key] || '')) throw new Error('Explicit actor, environment and room ObjectIds are required');
    const dryRun = !flags.has('--apply');
    if (!dryRun && !flags.has('--confirm-itzi-field-visibility')) throw new Error('--apply requires --confirm-itzi-field-visibility');
    const rawVersion = values['--expected-version'];
    if ((!dryRun && rawVersion === undefined) || (rawVersion !== undefined && (!/^[1-9]\d*$/.test(rawVersion) || !Number.isSafeInteger(Number(rawVersion))))) throw new Error('A positive --expected-version is required for apply');
    return { actorId: values['--actor-id'], environmentId: values['--environment-id'], roomId: values['--room-id'], input: { dryRun, ...(rawVersion !== undefined ? { expectedVersion: Number(rawVersion) } : {}) } };
}
async function main() {
    const options = parseArguments(process.argv.slice(2));
    if (!process.env.ITZI_MIGRATION_URI) throw new Error('Set explicit ITZI_MIGRATION_URI; no ordinary server connection is assumed');
    await mongoose.connect(process.env.ITZI_MIGRATION_URI, { dbName: 'tamar_management', autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
    try {
        const services = require('../src/infrastructure/bootstrap/createServiceContainer.js')();
        const { withActorDatabaseContext } = require('../src/infrastructure/database/modelFactory.js');
        const result = await withActorDatabaseContext(options.actorId, () => services.itziService.repairManagedFieldDisplay(options.actorId, options.environmentId, options.roomId, options.input));
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(error => {
    console.error(JSON.stringify({ error: error.code || 'ITZI_DISPLAY_UPGRADE_FAILED', message: /^(Invalid|Explicit|Set explicit|--apply|A positive)/.test(error.message) ? error.message : 'Display upgrade failed; no partial settings or inquiry values were changed' }));
    process.exitCode = 1;
});
module.exports = { parseArguments, main };
