const fs = require('node:fs'), path = require('node:path');
const { startAuthBackLab } = require('./auth-back-runtime.cjs');
(async () => {
    const env = await startAuthBackLab();
    fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'lab.json'), JSON.stringify({ origin: env.origin, roomId: String(env.fixture.rooms[0]._id), classification: 'ISOLATED_SYNTHETIC_TEST_ONLY' }, null, 2));
    console.log(JSON.stringify({ lab: env.origin, roomId: String(env.fixture.rooms[0]._id) }));
    const finish = async () => { await env.close(); process.exit(0); };
    process.once('SIGINT', finish); process.once('SIGTERM', finish);
})().catch(e => { console.error(e); process.exit(1); });
