'use strict';
// Actual worker/SMTP in an owned process; hooks pause only at explicit test failure points.
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { connectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const factory = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const Worker = require('../../tamar-server/src/modules/customerNotifications/CustomerNotificationWorker.js');
process.once('message', async ({ config, environmentId, notificationId, phase }) => {
    try {
        if (config.mode !== 'capture' || config.host !== '127.0.0.1') throw Error('Loopback capture required');
        await connectTestDatabase();
        const Model = await factory.modelForEnvironment('CustomerNotification', new mongoose.Types.ObjectId(environmentId));
        const candidate = await Model.findById(notificationId).lean();
        const worker = new Worker({ config });
        const hold = async phaseName => { process.send({ phase: phaseName }); await new Promise(() => {}); };
        if (phase === 'after-claim') {
            const claim = worker.claim.bind(worker);
            worker.claim = async (...args) => { const job = await claim(...args); if (!job) throw Error('Claim failed'); await hold('after-claim'); return job; };
        } else if (phase === 'after-accept') {
            const send = worker.transport.send.bind(worker.transport);
            worker.transport.send = async (...args) => { const result = await send(...args); await hold('after-accept'); return result; };
        } else throw Error('Unknown failure point');
        await worker.process(Model, candidate);
    } catch (error) { process.send?.({ error: error.message }); process.exitCode = 1; process.disconnect(); }
});
