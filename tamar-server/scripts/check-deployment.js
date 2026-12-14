'use strict';
// Configuration and module preflight only.
const { loadEnvironment } = require('../src/config/env.js');
const fs = require('node:fs/promises');
async function main() {
    if (process.versions.node !== '20.11.1') throw new Error('Production target must be Node.js 20.11.1');
    const config = loadEnvironment();
    if (config.nodeEnv !== 'production' && !config.auth.sharePointCompatibility) throw new Error('NODE_ENV must be production');
    if (config.auth.mode === 'sharepoint' && !config.auth.sharePointIdentitySource) {
        throw Object.assign(new Error('No trusted server-side SharePoint identity source is connected'), { code: 'SHAREPOINT_IDENTITY_NOT_VERIFIED' });
    }
    const compatibility = config.auth.sharePointCompatibility;
    const proof = config.auth.sharePointProof;
    const windows = config.auth.windows;
    if (proof) require('../src/shared/auth/SharePointProofService.js')({ config: proof });
    if (windows) {
        const key = (await fs.readFile(windows.keyPath, 'utf8')).trim();
        const decoded = Buffer.from(key, 'base64');
        if (decoded.length !== 32 || decoded.toString('base64') !== key) throw new Error('Invalid bridge key');
        if (!(await fs.stat(windows.replayDirectory)).isDirectory()) throw new Error('Invalid replay directory');
    }
    const values = [...config.clientOrigins, ...(windows ? [windows.domain, windows.keyPath, windows.replayDirectory]
        : proof ? [proof.issuer, proof.audience, proof.publicKeyPath]
        : !compatibility ? [config.auth.issuer, config.auth.jwksUri] : []),
        config.mongodbUri, config.auth.identitySigningKey];
    if (values.some(value => /example\.(invalid|test|com)|REPLACE|replace-with|<|>/i.test(value))) {
        throw new Error('Replace all deployment placeholders');
    }
    if (!['embedded', 'external'].includes(process.env.TAMAR_SLA_WORKER_MODE || 'embedded')) {
        throw new Error('Invalid TAMAR_SLA_WORKER_MODE');
    }
    const mongoose = require('mongoose');
    const client = new mongoose.mongo.MongoClient(config.mongodbUri);
    // The driver normalizes URI options to Node TLS names.
    if (client.options.tlsInsecure || client.options.rejectUnauthorized === false || client.options.checkServerIdentity) {
        throw new Error('MongoDB TLS verification must remain enabled');
    }
    if (!client.options.replicaSet) throw new Error('Declare the confirmed replicaSet name in MONGODB_URI');
    const jose = compatibility ? null : await import('jose');
    require('socket.io');
    require('../src/infrastructure/database/topology.js').loadModelCatalog();
    if (jose && typeof jose.jwtVerify !== 'function') throw new Error('JOSE unavailable');
    console.log(JSON.stringify({ result: 'PASS', node: process.version, configurationOnly: true,
        mongoose: mongoose.version, databaseConnected: false, emailIntegrationInvoked: false,
        authMode: compatibility ? 'sharepoint_personal_number' : config.auth.mode,
        identityAssurance: windows ? 'iis-windows' : compatibility ? 'client-asserted' : 'signed-token',
        ...(windows ? { windowsSessionGateEnabled: windows.trustBoundaryVerified } : {}),
        liveReadiness: 'NOT_VERIFIED' }, null, 2));
}
main().catch(error => {
    // Environment or URI parser errors can include credentials. Do not echo them.
    console.error(JSON.stringify({ result: 'FAIL', code: error.code || 'DEPLOYMENT_PREFLIGHT_FAILED',
        action: 'Check required production configuration, exact runtime, replicaSet, placeholders and TLS options.' }));
    process.exitCode = 1;
});
