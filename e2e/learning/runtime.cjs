const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { stopOwnedChild } = require('../system-e2e-remediation/supervision.cjs');
const root = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const freePort = () => new Promise((resolve, reject) => { const server = net.createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });

module.exports = async (output, { mode = 'PROD' } = {}) => {
    fs.mkdirSync(output, { recursive: true });
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-learning-'));
    const dbPath = path.join(temporary, 'mongo'); fs.mkdirSync(dbPath);
    const port = await freePort(), replicaSet = `migration_learning_${randomUUID().replaceAll('-', '')}`;
    const uri = `mongodb://127.0.0.1:${port}/?replicaSet=${replicaSet}&directConnection=true`;
    const mongo = process.env.TAMAR_TEST_MONGOD || 'C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe';
    const log = fs.createWriteStream(path.join(temporary, 'mongo.log'));
    const child = spawn(mongo, ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--replSet', replicaSet, '--setParameter', 'diagnosticDataCollectionEnabled=false'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child._tamarOwnedStartMs = Date.now(); child.stdout.pipe(log); child.stderr.pipe(log);
    let connection, database, io, http, vite, services;
    const close = async () => {
        if (database) require('../../tamar-server/src/infrastructure/database/modelFactory.js').enterTestDatabaseContext();
        await vite?.close();
        services?.itziOperations?.realtimePublisher.stop();
        await services?.itziOperations?.activity.stop();
        if (io) await require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').closeSocket(io);
        if (http?.listening) await new Promise(resolve => { http.close(resolve); http.closeAllConnections(); });
        await database?.dropAndDisconnectTestDatabase();
        await connection?.close();
        await stopOwnedChild(child, { graceMs: 3000 }); log.end();
    };
    try {
        for (let i = 0; i < 120; i++) {
            if (child.exitCode !== null) throw Error('Owned MongoDB exited: ' + child.exitCode);
            try { connection = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 500 }).asPromise(); break; } catch { await sleep(100); }
        }
        if (!connection) throw Error('Owned MongoDB did not start');
        const cmd = await connection.db.admin().command({ getCmdLineOpts: 1 });
        if (path.resolve(cmd.parsed.storage.dbPath) !== path.resolve(dbPath)) throw Error('MongoDB ownership mismatch');
        await connection.db.admin().command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
        for (let i = 0; i < 120 && !(await connection.db.admin().command({ hello: 1 })).isWritablePrimary; i++) await sleep(100);
        const databases = (await connection.db.admin().listDatabases()).databases;
        if (databases.some(row => !['admin', 'local', 'config'].includes(row.name))) throw Error('Test replica is not empty');
        const manifest = path.join(temporary, 'owner.json');
        fs.writeFileSync(manifest, JSON.stringify({ uri, port, replicaSet, dbPath, mongoPid: child.pid, ownerPid: process.pid, emptyApplicationDatabases: true }));
        process.env.NODE_ENV = 'test'; process.env.TEST_MONGODB_URI = uri; process.env.TAMAR_TEST_OWNERSHIP = manifest;
        database = require('../../tamar-server/tests/helpers/testDatabase.js'); await database.connectTestDatabase();
        const auth = require('../../tamar-server/tests/helpers/authFixture.js');
        const frontPort = await freePort();
        const config = auth.createTestConfig(auth.createAuthConfig({ mode: 'personal_number' })); config.clientOrigins = [`http://127.0.0.1:${frontPort}`];
        config.itzi = { enabled: true };
        const logger = { info() {}, debug() {}, warn() {}, error(event, details) { if (details?.error) console.error(event, details.error.code || details.error.message); } };
        services = require('../../tamar-server/src/infrastructure/bootstrap/createServiceContainer.js')({ config, logger });
        http = require('node:http').createServer(require('../../tamar-server/src/app.js')({ config, logger, services }));
        io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: http, config, logger, services });
        await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
        const api = `http://127.0.0.1:${http.address().port}`;
        const { createServer } = await import('../../tamar-front/node_modules/vite/dist/node/index.js');
        const react = (await import('../../tamar-front/node_modules/@vitejs/plugin-react/dist/index.js')).default;
        vite = await createServer({ configFile: false, envFile: false, root: path.join(root, 'tamar-front'),
            cacheDir: path.join(temporary, 'vite-cache'), plugins: [react()],
            define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': JSON.stringify(mode), 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(api) },
            server: { host: '127.0.0.1', port: frontPort, strictPort: true, hmr: false,
                proxy: { '/api': api, '/socket.io': { target: api, ws: true } }, watch: null } });
        await vite.listen();
        return { services, auth, config, api, origin: `http://127.0.0.1:${frontPort}`, close, temporary };
    } catch (error) { await close(); throw error; }
};
