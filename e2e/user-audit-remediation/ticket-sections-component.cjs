'use strict';
// Real React reconciliation and affected sections; APIs/context are isolated fakes.
// Run against either the preserved starting tree or the current candidate.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const assert = require('node:assert/strict');
const { build } = require('../../scripts/frontend-dependencies.cjs')('esbuild');
const { chromium, expect } = require('@playwright/test');

const root = path.resolve(process.env.TAMAR_TICKET_SOURCE_ROOT || path.join(__dirname, '../..'));
const output = path.resolve(process.env.TAMAR_TICKET_OUTPUT || path.join(__dirname, '../../artifacts/ticket-sections-component'));
fs.mkdirSync(output, { recursive: true });
if (fs.existsSync(path.join(output, 'evidence.json'))) throw new Error('Refusing to overwrite existing ticket-section evidence: ' + output);
const sourceFile = path.join(root, 'tamar-front/src/pages/TicketListPage/TicketModal.jsx');
const evidence = { startedAt: new Date().toISOString(), sourceRoot: root,
    sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(sourceFile)).digest('hex'),
    boundary: 'Actual TicketModal, SlaDetails, CustomerNotifications and React DOM; synthetic in-memory APIs/context, no authentication/database/SMTP.',
    assertions: [], console: [], pageErrors: [] };
const check = (name, details = {}) => evidence.assertions.push({ name, status: 'PASS', ...details });
const stubs = {
    '/features/tickets/api/ticketsApi.js': 'export const ticketsApi = window.testApi;',
    '/features/sla/slaApi.js': 'export const slaApi = window.slaApi;',
    '/features/sla/useSlaRefresh.js': 'export function useSlaRefresh() {}',
    '/store/session.store.js': 'export const useSessionStore = select => select({currentUser: {id: "synthetic-admin"}});',
    '/features/settings/hooks/useRoomSettings.js': 'export const useRoomSettings = () => ({settings: {fields: [], sections: []}});',
    '/features/tickets/boards/realtime/boardSocket.js': 'export const subscribeBoardRealtime = () => () => {};',
    '/features/tickets/chat/components/TicketChatDrawer.jsx': 'export default function TicketChatDrawer() { return null; }',
    '/features/inquiries/layout/InquiryFormCanvas.jsx': 'export default function InquiryFormCanvas() { return null; }'
};
const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import TicketModal from ${JSON.stringify(sourceFile)};
const root = createRoot(document.getElementById('root'));
window.showTicket = (id, revision = 0) => root.render(React.createElement(TicketModal, {
    ticket: {ticketId: id, id, priority: 'MEDIUM', revision}, viewType: 'open', onClose() {}
}));
window.showTicket('ticket-a');
`;
const setup = `
window.calls = [];
window.delayNotifications = false;
window.pendingNotifications = [];
window.notificationState = 'FAILED';
window.testApi = {
    get: async id => { window.calls.push(['ticket', id]); return {data: {
        id, version: 1, subject: id, status: 'OPEN', priority: 'MEDIUM',
        fieldValues: {customerEmail: 'synthetic@example.test'}, capabilities: {canEdit: true},
        sla: {status: 'within', dueAt: '2026-10-20T08:00:00.000Z', fieldName: id}
    }}; },
    customerNotifications: async id => {
        window.calls.push(['notifications', id]);
        const value = {data: {notifications: [{id: id + '-email', state: window.notificationState,
            canRetry: true, recipientMasked: id + '@example.test', attemptCount: 1,
            eventType: 'CREATED', eventAt: '2026-10-11T12:00:00.000Z'}]}};
        if (window.delayNotifications) return new Promise(resolve => window.pendingNotifications.push(() => resolve(value)));
        return value;
    },
    retryCustomerNotification: async (ticket, id) => {
        window.calls.push(['retry', ticket, id]); window.notificationState = 'ACCEPTED'; return {data: {}};
    }
};
window.slaApi = { events: async (ticket, page) => {
    window.calls.push(['sla', ticket, page]);
    return {data: {page, totalItems: 26, items: [{id: ticket + '-sla-' + page,
        kind: page === 1 ? 'CREATED' : 'TARGET_CHANGED', processedAt: '2026-10-11T12:00:00.000Z'}]}};
}};
`;

(async () => {
    let server, browser;
    const deadline = setTimeout(() => { console.error('Ticket component stage deadline exceeded'); process.exit(124); }, 60000);
    try {
        const bundle = await build({ nodePaths: [path.join(root, 'tamar-front/node_modules')], stdin: { contents: entry, resolveDir: path.resolve(__dirname, '../..'), loader: 'jsx' },
            bundle: true, write: false, format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' },
            nodePaths: [path.resolve(__dirname, '../../node_modules')], loader: { '.css': 'empty' }, logLevel: 'silent',
            plugins: [{ name: 'isolated-ticket-context', setup(builder) {
                builder.onResolve({ filter: /^\./ }, args => {
                    const normalized = path.resolve(args.resolveDir, args.path).replaceAll('\\', '/');
                    const key = Object.keys(stubs).find(key => normalized.endsWith(key));
                    return key ? { path: key, namespace: 'ticket-stub' } : undefined;
                });
                builder.onLoad({ filter: /.*/, namespace: 'ticket-stub' }, args => ({contents: stubs[args.path], loader: 'js'}));
            }}] });
        const html = '<!doctype html><html lang="he"><meta charset="utf-8"><div id="root"></div><script>' + setup + '</script><script src="/bundle.js"></script></html>';
        server = http.createServer((req, res) => {
            res.setHeader('Content-Type', req.url === '/bundle.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
            res.end(req.url === '/bundle.js' ? bundle.outputFiles[0].text : html);
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        evidence.url = `http://127.0.0.1:${server.address().port}`;
        browser = await chromium.launch({channel: 'chrome', headless: true});
        const page = await browser.newPage({viewport: {width: 1100, height: 850}});
        page.setDefaultTimeout(5000);
        page.on('console', message => evidence.console.push({type: message.type(), text: message.text()}));
        page.on('pageerror', error => evidence.pageErrors.push(error.message));
        await page.goto(evidence.url);
        const sla = page.getByRole('region', {name: 'זמן יעד SLA'});
        const notifications = page.getByTestId('customer-notifications');
        await expect(sla).toBeVisible();
        await expect(notifications).toBeVisible();
        await expect(notifications.locator('[data-notification-id="ticket-a-email"]')).toBeVisible();
        check('Both actual sections render together for ticket A');
        assert.equal(evidence.console.filter(item => /Encountered two children with the same key/.test(item.text)).length, 0, 'No duplicate sibling-key React warning on initial details render');
        await sla.getByRole('button', {name: 'היסטוריית SLA', exact: true}).click();
        await expect(sla.locator('.tamar-sla-events')).toContainText('נקבע יעד בפתיחה');
        await sla.getByRole('button', {name: 'אירועים קודמים'}).click();
        await expect(sla.locator('.tamar-sla-events')).toContainText('עודכן יעד');
        await sla.getByRole('button', {name: 'אירועים חדשים יותר'}).click();
        await expect(sla.locator('.tamar-sla-events')).toContainText('נקבע יעד בפתיחה');
        await notifications.getByRole('button', {name: 'ניסיון נוסף'}).click();
        await expect(notifications.locator('[data-notification-state="ACCEPTED"]')).toHaveCount(1);
        await notifications.getByRole('button', {name: 'רענון מצב'}).click();
        await expect(notifications.locator('[data-notification-state="ACCEPTED"]')).toHaveCount(1);
        check('SLA history show/page forward/page back and notification retry/refresh target ticket A');
        await page.evaluate(() => window.showTicket('ticket-a', 1));
        await expect(sla.locator('.tamar-sla-events')).toBeVisible();
        check('Same-ticket parent rerender retains expanded SLA history');
        await page.screenshot({path: path.join(output, 'ticket-a-sections.png')});
        await page.evaluate(() => { window.delayNotifications = true; });
        await notifications.getByRole('button', {name: 'רענון מצב'}).click();
        await expect(notifications.getByRole('status')).toBeVisible();
        await page.evaluate(() => { window.delayNotifications = false; window.showTicket('ticket-b'); });
        await expect(notifications.locator('[data-notification-id="ticket-b-email"]')).toBeVisible();
        await expect(sla.locator('.tamar-sla-events')).toHaveCount(0);
        await page.evaluate(() => window.pendingNotifications.splice(0).forEach(resolve => resolve()));
        // Synchronize two rendered frames after the older request has actually resolved.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(notifications.locator('[data-notification-id="ticket-a-email"]')).toHaveCount(0);
        await expect(notifications.locator('[data-notification-id="ticket-b-email"]')).toHaveCount(1);
        await sla.getByRole('button', {name: 'היסטוריית SLA', exact: true}).click();
        await expect(sla.locator('.tamar-sla-events')).toBeVisible();
        check('Ticket switch resets SLA history and late ticket A notification response cannot replace ticket B');
        await page.getByRole('button', {name: 'עריכת פנייה', exact: true}).click();
        await expect(sla).toHaveCount(0);
        await expect(notifications).toHaveCount(0);
        await page.getByRole('button', {name: 'ביטול', exact: true}).click();
        await expect(sla).toBeVisible();
        await expect(notifications.locator('[data-notification-id="ticket-b-email"]')).toBeVisible();
        check('Edit cancellation restores both affected sections for ticket B');
        evidence.apiCalls = await page.evaluate(() => window.calls);
        assert.deepEqual(evidence.apiCalls.filter(call => call[0] === 'retry'), [['retry', 'ticket-a', 'ticket-a-email']]);
        assert.deepEqual(evidence.apiCalls.filter(call => call[0] === 'sla'), [['sla', 'ticket-a', 1], ['sla', 'ticket-a', 2], ['sla', 'ticket-a', 1], ['sla', 'ticket-b', 1]]);
        assert.equal(evidence.pageErrors.length, 0);
        await page.screenshot({path: path.join(output, 'ticket-b-sections.png')});
        evidence.duplicateWarnings = evidence.console.filter(item => /Encountered two children with the same key/.test(item.text));
        assert.equal(evidence.duplicateWarnings.length, 0, 'No duplicate sibling-key React warning');
        check('No specific duplicate sibling-key React warning across render, rerender, interaction, ticket switch and edit cancellation');
        evidence.status = 'PASS';
    } catch (error) {
        evidence.status = 'FAIL'; evidence.failure = {message: error.message, stack: error.stack}; process.exitCode = 1;
    } finally {
        await browser?.close();
        if (server) await new Promise(resolve => server.close(resolve));
        clearTimeout(deadline);
        evidence.duplicateWarnings = evidence.console.filter(item => /Encountered two children with the same key/.test(item.text));
        evidence.finishedAt = new Date().toISOString(); evidence.exitCode = process.exitCode || 0;
        fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2));
        console.log(JSON.stringify({status: evidence.status, assertions: evidence.assertions.length, duplicateWarnings: evidence.duplicateWarnings?.length, evidence: path.join(output, 'evidence.json'), failure: evidence.failure?.message}));
    }
})();
