const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const H = require('../responsive-viewport/mock-harness.cjs');
const phase = process.env.TAMAR_TOOLBAR_PHASE || 'after';
const output = process.env.TAMAR_EXCEL_OUTPUT;
const sizes = [[1805, 829], [1713, 896], [1208, 588]];

async function measure(page) {
    return page.locator('.tamar-claude-urgency-header-actions').evaluate(toolbar => {
        const rect = node => { const r = node.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom }; };
        const header = toolbar.closest('.tamar-claude-card-header');
        const title = header.querySelector('.tamar-claude-card-header__main');
        const controls = [...toolbar.children].filter(node => !node.classList.contains('tamar-claude-expand-btn')).map(node => {
            const input = node.querySelector('select,input') || node;
            const style = getComputedStyle(input);
            const text = input.tagName === 'SELECT' ? input.selectedOptions[0].textContent : input.value || input.textContent;
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d'); context.font = style.font;
            return { name:input.getAttribute('aria-label') || input.labels?.[0]?.textContent || text,
                rect:rect(node), inputRect:rect(input), text, fontSize:style.fontSize,
                textWidth:context.measureText(text).width,
                textSpace:input.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),
                scrollWidth:node.scrollWidth, clientWidth:node.clientWidth };
        });
        return { header:rect(header), title:rect(title), toolbar:rect(toolbar), controls,
            expand:rect(toolbar.querySelector('.tamar-claude-expand-btn')),
            direction:getComputedStyle(toolbar).direction,
            gap:getComputedStyle(toolbar).gap,
            documentOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
            toolbarOverflow:toolbar.scrollWidth-toolbar.clientWidth };
    });
}

for (const [width, height] of sizes) for (const theme of ['light', 'dark']) {
    test(`distribution toolbar ${width}x${height} ${theme}`, async ({ browser, page }) => {
        await page.setViewportSize({ width, height });
        const { makeExportFixture } = await import(pathToFileURL(path.resolve('tamar-front/tests/fixtures/dashboardExportFixture.mjs')));
        const source = makeExportFixture();
        const f = await H.setup(browser, { existingPage:page, view:'dashboard', localMode:true, theme, configure(state) {
            state.settings.fields.push({ id:'tags', name:'תחום שירות', type:'multiselect', visible:true, active:true, options:source.labels });
            state.overrides.unshift(async ({ url, method, reply }) => {
                if (url.pathname !== '/api/dashboard' || method !== 'GET') return false;
                const filters = Object.fromEntries(url.searchParams);
                const selected = source.rows.filter(row => (!filters.dateFrom || row.date >= filters.dateFrom)
                    && (!filters.dateTo || row.date <= filters.dateTo) && (!filters.slaStatus || ['all','none'].includes(filters.slaStatus)));
                await reply(source.aggregate(selected, filters)); return true;
            });
        } });
        await page.waitForFunction(() => window.__TAMAR_RESPONSIVE_TRANSITIONS__?.some(entry => entry.reason === 'fixture-selection-end'));
        await expect(page.locator('.tamar-period-trend-v2')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name:'הרחב', exact:true }).click();
        const toolbar = page.locator('.tamar-claude-urgency-header-actions');
        const exportButton = toolbar.getByRole('button', { name:'ייצוא התפלגות ל־Excel', exact:true });
        await toolbar.getByRole('combobox', { name:'סוג תרשים', exact:true }).selectOption('pie');
        await toolbar.getByRole('combobox', { name:'קטגוריה', exact:true }).selectOption('tags');
        await toolbar.getByLabel('מתאריך', { exact:true }).fill('2025-01-01');
        await toolbar.getByLabel('עד', { exact:true }).fill('2026-10-14');
        await expect(exportButton).toBeEnabled();
        await page.locator('.tamar-claude-card-title').getByText('התפלגות פניות', { exact:true }).click();
        const id = `${width}x${height}-${theme}`;
        await fs.mkdir(output, { recursive:true });
        await page.screenshot({ path:path.join(output, `${id}.png`) });
        const geometry = await measure(page);
        await fs.writeFile(path.join(output, `${id}.json`), JSON.stringify({ phase, synthetic:true, geometry }, null, 2));
        if (phase === 'before') return;
        expect(geometry.controls).toHaveLength(6);
        expect(geometry.direction).toBe('rtl');
        expect(geometry.documentOverflow).toBeLessThanOrEqual(1);
        expect(geometry.toolbarOverflow).toBeLessThanOrEqual(1);
        for (const control of geometry.controls) {
            expect(control.rect.height).toBeGreaterThanOrEqual(38);
            expect(control.rect.height).toBeLessThanOrEqual(40);
            expect(control.scrollWidth-control.clientWidth).toBeLessThanOrEqual(1);
            const isDate = ['מתאריך','עד'].includes(control.name);
            if (!control.name.includes('Excel')) {
                expect(control.rect.width).toBeGreaterThanOrEqual(isDate ? 155 : 150);
                expect(control.rect.width).toBeLessThanOrEqual(isDate ? 185 : 190);
            } else expect(control.rect.width).toBeLessThanOrEqual(70);
            expect(control.rect.x).toBeGreaterThanOrEqual(geometry.header.x);
            expect(control.rect.right).toBeLessThanOrEqual(geometry.title.x-7);
            if (!isDate) expect(control.textWidth).toBeLessThanOrEqual(control.textSpace+1);
        }
        const rows = new Set(geometry.controls.map(control => Math.round(control.rect.y)));
        expect(rows.size).toBe(width >= 1713 ? 1 : 2);
        for (let i=0; i<geometry.controls.length; i++) for (let j=i+1; j<geometry.controls.length; j++) {
            const a=geometry.controls[i].rect,b=geometry.controls[j].rect;
            expect(Math.min(a.right,b.right)-Math.max(a.x,b.x)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1).toBe(false);
        }
        // Exercise the existing controls and assert their unchanged request contract.
        await toolbar.getByRole('combobox', { name:'קטגוריה', exact:true }).selectOption('period');
        await expect(exportButton).toBeEnabled();
        await toolbar.getByRole('combobox', { name:'סינון SLA', exact:true }).selectOption('breached');
        await expect(exportButton).toBeEnabled();
        await toolbar.getByLabel('מתאריך', { exact:true }).fill('2026-01-01');
        await expect(exportButton).toBeEnabled();
        await toolbar.getByLabel('עד', { exact:true }).fill('2026-06-30');
        await expect(exportButton).toBeEnabled();
        const last = f.state.requests.filter(request => request.path === '/api/dashboard').at(-1);
        const query = new URLSearchParams(last.query);
        expect(query.get('dateFrom')).toBe('2026-01-01');
        expect(query.get('dateTo')).toBe('2026-06-30');
        expect(query.get('slaStatus')).toBe('breached');
        expect(query.has('groupField')).toBe(false);
        await toolbar.getByRole('combobox', { name:'סוג תרשים', exact:true }).selectOption('doughnut');
        await expect(page.locator('.tamar-claude-donut')).toHaveAttribute('data-chart-type','doughnut');
        await toolbar.getByRole('combobox', { name:'קטגוריה', exact:true }).focus();
        await expect(toolbar.getByRole('combobox', { name:'קטגוריה', exact:true })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(toolbar.getByRole('button', { name:'מזער', exact:true })).toBeFocused();
        expect(f.state.writes).toEqual([]);
        expect(f.state.errors).toEqual([]);
        expect(f.state.unknown).toEqual([]);
        await fs.writeFile(path.join(output, `${id}.json`), JSON.stringify({ phase, synthetic:true, geometry,
            filterRequests:f.state.requests.filter(request => request.path === '/api/dashboard'),
            keyboardNavigation:'PASS', writes:f.state.writes, errors:f.state.errors, unknown:f.state.unknown }, null, 2));
    });
}
