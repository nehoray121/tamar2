const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const output = process.env.TAMAR_LIVE_OUTPUT;
if (!output) throw Error('TAMAR_LIVE_OUTPUT required');
(async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true }), report = [];
    try {
        const page = await browser.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
        const geometry = frame => frame.evaluate(() => Object.fromEntries(['.hd', '#kpi', '#main', '#sw', '.ft'].map(s => {
            const r = document.querySelector(s).getBoundingClientRect(); return [s, { x: r.x, y: r.y, width: r.width, height: r.height }];
        })));
        for (const [width, height] of [[1920, 1080], [1366, 768]]) {
            await page.setViewportSize({ width, height });
            await page.goto('http://127.0.0.1:5198/approval-preview');
            await expect(page.frameLocator('iframe').locator('#app')).toBeVisible();
            let frame = page.frames().find(f => f.parentFrame()); await expect(frame.locator('#st .sc')).toHaveCount(2);
            const original = await geometry(frame);
            assert.equal(await frame.locator('.live-source-card,.live-source-tag').count(), 0);
            for (const source of ['TRANSFER', 'ITZI']) {
                await page.goto(`http://127.0.0.1:5199/approval-preview?source=${source}&longRoom=1`);
                await expect(page.frameLocator('iframe').locator('#app')).toBeVisible();
                frame = page.frames().find(f => f.parentFrame());
                await expect(frame.locator('.live-source-card')).toHaveAttribute('data-approval-source', source);
                await frame.getByRole('button', { name: 'השהיית סבב', exact: true }).click();
                await expect(frame.getByRole('button', { name: 'המשך סבב', exact: true })).toBeVisible();
                assert.deepEqual(await geometry(frame), original, 'Source card must not resize any board section');
                const measures = await frame.evaluate(() => {
                    const box = e => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
                    const card = document.querySelector('.live-source-card');
                    return { overflow: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
                        card: box(card), info: [...document.querySelector('.ib').children].map(box), text: [...card.querySelectorAll('.live-source-stack>*')].map(box),
                        tags: [...document.querySelectorAll('#st .sc')].map(e => ({ card: box(e), tag: box(e.querySelector('.live-source-tag')), subject: box(e.querySelector('.s')), meta: box(e.querySelector('.m')) })),
                        attention: [...document.querySelectorAll('#ad .ar')].map(e => ({ row: box(e), id: box(e.querySelector('.id')), source: box(e.querySelector('.live-source-tag')) })) };
                });
                assert.deepEqual(measures.overflow, [0, 0]);
                assert.ok(measures.info.every(r => r.height === measures.card.height));
                assert.ok(measures.text.every(r => r.left >= measures.card.left && r.right <= measures.card.right && r.bottom <= measures.card.bottom));
                assert.ok(measures.tags.every(r => r.tag.bottom <= r.subject.top + 1 && r.subject.bottom <= r.meta.top + 1 && r.meta.bottom <= r.card.bottom));
                assert.ok(measures.attention.every(r => r.source.right <= r.id.left + 1 && r.source.left >= r.row.left));
                await expect(frame.locator('.live-source-card')).toContainText(source === 'TRANSFER' ? 'מחדר אחר' : 'מטאב קבלת בקשות');
                report.push({ width, height, source, passed: true, measures });
                console.log(`PASS source card/tag containment, original section geometry and long room name: ${source} ${width}x${height}`);
            }
        }
        assert.deepEqual(errors, []);
    } finally { fs.writeFileSync(path.join(output, 'pending-visual-results.json'), JSON.stringify(report, null, 2)); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
