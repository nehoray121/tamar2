// Owned, disposable replica and real application API. No development data is used.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
const output = path.resolve(process.env.TAMAR_REPAIR_OUTPUT);
const mongoose = require('../../tamar-server/node_modules/mongoose');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const port = 39421, apiPort = 39422, webPort = 39423;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-dashboard-settings-'));
const dbPath = path.join(temporary, 'mongo'); fs.mkdirSync(dbPath);
const replicaSet = 'migration_dashboard_settings_' + Date.now();
const uri = `mongodb://127.0.0.1:${port}/?replicaSet=${replicaSet}&directConnection=true`;
const log = fs.openSync(path.join(output, 'mongo.log'), 'a');
const mongo = spawn('C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe', ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--replSet', replicaSet, '--setParameter', 'diagnosticDataCollectionEnabled=false'], { windowsHide: true, stdio: ['ignore', log, log] });
let api, vite, idp, worker;
async function close() { await worker?.stop(); await vite?.close(); await new Promise(resolve => idp ? idp.close(resolve) : resolve()); await new Promise(resolve => api ? api.close(resolve) : resolve()); await mongoose.disconnect(); mongo.kill(); }
process.on('SIGINT', () => close().then(() => process.exit()));
process.on('SIGTERM', () => close().then(() => process.exit()));
(async () => {
    let connection;
    for (let i = 0; i < 60; i++) {
        try { connection = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 500 }).asPromise(); break; } catch { await pause(200); }
    }
    if (!connection) throw Error('Owned MongoDB failed to start');
    await connection.db.admin().command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    for (let i = 0; i < 100 && !(await connection.db.admin().command({ hello: 1 })).isWritablePrimary; i++) await pause(200);
    const databases = await connection.db.admin().listDatabases();
    if (databases.databases.some(db => !['admin', 'local', 'config'].includes(db.name))) throw Error('Instance is not empty');
    await connection.close();
    const ownership = path.join(output, 'ownership.json');
    fs.writeFileSync(ownership, JSON.stringify({ uri, port, replicaSet, dbPath, mongoPid: mongo.pid, ownerPid: process.pid, emptyApplicationDatabases: true }));
    Object.assign(process.env, { NODE_ENV: 'test', TEST_MONGODB_URI: uri, TAMAR_TEST_OWNERSHIP: ownership });
    await require('../../tamar-server/tests/helpers/testDatabase.js').connectTestDatabase();
    const auth = require('../../tamar-server/tests/helpers/authFixture.js');
    await auth.initializeAuthKeys();
    const config = auth.createTestConfig(); config.clientOrigins = [`http://127.0.0.1:${webPort}`];
    const logger = { info() {}, warn() {}, error(...args) { fs.appendFileSync(path.join(output, 'api-errors.log'), JSON.stringify(args) + '\n'); }, debug() {} };
    const services = require('../../tamar-server/src/infrastructure/bootstrap/createServiceContainer.js')({ config, logger });
    services.auth.accessTokenVerifier = auth.createVerifier(config.auth);
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: 'repair-system', name: 'סביבת בדיקה מבודדת' });
    const environments = [], subs = [], rooms = [];
    for (let i = 0; i < 2; i++) {
        const environment = await management.createEnvironment({ systemId: system._id, key: 'repair-env-' + i, name: 'סביבה ' + (i + 1) }); environments.push(environment);
        const sub = await management.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: 'repair-sub-' + i, name: 'תת סביבה ' + (i + 1) }); subs.push(sub);
        for (let j = 0; j < 2; j++) rooms.push(await management.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id, key: `repair-room-${i}-${j}`, name: `חדר בדיקה ${i + 1}.${j + 1}` }));
    }
    const actors = {};
    const specs = [['user', 'ROOM_USER', 0], ['room', 'ROOM_MANAGER', 0], ['sub', 'SYSTEM_ADMIN', 0], ['environment', 'ENVIRONMENT_ADMIN', 0], ['otherRoom', 'ROOM_MANAGER', 1], ['otherSub', 'SYSTEM_ADMIN', 2], ['otherEnvironment', 'ENVIRONMENT_ADMIN', 2]];
    for (const [name, role, index] of specs) {
        const room = rooms[index], environmentIndex = index < 2 ? 0 : 1;
        const personalNumber = String(8100000 + Object.keys(actors).length);
        const user = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject: name }, personalNumber, displayName: 'בדיקה ' + name, isActive: true });
        const scopeType = role === 'SYSTEM_ADMIN' ? 'SUB_ENVIRONMENT' : role === 'ENVIRONMENT_ADMIN' ? 'ENVIRONMENT' : 'ROOM';
        await services.membershipRepository.create({ userId: user._id, role, scopeType, scopeId: scopeType === 'ROOM' ? room._id : scopeType === 'ENVIRONMENT' ? environments[environmentIndex]._id : subs[environmentIndex]._id, systemId: system._id, environmentId: room.environmentId, ...(scopeType !== 'ENVIRONMENT' ? { subEnvironmentId: room.subEnvironmentId } : {}), ...(scopeType === 'ROOM' ? { roomId: room._id } : {}), isActive: true, assignedBy: user._id });
        // Ordinary membership in other rooms exercises authorization independently of visibility.
        for (const target of rooms.filter(r => String(r._id) !== String(room._id))) await services.membershipRepository.create({ userId: user._id, role: 'ROOM_USER', scopeType: 'ROOM', scopeId: target._id, systemId: system._id, environmentId: target.environmentId, subEnvironmentId: target.subEnvironmentId, roomId: target._id, isActive: true, assignedBy: user._id });
        actors[name] = { id: String(user._id), personalNumber, token: await auth.signToken({ subject: name, personalNumber, displayName: user.displayName, expiresIn: '8h' }) };
    }
    const initial = require('../../tamar-server/src/modules/settings/services/defaultRoomSettings.js').createDefaultRoomSettings(rooms[0]._id);
    // Copy the actual room definitions read in the previous audit, without inventing fields.
    const source = process.env.TAMAR_SLA_EMPTY_ROOMS === 'true' ? { fields: [] }
        : JSON.parse(fs.readFileSync(path.join(root, '../tamar-backup/artifacts/detail-field-scope-20261026/current-room-after.json')));
    initial.fields = source.fields;
    initial.sections = []; initial.tableFields = [];
    await services.settingsService.save(actors.room.id, rooms[0]._id, 0, initial);
    const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
    const now = Date.now();
    const tickets = Array.from({ length: 0 }, (_, i) => {
        const room = rooms[i < 310 ? 0 : 2], closed = i % 5 === 0;
        return { systemId: system._id, environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, originalRoomId: room._id, currentRoomId: room._id, visibleRoomIds: [room._id], sequenceNumber: i + 1, ticketNumber: 'QA-' + (i + 1), subject: 'פניית בדיקה ' + (i + 1), description: 'נתוני בדיקה מבודדים לבדיקת התיקונים', priority: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'][i % 4], fieldValues: { 'persisted-new-name': 'ערך שמור ' + (i + 1) }, status: closed ? 'CLOSED' : 'OPEN', createdBy: actors.user.id, activeAssigneeIds: i % 3 ? [] : [actors.room.id], createdAt: new Date(now - (i + 1) * 3600000), updatedAt: new Date(now), ...(closed ? { closedBy: actors.room.id, closedAt: new Date(now - i * 1800000), closureSummary: 'נסגר בבדיקה' } : {}) };
    });
    if(tickets.length) await Ticket.insertMany(tickets);
    // Loopback-only test identity provider. The application still verifies signed JWTs.
    const sessions = new Map();
    idp = http.createServer(async (req,res)=>{
        res.setHeader('Access-Control-Allow-Origin', `http://127.0.0.1:${webPort}`);
        res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
        let raw=''; for await(const chunk of req) raw+=chunk;
        let body;try{body=JSON.parse(raw||'{}');}catch{res.writeHead(400);return res.end('{}');}
        let actor,sessionToken;
        if(req.url==='/session/login') { actor=Object.values(actors).find(a=>a.personalNumber===body.personalNumber); if(actor){sessionToken=randomUUID();sessions.set(sessionToken,actor);} }
        if(req.url==='/session/refresh') actor=sessions.get(body.sessionToken);
        res.setHeader('Content-Type','application/json');res.writeHead(actor?200:401);
        res.end(JSON.stringify(actor?{accessToken:actor.token,...(sessionToken?{sessionToken}:{})}:{error:'LOCAL_SESSION_INVALID'}));
    }).listen(39424,'127.0.0.1');
    api = require('../../tamar-server/src/app.js')({ config, logger, services }).listen(apiPort, '127.0.0.1');
    await new Promise(resolve => api.once('listening', resolve));
    const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')).href); const { default: react } = require('../../scripts/frontend-dependencies.cjs')('@vitejs/plugin-react');
    vite = await createServer({ configFile: false, root: path.join(root, 'tamar-front'), envFile: false, cacheDir: path.join(output, 'vite-cache'), plugins: [react()], define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"true"', 'import.meta.env.VITE_TAMAR_LOCAL_AUTH_URL': '"http://127.0.0.1:39424"', 'import.meta.env.VITE_API_BASE_URL': '""', 'import.meta.env.VITE_SOCKET_URL': '""' }, server: { host: '127.0.0.1', port: webPort, strictPort: true, watch: { ignored: ['**/artifacts/**', '**/tamar-server/**'] }, proxy: { '/api': `http://127.0.0.1:${apiPort}` } } });
    await vite.listen();
    const SlaWorker=require('../../tamar-server/src/modules/sla/SlaWorker.js');
    worker=new SlaWorker({logger}); worker.start();
    // File control for the owned QA process only. No production endpoint or cadence override.
    setInterval(async()=>{
        const file=path.join(output,'worker-control.json');if(!fs.existsSync(file))return;
        const request=JSON.parse(fs.readFileSync(file));fs.unlinkSync(file);
        try{
            if(request.action==='stop') await worker.stop();
            else if(request.action==='start'){worker=new SlaWorker({logger});worker.start();}
            else throw Error('Unknown QA control');
            fs.writeFileSync(path.join(output,'worker-control-result.json'),JSON.stringify({...request,ok:true,at:new Date().toISOString()}));
        }catch(error){fs.writeFileSync(path.join(output,'worker-control-result.json'),JSON.stringify({...request,ok:false,error:error.message}));}
    },250).unref();
    fs.writeFileSync(path.join(output, 'runtime.json'), JSON.stringify({ origin: `http://127.0.0.1:${webPort}`, api: `http://127.0.0.1:${apiPort}`, actors, rooms: rooms.map(room => ({ id: String(room._id), environmentId: String(room.environmentId), subEnvironmentId: String(room.subEnvironmentId) })) }));
    console.log(JSON.stringify({ ready: true, origin: `http://127.0.0.1:${webPort}`, isolated: true, pid: process.pid }));
})().catch(async error => { console.error(error); await close(); process.exitCode = 1; });


