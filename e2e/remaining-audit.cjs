'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { startProductionBrowser } = require('./itzi/production-browser-runtime.cjs');
const { expect, id, request, ok } = require('./itzi/acceptance-browser-runtime.cjs');
const tabs = [
    ['overview', 'סקירה כללית', p => p.getByText('מגמת פעילות לאורך זמן', { exact: true })],
    ['users', 'משתמשים והרשאות', p => p.getByPlaceholder('חיפוש משתמש...', { exact: true })],
    ['organization', 'מבנה ארגוני', p => p.getByTestId('super-admin-create-environment')],
    ['control', 'בקרת מערכת', p => p.getByText('תקלות קריטיות', { exact: true })],
    ['audit', 'יומן שינויים', p => p.getByPlaceholder('חיפוש לפי משתמש, חדר או פנייה...')],
    ['operations', 'ביצועים ותפעול', p => p.getByText(/^עומס לפי (סביבה|תת-סביבה|חדר)$/).first()]
];
async function assertTab(page, tab) {
    await expect(tab[2](page)).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name: tab[1], exact: true })).toHaveAttribute('aria-current', 'page');
}
async function main() {
    const report = { cases: [], pageErrors: [] };
    const mutation = process.argv.includes('--mutation');
    const env = await startProductionBrowser({ report, configure: false, fixtureOptions: { roomFields: 'none' },
        ...(mutation ? { transformProductionSource: async directory => {
            const file = path.join(directory, 'src/app/AppRoutes.jsx');
            const source = fs.readFileSync(file, 'utf8');
            assert.ok(source.includes('approvedRouteLocation(props.currentView, location)'));
            fs.writeFileSync(file, source.replace('approvedRouteLocation(props.currentView, location)', "{ pathname: VIEW_PATHS[props.currentView] || '/', search: '', hash: '' }"));
        } } : {}) });
    const pass = name => { report.cases.push({ name, status: 'PASS' }); console.log('PASS ' + name); };
    try {
        const f = env.fixture, room = id(f.rooms[0]);
        const created = ok(await request(env.runtime, '/api/tickets', { token: f.users.manager.token, method: 'POST', body: {
            roomId: room, subject: 'AUD remaining unique ticket', description: 'Audit detail survives reload', priority: 'LOW',
            fieldValues: { customerId: '00012345', customerName: 'Synthetic', phone: '0501234567' }
        } }));
        const { page, context } = await env.createPage({ actor: 'super', go: false });
        await page.goto(env.origin + '/tamar/?host=kept#/super-admin/overview');
        for (const tab of tabs) {
            report.currentCase = tab[0];
            await page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name: tab[1], exact: true }).click();
            await assertTab(page, tab);
            await page.reload(); await assertTab(page, tab);
            pass('AUD-002 content and active tab + F5: ' + tab[0]);
        }
        await page.goBack(); await assertTab(page, tabs[4]);
        await page.goForward(); await assertTab(page, tabs[5]);
        pass('AUD-002 Back/Forward restores actual tab content');
        await page.goto(env.origin + '/#/super-admin/users'); await assertTab(page, tabs[1]);
        const scopeResponses = [];
        page.on('response', response => { if (response.url().includes('/api/control-center') && response.url().includes('environmentId=')) scopeResponses.push(response); });
        const selector = page.getByRole('combobox', { name: 'מערכת', exact: true });
        await selector.selectOption(id(f.environment));
        await expect(selector).toHaveValue(id(f.environment));
        await expect.poll(() => scopeResponses.length).toBeGreaterThan(0);
        const firstScope = await scopeResponses.at(-1).json();
        assert.ok(JSON.stringify(firstScope).includes(f.environment.name));
        await selector.selectOption(id(f.graphs[1].environment));
        await expect.poll(() => scopeResponses.at(-1)?.url().includes(id(f.graphs[1].environment))).toBe(true);
        await expect(page.getByPlaceholder('חיפוש משתמש...', { exact: true })).toBeVisible();
        await page.reload(); await expect(selector).toHaveValue(id(f.graphs[1].environment));
        pass('AUD-002 environment changes request, response and selected scope through F5');
        const listUrl = env.origin + '/tamar/?host=kept#/open_complaints?roomId=' + room + '&listSearch=AUD&listSort=' + encodeURIComponent('מספר פנייה');
        await page.goto(listUrl);
        await expect(page.getByText(created.ticketNumber, { exact: true }).first()).toBeVisible();
        await page.getByText(created.ticketNumber, { exact: true }).first().click();
        const modal = page.getByTestId('ticket-details-modal');
        await expect(modal).toBeVisible();
        await expect(modal).toContainText(created.description);
        assert.equal(new URLSearchParams(page.url().split('#')[1].split('?')[1]).get('ticketId'), created.id);
        const direct = page.url();
        await page.goBack(); await expect(modal).toHaveCount(0);
        await page.goForward(); await expect(modal).toContainText(created.description);
        await page.reload(); await expect(modal).toContainText(created.description);
        await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        const description = modal.locator('textarea').filter({ visible: true }).first();
        await description.fill('Unsaved edit draft survives F5');
        await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith('tamar:ticket-edit:') && sessionStorage.getItem(key).includes('Unsaved edit draft survives F5')))).toBe(true);
        await page.reload();
        await expect(modal.locator('textarea').filter({ visible: true }).first()).toHaveValue('Unsaved edit draft survives F5');
        await modal.getByRole('button', { name: 'ביטול', exact: true }).click();
        await expect(modal).toContainText(created.description);
        pass('AUD-008 unsaved edit draft survives F5 without writing the ticket');
        const other = await context.newPage(); await other.goto(direct);
        await expect(other.getByTestId('ticket-details-modal')).toContainText(created.description);
        await other.close();
        await page.getByTestId('ticket-details-close').click();
        assert.equal(new URLSearchParams(page.url().split('#')[1].split('?')[1]).get('listSearch'), 'AUD');
        assert.equal(new URL(page.url()).search, '?host=kept');
        pass('AUD-008 click/F5/new tab/Back/Forward retain same inquiry, scope and filters');
        for (let i = 0; i < 10; i++) ok(await request(env.runtime, '/api/tickets', { token: f.users.manager.token, method: 'POST', body: {
            roomId: room, subject: 'PageFixture ' + i, description: 'PageFixture exact paging context', priority: 'LOW',
            fieldValues: { customerId: '00012345', customerName: 'Synthetic', phone: '0501234567' }
        } }));
        await page.goto(env.origin + '/#/open_complaints?roomId=' + room + '&listSearch=PageFixture&listPage=2');
        const rows = page.getByTestId('board-item-row');
        await expect(rows).toHaveCount(3);
        await rows.first().getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        const pageTwo = page.url();
        await page.reload(); await expect(page.getByTestId('ticket-details-modal')).toBeVisible();
        const routeState = url => [...new URLSearchParams(url.split('?')[1]).entries()].sort();
        assert.deepEqual(routeState(page.url()), routeState(pageTwo));
        assert.equal(new URLSearchParams(page.url().split('?')[1]).get('listPage'), '2');
        await page.getByTestId('ticket-details-close').click(); await expect(rows).toHaveCount(3);
        pass('AUD-008 page two and search survive inquiry F5 and close');
        const denied = await env.createPage({ actor: 'destinationManager', go: false });
        await denied.page.goto(direct.replace('roomId=' + room, 'roomId=' + id(f.rooms[1])));
        await expect(denied.page.getByTestId('ticket-details-modal')).toBeVisible();
        await expect(denied.page.getByTestId('ticket-details-modal')).not.toContainText(created.description);
        await expect.poll(() => report.apiResponses.some(r => r.path === '/api/tickets/' + created.id && r.status === 404)).toBe(true);
        pass('AUD-008 direct link does not grant access outside room');
        const ordinary = await env.createPage({ actor: 'ordinary', go: false });
        await ordinary.page.goto(env.origin + '/#/super-admin/users');
        await expect(ordinary.page.getByText('מרכז השליטה זמין למנהלי־על בלבד.')).toBeVisible();
        pass('AUD-002 existing super-admin restriction preserved');
        assert.deepEqual(report.pageErrors, []);
        report.build = env.receipt;
        if (mutation) throw Error('MUTATION_NOT_DETECTED');
    } catch (error) {
        report.error = error.stack;
        if (mutation && report.currentCase === 'users' && report.cases.length === 1 && /toBeVisible|to.be.visible/.test(error.stack)) {
            report.mutationDetected = true; pass('AUD-010 intentionally broken tab rendering is detected');
        } else throw error;
    }
    finally { fs.writeFileSync(path.join(env.output, 'remaining-browser.json'), JSON.stringify(report, null, 2)); await env.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { assertTab, tabs };
