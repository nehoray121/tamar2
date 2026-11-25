'use strict';
// Dedicated owned test API; the supervisor alone may terminate this process.
const { connectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const { application } = require('./fixture.cjs');
process.once('message', async ({ crash, actor }) => {
    try {
        process.send({ event: 'startup-phase', phase: 'database-connect', pid: process.pid });
        await connectTestDatabase();
        process.send({ event: 'startup-phase', phase: 'application-start', pid: process.pid });
        const runtime = await application();
        if (crash) {
            const audit = runtime.services.itziService.audit.bind(runtime.services.itziService);
            runtime.services.itziService.audit = async (...args) => {
                await audit(...args);
                if (args[0] === 'ITZI_DESTINATION_CHANGED') {
                    process.send({ event: 'uncommitted-route-and-pending-writes', pid: process.pid });
                    await new Promise(() => {});
                }
            };
        }
        process.send({ event: 'startup-phase', phase: 'sign-test-token', pid: process.pid });
        const token = await require('../../tamar-server/tests/helpers/authFixture.js').signToken(actor);
        process.send({ event: 'ready', pid: process.pid, baseUrl: runtime.baseUrl, token });
    } catch (error) { process.send({ event: 'error', message: error.message }); process.exitCode = 1; }
});
