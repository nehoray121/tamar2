'use strict';
// Run separately in production with TAMAR_SLA_WORKER_MODE=external on the web service.
// Uses the existing production configuration. Never runs development seeding or local login.
const { connectToDatabase, disconnectFromDatabase } = require('../src/infrastructure/database/database.js');
const { loadEnvironment } = require('../src/config/env.js');
const { createLogger } = require('../src/config/logger.js');
const { ensureSlaStorage } = require('../src/modules/sla/slaSchemas.js');
const SlaWorker = require('../src/modules/sla/SlaWorker.js');
let worker; let stopping = false;
async function stop() {
    if (stopping) return; stopping = true;
    await worker?.stop(); await disconnectFromDatabase(); process.exit(0);
}
process.once('SIGINT', () => void stop()); process.once('SIGTERM', () => void stop());
(async () => {
    const config = loadEnvironment(); const logger = createLogger(config.logLevel);
    await connectToDatabase(config, logger); await ensureSlaStorage();
    worker = new SlaWorker({ logger }); worker.start();
    logger.info('sla.worker.started', { intervalMs: 300000, mode: 'standalone' });
    // A referenced keep-alive belongs to the worker service, not the HTTP application.
    const keepAlive = setInterval(() => {}, 300000);
    process.once('exit', () => clearInterval(keepAlive));
})().catch(async error => { console.error('SLA_WORKER_START_FAILED:', error.code || error.message); await disconnectFromDatabase().catch(() => {}); process.exitCode = 1; });
