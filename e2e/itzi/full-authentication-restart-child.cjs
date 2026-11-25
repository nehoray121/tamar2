'use strict';
const { connectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const { application } = require('./fixture.cjs');
async function main() {
    await connectTestDatabase();
    const runtime = await application({ authMode: 'personal_number' });
    runtime.config.clientOrigins.push(process.env.TAMAR_RESTART_BROWSER_ORIGIN);
    await new Promise(resolve => runtime.server.close(resolve));
    await new Promise(resolve => runtime.server.listen(Number(process.env.TAMAR_RESTART_PORT), '127.0.0.1', resolve));
    const io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: runtime.server, config: runtime.config, logger: runtime.logger, services: runtime.services });
    process.send({ ready: true, pid: process.pid, port: runtime.server.address().port, node: process.version });
    process.on('message', async message => {
        if (message === 'stop') {
            await new Promise(resolve => io.close(resolve));
            await require('../../tamar-server/node_modules/mongoose').disconnect();
            process.disconnect();
        }
    });
}
main().catch(error => { console.error(error); process.exitCode = 1; process.disconnect?.(); });
