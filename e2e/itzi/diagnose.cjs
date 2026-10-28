'use strict';
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const { application, createFixture, body, request, ingest, configure, id } = require('./fixture.cjs');
let app;
(async () => {
    await connectTestDatabase(); app = await application(); const fixture = await createFixture(app);
    const first = await ingest(app, fixture); console.log('ingest', first.status, first.body);
    try { console.log('configure direct', await app.services.itziService.saveConfig(fixture.users.super.id, id(fixture.environment), { roomId: id(fixture.rooms[0]), subEnvironmentId: id(fixture.subEnvironment), expectedVersion: 0 })); }
    catch (error) { console.error('CONFIG ERROR', error); }
    const second = await ingest(app, fixture); console.log('second ingest', second.status);
    const detail = await app.services.itziService.getIntake(fixture.users.super.id, second.body.intakeRequestId);
    try { console.log('approve direct', await app.services.itziService.review(fixture.users.super.id, detail.id, { expectedVersion: detail.version, routingVersion: detail.routingVersion }, 'approve')); }
    catch (error) { console.error('APPROVE ERROR', error); }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (app?.server) await new Promise(resolve => app.server.close(resolve));
    await dropAndDisconnectTestDatabase();
});
