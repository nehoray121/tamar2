const mongoose = require('mongoose');
const { readReplicaStatus } = require('../src/infrastructure/database/readReplicaStatus.js');
const { loadEnvironment } = require('../src/config/env.js');
const LocalInstallationBootstrapService = require('../src/infrastructure/bootstrap/LocalInstallationBootstrapService.js');

(async () => {
    if (!process.argv.includes('--initialize') && !process.argv.includes('--preflight')) {
        throw new Error('Explicit --initialize or read-only --preflight is required');
    }
    const config = loadEnvironment();
    const uri = new URL(config.mongodbUri);
    if (uri.protocol !== 'mongodb:' || !['127.0.0.1', 'localhost', '[::1]'].includes(uri.hostname)) {
        throw new Error('Local bootstrap refuses a remote MongoDB target');
    }
    const expectedReplica = process.env.TAMAR_LOCAL_REPLICA_SET;
    if (!expectedReplica || uri.searchParams.get('replicaSet') !== expectedReplica) throw new Error('Explicit local replica set required');
    await mongoose.connect(config.mongodbUri, { dbName: 'tamar_management', autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
    const hello = await readReplicaStatus(mongoose.connection.db.admin());
    if (hello.setName !== expectedReplica || !hello.hosts?.every(host => /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host))) {
        throw new Error('Connected replica set is not the configured local installation');
    }
    const bootstrap = new LocalInstallationBootstrapService(process.env);
    const result = process.argv.includes('--preflight') ? await bootstrap.preflight() : await bootstrap.initialize();
    console.log(JSON.stringify({ event: 'local-installation.' + (process.argv.includes('--preflight') ? 'preflight' : 'initialized'), ...result }));
})().catch(error => {
    console.error(JSON.stringify({ event: 'local-installation.failed', code: error.code || 'BOOTSTRAP_FAILED', message: error.message }));
    process.exitCode = 1;
}).finally(() => mongoose.disconnect());
