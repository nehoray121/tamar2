import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useUrgencySelection } from '../src/features/dashboard/hooks/useUrgencySelection.js';
import { makeExportFixture } from './fixtures/dashboardExportFixture.mjs';

const now = Date.parse('2026-10-15T12:00:00Z');
function selection(options) {
    let value;
    function Probe() {
        value = useUrgencySelection({ expandedSection: 'donut', now, ...options });
        return null;
    }
    renderToStaticMarkup(React.createElement(Probe));
    return value;
}
const ids = items => items.map(item => item.ticketId || item.id).sort();

test('canonical priorities retain distinct category identities despite identical display labels', () => {
    const fixture = makeExportFixture();
    const actual = selection({ donutSource: fixture.rows, prioritySource: fixture.payload.priorityData });
    assert.equal(new Set(actual.donutCategories.map(category => category.id)).size, 4);
    assert.deepEqual(actual.donutCategories.map(category => [category.key, category.id, category.label, category.rawLabel]), [
        ['CRITICAL', 'priority:CRITICAL', 'קריטית', 'גבוהה-1'],
        ['HIGH', 'priority:HIGH', 'גבוהה', 'גבוהה-1'],
        ['MEDIUM', 'priority:MEDIUM', 'בינונית', 'בינונית-2'],
        ['LOW', 'priority:LOW', 'נמוכה', 'נמוכה-3']
    ]);
});

test('critical and high drilldowns contain only their own canonical ticket population', () => {
    const fixture = makeExportFixture();
    const actual = selection({ donutSource: fixture.rows, prioritySource: fixture.payload.priorityData });
    for (const key of ['CRITICAL', 'HIGH']) {
        const category = actual.donutCategories.find(item => item.key === key);
        const expected = fixture.rows.filter(item => item.priorityKey === key);
        assert.equal(category.value, 18);
        assert.equal(category.inquiries.length, 18);
        assert.deepEqual(ids(category.inquiries), ids(expected));
    }
    const critical = actual.donutCategories.find(item => item.key === 'CRITICAL');
    const high = actual.donutCategories.find(item => item.key === 'HIGH');
    assert.equal(critical.inquiries.some(item => high.inquiries.includes(item)), false);
    assert.equal(actual.selectedDonutCategory.key, 'CRITICAL');
    assert.equal(actual.totalDonutInquiryPages, 6);
    assert.equal(actual.visibleSelectedDonutInquiries.length, 3);
});

test('canonical identity survives display-label changes and source reordering', () => {
    const fixture = makeExportFixture();
    const initial = selection({ donutSource: fixture.rows, prioritySource: fixture.payload.priorityData });
    const reordered = selection({ donutSource: fixture.rows, prioritySource: [...fixture.payload.priorityData].reverse().map(item => ({ ...item, label: 'תווית משותפת', rawLabel: 'תווית חדשה' })) });
    const byKey = value => Object.fromEntries(value.donutCategories.map(item => [item.key, { id: item.id, tickets: ids(item.inquiries) }]));
    assert.deepEqual(byKey(reordered), byKey(initial));
});

test('legacy label-only priorities keep their existing IDs and ticket matching', () => {
    const rows = [
        { id: 'legacy-high', priority: 'גבוהה-1', date: '2026-10-01' },
        { id: 'legacy-low', priority: 'נמוכה-3', date: '2026-10-02' }
    ];
    const priorities = [{ label: 'גבוהה', rawLabel: 'גבוהה-1', value: 1 }, { label: 'נמוכה', rawLabel: 'נמוכה-3', value: 1 }];
    const actual = selection({ donutSource: rows, prioritySource: priorities });
    assert.deepEqual(actual.donutCategories.map(category => [category.id, ids(category.inquiries)]), [
        ['גבוהה-1', ['legacy-high']], ['נמוכה-3', ['legacy-low']]
    ]);
});

test('canonical matching never guesses a priority for label-only records', () => {
    const rows = [
        { id: 'critical', priorityKey: 'CRITICAL', priority: 'גבוהה-1', date: '2026-10-01' },
        { id: 'ambiguous-legacy', priority: 'גבוהה-1', date: '2026-10-02' }
    ];
    const actual = selection({ donutSource: rows, prioritySource: [{ key: 'CRITICAL', label: 'קריטית', rawLabel: 'גבוהה-1', value: 1 }] });
    assert.deepEqual(ids(actual.donutCategories[0].inquiries), ['critical']);
});

test('explicit distribution items remain authoritative and input arrays are not reordered', () => {
    const fixture = makeExportFixture({ size: 8 });
    const chosen = [fixture.rows[5], fixture.rows[0]], before = [...chosen];
    const groups = [{ label: 'תחום משותף', total: 2, items: chosen }, { label: 'ריק', total: 0, items: [] }];
    const actual = selection({ donutSource: fixture.rows, prioritySource: fixture.payload.priorityData, distributionGroups: groups });
    assert.deepEqual(actual.donutCategories.map(item => item.id), ['תחום משותף']);
    assert.deepEqual(ids(actual.donutCategories[0].inquiries), ids(chosen));
    assert.deepEqual(ids(actual.exportGroups[0].items), ids(chosen));
    assert.deepEqual(chosen, before);
    assert.equal(actual.totalDonutInquiries, 2);
});

test('export groups retain the same disjoint canonical populations as visible drilldowns', () => {
    const fixture = makeExportFixture();
    const actual = selection({ donutSource: fixture.rows, prioritySource: fixture.payload.priorityData });
    for (let index = 0; index < actual.donutCategories.length; index++) {
        assert.deepEqual(ids(actual.exportGroups[index].items), ids(actual.donutCategories[index].inquiries));
        assert.equal(actual.exportGroups[index].items.length, actual.exportGroups[index].total);
    }
});

test('empty data retains an empty selection and bounded pagination', () => {
    const actual = selection({ donutSource: [], prioritySource: [] });
    assert.deepEqual(actual.donutCategories, []);
    assert.deepEqual(actual.exportGroups, []);
    assert.equal(actual.selectedDonutCategory, null);
    assert.equal(actual.totalDonutInquiries, 0);
    assert.equal(actual.totalDonutInquiryPages, 1);
});
