import test from 'node:test';
import assert from 'node:assert/strict';
import { createDashboardApi, validateDashboardData } from '../src/features/dashboard/api/dashboardApi.js';

for (const data of [null, {}, { metrics: null }, { metrics: [], trend: [] },
    { metrics: {}, trend: {} }, { metrics: {}, priorityData: null },
    { metrics: {}, attention: [null] }, { metrics: {}, trend: [{ label: null }] },
    { metrics: {}, trend: [{ label: 'period', items: [null] }] }]) {
    test('invalid dashboard payload is rejected before rendering ' + JSON.stringify(data), async () => {
        await assert.rejects(createDashboardApi(async () => ({ data })).getDashboard(), { code: 'DASHBOARD_INVALID_RESPONSE' });
    });
}

test('valid empty dashboards and legacy optional fields preserve their response', async () => {
    const response = { data: { metrics: { total: 0 }, trend: [] }, requestId: 'test' };
    assert.equal(validateDashboardData(response.data), response.data);
    assert.equal(await createDashboardApi(async () => response).getDashboard(), response);
});

test('a hanging dashboard request expires even when its transport ignores abort', async () => {
    let signal;
    const api = createDashboardApi((_path, options) => { signal = options.signal; return new Promise(() => {}); }, { timeoutMs: 10 });
    await assert.rejects(api.getDashboard(), { code: 'DASHBOARD_REQUEST_TIMEOUT' });
    assert.equal(signal.aborted, true);
});

test('scope cancellation promptly rejects an unresponsive request', async () => {
    const controller = new AbortController();
    const api = createDashboardApi(() => new Promise(() => {}));
    const pending = api.getDashboard({}, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
});

test('already cancelled requests never start and failures preserve status for the caller', async () => {
    const controller = new AbortController(); controller.abort();
    const api = createDashboardApi(() => { throw Object.assign(new Error('denied'), { status: 403 }); });
    await assert.rejects(api.getDashboard({}, { signal: controller.signal }), { name: 'AbortError' });
    await assert.rejects(api.getDashboard(), { status: 403 });
});
