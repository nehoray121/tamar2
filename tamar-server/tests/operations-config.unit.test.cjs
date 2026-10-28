const assert = require('node:assert/strict');
const test = require('node:test');
const { readItziConfig } = require('../src/modules/itzi/config.js');
test('Operations remains opt-in with bounded heartbeat, server lease and original report limits', () => {
    const config = readItziConfig({});
    assert.equal(config.enabled, false);
    assert.deepEqual(config.activity, { heartbeatSeconds: 15, ttlSeconds: 60, sweepSeconds: 5 });
    assert.equal(config.reports.maxOriginalBytes, 5242880);
    assert.throws(() => readItziConfig({ ITZI_PRESENCE_TTL_SECONDS: '20' }));
    assert.throws(() => readItziConfig({ ITZI_REPORT_MAX_BYTES: String(8 * 1024 * 1024 + 1) }));
    assert.throws(() => readItziConfig({ ITZI_PRESENCE_SWEEP_SECONDS: '0' }));
    assert.throws(() => readItziConfig({ ITZI_PRESENCE_HEARTBEAT_SECONDS: '15.5' }));
    const bounded = readItziConfig({ ITZI_PRESENCE_HEARTBEAT_SECONDS: '5', ITZI_PRESENCE_TTL_SECONDS: '15', ITZI_REPORT_MAX_BYTES: '1024' });
    assert.equal(bounded.activity.ttlSeconds, 15); assert.equal(bounded.reports.maxOriginalBytes, 1024);
});
