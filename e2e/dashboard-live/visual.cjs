const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const output = process.env.TAMAR_LIVE_OUTPUT;
if (!output) throw Error('TAMAR_LIVE_OUTPUT required');
const origin = 'http://127.0.0.1:5197';
const stamp = new Date('2026-10-29T09:00:00Z');
const selectors = ['#app', '#ttl', '#path', '#kpi', '.k', '#main', '#fc', '#fb', '.num', '.sub', '.ds', '.ib', '.tgs', '#ad', '.ar', '#sw', '#st', '.sc', '.ft', '#toast', '.th', '.th b', '.ti', '.tx', '.tn', '.ts', '.tm', '.tm span', '.tm b', '.tm .tg'];
async function geometry(page) {
    return page.evaluate(selectors => Object.fromEntries(selectors.map(selector => {
        const el = document.querySelector(selector); if (!el) return [selector, null];
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return [selector, { x: r.x, y: r.y, w: r.width, h: r.height, font: s.font, color: s.color, background: s.background, border: s.border, padding: s.padding, gap: s.gap }];
    })), selectors);
}
(async () => {
    fs.mkdirSync(output, { recursive: true });
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    const report = [];
    try {
        for (const [width, height] of [[1200, 675], [1920, 1042], [1366, 730]]) {
            const context = await browser.newContext({ viewport: { width, height }, locale: 'he-IL', deviceScaleFactor: 1 });
            const source = await context.newPage(), target = await context.newPage();
            const errors = []; source.on('pageerror', e => errors.push(e.message)); target.on('pageerror', e => errors.push(e.message));
            await source.clock.install({ time: stamp }); await target.clock.install({ time: stamp });
            await source.clock.pauseAt(stamp); await target.clock.pauseAt(stamp);
            await source.goto(origin + '/approved.html'); await source.clock.runFor(1000);
            await source.waitForFunction(() => !!document.querySelector('#fb .sub'));
            const extract = () => {
                const R = ROOMS.find(r => r.id === sel);
                return { snapshot: { room: R, tickets: D.tickets.filter(t => t.room === sel).map(t => ({ ...t, key: t.id, isOpen: !t.closed, breached: brch(t), breachMinutes: age(t) - LIM[t.urgency] })), pending: D.pending.filter(t => t.room === sel).map(t => ({ ...t, key: t.id, reasons: (now() - t.since) / M > 60 ? [['ממתינה לאישור', 'var(--warn)'], ['המתנה ' + fm((now() - t.since) / M), 'var(--warn)']] : [['ממתינה לאישור', 'var(--warn)']], rank: (now() - t.since) / M > 60 ? 3 : 1 })) }, lastOk, connected: true, connectionOverride: ['ok', 'מחובר · נתוני הדגמה'], footerNote: 'כל הפניות והטיפולים בהדמיה הם נתוני הדגמה בלבד' };
            };
            await target.goto(origin + '/comparison'); await target.waitForFunction(() => !!window.setBoardProps);
            const props = await source.evaluate(extract);
            if (width === 1200) fs.writeFileSync(path.join(output, 'approved-demo-snapshot.json'), JSON.stringify(props, null, 2));
            await target.evaluate(props => window.setBoardProps(props), props); await target.clock.runFor(1000);
            const frame = target.frames().find(f => f.parentFrame()); await frame.waitForSelector('#fb .sub');
            const label = `${width}x${height}`;
            // Normalize only the running progress bar to the same elapsed time.
            await source.evaluate(() => { el = 1; document.querySelector('#pg i').style.width = (100 / 14) + '%'; });
            await source.screenshot({ path: path.join(output, `source-${label}.png`), animations: 'disabled' });
            await target.screenshot({ path: path.join(output, `embedded-${label}.png`), animations: 'disabled' });
            const before = await geometry(source), after = await geometry(frame);
            const differences = selectors.filter(s => JSON.stringify(before[s]) !== JSON.stringify(after[s]));
            report.push({ label, state: 'normal', differences, source: before, embedded: after, errors });
            // Trigger the source's approved new-ticket path, then feed that same snapshot.
            await source.evaluate(() => demoNew()); await source.clock.runFor(600);
            await target.evaluate(props => window.setBoardProps(props), await source.evaluate(extract)); await target.clock.runFor(600);
            await source.screenshot({ path: path.join(output, `source-alert-${label}.png`), animations: 'disabled' });
            await target.screenshot({ path: path.join(output, `embedded-alert-${label}.png`), animations: 'disabled' });
            const toastBefore = await geometry(source), toastAfter = await geometry(frame);
            const alertDifferences = selectors.filter(s => JSON.stringify(toastBefore[s]) !== JSON.stringify(toastAfter[s]));
            report.push({ label, state: 'alert', differences: alertDifferences, source: toastBefore, embedded: toastAfter, errors });
            assert.deepEqual(errors, []);
            await context.close();
        }
    } finally { fs.writeFileSync(path.join(output, 'visual-comparison.json'), JSON.stringify(report, null, 2)); await browser.close(); }
    console.log(JSON.stringify(report.map(({ label, state, differences }) => ({ label, state, differences })), null, 2));
    assert.ok(report.every(item => !item.differences.length), 'Approved geometry/style comparison failed; inspect evidence');
})().catch(error => { console.error(error); process.exitCode = 1; });
