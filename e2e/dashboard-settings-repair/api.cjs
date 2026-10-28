const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { runtime, output } = require('./browser-helpers.cjs');
const run = runtime(), results = [];
async function request(actor, url, method = 'GET', body, version) {
    const response = await fetch(run.api + '/api' + url, { method, headers: { Authorization: 'Bearer ' + run.actors[actor].token, 'Content-Type': 'application/json', ...(version === undefined ? {} : { 'If-Match': String(version) }) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
}
async function check(name, action) { await action(); results.push({ name, passed: true }); console.log('PASS', name); }
const settingsPath = index => '/settings/rooms/' + run.rooms[index].id;
(async () => {
    const initial = (await request('room', settingsPath(0))).body.data;
    for (const [actor, expected] of [['user', 403], ['room', 200], ['sub', 200], ['environment', 200], ['otherRoom', 403], ['otherSub', 403], ['otherEnvironment', 403]]) {
        await check('room metric authorization: ' + actor, async () => {
            const before = (await request('room', settingsPath(0))).body.data;
            const changed = { ...before.value, dashboardKpiIds: ['open', 'total', 'averageTime'] };
            const response = await request(actor, settingsPath(0), 'PUT', { value: changed }, before.version);
            assert.equal(response.status, expected, JSON.stringify(response.body));
            const after = (await request('room', settingsPath(0))).body.data;
            if (expected === 403) assert.deepEqual(after, before); else assert.deepEqual(after.value.dashboardKpiIds, changed.dashboardKpiIds);
        });
    }
    await check('changing room ID cannot inherit management from previous room', async () => {
        const before = (await request('room', settingsPath(1))).body.data;
        const result = await request('room', settingsPath(1), 'PUT', { value: { ...before.value, dashboardKpiIds: [] } }, before.version);
        assert.equal(result.status, 403); assert.deepEqual((await request('room', settingsPath(1))).body.data, before);
    });
    await check('body room spoofing is rejected', async () => {
        const before = (await request('room', settingsPath(0))).body.data;
        assert.equal((await request('room', settingsPath(0), 'PUT', { value: before.value, roomId: run.rooms[1].id }, before.version)).status, 400);
        assert.deepEqual((await request('room', settingsPath(0))).body.data, before);
    });
    await check('layout validation and version conflicts preserve settings', async () => {
        const before = (await request('room', settingsPath(0))).body.data;
        for (const ids of [['open', 'open'], ['unknown'], ['open','total','closed','overdue','urgent','averageTime','unassigned']]) assert.equal((await request('room', settingsPath(0), 'PUT', { value: { ...before.value, dashboardKpiIds: ids } }, before.version)).status, 400);
        assert.equal((await request('room', settingsPath(0), 'PUT', { value: before.value }, before.version - 1)).status, 409);
        assert.deepEqual((await request('room', settingsPath(0))).body.data, before);
    });
    for (const filter of ['', '&dateFrom=' + new Date(Date.now() - 4 * 86400000).toISOString().slice(0,10), '&slaStatus=none', '&slaStatus=active', '&dateFrom=2099-01-01']) {
        await check('all metric populations equal aggregation: ' + (filter || 'unfiltered'), async () => {
            const query = 'roomId=' + run.rooms[0].id + filter;
            const dashboard = await request('user', '/dashboard?' + query); assert.equal(dashboard.status, 200);
            const data = dashboard.body.data, expected = { total: data.metrics.total, open: data.metrics.open, closed: data.metrics.closed, overdue: data.metrics.overdue, urgent: data.metrics.urgentOpen, unassigned: data.metrics.unassigned, recentlyHandled: data.metrics.recentlyHandled, openedToday: data.metrics.openedToday, assignedOpen: data.metrics.open - data.metrics.unassigned, averageTime: data.trend.flatMap(g => g.items).filter(i => i.status === 'closed' && i.closedAt).length, closureRate: data.metrics.closed, unassignedRate: data.metrics.unassigned, overdueRate: data.metrics.overdue, urgentRate: data.metrics.urgentOpen };
            for (const [id, count] of Object.entries(expected)) {
                const ids = new Set(); let page = 1, totalPages, handlingMs = 0;
                do {
                    const result = await request('user', `/dashboard/kpi-items?${query}&selection=${id}&evaluatedAt=${encodeURIComponent(data.evaluatedAt)}&page=${page}&limit=100`);
                    assert.equal(result.status, 200, JSON.stringify(result.body));
                    assert.equal(result.body.data.totalItems, count, id);
                    totalPages = result.body.data.totalPages;
                    for (const item of result.body.data.items) {
                        assert.equal(item.currentRoomId, run.rooms[0].id); assert.ok(!ids.has(item.ticketId)); ids.add(item.ticketId);
                        if (['open', 'overdue', 'urgent', 'unassigned', 'assignedOpen', 'overdueRate', 'urgentRate', 'unassignedRate'].includes(id)) assert.equal(item.status, 'open');
                        if (['closed', 'averageTime', 'recentlyHandled', 'closureRate'].includes(id)) assert.equal(item.status, 'closed');
                        if (['overdue', 'overdueRate'].includes(id)) assert.ok(new Date(data.evaluatedAt) - new Date(item.createdAt) >= 48 * 3600000);
                        if (['urgent', 'urgentRate'].includes(id)) assert.match(item.priority, /גבוהה|בינונית/);
                        if (['unassigned', 'unassignedRate'].includes(id)) assert.equal(item.assignee, 'לא משויך');
                        if (id === 'assignedOpen') assert.notEqual(item.assignee, 'לא משויך');
                        if (id === 'recentlyHandled') assert.ok(new Date(item.closedAt) >= new Date(data.evaluatedAt) - 7 * 86400000);
                        if (id === 'averageTime') { assert.ok(item.closedAt); handlingMs += new Date(item.closedAt) - new Date(item.createdAt); }
                    }
                    page++;
                } while (page <= totalPages);
                assert.equal(ids.size, count, id);
                if (id === 'averageTime') assert.equal(ids.size ? Number((handlingMs / ids.size / 3600000).toFixed(1)) : 0, data.metrics.averageHandlingHours);
                if (id === 'total') assert.deepEqual([...ids].sort(), data.trend.flatMap(g => g.items.map(i => i.ticketId)).sort());
            }
            if (!filter) assert.equal(expected.total, 310);
        });
    }
    await check('unknown metric, wrong hierarchy and literal search', async () => {
        const query = 'roomId=' + run.rooms[0].id;
        assert.equal((await request('user', '/dashboard/kpi-items?' + query + '&selection=unknown')).status, 400);
        assert.equal((await request('user', '/dashboard/kpi-items?' + query + '&selection=toString')).status, 400);
        const mismatch = await request('user', '/dashboard/kpi-items?' + query + '&selection=total&environmentId=' + run.rooms[2].environmentId);
        assert.ok([400,403,404,409].includes(mismatch.status));
        const searched = await request('user', '/dashboard/kpi-items?' + query + '&selection=total&search=%2E%2A');
        assert.equal(searched.status, 200); assert.equal(searched.body.data.totalItems, 0);
    });
    const latest = (await request('room', settingsPath(0))).body.data;
    assert.equal((await request('room', settingsPath(0), 'PUT', { value: initial.value }, latest.version)).status, 200);
    fs.writeFileSync(path.join(output, 'api-results.json'), JSON.stringify(results, null, 2));
})().catch(error => { fs.writeFileSync(path.join(output, 'api-results.json'), JSON.stringify({ results, error: error.stack }, null, 2)); console.error(error); process.exitCode = 1; });
module.exports = { request };
