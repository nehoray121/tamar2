const fs = require('node:fs');
const path = require('node:path');
const { test: base, expect } = require('@playwright/test');
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));
const runtime = JSON.parse(fs.readFileSync(path.join(audit.output, 'private/runtime.json')));
const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
if (owner.runId !== audit.runId || runtime.runId !== audit.runId || runtime.origin !== 'http://127.0.0.1:38226' || !runtime.uri.startsWith('mongodb://127.0.0.1:38223/?replicaSet=audit_')) throw Error('Unsafe audit runtime');
const scrub = text => String(text).replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED_TOKEN]');
const fileName = name => name.replace(/[^a-zA-Z0-9_.-]/g, '_');
function record(name, value) { fs.writeFileSync(path.join(audit.output, 'assertions', `${fileName(name)}.json`), JSON.stringify(value, null, 2)); }
async function shot(page, name) {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(audit.output, 'screenshots', `${fileName(name)}.png`) });
}
const test = base.extend({
    page: async ({ page }, use, info) => {
        const events = [];
        page.on('pageerror', error => events.push({ kind: 'pageerror', message: scrub(error.message) }));
        page.on('console', message => { if (message.type() === 'error') events.push({ kind: 'console', message: scrub(message.text()) }); });
        page.on('response', response => { const url = new URL(response.url()); if (url.pathname.startsWith('/api/')) events.push({ kind: 'response', method: response.request().method(), path: url.pathname, status: response.status() }); });
        page.on('requestfailed', request => events.push({ kind: 'requestfailed', path: new URL(request.url()).pathname, failure: request.failure()?.errorText }));
        await use(page);
        const id = info.title.match(/^\[([^\]]+)\]/)?.[1] || info.title;
        const stamp = Date.now(); record(`${id}-${stamp}-events`, events);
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
    if (await sub.count()) await sub.getByTestId('organization-entity-open').click();
    const cards = page.locator('article').filter({ has: page.getByRole('heading', { name: roomName, exact: true }) });
    if (await cards.count()) await cards.getByRole('button', { name: 'פתח חדר', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'דשבורד', exact: true })).toBeVisible();
}
async function navigate(page, name) {
    const menu = page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true });
    if (await menu.isVisible()) await menu.click();
    await page.locator('aside nav').getByRole('button', { name, exact: typeof name === 'string' }).click();
}
async function dbRead(collection, filter, projection) {
    if (!projection || Object.values(projection).some(value => value !== 1)) throw Error('Explicit allowlisted database projection required');
    if (Object.keys(projection).some(key => /hash|token|cookie|secret|externalIdentity/i.test(key))) throw Error('Sensitive database projection refused');
    const mongoose = require('../../tamar-server/node_modules/mongoose');
    const connection = await mongoose.createConnection(runtime.uri, { dbName: 'tamar_dev', serverSelectionTimeoutMS: 3000 }).asPromise();
    try { return await connection.db.collection(collection).find(filter, { projection }).toArray(); }
    finally { await connection.close(); }
}
async function openUsers(page) {
    const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: 'SubEnvironment SE1', exact: true }) });
    if (await sub.count()) await sub.getByTestId('organization-entity-open').click();
    await page.getByRole('button', { name: 'משתמשים', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true })).toBeVisible();
    await expect(page.getByText('טוען משתמשים ממסד הנתונים…', { exact: true })).toHaveCount(0);
}
module.exports = { test, expect, audit, runtime, login, api, shot, inspect, record, enterRoom, navigate, dbRead, openUsers };
