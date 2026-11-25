'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { chromium, expect: playwrightExpect } = require('@playwright/test');
const expect = playwrightExpect.configure({ timeout: 20000 });

const [base, output] = process.argv.slice(2);
assert.equal(process.versions.node, '20.11.1');
const origin = new URL(base);
assert.equal(origin.hostname, '127.0.0.1');
assert.equal(origin.protocol, 'http:');
assert.ok(origin.port && output && fs.existsSync(path.join(output, 'ownership.json')));
const [{ timestamp: started, targetMs }] = fs.readFileSync(path.join(output, 'local-browsers.jsonl'), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line)).filter(row => row.event === 'workload.started');
assert.equal(targetMs, 3600000);
const finishBy = Date.parse(started) + targetMs - 10000;
const log = (event, details) => {
    const row = JSON.stringify({ timestamp: new Date().toISOString(), event, ...details });
    fs.appendFileSync(path.join(output, 'room-navigation.jsonl'), row + '\n');
    console.log(row);
};

async function enterRoom(page, name) {
    const card = page.getByTestId('organization-entity-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
    await expect(card).toBeVisible();
    const roomId = await card.getAttribute('data-entity-id');
    await card.getByTestId('organization-entity-open').click();
    await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    assert.ok(page.url().includes(roomId));
    return roomId;
}

async function main() {
    const app = await fetch(origin, { signal: AbortSignal.timeout(5000) });
    assert.ok(app.ok && (await app.text()).includes('/@vite/client'));
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    const errors = [];
    try {
        const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'he-IL' });
        await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin.origin + '/', { waitUntil: 'domcontentloaded' });
        await page.locator('[name="local-development-personal-number"]').fill('87000015');
        await page.getByRole('button', { name: 'כניסה', exact: true }).click();
        const desired = ['חדר קליטה 0.0', 'חדר קליטה 0.1'];
        const tour = page.getByRole('button', { name: 'לא, תודה', exact: true });
        await tour.waitFor({ state: 'visible' });
        await tour.click();
        const historyPath = path.join(output, 'room-navigation.jsonl');
        let switched = fs.existsSync(historyPath)
            ? fs.readFileSync(historyPath, 'utf8').trim().split('\n').filter(line => line.includes('"event":"room-navigation.sample"')).length : 0;
        while (Date.now() + 20000 < finishBy) {
            const returnToRooms = page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true });
            if (await tour.isVisible()) await tour.click();
            if (await returnToRooms.isVisible()) await returnToRooms.click();
            const roomId = await enterRoom(page, desired[switched % desired.length]);
            if (await tour.isVisible()) await tour.click();
            const selected = page.url();
            await page.reload();
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            assert.equal(page.url(), selected);
            switched++;
            log('room-navigation.sample', { switched, roomId, pageErrors: errors.length });
            if (switched === 2) await page.screenshot({ path: path.join(output, 'soak-room-switch.png') });
            await sleep(Math.min(180000, Math.max(0, finishBy - Date.now() - 1000)));
        }
        log('room-navigation.finished', { switched, errors });
        assert.ok(switched >= 2);
        assert.deepEqual(errors, []);
    } finally { await browser.close(); }
}

main().catch(error => { log('room-navigation.failed', { message: error.message, stack: error.stack }); process.exitCode = 1; });
