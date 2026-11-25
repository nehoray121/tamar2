const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
process.env.TAMAR_RESPONSIVE_OUTPUT = process.env.TAMAR_LIVE_OUTPUT;
process.env.TAMAR_FIXTURE_ORIGIN = 'http://127.0.0.1:5197';
const { H, configure } = require('../responsive-viewport/fixtures.cjs');
const { dashboardData } = require('../responsive-viewport/mock-fixtures/analytics.cjs');
const { expect } = require('@playwright/test');
const output = process.env.TAMAR_LIVE_OUTPUT, report = [];
const rect = r => ({ x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom, right: r.right });
(async () => {
    const browser = await H.chromium.launch({ channel: 'chrome', headless: true });
    try {
        const fixture = await H.setup(browser, { view: 'dashboard', configure(state) {
            configure(state, true);
            state.options.rooms[0].name = 'חדר טכנאים א׳';
            state.overrides.unshift(async ({ url, reply }) => {
                if (url.pathname.endsWith('/availability')) { await reply({ enabled: false, pendingCount: 0 }); return true; }
                if (url.pathname.startsWith('/api/itzi/rooms/') && url.pathname.endsWith('/items')) { await reply({ items: [], pagination: { totalPages: 0, totalItems: 0 } }); return true; }
                if (url.pathname === '/api/dashboard') {
                    const data = dashboardData({ tickets: state.qaTickets, roomId: H.ids.room });
                    await reply({ ...data, access: { isActive: true, managedRoomIds: [H.ids.room] } }); return true;
                }
                return false;
            });
        } });
        const { page } = fixture;
        await page.clock.setFixedTime(new Date('2026-10-30T12:00:00Z'));
        await page.reload();
        for (const [width, height] of [[1440, 731], [1920, 1080], [1366, 768], [1208, 500], [768, 1024], [390, 844]]) {
            await page.setViewportSize({ width, height });
            await expect(page.getByRole('button', { name: 'עריכת מדדים', exact: true })).toBeVisible();
            await expect(page.locator('.tamar-data-mode-placement')).toBeVisible();
            const data = await page.evaluate(() => {
                const rect = e => { const r = e.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right }; };
                const header = document.querySelector('.tamar-claude-page-header'), control = document.querySelector('.tamar-data-mode-placement .tamar-dashboard-mode-switch'), edit = [...header.querySelectorAll('button')].find(b => b.textContent.includes('עריכת מדדים'));
                const content = document.querySelector('.dashboard-main-v4b');
                const visible = { header: rect(header), control: rect(control), edit: rect(edit), title: rect(header.querySelector('h1')), content: rect(content) };
                control.style.display = 'none'; header.classList.remove('tamar-dashboard-header-with-mode');
                const absent = { header: rect(header), content: rect(content) };
                control.style.removeProperty('display'); header.classList.add('tamar-dashboard-header-with-mode');
                return { visible, absent, reference: [...document.querySelector('.tamar-mode-layout-reference').shadowRoot.querySelectorAll('.lg,.cl,.pill,#ck')].map(e=>({ text:e.textContent,rect:rect(e),font:getComputedStyle(e).font })), shellControl: !!document.querySelector('.tamar-v22-app-main > .tamar-dashboard-mode-switch') };
            });
            report.push({ width, height, mode: 'data', ...data });
            assert.equal(data.shellControl, false);
            assert.ok(data.visible.control.height <= 32);
            assert.equal(data.visible.header.height, data.absent.header.height, 'Toggle increased data header height');
            assert.equal(data.visible.content.y, data.absent.content.y, 'Toggle pushed data content down');
            if (width >= 1200) assert.ok(data.visible.edit.right <= data.visible.control.x && data.visible.control.right <= data.visible.title.x + data.visible.title.width, 'Header controls overlap');
            if (width === 1440) await page.screenshot({ path: path.join(output, 'data-mode.png') });
            await page.getByRole('button', { name: 'תצוגה רצה', exact: true }).click();
            const frame = page.frames().find(f => f.parentFrame());
            await expect(frame.locator('#cn')).toHaveText('● מחובר');
            const live = await frame.evaluate(() => {
                const rect = e => { const r = e.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right}; };
                const control = document.querySelector('.tamar-dashboard-mode-switch'), slot = control.parentElement;
                const read = () => Object.fromEntries(['.hd', '.lg', '.cl', '#kpi', '#main', '#sw', '.ft'].map(s => [s, rect(document.querySelector(s))]));
                const visible = read(), toggle = rect(control);
                const anchored = control.dataset.anchored; control.dataset.anchored = 'false';
                const originalToggle = rect(control); control.dataset.anchored = anchored;
                slot.style.display = 'none'; const absent = read(); slot.style.removeProperty('display');
                return { visible, absent, toggle, originalToggle, reference: [...document.querySelectorAll('.lg,.cl,.pill,#ck')].map(e=>({text:e.textContent,rect:rect(e),font:getComputedStyle(e).font})), viewport: [innerWidth,innerHeight], scroll: [document.documentElement.scrollWidth,document.documentElement.scrollHeight], font: getComputedStyle(document.documentElement).fontSize };
            });
            report.push({ width, height, mode: 'live', ...live });
            for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(data.visible.control[key] - live.toggle[key]) < .25, `Mode switch ${key} jumped: ${data.visible.control[key]} -> ${live.toggle[key]}`);
            assert.deepEqual(live.visible, live.absent, 'Toggle altered approved board geometry');
            for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(live.toggle[key] - live.originalToggle[key]) < .25, `Changed original live switch ${key}`);
            assert.ok(live.toggle.x >= live.visible['.cl'].right && live.toggle.right <= live.visible['.lg'].x, 'Toggle overlaps clock or room');
            assert.ok(live.toggle.y >= live.visible['.hd'].y && live.toggle.bottom <= live.visible['.hd'].bottom, 'Toggle exceeds original header');
            assert.deepEqual(live.viewport, live.scroll);
            const outer = await page.locator('iframe').boundingBox();
            assert.equal(outer.y, 0, 'An extra row remains above the board');
            assert.equal(outer.height, height);
            assert.equal(await page.locator('.tamar-v22-sidebar').count(), 0);
            if (width === 1440) { await page.waitForTimeout(450); await page.screenshot({ path: path.join(output, 'live-mode.png') }); }
            await frame.getByRole('button', { name: 'תצוגת נתונים', exact: true }).click();
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            console.log(`PASS no added height, unchanged board geometry and no overlap: ${width}x${height}`);
        }
        assert.deepEqual(fixture.state.errors, []);
    } finally { fs.writeFileSync(path.join(output, 'placement-results.json'), JSON.stringify(report, null, 2)); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

