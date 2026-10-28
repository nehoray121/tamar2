const fs = require('node:fs'), path = require('node:path');
const { chromium, expect, output, open, navigate, capture } = require('./browser-helpers.cjs');
(async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
        const { page, context } = await open(browser, 'user');
        const findings = {};
        findings.regularUserCanSeeEdit = await page.getByRole('button', { name: 'עריכת מדדים', exact: true }).isVisible();
        await page.locator('.tamar-claude-kpi__value').first().click();
        findings.bodyClickOpensList = await page.locator('.dashboard-modal-v4b--inquiries').count() > 0;
        findings.averageIsClickable = await page.getByRole('button', { name: 'פתח פירוט עבור זמן טיפול ממוצע' }).count() > 0;
        await capture(page, 'before-regular-dashboard'); await context.close();
        const manager = await open(browser, 'room'); await navigate(manager.page, 'settings');
        await manager.page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
        findings.detailsCards = await manager.page.locator('[data-testid="ticket-detail-card"]').count();
        await capture(manager.page, 'before-details-empty');
        await manager.page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
        findings.availableColumns = await manager.page.getByRole('combobox', { name: 'הוספת עמודה לטבלה' }).locator('option').count() - 1;
        await capture(manager.page, 'before-table-empty');
        fs.writeFileSync(path.join(output, 'baseline.json'), JSON.stringify(findings, null, 2));
        console.log(findings); await manager.context.close();
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
