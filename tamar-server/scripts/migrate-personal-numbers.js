const fs = require('node:fs/promises');
const mongoose = require('mongoose');
const PersonalNumberService = require('../src/shared/auth/PersonalNumberService.js');
const { runPersonalNumberMigration } = require('../src/infrastructure/database/migrations/personalNumberMigration.js');

const option = (args, name) => args.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (code) => Object.assign(new Error('Invalid migration configuration'), { code });
const main = async (args = process.argv.slice(2)) => {
    const supported = /^(?:--(?:apply|dry-run|finalize|without-transaction|local-format)|--(?:database|source|uri-env|hmac-key-env|confirm-database|pattern)=.+)$/;
    if (args.some((arg) => !supported.test(arg))) throw fail('MIGRATION_ARGUMENT_INVALID');
    const database = option(args, 'database');
    if (!database || !/^[A-Za-z0-9_-]+$/.test(database) || ['admin', 'config', 'local'].includes(database)) throw fail('MIGRATION_DATABASE_REQUIRED');
    const apply = args.includes('--apply');
    if (apply && args.includes('--dry-run')) throw fail('MIGRATION_MODE_CONFLICT');
    if (apply && option(args, 'confirm-database') !== database) throw fail('MIGRATION_DATABASE_CONFIRMATION_REQUIRED');
    const uriName = option(args, 'uri-env') || 'PERSONAL_NUMBER_MIGRATION_URI';
    const uri = process.env[uriName];
    if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri)) throw fail('MIGRATION_EXPLICIT_URI_REQUIRED');
    const patternText = option(args, 'pattern');
    if (Boolean(patternText) === args.includes('--local-format')) throw fail('MIGRATION_EXPLICIT_FORMAT_REQUIRED');
    let pattern;
    try { pattern = patternText ? new RegExp(patternText, 'u') : /^(?:[0-9]{7}|[0-9]{9})$/u; } catch { throw fail('MIGRATION_PATTERN_INVALID'); }
    let source = [];
    let requestSource = [];
    const sourcePath = option(args, 'source');
    if (sourcePath) {
        let document;
        try { document = JSON.parse(await fs.readFile(sourcePath, 'utf8')); } catch { throw fail('MIGRATION_SOURCE_READ_FAILED'); }
        if (document?.version !== 1 || typeof document.source !== 'string' || !document.source.trim() || !Array.isArray(document.users)) throw fail('MIGRATION_SOURCE_FORMAT_INVALID');
        source = document.users;
        requestSource = document.requests || [];
        if (!Array.isArray(requestSource)) throw fail('MIGRATION_SOURCE_FORMAT_INVALID');
    }
    const personalNumbers = new PersonalNumberService({ pattern });
    const hmacName = option(args, 'hmac-key-env');
    if (hmacName && !process.env[hmacName]) throw fail('MIGRATION_LEGACY_KEY_UNAVAILABLE');
    const connection = await mongoose.createConnection(uri, { dbName: database, autoIndex: false, serverSelectionTimeoutMS: 8000 }).asPromise();
    try {
        if (connection.db.databaseName !== database) throw fail('MIGRATION_DATABASE_MISMATCH');
        const result = await runPersonalNumberMigration({
            connection, source, requestSource, normalizePersonalNumber: (value) => personalNumbers.normalize(value),
            legacyHmacKey: hmacName ? process.env[hmacName] : undefined,
            dryRun: !apply, useTransaction: !args.includes('--without-transaction'), finalize: args.includes('--finalize')
        });
        // The core returns only counts, record ids and static codes. Neither
        // source values, keys, URI nor raw Mongo errors are ever printed.
        process.stdout.write(`${JSON.stringify({ event: 'personal-number.migration.completed', ...result })}\n`);
        if (result.status === 'blocked') process.exitCode = 2;
        return result;
    } finally { await connection.close(); }
};

if (require.main === module) main().catch((error) => {
    const code = typeof error?.code === 'string' && /^MIGRATION_[A-Z_]+$/.test(error.code) ? error.code : 'MIGRATION_FAILED';
    process.stderr.write(`${JSON.stringify({ event: 'personal-number.migration.failed', code })}\n`);
    process.exitCode = 1;
});
module.exports = { main };
