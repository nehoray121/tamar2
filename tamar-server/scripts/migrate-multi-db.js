'use strict';

const fs = require('node:fs/promises');
const { MongoClient } = require('mongoose').mongo;
const { runMigration, validateOptions } = require('../src/infrastructure/database/migrations/engine.js');

const value = (args, name) => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const invalid = code => Object.assign(new Error(code), { code });
function parseArguments(args, env = process.env) {
    const allowed = /^(?:--(?:maintenance-acknowledged|approve-cutover)|--(?:phase|source|replica-set|run-id|confirm-source|confirm-target|batch-size|uri-env|output)=.+)$/;
    if (args.some(arg => !allowed.test(arg)) || new Set(args.map(arg => arg.split('=')[0])).size !== args.length) throw invalid('MIGRATION_ARGUMENT_INVALID');
    const uriName = value(args, 'uri-env') || 'TAMAR_MIGRATION_URI';
    if (!/^[A-Z][A-Z0-9_]*$/.test(uriName)) throw invalid('MIGRATION_URI_VARIABLE_INVALID');
    const uri = env[uriName];
    if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri)) throw invalid('MIGRATION_EXPLICIT_URI_REQUIRED');
    const options = validateOptions({ phase: value(args, 'phase') || 'dry-run', sourceDatabase: value(args, 'source'), replicaSet: value(args, 'replica-set'),
        runId: value(args, 'run-id'), confirmSource: value(args, 'confirm-source'), confirmTarget: value(args, 'confirm-target'),
        batchSize: value(args, 'batch-size'), maintenanceAcknowledged: args.includes('--maintenance-acknowledged'), approveCutover: args.includes('--approve-cutover') });
    return { uri, options, output: value(args, 'output') };
}

async function main(args = process.argv.slice(2), env = process.env) {
    const { uri, options, output } = parseArguments(args, env);
    const topology = require('../src/infrastructure/database/topology.js');
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000, maxPoolSize: 4, retryWrites: true });
    let interrupted = false;
    const stop = () => { interrupted = true; };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    try {
        await client.connect();
        const result = await runMigration({ client, topology, options, stopRequested: () => interrupted,
            onProgress: progress => process.stdout.write(`${JSON.stringify(progress)}\n`) });
        // Exclusive evidence file: never replace original results or print records,
        // credentials, connection URIs, personal numbers, or raw Mongo errors.
        if (output) await fs.writeFile(output, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
        process.stdout.write(`${JSON.stringify({ event: 'multi-db.migration.completed', phase: result.phase, status: result.status,
            sourceFingerprint: result.sourceFingerprint, targetFingerprint: result.targetFingerprint,
            sourceCollections: result.sourceCollections?.map(({ name, count, exists }) => ({ name, count, exists })),
            expectedCounts: result.expectedCounts, issues: result.issues, verificationIssues: result.verification?.issues })}\n`);
        if (result.status === 'BLOCKED') process.exitCode = 2;
        if (result.status === 'INTERRUPTED') process.exitCode = 130;
        return result;
    } finally {
        process.off('SIGINT', stop); process.off('SIGTERM', stop);
        await client.close();
    }
}

if (require.main === module) main().catch(error => {
    process.stderr.write(`${JSON.stringify({ event: 'multi-db.migration.failed', code: /^MIGRATION_[A-Z_]+$/.test(error.code || '') ? error.code : 'MIGRATION_FAILED' })}\n`);
    process.exitCode = 1;
});

module.exports = { parseArguments, main };
