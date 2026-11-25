import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { adaptBoardItem } from '../boards/domain/boardItemAdapter.js';
import { adaptTicketListItem } from '../domain/ticketListAdapter.js';

const compiled = transformSync(fs.readFileSync(new URL('../components/TicketClosureSummary.jsx', import.meta.url), 'utf8'), { loader: 'jsx', format: 'cjs' }).code;
const componentModule = { exports: {} };
Function('require', 'module', 'exports', compiled)(name => { assert.equal(name, 'react'); return React; }, componentModule, componentModule.exports);
const render = ticket => renderToStaticMarkup(React.createElement(componentModule.exports.default, { ticket }));
const closedAt = '2026-10-27T10:15:30.000Z';
const external = { id: 'ticket-id', status: 'CLOSED', closure: { closedBy: null, source: 'ITZI', actor: { kind: 'EXTERNAL_REQUESTER', displayName: 'מבקש הפנייה (IT-Zi)' }, closedAt, summary: 'נפתרה התקלה על ידי המבקש' } };

test('closed external requester without a local user shows safe actor, exact time and escaped summary', () => {
    const html = render({ ...external, closure: { ...external.closure, summary: '<script>private text</script>', actor: { ...external.closure.actor, identityKey: 'NEVER-RENDER', integrationClientId: 'NEVER-RENDER' } } });
    assert.match(html, /מבקש הפנייה \(IT-Zi\)/); assert.match(html, /2026-10-27T10:15:30.000Z/);
    assert.match(html, /&lt;script&gt;private text&lt;\/script&gt;/); assert.doesNotMatch(html, /NEVER-RENDER|<script>|undefined|null/);
});
test('staff close uses available safe display name or staff fallback; reopened ticket has no stale close card', () => {
    const staff = { ...external, closure: { closedBy: 'staff-id', closedAt, summary: 'טופל בידי הצוות' } };
    assert.match(render(staff), /פרטי המבצע לא נשמרו/); assert.doesNotMatch(render(staff), /IT-Zi|staff-id/);
    assert.match(render({ ...staff, closure: { ...staff.closure, actor: { displayName: 'טכנאי בדיקה' } } }), /טכנאי בדיקה/);
    assert.equal(render({ ...external, status: 'OPEN' }), ''); assert.equal(render({ status: 'CLOSED', closure: null }), '');
});

test('professional closure is distinguished from requester and local staff without rendering identity keys', () => {
    const professional = { ...external, closure: { ...external.closure, actor: { kind: 'EXTERNAL_PROFESSIONAL', identityKey: 'PRIVATE-PROFESSIONAL', integrationClientId: 'PRIVATE-CLIENT' } } };
    const html = render(professional);
    assert.match(html, /איש מקצוע \(Operations\)/); assert.doesNotMatch(html, /מבקש הפנייה|משתמש תמר|PRIVATE-/);
    assert.match(render({ ...professional, closure: { ...professional.closure, actor: { kind: 'EXTERNAL_PROFESSIONAL', displayName: 'מקצוען בדיקה' } } }), /מקצוען בדיקה/);
});
test('ticket and board adapters retain external metadata and closure date from detail DTO, while supporting board top-level date', () => {
    for (const row of [adaptTicketListItem(external), adaptBoardItem({ boardType: 'CLOSED', roomId: 'room', ticket: external })]) {
        assert.equal(row.closedAt, closedAt); assert.deepEqual(row.ticket.closure, external.closure);
    }
    assert.equal(adaptTicketListItem({ id: 'id', status: 'CLOSED', closedAt }).closedAt, closedAt);
});
