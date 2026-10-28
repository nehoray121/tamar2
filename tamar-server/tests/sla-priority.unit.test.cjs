'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/modules/sla/slaCore.js');
const { TICKET_PRIORITY_VALUES } = require('../src/modules/tickets/domain/constants.js');
const values = TICKET_PRIORITY_VALUES;
const input = (durations = values.map(() => ({ value: 3, unit: 'hours' }))) => ({
    mode: 'select', fieldId: 'priority', options: values.map((value, i) => ({ value, duration: durations[i] }))
});
const policy = durations => ({ ...core.normalizePolicy(input(durations), { fields: [] }), roomId: 'origin', version: 1 });
const ticket = priority => ({ _id: 't', originalRoomId: 'origin', currentRoomId: 'destination',
    status: 'OPEN', priority, createdAt: new Date('2026-10-24T23:00:00Z'), fieldValues: { priority: 'CRITICAL' } });

test('system priority is always eligible exactly once, without changing settings or using room options', () => {
    for (const settings of [{}, { fields: [] }, { fields: [{ id: 'priority', type: 'select', active: false, options: ['invented'] }] }]) {
        const before = JSON.stringify(settings), fields = core.eligibleFields(settings);
        assert.equal(fields.length, 1); assert.equal(fields[0].id, 'priority'); assert.equal(fields[0].source, 'system');
        assert.deepEqual(fields[0].options, values); assert.equal(JSON.stringify(settings), before);
    }
});
test('metadata labels match existing inquiry labels, with no new priority level', async () => {
    const { priorityLabels } = await import('../../tamar-front/src/features/tickets/domain/ticketListAdapter.js');
    assert.deepEqual(core.eligibleFields({})[0].optionLabels, priorityLabels);
});
test('priority mappings require every canonical value once and allow identical times', () => {
    assert.deepEqual(policy().options, input().options);
    for (const rows of [input().options.slice(1), [...input().options, input().options[0]],
        input().options.map(row => ({ ...row, value: 'גבוהה-1' })),
        input().options.map(row => ({ ...row, value: row.value.toLowerCase() }))]) {
        assert.throws(() => core.normalizePolicy({ ...input(), options: rows }, {}), { code: 'SLA_POLICY_INVALID' });
    }
});
test('each canonical priority has its own duration and ignores fieldValues.priority', () => {
    const durations = [{ value: 1, unit: 'weeks' }, { value: 2, unit: 'days' }, { value: 3, unit: 'hours' }, { value: 3, unit: 'hours' }];
    for (const [index, value] of values.entries()) {
        const t = ticket(value), target = core.computeTarget(t, policy(durations));
        assert.equal(target.sourceValue, value);
        assert.equal(+target.baseAt, +t.createdAt);
        assert.equal(target.dueAt - t.createdAt, durations[index].value * core.DURATION_MS[durations[index].unit]);
    }
});
test('shortening and extending priority preserve original opening and earlier breach', () => {
    const p = policy([{ value: 1, unit: 'weeks' }, { value: 2, unit: 'days' }, { value: 3, unit: 'hours' }, { value: 1, unit: 'hours' }]);
    const t = ticket('LOW'), now = new Date(+t.createdAt + 4 * 3600000);
    t.sla = core.takeSnapshot(t, p, t.createdAt);
    const short = core.takeSnapshot({ ...t, priority: 'CRITICAL' }, p, now);
    assert.equal(short.dueAt - t.createdAt, 3600000); assert.equal(short.breachedAt.toISOString(), short.dueAt.toISOString());
    const extended = core.takeSnapshot({ ...t, priority: 'LOW', sla: short }, p, now);
    assert.equal(extended.dueAt - t.createdAt, 604800000);
    assert.equal(+extended.breachedAt, +short.breachedAt); assert.equal(+extended.baseAt, +t.createdAt);
});
test('missing and unknown priorities never receive an invented target', () => {
    for (const value of [undefined, null, '', 'UNKNOWN', 'גבוהה-1', 'low']) {
        const target = core.computeTarget(ticket(value), policy());
        assert.equal(target.dueAt, null); assert.equal(target.reason, value ? 'unmapped_option' : 'missing_value');
    }
});
test('old label-keyed policies retain their exact targets, without changing saved input', () => {
    const old = { mode: 'select', fieldId: 'priority', version: 7, options: ['גבוהה-1', 'בינונית-2', 'נמוכה-3']
        .map((value, i) => ({ value, duration: { value: i + 1, unit: 'days' } })) };
    const before = JSON.stringify(old), next = core.upgradeLegacyPriorityPolicy(old);
    assert.equal(next.version, 7); assert.deepEqual(next.options.map(row => row.value), values);
    for (const [priority, days] of [['LOW', 3], ['MEDIUM', 2], ['HIGH', 1], ['CRITICAL', 1]]) {
        assert.equal(core.computeTarget(ticket(priority), old).dueAt - ticket(priority).createdAt, days * 86400000);
    }
    assert.doesNotThrow(() => core.assertPolicyFieldPreserved(old, { fields: [] }));
    assert.equal(JSON.stringify(old), before);
});
test('room settings edits cannot redefine the built-in priority SLA source', () => {
    assert.doesNotThrow(() => core.assertPolicyFieldPreserved(policy(), { fields: [] }));
    const proposed = { fields: [{ id: 'priority', type: 'date', options: ['spoofed'] }] };
    assert.deepEqual(core.normalizePolicy(input(), proposed), core.normalizePolicy(input(), {}));
});
