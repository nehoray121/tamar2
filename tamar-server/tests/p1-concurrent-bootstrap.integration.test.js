const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const path = require('node:path');
const mongoose = require('mongoose');
const { connectTestDatabase, dropAndDisconnectTestDatabase, assertTestIsolation } = require('./helpers/testDatabase.js');
const { connectionFor, provisionEnvironment } = require('../src/infrastructure/database/modelFactory.js');
const { COLLECTIONS, environmentDatabaseName } = require('../src/infrastructure/database/topology.js');
const System = require('../src/modules/organization/models/System.js');

test('F02 independent application processes can bootstrap the same fresh database concurrently', async () => {
    assertTestIsolation();
    await connectTestDatabase();
    await dropAndDisconnectTestDatabase();
    try {
        const boot = () => new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [path.join(__dirname, 'helpers/p1BootstrapProcess.js')], { env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
            const deadline = setTimeout(() => { child.kill(); reject(new Error('Owned bootstrap process exceeded 30 seconds')); }, 30000);
            let stdout = '', stderr = '';
            child.stdout.on('data', (b) => { stdout += b; });
            child.stderr.on('data', (b) => { stderr += b; });
            child.on('error', (error) => { clearTimeout(deadline); reject(error); });
            child.on('exit', (code) => { clearTimeout(deadline); resolve({ code, stdout, stderr }); });
        });
        const results = await Promise.all([boot(), boot()]);
        for (const result of results) { assert.equal(result.code, 0, result.stderr); assert.match(result.stdout, /READY/); }
        await connectTestDatabase();
        for (const scope of ['users', 'management']) {
            const names = (await connectionFor(scope).db.listCollections({}, { nameOnly: true }).toArray())
                .map((row) => row.name).filter((name) => !name.startsWith('system.')).sort();
            assert.deepEqual(names, [...COLLECTIONS[scope]].sort());
        }
        const system = await System.create({ key: 'concurrent-bootstrap-system', name: 'Synthetic bootstrap system' });
        const environment = await provisionEnvironment({ systemId: system._id, key: 'concurrent-bootstrap-env', name: 'Synthetic bootstrap environment' });
        const database = mongoose.connection.getClient().db(environment.databaseName);
        assert.deepEqual((await database.listCollections({}, { nameOnly: true }).toArray()).map((row) => row.name).sort(), [...COLLECTIONS.environment].sort());
        const indexes = await database.collection('settings').listIndexes().toArray();
        assert.equal(indexes.filter((i) => i.name === 'uniq_organization_setting_scope_namespace' && i.unique).length, 1);
    } finally {
        await dropAndDisconnectTestDatabase();
    }
});
