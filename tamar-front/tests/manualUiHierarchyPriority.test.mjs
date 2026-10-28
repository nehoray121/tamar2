import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildHierarchyBreadcrumb } from '../src/features/rooms/services/hierarchyBreadcrumbModel.js';
import { detailDisplayValue } from '../src/pages/TicketListPage/inquiryDetailPresentation.js';

const require = createRequire(import.meta.url);
const compiled = await build({ entryPoints: ['src/features/inquiries/layout/InquiryFormField.jsx'], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external' });
const mod = { exports: {} };
Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
const Field = mod.exports.default;
const environment = { id: 'env', name: 'סביבה' };
const parent = { id: 'sub', environmentId: 'env', name: 'תת־סביבה' };
const room = { id: 'room', environmentId: 'env', subEnvironmentId: 'sub', name: 'חדר' };

test('QA1 all-room selection resolves the actual parent in the breadcrumb', () => {
  const path = buildHierarchyBreadcrumb({ selectedEnvironment: environment, selectedRoom: room, subEnvironments: [parent] });
  assert.deepEqual(path.map(item => item.level), ['environment', 'subEnvironment', 'room']);
  assert.equal(path[1].entity, parent);
});
test('QA1 a stale selected sub-environment cannot override the selected room parent', () => {
  const stale = { ...parent, id: 'old', name: 'ישן' };
  const path = buildHierarchyBreadcrumb({ selectedEnvironment: environment, selectedRoom: room, selectedSubEnvironment: stale, subEnvironments: [stale, parent] });
  assert.deepEqual(path.map(item => item.key), ['env', 'sub', 'room']);
});
test('QA1 stale descendants from another environment are not rendered', () => {
  const path = buildHierarchyBreadcrumb({ selectedEnvironment: { id: 'other', name: 'אחרת' }, selectedRoom: room, selectedSubEnvironment: parent, subEnvironments: [parent] });
  assert.deepEqual(path.map(item => item.key), ['other']);
});
test('QA4 urgency selectors distinguish HIGH and CRITICAL while preserving the existing Hebrew labels and API values', () => {
  const values = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  // The approved SLA priority contract distinguishes the two equal Hebrew
  // labels with their canonical enum in selectors (docs/sla-priority-20261027.md).
  const labels = ['גבוהה-1 (CRITICAL)', 'גבוהה-1 (HIGH)', 'בינונית-2', 'נמוכה-3'];
  const field = { id: 'priority', name: 'דחיפות', type: 'select', options: values };
  const html = renderToStaticMarkup(React.createElement(Field, { field, value: 'LOW', editable: true }));
  for (let i = 0; i < values.length; i++) assert.match(html, new RegExp(`<option value="${values[i]}"(?: selected="")?>${labels[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</option>`));
  assert.match(html, /value="LOW" selected=""/);
  const calls = [];
  const tree = Field({ field, value: 'LOW', editable: true, onChange: (...args) => calls.push(args) });
  tree.props.children[1].props.onChange({ target: { value: 'HIGH' } });
  assert.deepEqual(calls, [['priority', 'HIGH']]);
});
test('QA4 read-only priority uses Hebrew and does not translate unrelated custom values', () => {
  const field = { id: 'priority', name: 'דחיפות', type: 'select' };
  assert.equal(detailDisplayValue(field, 'LOW'), 'נמוכה-3');
  assert.equal(detailDisplayValue(field, 'גבוהה-1'), 'גבוהה-1');
  assert.equal(detailDisplayValue({ ...field, id: 'custom' }, 'LOW'), 'LOW');
  const html = renderToStaticMarkup(React.createElement(Field, { field, value: 'MEDIUM' }));
  assert.match(html, /בינונית-2/);
  const custom = renderToStaticMarkup(React.createElement(Field, { field: { ...field, id: 'custom', options: ['LOW'] }, value: 'LOW', editable: true }));
  assert.match(custom, /value="LOW" selected="">LOW/);
});
