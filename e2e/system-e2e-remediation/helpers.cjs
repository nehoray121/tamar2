const fs = require('node:fs');
const path = require('node:path');
const { test: base, expect } = require('@playwright/test');
const { createCollector, expectDenied } = require('./event-collector.cjs');
const audit = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, 'active-run.json')));
// --list discovers tests without opening an application or creating fixtures.
const enumerating = process.env.TAMAR_E2E_ENUMERATE === '1' && process.argv.includes('--list');
const runtime = enumerating ? { runId: audit.runId, roomId: 'ENUMERATION_ONLY', ids: { roomA: 'ENUMERATION_ONLY', roomB: 'ENUMERATION_ONLY', roomC: 'ENUMERATION_ONLY', users: {} } }
    : JSON.parse(fs.readFileSync(path.join(audit.output, 'private/runtime.json')));
const owner = enumerating ? null : JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
if (!enumerating && (owner.runId !== audit.runId || runtime.runId !== audit.runId || runtime.origin !== 'http://127.0.0.1:38326' || !runtime.uri.startsWith('mongodb://127.0.0.1:38323/?replicaSet=remediation_'))) throw Error('Unsafe audit runtime');
const scrub = text => String(text).replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED_TOKEN]');
const fileName = name => name.replace(/[^a-zA-Z0-9_.-]/g, '_');
function record(name, value) {
    let destination = path.join(audit.output, 'assertions', `${fileName(name)}.json`);
    if (fs.existsSync(destination)) destination = destination.replace(/\.json$/, `-additional-${Date.now()}-${require('node:crypto').randomUUID().slice(0, 8)}.json`);
    fs.writeFileSync(destination, JSON.stringify(value, null, 2), { flag: 'wx' });
    return destination;
}
async function shot(page, name) {
    await page.bringToFront();
    await expect.poll(() => page.evaluate(() => document.fonts.status), { timeout: 10000 }).toBe('loaded');
    await page.screenshot({ path: path.join(audit.output, 'screenshots', `${fileName(name)}.png`), timeout: 15000 });
}
const test = base.extend({
    eventCollector: [async ({ browser, context }, use, info) => {
        if (process.env.TAMAR_FULL_ACCEPTANCE === '1' && process.env.TAMAR_ACCEPTANCE_AUTH_BUDGET) {
            const budgetFile = path.join(audit.output, 'network/local-auth-attempts.jsonl');
            if (path.resolve(process.env.TAMAR_ACCEPTANCE_AUTH_BUDGET) !== path.resolve(budgetFile)) throw Error('Foreign auth budget path refused');
            const budget = await require('../full-system-acceptance/auth-budget.cjs').waitForAuthBudget(budgetFile, {
                runId: audit.runId,
                onWait: observation => console.log(JSON.stringify({ at: new Date().toISOString(), event: 'login-quota-wait', runId: audit.runId, scenario: info.title, ...observation }))
            });
            record(`AUTH-BUDGET-${info.testId}`, { runId: audit.runId, scenario: info.title, at: new Date().toISOString(), status: 'READY', ...budget });
        }
        if (enumerating) throw Error('Enumeration-only metadata cannot run tests');
        const collector = createCollector({ scenarioId: info.title.match(/^\[([^\]]+)\]/)?.[1] || info.title });
        await collector.observeBrowser(browser);
        try { await use(collector); }
        finally {
            const id = info.title.match(/^\[([^\]]+)\]/)?.[1] || info.title;
            // Preserve events through page/context close, including cancellations.
            try { await collector.closeContexts(); }
            finally { try { record(`${id}-${Date.now()}-event-coverage`, collector.snapshot()); } finally { collector.restore(); } }
        }
    }, { auto: true }],
    page: async ({ page, eventCollector }, use, info) => {
        eventCollector.markPrimary(page);
        await use(page);
        const id = info.title.match(/^\[([^\]]+)\]/)?.[1] || info.title;
        const stamp = Date.now();
        if (info.status !== info.expectedStatus) {
            await shot(page, `${id}-${stamp}-failure`).catch(() => {});
            fs.writeFileSync(path.join(audit.output, 'assertions', `${fileName(id)}-${stamp}-dom.txt`), scrub(await page.locator('body').ariaSnapshot().catch(() => 'unavailable')));
        }
    }
});
async function login(page, number = '990000003') {
    await page.goto(runtime.origin);
    const input = page.locator('input[name="local-development-personal-number"]'); await expect(input).toBeVisible();
    await input.fill(number);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/me' && r.ok());
    await page.locator('form button[type="submit"]').click(); await response;
    await expect(input).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true })).toBeVisible();
    await expect(page.getByTestId('organization-context-loading')).toHaveCount(0);
    await expect(page.getByText('טוען מבנה ארגוני…', { exact: true })).toHaveCount(0);
    const environment = page.getByRole('dialog', { name: 'בחירת סביבה', exact: true });
    if (await environment.count()) {
        await environment.getByRole('button', { name: /^Environment E1 / }).click();
        await environment.getByRole('button', { name: 'אשר מעבר', exact: true }).click();
        await expect(environment).toHaveCount(0);
    }
}
async function api(page, url, method = 'GET', body, version) {
    return page.evaluate(async ({ url, method, body, version }) => {
        const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
        try { const result = await authenticatedHttpClient(url, { method, ...(body === undefined ? {} : { body }), ...(version === undefined ? {} : { headers: { 'If-Match': `"${version}"` } }) }); return { ok: true, data: result.data }; }
        catch (error) { return { ok: false, status: error.status, code: error.code, message: error.message }; }
    }, { url, method, body, version });
}
async function inspect(page, name) {
    await page.evaluate(() => document.fonts.ready);
    const dom = await page.locator('body').ariaSnapshot();
    fs.writeFileSync(path.join(audit.output, 'assertions', `${fileName(name)}-dom.txt`), scrub(dom));
    const controls = await page.locator('button,input,select,textarea,a,[role="tab"]').evaluateAll(nodes => nodes.map(node => ({ tag: node.tagName, role: node.getAttribute('role'), type: node.getAttribute('type'), text: node.textContent?.trim().slice(0, 180), label: node.getAttribute('aria-label'), title: node.getAttribute('title'), disabled: node.disabled, visible: !!(node.getBoundingClientRect().width && node.getBoundingClientRect().height) })));
    record(`${name}-controls`, controls); return dom;
}
async function enterRoom(page, roomName = 'Room A', subName = 'SubEnvironment SE1') {
    const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: subName, exact: true }) });
    const cards = page.locator('article').filter({ has: page.getByRole('heading', { name: roomName, exact: true }) });
    const dashboard = page.getByRole('heading', { name: 'דשבורד', exact: true });
    // Reload first renders a loading shell. Wait for a real destination before
    // inspecting its optional hierarchy level, rather than racing count().
    await expect(sub.or(cards).or(dashboard).first()).toBeVisible();
    if (await sub.isVisible()) await sub.getByTestId('organization-entity-open').click();
    if (!(await dashboard.isVisible())) {
        await expect(cards).toBeVisible();
        await cards.getByRole('button', { name: 'פתח חדר', exact: true }).click();
    }
    await expect(dashboard).toBeVisible();
}
async function navigate(page, name) {
    const menu = page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true });
    if (await menu.isVisible()) await menu.click();
    const accessibleName = name === 'פניות חיצוניות' ? /פניות חיצוניות$/ : name;
    await page.locator('aside nav').getByRole('button', { name: accessibleName, exact: typeof accessibleName === 'string' }).click();
}
async function dbRead(collection, filter, projection) {
    if (!projection || Object.values(projection).some(value => value !== 1)) throw Error('Explicit allowlisted database projection required');
    if (Object.keys(projection).some(key => /hash|token|cookie|secret|externalIdentity/i.test(key))) throw Error('Sensitive database projection refused');
    const mongoose = require('../../tamar-server/node_modules/mongoose');
    const connection = await mongoose.createConnection(runtime.uri, { dbName: runtime.architecture === 'multi-db-v1' ? 'tamar_management' : 'tamar_dev', serverSelectionTimeoutMS: 3000 }).asPromise();
    try { const reader = runtime.architecture === 'multi-db-v1' ? require('../multi-db-migration/evidence-reader.cjs').evidenceReader(connection.getClient()) : connection.db; return await reader.collection(collection).find(filter, { projection }).toArray(); }
    finally { await connection.close(); }
}
async function openUsers(page) {
    const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: 'SubEnvironment SE1', exact: true }) });
    if (await sub.count()) await sub.getByTestId('organization-entity-open').click();
    await page.getByRole('button', { name: 'משתמשים', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true })).toBeVisible();
    await expect(page.getByText('טוען משתמשים ממסד הנתונים…', { exact: true })).toHaveCount(0);
}
async function runtimeControl(action) {
    if (!['stop-sla-worker', 'start-sla-worker'].includes(action)) throw Error('Unsupported owned-runtime control');
    const currentOwner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
    if (currentOwner.runId !== audit.runId || currentOwner.pid !== runtime.pid) throw Error('Owned runtime control mismatch');
    const id = require('node:crypto').randomUUID(), directory = path.join(runtime.temporary, 'audit-control');
    const request = path.join(directory, `${id}.request.json`), response = path.join(directory, `${id}.response.json`);
    fs.writeFileSync(request, JSON.stringify({ runId: audit.runId, id, action, requestedAt: new Date().toISOString() }), { flag: 'wx' });
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
        if (fs.existsSync(response)) {
            const result = JSON.parse(fs.readFileSync(response));
            if (result.runId !== audit.runId || result.id !== id || !result.ok) throw Error(`Runtime control failed: ${JSON.stringify(result)}`);
            return result;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error(`Owned runtime ${action} did not acknowledge within 30000ms`);
}
module.exports = { test, expect, audit, runtime, login, api, shot, inspect, record, enterRoom, navigate, dbRead, openUsers, expectDenied, runtimeControl };
