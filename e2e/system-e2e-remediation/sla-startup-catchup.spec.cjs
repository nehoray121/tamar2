'use strict';
const { test, expect, fixture, api, enterRoom, navigate, dbRead, ObjectId, record, shot, runtimeControl } = require('./qa-fixtures.cjs');

test('[SLA-05-startup] owned real worker startup catches overdue policy and repeated restart never duplicates its event', async ({ page }) => {
    test.setTimeout(150000);
    const f = await fixture(page, { fields: [{ id: 'catchup-date', name: 'Catch-up date', type: 'date', required: false }] });
    // The harness owns this real disposable worker process. Its control channel
    // changes lifecycle only, never the production cadence, clock or database.
    const stopped = await runtimeControl('stop-sla-worker');
    let restarted = false;
    const lifecycle = [stopped];
    try {
        const date = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
        const created = await api(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: `Startup catch-up ${f.label}`, description: 'Owned worker downtime fixture', priority: 'LOW', fieldValues: { customerId: f.customer, 'catchup-date': date } });
        expect(created.ok).toBe(true); const ticket = created.data;
        const policy = { mode: 'date', fieldId: 'catchup-date', duration: { value: 1, unit: 'days' } };
        const preview = await api(page, `/api/sla/rooms/${f.room.id}/preview`, 'POST', { policy });
        expect(preview.ok).toBe(true);
        const activation = await api(page, `/api/sla/rooms/${f.room.id}`, 'PUT', { policy, expectedVersion: preview.data.expectedVersion, settingsVersion: preview.data.settingsVersion, previewToken: preview.data.previewToken });
        expect(activation.ok).toBe(true);
        const filter = { ticketId: new ObjectId(ticket.id), kind: 'BREACHED', policyVersion: activation.data.policy.version };
        const projection = { ticketId: 1, kind: 1, policyVersion: 1, thresholdAt: 1, processedAt: 1 };
        expect(await dbRead('slaEvents', filter, projection)).toHaveLength(0);
        const pending = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { 'sla.dueAt': 1, 'sla.nextCheckAt': 1 });
        expect(new Date(pending[0].sla.nextCheckAt).getTime()).toBeLessThan(Date.now());
        const startAt = Date.now();
        lifecycle.push(await runtimeControl('start-sla-worker')); restarted = true;
        await expect.poll(async () => (await dbRead('slaEvents', filter, projection)).length, { timeout: 30000, intervals: [250, 500, 1000], message: 'Actual standalone worker immediate startup catch-up, before the normal five-minute cadence' }).toBe(1);
        const caughtUp = await dbRead('slaEvents', filter, projection), startupElapsedMs = Date.now() - startAt;
        expect(startupElapsedMs).toBeLessThan(300000);
        expect(new Date(caughtUp[0].processedAt).getTime()).toBeGreaterThanOrEqual(startAt);
        expect(new Date(caughtUp[0].thresholdAt).toISOString()).toBe(new Date(pending[0].sla.dueAt).toISOString());
        const processed = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { 'sla.nextCheckAt': 1 });
        expect(processed[0].sla.nextCheckAt).toBeNull();
        await expect.poll(async () => {
            const rows = await dbRead('slaRuntime', { _id: 'sla-worker-v1' }, { lastSuccessAt: 1 });
            return rows[0]?.lastSuccessAt ? new Date(rows[0].lastSuccessAt).getTime() : 0;
        }, { timeout: 30000, intervals: [250, 500, 1000], message: 'First startup cycle completes and releases its lease before the next owned stop' }).toBeGreaterThanOrEqual(startAt);
        lifecycle.push(await runtimeControl('stop-sla-worker')); restarted = false;
        const beforeRestartRuntime = await dbRead('slaRuntime', { _id: 'sla-worker-v1' }, { lastSuccessAt: 1 });
        lifecycle.push(await runtimeControl('start-sla-worker')); restarted = true;
        // Startup health/control acknowledgement is followed by observable
        // worker completion, so a mere early zero-change read cannot pass.
        await expect.poll(async () => {
            const rows = await dbRead('slaRuntime', { _id: 'sla-worker-v1' }, { lastSuccessAt: 1 });
            return rows[0]?.lastSuccessAt ? new Date(rows[0].lastSuccessAt).getTime() : 0;
        }, { timeout: 30000, intervals: [250, 500, 1000], message: 'Restarted worker completes its actual startup cycle' }).toBeGreaterThan(new Date(beforeRestartRuntime[0].lastSuccessAt).getTime());
        const afterRestart = await dbRead('slaEvents', filter, projection);
        expect(afterRestart).toEqual(caughtUp);
        await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'דשבורד');
        const dashboard = await api(page, `/api/dashboard?roomId=${f.room.id}`);
        expect(dashboard.data.sla.breached).toBe(1);
        const summary = page.getByRole('region', { name: 'מדדי SLA' });
        await expect(summary.getByRole('button', { name: /בחריגה עכשיו/ })).toContainText('1');
        await summary.getByRole('button', { name: /בחריגה עכשיו/ }).click();
        await expect(page.locator('.tamar-sla-result')).toHaveCount(1);
        await expect(page.locator('.tamar-sla-result')).toContainText(ticket.ticketNumber);
        record(`SLA-05-startup-${ticket.id}`, { ticketId: ticket.id, policyVersion: activation.data.policy.version, lifecycle, pending, caughtUp, afterRestart, startupElapsedMs, cadenceMs: 300000, clockChanged: false, setup: 'Fresh ticket/policy through authorized API while owned standalone worker is stopped; worker executes production code and real database transactions on startup; dashboard drilldown uses UI' });
        await shot(page, `SLA-05-startup-${ticket.id}`);
    } finally {
        if (!restarted) await runtimeControl('start-sla-worker');
    }
});
