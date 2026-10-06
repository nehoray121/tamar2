const { test, expect, login, enterRoom, navigate, api, runtime, record, shot } = require('./helpers.cjs');
const h = require('./adapted-helpers.cjs');
const { openTicket } = require('./qa-fixtures.cjs');

for (const theme of ['light', 'dark']) for (const width of [420, 1280, 1600]) {
    test(`[VIS-surfaces-${width}-${theme}] approved editor, inquiry, dashboard and ticket direct screenshots`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 420 ? 740 : width === 1280 ? 800 : 900 });
        await page.emulateMedia({ colorScheme: theme }); await login(page); await h.resetFixture(page); await enterRoom(page);
        const measurements = [];
        async function capture(surface) {
            await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
            const g = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, documentWidth: document.documentElement.scrollWidth, visualScale: visualViewport.scale }));
            expect(g.documentWidth).toBeLessThanOrEqual(g.width);
            await shot(page, `VIS-${surface}-${width}-${theme}`); measurements.push({ surface, ...g });
        }
        await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0); await capture('dashboard');
        await h.openSettings(page); await h.choose(page, 'שכונה');
        await expect(h.name(page)).toBeVisible(); await expect(h.save(page)).toBeVisible();
        await h.name(page).scrollIntoViewIfNeeded(); await expect(h.name(page)).toBeInViewport({ ratio: 1 }); await capture('central-editor-name');
        const dependencies = h.section(page, 'תלות בין שדות');
        if (await dependencies.getAttribute('aria-expanded') !== 'true') await dependencies.click();
        const firstParent = h.editor(page).getByRole('tab').first();
        await firstParent.scrollIntoViewIfNeeded(); await expect(firstParent).toBeInViewport({ ratio: 1 }); await capture('central-editor-body');
        await h.save(page).scrollIntoViewIfNeeded(); await expect(h.save(page)).toBeInViewport({ ratio: 1 }); await capture('central-editor-footer');
        await navigate(page, 'פנייה חדשה'); await expect(page.getByRole('button', { name: 'פרסם פנייה', exact: true })).toBeVisible(); await capture('inquiry');
        const created = await api(page, '/api/tickets', 'POST', { roomId: runtime.roomId, subject: `VIS ${width} ${theme}`, description: 'פנייה סינתטית לבדיקת תצוגה', priority: 'LOW', fieldValues: { customerId: '001234' } });
        expect(created.ok).toBe(true); const modal = await openTicket(page, created.data);
        await expect(modal).toBeVisible(); await expect(page.getByTestId('ticket-details-close')).toBeInViewport({ ratio: 1 }); await capture('ticket');
        record(`VIS-surfaces-${width}-${theme}`, { measurements, nativeZoom: 'NOT_TESTED: these are viewport screenshots at default zoom, never native zoom evidence' });
    });
}
