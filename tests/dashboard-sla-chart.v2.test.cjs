'use strict';
// Pure unit / mocked query-contract tests. No MongoDB connection or application server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const load = name => import(pathToFileURL(path.join(root, name)).href);
const core = require('../tamar-server/src/modules/sla/slaCore.js');
const now = new Date('2026-09-15T12:00:00Z');
const HOUR = 3600000;
const ticket = (delta = HOUR, extra = {}) => ({ _id: 't1', currentRoomId: 'r1', status: 'OPEN', priority: 'LOW', activeAssigneeIds: ['u1'], sla: { enabled: true, dueAt: new Date(+now + delta) }, ...extra });
const get = (item, key) => key.split('.').reduce((obj, part) => obj?.[part], item);
const compare = (left, right) => left instanceof Date && right instanceof Date ? +left - +right : left === right ? 0 : left < right ? -1 : 1;
function matches(item, filter) {
    return Object.entries(filter).every(([key, wanted]) => {
        if (key === '$and') return wanted.every(part => matches(item, part));
        if (key === '$or') return wanted.some(part => matches(item, part));
        const actual = get(item, key);
        if (wanted && typeof wanted === 'object' && !(wanted instanceof Date) && !Array.isArray(wanted)) return Object.entries(wanted).every(([op, value]) => {
            if (op === '$type') return value === 'date' && actual instanceof Date && Number.isFinite(+actual);
            if (op === '$in') return value.includes(actual);
            if (op === '$ne') return actual !== value;
            if (op === '$lt') return compare(actual, value) < 0;
            if (op === '$lte') return compare(actual, value) <= 0;
            if (op === '$gt') return compare(actual, value) > 0;
            if (op === '$gte') return compare(actual, value) >= 0;
            throw new Error('Unimplemented query operator: ' + op);
        });
        return actual === wanted;
    });
}
function expr(value, item) {
    if (typeof value === 'string' && value.startsWith('$')) return get(item, value.slice(1));
    if (value instanceof Date || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(part => expr(part, item));
    const keys = Object.keys(value);
    if (keys.length !== 1 || !keys[0].startsWith('$')) return value;
    const op = keys[0], argument = value[op];
    if (op === '$cond') return expr(argument[0], item) ? expr(argument[1], item) : expr(argument[2], item);
    const args = expr(argument, item);
    switch (op) {
        case '$and': return args.every(Boolean);
        case '$eq': return args[0] === args[1];
        case '$lt': return compare(args[0], args[1]) < 0;
        case '$lte': return compare(args[0], args[1]) <= 0;
        case '$in': return args[1].includes(args[0]);
        case '$ifNull': return args[0] ?? args[1];
        case '$setUnion': return [...new Set(args.flat())];
        case '$type': return args instanceof Date ? 'date' : args === null ? 'null' : args === undefined ? 'missing' : Array.isArray(args) ? 'array' : typeof args;
        default: throw new Error('Unimplemented expression: ' + op);
    }
}
const mockedModule = (file, deps) => {
    const box = { module: { exports: {} }, exports: {}, require(name) {
        if (!Object.prototype.hasOwnProperty.call(deps, name)) throw new Error('Unexpected dependency: ' + name);
        return deps[name];
    }, Date, Map, Set, Object, Array, String, Number, Boolean, console };
    vm.runInNewContext(read(file), box, { filename: file, timeout: 5000 });
    return box.module.exports;
};
const dashboardSource = mockedModule('tamar-server/src/modules/analytics/dashboardSource.js', {
    '../itzi/models.js': { Routing: { exists() { throw new Error('These pipeline units must not resolve routing'); } } }
});
const analytics = mockedModule('tamar-server/src/modules/sla/slaAnalytics.js', {
    mongoose: {}, '../tickets/models/Ticket.js': {}, './slaSchemas.js': {}, './slaCore.js': core,
    '../analytics/dashboardSource.js': dashboardSource
});

test('two-hour attention constant is separate from six-hour global SLA and five-minute worker', () => {
    assert.equal(core.ATTENTION_MS, 7200000); assert.equal(core.WARNING_MS, 21600000);
    assert.equal(core.INTERVAL_MS, 300000); assert.equal(core.BASE_TIME, '08:00');
    assert.equal(core.statusOf(ticket(3 * HOUR), now), 'near');
});
for (const [name, delta, expected] of [
    ['inside', 2 * HOUR - 1, true], ['exactly', 2 * HOUR, true], ['outside', 2 * HOUR + 1, false],
    ['due now', 0, true], ['already breached', -1, true], ['three hours low priority', 3 * HOUR, false]
]) test('attention boundary: ' + name, () => assert.equal(matches(ticket(delta), core.requiresAttentionMatch(now)), expected));
for (const priority of ['HIGH', 'CRITICAL', 'MEDIUM']) test('existing urgency survives with distant SLA: ' + priority, () => {
    assert.ok(matches(ticket(10 * HOUR, { priority }), core.requiresAttentionMatch(now)));
    assert.ok(matches(ticket(0, { priority, sla: null }), core.requiresAttentionMatch(now)));
});
for (const dueAt of [null, undefined, 'not-a-date', '2026-09-15T12:30:00Z']) test('unusable stored deadline is not a time-only match: ' + dueAt, () => {
    assert.equal(matches(ticket(0, { sla: { enabled: true, dueAt } }), core.requiresAttentionMatch(now)), false);
});
test('disabled and closed tickets do not enter attention', () => {
    assert.equal(matches(ticket(-1, { sla: { enabled: false, dueAt: new Date(+now - 1) } }), core.requiresAttentionMatch(now)), false);
    for (const priority of ['LOW', 'MEDIUM', 'HIGH']) assert.equal(matches(ticket(-1, { priority, status: 'CLOSED' }), core.requiresAttentionMatch(now)), false);
});
test('one attention query preserves authorization and counts overlap only once', () => {
    const filter = analytics.drilldownMatch({ currentRoomId: 'r1' }, {}, 'attention', now);
    const items = [ticket(-1, { priority: 'HIGH' }), ticket(HOUR, { _id: 't2', currentRoomId: 'r2' }), ticket(0, { _id: 't3', status: 'CLOSED' })];
    assert.deepEqual(items.filter(row => matches(row, filter)).map(row => row._id), ['t1']);
});
test('legitimate global SLA filtering stays composable; no new local filter state', () => {
    const filter = analytics.drilldownMatch({ currentRoomId: 'r1' }, { slaStatus: 'breached' }, 'attention', now);
    assert.ok(matches(ticket(-1), filter)); assert.equal(matches(ticket(HOUR), filter), false);
    for (const name of ['WorkloadPanel', 'ImmediateTreatmentPanel']) assert.doesNotMatch(read(`tamar-front/src/features/dashboard/components/${name}.jsx`), /slaFilter|SlaFilter|localStorage|sessionStorage/);
    assert.doesNotMatch(read('tamar-front/src/pages/DashboardPage/DashboardPage.jsx'), /slaFilter=|import \{ SlaFilter \}/);
});
test('attention ordering shares the two-hour window and rejects non-date ranking', () => {
    const pipeline = analytics.attentionPipeline({ currentRoomId: 'r1' }, {}, now, { _id: 1 }, 2, 100);
    const ranking = pipeline.find(stage => stage.$set).$set.__slaRank;
    assert.equal(expr(ranking, ticket(-1)), 0); assert.equal(expr(ranking, ticket(2 * HOUR)), 1);
    assert.equal(expr(ranking, ticket(2 * HOUR + 1, { priority: 'HIGH' })), 2);
    assert.equal(expr(ranking, ticket(0, { sla: { enabled: true, dueAt: 'bad' } })), 2);
    assert.equal(pipeline.at(-1).$facet.items[0].$skip, 100);
});
test('DST does not change the actual two-hour attention duration', () => {
    const after = core.dateAtEight('2026-10-25');
    const at = new Date(+after - 2 * HOUR);
    assert.ok(matches({ status: 'OPEN', priority: 'LOW', sla: { enabled: true, dueAt: after } }, core.requiresAttentionMatch(at)));
});

test('workload projection counts valid breached open tickets in the existing facet', async () => {
    const captured = [];
    const userQueries = [];
    const emptyQuery = { select() { return this; }, session() { return this; }, lean() { return this; }, async exec() { return []; } };
    const User = { find(filter) {
        userQueries.push(filter);
        return { ...emptyQuery, async exec() { return [{ _id: 'u1', displayName: 'Authorized agent', isActive: true }]; } };
    } };
    const Ticket = { aggregate(pipeline) { captured.push(pipeline); return { option() { return this; }, async exec() {
        return pipeline.find(stage => stage.$facet)?.$facet.workload ? [{ workload: [{ userId: 'u1', total: 3, urgent: 2, slaBreached: 1 }] }] : [{}];
    } }; } };
    class Id { constructor(value) { this.value = value; } toString() { return this.value; } }
    // Exercise the real central join helper with a mocked central User query;
    // the facet remains local to tickets and no cross-database lookup is faked.
    const centralUserSummaries = mockedModule('tamar-server/src/modules/analytics/centralUserSummaries.js', {
        '../users/models/User.js': User
    });
    const administrativeAudit = mockedModule('tamar-server/src/modules/analytics/administrativeAudit.js', {
        '../../shared/auth/policy/authority.js': require('../tamar-server/src/shared/auth/policy/authority.js'),
        mongoose: { Types: { ObjectId: Id } },
        '../../infrastructure/database/modelFactory.js': { connectionFor() { throw new Error('Workload projection must not read administrative audit'); } }
    });
    const deps = {
        '../../shared/auth/policy/authority.js': require('../tamar-server/src/shared/auth/policy/authority.js'),
        mongoose: { Types: { ObjectId: Id } }, '../sla/slaCore.js': core,
        '../sla/slaAnalytics.js': { ...analytics, summary: async () => ({}) },
        '../../shared/errors/AppError.js': class extends Error {}, '../tickets/models/Ticket.js': Ticket,
        '../tickets/models/TicketHistory.js': {}, '../users/models/User.js': User,
        '../tickets/transfers/models/TicketTransfer.js': { distinct() { throw Error('Room dashboard workload must not query transfer history'); } },
        '../memberships/models/OrganizationMembership.js': { find: () => emptyQuery }, '../organization/models/System.js': {},
        '../organization/models/Environment.js': {}, '../organization/models/SubEnvironment.js': {}, '../organization/models/Room.js': {},
        '../../shared/auth/policy/constants.js': { ROLES: { ROOM_USER: 'ROOM_USER' } },
        './centralUserSummaries.js': centralUserSummaries, './administrativeAudit.js': administrativeAudit,
        './dashboardMetrics.js': require('../tamar-server/src/modules/analytics/dashboardMetrics.js'),
        './dashboardSource.js': dashboardSource,
        '../tickets/domain/ticketClosureActor.js': require('../tamar-server/src/modules/tickets/domain/ticketClosureActor.js'),
        './dashboardExportDetails.js': {
            loadExportSchema() { throw new Error('Export schema must not be read without includeExportDetails'); },
            projectExportValues() { throw new Error('Export values must not be projected without includeExportDetails'); }
        }
    };
    const Service = mockedModule('tamar-server/src/modules/analytics/AnalyticsService.js', deps);
    const service = new Service({ historyRepository: { withTicketActors: async rows => rows } });
    service.resolveMatch = async () => ({ match: { currentRoomId: 'r1' }, access: {} });
    const result = await service.aggregate('u1');
    assert.equal(userQueries.length, 1);
    assert.deepEqual(Array.from(userQueries[0]._id.$in), ['u1']);
    assert.equal(userQueries[0].isActive, true);
    assert.deepEqual(JSON.parse(JSON.stringify(result.workload)), [{ userId: 'u1', name: 'Authorized agent', total: 3, urgent: 2, slaBreached: 1 }]);
    const facetIndex = captured[0].findIndex(stage => stage.$facet);
    assert.deepEqual(JSON.parse(JSON.stringify(captured[0].slice(1, facetIndex))),
        JSON.parse(JSON.stringify(dashboardSource.sourceStages('all', { classify: true }))));
    const stages = captured[0][facetIndex].$facet.workload;
    assert.equal(stages[0].$match.status, 'OPEN');
    const unique = stages.find(stage => stage.$set).$set.activeAssigneeIds;
    assert.deepEqual(Array.from(expr(unique, { activeAssigneeIds: ['u1', 'u1', 'u2'] })), ['u1', 'u2']);
    const expression = stages.find(stage => stage.$group).$group.slaBreached.$sum;
    assert.equal(expr(expression, { sla: { enabled: true, dueAt: new Date('2000-01-01') } }), 1);
    for (const dueAt of [null, undefined, 'bad', new Date('2099-01-01')]) assert.equal(expr(expression, { sla: { enabled: true, dueAt } }), 0);
    assert.equal(expr(expression, { sla: { enabled: false, dueAt: new Date('2000-01-01') } }), 0);
    assert.equal(stages.find(stage => stage.$project).$project.slaBreached, 1);
    assert.match(read('tamar-server/src/modules/analytics/RoomWorkloadService.js'), /slaBreached:row\?\.slaBreached\|\|0/);
});

test('red and blue share one unchanged total width; urgent overlap is not added twice', async () => {
    const { getWorkloadBarSegments: calc } = await load('tamar-front/src/features/dashboard/utils/dashboardWorkloadBar.js');
    const value = calc({ total: 4, urgent: 3, slaBreached: 1 }, 8);
    assert.deepEqual(value, { total: 4, breached: 1, regular: 3, width: 50, breachedPercent: 25, regularPercent: 75 });
    assert.equal(value.breached + value.regular, value.total);
    assert.equal(calc({ total: 1, slaBreached: 1 }, 100).width, 8);
});
test('workload bar clamps zero, all-breached, invalid and oversized counts', async () => {
    const { getWorkloadBarSegments: calc } = await load('tamar-front/src/features/dashboard/utils/dashboardWorkloadBar.js');
    for (const row of [{ total: 0, slaBreached: 8 }, { total: -1 }, { total: 2, slaBreached: 3 }, { total: NaN }, { total: 2, slaBreached: Infinity }]) {
        const bar = calc(row, 5); assert.ok(bar.width >= 0 && bar.width <= 100);
        assert.ok(bar.breached >= 0 && bar.breached <= bar.total); assert.equal(bar.regular + bar.breached, bar.total);
    }
    assert.equal(calc({ total: 2, slaBreached: 2 }, 2).regular, 0);
});
test('workload uses authoritative totals, only open unique drilldown tickets, and no 48-hour heuristic', async () => {
    const { buildDashboardWorkloadPeople: build } = await load('tamar-front/src/features/dashboard/utils/dashboardDrilldown.js');
    const items = [
        { ticketId: '1', assignee: 'Agent A', status: 'open', priority: 'HIGH', sla: { status: 'breached' } },
        { ticketId: '1', assignee: 'Agent A', status: 'open', priority: 'HIGH', sla: { status: 'breached' } },
        { ticketId: '2', assignee: 'Agent A', status: 'closed', sla: { status: 'closed_breached' } },
        { ticketId: '3', assignee: 'Agent A', status: 'open', createdAt: '2000-01-01', priority: 'LOW' }
    ];
    const [row] = build([{ userId: 'a', name: 'Agent A', total: 10, urgent: 4, slaBreached: 3 }], items);
    assert.equal(row.total, 10); assert.equal(row.urgent, 4); assert.equal(row.slaBreached, 3); assert.equal(row.tasks.length, 2);
    const [fallback] = build([{ name: 'Agent A', total: 2 }], items);
    assert.equal(fallback.slaBreached, 1); assert.equal(fallback.urgent, 1);
});
test('zero-workload representative remains visible', async () => {
    const { buildDashboardWorkloadPeople: build } = await load('tamar-front/src/features/dashboard/utils/dashboardDrilldown.js');
    assert.equal(build([{ userId: 'z', name: 'Agent Z', total: 0, slaBreached: 0 }], [])[0].total, 0);
});
test('selected monthly range renders inclusive real calendar labels without tickets', async () => {
    const { createEmptyPeriodSeries: series } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    const data = series({ dateFrom: '2026-08-20', dateTo: '2026-10-01' }, now);
    assert.deepEqual(data.slice(0, 12).map(row => row.label), ['2026-08', '2026-09', '2026-10']);
    assert.ok(data.slice(0, 12).every(row => row.total === 0 && row.items.length === 0));
});
test('daily range handles leap day and end-inclusive paging', async () => {
    const { createEmptyPeriodSeries: series } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    assert.deepEqual(series({ grouping: 'daily', dateFrom: '2028-02-28', dateTo: '2028-03-01' }, now).slice(0, 12).map(x => x.label), ['2028-02-28', '2028-02-29', '2028-03-01']);
    const range = series({ grouping: 'daily', dateFrom: '2026-09-01', dateTo: '2026-09-13' }, now);
    assert.equal(range.length, 13); assert.equal(range.slice(12, 24).length, 1);
});
test('monthly and daily fallback dates use Jerusalem, not the browser time zone', async () => {
    const { createEmptyPeriodSeries: series } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    const ref = '2026-08-31T22:30:00Z';
    assert.equal(series({}, ref).slice(11, 12)[0].label, '2026-09');
    assert.equal(series({ grouping: 'daily' }, ref).slice(11, 12)[0].label, '2026-09-01');
});
test('weekly labels match existing UTC ISO weeks over the year boundary', async () => {
    const { createEmptyPeriodSeries: series } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    assert.deepEqual(series({ grouping: 'weekly', dateFrom: '2026-12-28', dateTo: '2027-01-04' }, now).slice(0, 12).map(x => x.label), ['2026-W53', '2027-W1']);
    assert.equal(series({ grouping: 'weekly' }, '2026-09-13T22:30Z').slice(11, 12)[0].label, '2026-W37');
});
test('invalid/reversed ranges and empty categorical charts do not invent dates', async () => {
    const { createEmptyPeriodSeries: series } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    for (const f of [{ dateFrom: '2026-02-30' }, { dateFrom: '2026-09-02', dateTo: '2026-09-01' }, { category: 'priority' }, { dateTo: 'bad' }]) assert.equal(series(f, now).length, 0);
});
test('broad date range is lazy and is not silently truncated', async () => {
    const { createEmptyPeriodSeries: series } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    const all = series({ grouping: 'daily', dateFrom: '1900-01-01', dateTo: '2100-12-31' }, now);
    assert.ok(all.length > 73000); assert.equal(all.slice(all.length - 1, all.length)[0].label, '2100-12-31');
});
test('both truly empty and all-zero chart inputs use 0,2,4,6,8,10', async () => {
    const { getBarChartScale: scale } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    for (const input of [[], [{ total: 0 }], [{ total: 0 }, { total: 0 }]]) {
        const value = scale(input); assert.ok(value.isEmpty); assert.equal(value.yAxisMax, 10);
        assert.deepEqual(value.yAxisSteps.map(x => Math.round(x * value.yAxisMax)), [10, 8, 6, 4, 2, 0]);
    }
});
test('nonempty chart preserves adaptive scale above ten and does not mutate data', async () => {
    const { getBarChartScale: scale } = await load('tamar-front/src/features/dashboard/utils/dashboardPeriodChart.js');
    const source = Object.freeze([Object.freeze({ label: 'A', total: 37, items: [] })]);
    const value = scale(source); assert.equal(value.yAxisMax, 40); assert.equal(value.isEmpty, false);
    assert.deepEqual(value.yAxisSteps, [1, .75, .5, .25, 0]); assert.equal(source[0].total, 37);
});
test('chart keeps axes/grid but has no zero-height phantom bar or clickable fake tickets', () => {
    const source = read('tamar-front/src/features/dashboard/components/PeriodicBarChart.jsx');
    assert.doesNotMatch(source, /dashboard-chart-empty-v4a/);
    assert.match(source, /if \(!item \|\| !\(Number\(item.total\) > 0\)\)/);
    for (const name of ['__axis', '__grid-line', '__labels', 'data-chart-empty']) assert.ok(source.includes(name));
    const page = read('tamar-front/src/pages/DashboardPage/DashboardPage.jsx');
    assert.match(page, /status === 'loading' \|\| status === 'idle'/); assert.match(page, /status === 'error'/);
    assert.match(read('tamar-front/src/features/dashboard/components/ImmediateTreatmentPanel.jsx'), /עד שעתיים ליעד/);
});

// Fresh-snapshot reconciliation checks: authoritative display and JSX contracts.
test('real dashboard uses only authorized backend workload rows and counts', async () => {
    const { buildDashboardWorkloadPeople: build } = await load('tamar-front/src/features/dashboard/utils/dashboardDrilldown.js');
    const stalePage = [
        { id:'a', status:'open', assignee:'In-scope agent', priority:'HIGH', sla:{status:'breached'} },
        { id:'b', status:'open', assignee:'Not in authorized roster', priority:'HIGH', sla:{status:'breached'} }
    ];
    const rows = build([{userId:'u1',name:'In-scope agent',total:601,urgent:203,slaBreached:101}], stalePage, {authoritative:true});
    assert.equal(rows.length,1); assert.equal(rows[0].total,601);
    assert.equal(rows[0].urgent,203); assert.equal(rows[0].slaBreached,101);
    assert.deepEqual(build([],stalePage,{authoritative:true}),[]);
    assert.match(read('tamar-front/src/pages/DashboardPage/DashboardPage.jsx'), /buildDashboardWorkloadPeople\(workloadRows, inquiries, \{ authoritative: true \}\)/);
});
test('authoritative zero totals and breach counts are not replaced by stale client tickets',async()=>{
    const {buildDashboardWorkloadPeople:build}=await load('tamar-front/src/features/dashboard/utils/dashboardDrilldown.js');
    const [row]=build([{userId:'a',name:'A',total:0,urgent:0,slaBreached:0}],
        [{id:'stale',assignee:'A',status:'open',priority:'HIGH',sla:{status:'breached'}}],{authoritative:true});
    assert.equal(row.total,0);assert.equal(row.urgent,0);assert.equal(row.slaBreached,0);
});
test('exactly two hours and one minute is excluded for time alone, but urgency still qualifies',()=>{
    assert.equal(matches(ticket(2*HOUR+60000),core.requiresAttentionMatch(now)),false);
    assert.equal(matches(ticket(2*HOUR+60000,{priority:'MEDIUM'}),core.requiresAttentionMatch(now)),true);
});
test('workload facet has no page limit; red count is a subset, not urgent-plus-breached',()=>{
    const source=read('tamar-server/src/modules/analytics/AnalyticsService.js');
    const facet=source.slice(source.indexOf('                workload: ['),source.indexOf('                environmentLoad: ['));
    assert.doesNotMatch(facet,/\$limit|\$skip/);assert.match(facet,/slaBreached:/);
    assert.match(facet,/status: 'OPEN'/);assert.match(facet,/\$setUnion/);
    assert.ok(source.indexOf('{ $match: match }') < source.indexOf('                workload: ['));
    assert.match(read('tamar-server/src/modules/analytics/RoomWorkloadService.js'), /role:\{\$in:\['ROOM_USER','ROOM_MANAGER'\]\}/);
    assert.match(source,/roomWorkload\(room, this.scopeResolver, \{now, source: query\.source\}\)/);
});

test('SLA metrics and attention preserve source stages after the authorized scope match', () => {
    for (const source of ['TAMAR', 'ITZI']) {
        const stages = dashboardSource.sourceStages(source);
        for (const pipeline of [analytics.metricPipeline({currentRoomId:'r1'}, {source}, now),
            analytics.attentionPipeline({currentRoomId:'r1'}, {source}, now, {_id:1}, 1, 25)]) {
            assert.ok(pipeline[0].$match);
            assert.deepEqual(JSON.parse(JSON.stringify(pipeline.slice(1, 1 + stages.length))), JSON.parse(JSON.stringify(stages)));
            assert.equal(pipeline.at(-1).$facet !== undefined, true);
        }
    }
});

const projectRequire = require('node:module').createRequire(path.join(root,'tamar-front/package.json'));
function compiler() {
    for (const req of [projectRequire,require]) {
        try { const e=req('esbuild'); return (code,name)=>e.transformSync(code,{loader:name.endsWith('.jsx')?'jsx':'js',format:'cjs',target:'es2022',sourcefile:name,logLevel:'silent'}).code; } catch {}
        try { const t=req('typescript'); return (code,name)=>t.transpileModule(code,{fileName:name,compilerOptions:{allowJs:true,jsx:t.JsxEmit.React,module:t.ModuleKind.CommonJS,target:t.ScriptTarget.ES2022,esModuleInterop:true}}).outputText; } catch {}
    }
    throw new Error('Use already-installed esbuild or TypeScript; nothing is installed by this test.');
}
const createElement=(type,props,...children)=>({type,props:{...props,children:children.flat(Infinity)}});
const react={createElement,useState:value=>[typeof value==='function'?value():value,()=>{}],useRef:value=>({current:value}),useEffect:()=>{},useMemo:fn=>fn()};
const stub=()=>null;
function component(relative) {
    const compile=compiler();const cache=new Map();
    function readModule(name) {
        if(cache.has(name))return cache.get(name).exports;
        const module={exports:{}};cache.set(name,module);
        const req=dep=>{
            if(dep==='react')return react;
            if(dep.endsWith('.css'))return {};
            if(dep.includes('dashboard.constants.js')||dep.includes('dashboardWorkloadBar.js')||dep.includes('dashboardPeriodChart.js'))return readModule(path.posix.normalize(path.posix.join(path.posix.dirname(name),dep)));
            if(dep.endsWith('DashboardPrimitives.jsx'))return {DashboardCard:stub};
            if(dep.endsWith('SlaControls.jsx'))return {SlaBadge:stub};
            if(dep.endsWith('TamarIcon.jsx')||dep.endsWith('SectionExpandButton.jsx'))return {__esModule:true,default:stub};
            throw new Error('Unreviewed render dependency: '+dep);
        };
        new vm.Script('(function(require,module,exports){'+compile(read(name),name)+'\n})',{filename:name}).runInThisContext()(req,module,module.exports);
        return module.exports;
    }
    return readModule(relative).default;
}
function flatten(tree){if(!tree||typeof tree!=='object')return [];return [tree,...(tree.props?.children||[]).flatMap(flatten)];}
function text(tree){if(tree==null||typeof tree==='boolean')return '';if(typeof tree!=='object')return String(tree);return (tree.props?.children||[]).map(text).join(' ');}
for(const expanded of [false,true]){
    test('workload rendered '+(expanded?'expanded':'normal')+' has no filter and a one-quarter red segment',()=>{
        const Panel=component('tamar-front/src/features/dashboard/components/WorkloadPanel.jsx');
        const tree=Panel({rows:[{id:'a',name:'A',total:4,urgent:3,slaBreached:1}],expanded,slaFilter:createElement('select',{'data-unwanted':'filter'})});
        const nodes=flatten(tree);assert.equal(nodes.filter(n=>n.type==='select').length,0);
        const red=nodes.find(n=>n.props?.['data-workload-segment']==='breached');
        const regular=nodes.find(n=>n.props?.['data-workload-segment']==='regular');
        assert.equal(red.props.style.width,'25%');assert.equal(regular.props.style.width,'75%');
        assert.equal(red.props['data-count']+regular.props['data-count'],4);
        assert.ok(text(tree).includes('4'));assert.equal(tree.props['data-panel-expanded'],String(expanded));
    });
    test('attention rendered '+(expanded?'expanded':'normal')+' has no filter and explains the two-hour window',()=>{
        const Panel=component('tamar-front/src/features/dashboard/components/ImmediateTreatmentPanel.jsx');
        const tree=Panel({items:[],total:0,expanded,slaFilter:createElement('select',{})});
        assert.equal(flatten(tree).some(n=>n.type==='select'),false);
        assert.match(text(tree),/עד שעתיים ליעד/);assert.doesNotMatch(text(tree),/עד 6 שעות/);
    });
    test('empty chart rendered '+(expanded?'expanded':'normal')+' keeps axes/grid and real range labels without bars',()=>{
        const Chart=component('tamar-front/src/features/dashboard/components/PeriodicBarChart.jsx');
        const tree=Chart({data:[],filters:{category:'period',grouping:'daily',dateFrom:'2026-09-14',dateTo:'2026-09-15'},referenceDate:now,isExpanded:expanded,barsPerPage:12});
        const nodes=flatten(tree);
        assert.equal(tree.props['data-chart-empty'],'true');assert.equal(tree.props['data-expanded'],String(expanded));
        const ticks=nodes.filter(n=>n.props?.className==='dashboard-chart-v4a__axis-tick');
        assert.deepEqual(ticks.map(n=>text(n)),['10','8','6','4','2','0']);
        assert.equal(nodes.filter(n=>n.props?.className?.includes('__grid-line')).length,6);
        assert.match(text(tree),/2026-09-14/);assert.match(text(tree),/2026-09-15/);
        assert.equal(nodes.filter(n=>n.type==='button').length,0);
        assert.equal(nodes.filter(n=>n.props?.className==='dashboard-chart-v4a__bar').length,0);
    });
    test('nonempty chart rendered '+(expanded?'expanded':'normal')+' scales above ten and preserves click callback',()=>{
        const Chart=component('tamar-front/src/features/dashboard/components/PeriodicBarChart.jsx');let clicked;
        const item={label:'2026-09',total:37,items:[{id:'real'}]};
        const tree=Chart({data:[item],isExpanded:expanded,onBarClick:value=>{clicked=value;}});const nodes=flatten(tree);
        assert.equal(tree.props['data-chart-empty'],'false');
        assert.equal(text(nodes.find(n=>n.props?.className==='dashboard-chart-v4a__axis-tick')),'40');
        const bar=nodes.find(n=>n.type==='button'&&n.props.className==='dashboard-chart-v4a__bar-slot');bar.props.onClick();assert.equal(clicked,item);
        assert.equal(nodes.find(n=>n.props?.className==='dashboard-chart-v4a__bar').props.style.height,'92.5%');
    });
}

test('R13 one central threshold controls normal and expanded status independently of urgency and SLA',async()=>{
 const {WORKLOAD_BUSY_OPEN_TICKETS_THRESHOLD:threshold,isWorkloadBusy}=await load('tamar-front/src/features/dashboard/constants/dashboard.constants.js');
 for(const count of [0,1,threshold])assert.equal(isWorkloadBusy(count),false);
 for(const count of [threshold+1,threshold+10])assert.equal(isWorkloadBusy(count),true);
 const Panel=component('tamar-front/src/features/dashboard/components/WorkloadPanel.jsx');
 for(const expanded of [false,true])for(const count of [0,1,threshold,threshold+1,threshold+10]){const tree=Panel({rows:[{userId:'u',name:'Agent',total:count,urgent:1,slaBreached:1}],expanded});const serialized=JSON.stringify(tree);assert.ok(serialized.includes(isWorkloadBusy(count)?'עמוס':'תקין'));assert.ok(serialized.includes(isWorkloadBusy(count)?'tamar-claude-status--warning':'tamar-claude-status--success'));}
});
