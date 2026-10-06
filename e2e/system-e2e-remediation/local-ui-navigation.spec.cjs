const { test, expect, runtime, login, shot, record, enterRoom, navigate } = require('./helpers.cjs');

const resetName = 'איפוס התחברות מקומית';
const variants = [
    { name: 'desktop-light', viewport: { width: 1600, height: 900 }, theme: 'light' },
    { name: 'desktop-dark', viewport: { width: 1600, height: 900 }, theme: 'dark' },
    { name: 'narrow-light', viewport: { width: 420, height: 740 }, theme: 'light' },
    { name: 'narrow-dark', viewport: { width: 420, height: 740 }, theme: 'dark' }
];

function waitForBoard(page, boardType) {
    return page.waitForResponse(response => (
        new URL(response.url()).pathname === `/api/rooms/${runtime.ids.roomB}/boards/${boardType}/items`
        && response.request().method() === 'GET'
    ));
}

async function assertBoard(responsePromise) {
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const payload = await response.json();
    expect(Array.isArray(payload.data.items)).toBe(true);
    return { path: new URL(response.url()).pathname, status: response.status(), itemCount: payload.data.items.length };
}

async function geometry(page) {
    return page.evaluate(() => {
        const rect = node => {
            const box = node.getBoundingClientRect();
            return { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.bottom, right: box.right };
        };
        const toolbar = document.querySelector('[data-testid="local-development-toolbar"]');
        const main = document.querySelector('.tamar-v22-app-main');
        const route = toolbar.nextElementSibling;
        return {
            toolbar: rect(toolbar), reset: rect(toolbar.querySelector('button')), main: rect(main), route: rect(route),
            position: getComputedStyle(toolbar).position,
            resetPosition: getComputedStyle(toolbar.querySelector('button')).position,
            documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth, viewportHeight: innerHeight
        };
    });
}

function assertContained(layout) {
    expect(layout.position).toBe('static');
    expect(layout.resetPosition).toBe('static');
    expect(layout.toolbar.bottom).toBeLessThanOrEqual(layout.route.y + 1);
    expect(layout.route.bottom).toBeLessThanOrEqual(layout.main.bottom + 1);
    expect(layout.main.bottom).toBeLessThanOrEqual(layout.viewportHeight + 1);
    expect(layout.reset.x).toBeGreaterThanOrEqual(0);
    expect(layout.reset.right).toBeLessThanOrEqual(layout.viewportWidth);
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
}

async function resetSession(page, activation) {
    const logout = page.waitForResponse(response => new URL(response.url()).pathname === '/session/logout');
    if (activation === 'keyboard') await page.keyboard.press('Enter');
    else await page.getByRole('button', { name: resetName, exact: true }).click();
    const response = await logout;
    expect(response.ok()).toBe(true);
    await expect(page.getByRole('heading', { name: 'כניסה מקומית לתמר', exact: true })).toBeVisible();
    await expect(page.getByTestId('local-development-toolbar')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('input[name="local-development-personal-number"]')).toBeVisible();
    return { activation, status: response.status(), loginAfterReload: true };
}

for (const variant of variants) {
    test(`[F06-${variant.name}] local reset stays in flow while mouse and keyboard operate external tabs and dialogs`, async ({ page }) => {
        await page.setViewportSize(variant.viewport);
        await page.emulateMedia({ colorScheme: variant.theme });
        await login(page, '990000004');
        await expect(page.locator('html')).toHaveAttribute('data-theme', variant.theme);
        await enterRoom(page, 'Room B');
        const firstReceived = waitForBoard(page, 'EXTERNAL_RECEIVED');
        await navigate(page, 'פניות חיצוניות');
        const requests = [await assertBoard(firstReceived)];
        const sent = page.getByTestId('external-board-sent');
        const received = page.getByTestId('external-board-received');
        const reset = page.getByRole('button', { name: resetName, exact: true });
        await expect(received).toHaveAttribute('aria-pressed', 'true');
        const boardLayout = await geometry(page);
        assertContained(boardLayout);
        await shot(page, `F06-${variant.name}-before-mouse`);

        // This ordinary pointer click is the original failure; no force or focus fallback.
        const mouseSent = waitForBoard(page, 'EXTERNAL_SENT');
        await sent.click();
        requests.push(await assertBoard(mouseSent));
        await expect(sent).toHaveAttribute('aria-pressed', 'true');
        await expect(received).toHaveAttribute('aria-pressed', 'false');
        await shot(page, `F06-${variant.name}-mouse-sent`);

        // Opening and dismissing a real dialog exercises its layer without changing data.
        await page.getByTestId('board-category-menu').click();
        await page.getByTestId('board-category-create').click();
        const dialog = page.getByRole('dialog', { name: 'יצירת קטגוריה', exact: true });
        await expect(dialog).toBeVisible();
        await expect(page.getByTestId('board-category-create')).toHaveCount(0);
        await expect(page.getByTestId('board-category-option')).toHaveCount(0);
        await dialog.getByTestId('board-category-name').click();
        await expect(dialog.getByTestId('board-category-name')).toBeFocused();
        await shot(page, `F06-${variant.name}-dialog`);
        await dialog.getByRole('button', { name: 'ביטול', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId('board-category-menu')).toBeFocused();

        const mouseReceived = waitForBoard(page, 'EXTERNAL_RECEIVED');
        await received.click();
        requests.push(await assertBoard(mouseReceived));
        await expect(received).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.tamar-v22-app-main [aria-busy]')).toHaveAttribute('aria-busy', 'false');
        await expect(received).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(sent).toBeFocused();
        const keyboardSent = waitForBoard(page, 'EXTERNAL_SENT');
        await page.keyboard.press('Space');
        requests.push(await assertBoard(keyboardSent));
        await expect(sent).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('Shift+Tab');
        await expect(received).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(reset).toBeFocused();
        await shot(page, `F06-${variant.name}-keyboard-reset`);
        const keyboardReset = await resetSession(page, 'keyboard');

        await login(page, '990000004');
        await enterRoom(page, 'Room B');
        await navigate(page, 'פנייה חדשה');
        await expect(page.getByRole('heading', { name: 'פנייה חדשה - Room B', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'פרסם פנייה', exact: true })).toBeVisible();
        const inquiryLayout = await geometry(page);
        assertContained(inquiryLayout);
        await page.getByRole('button', { name: 'הוספת תבנית', exact: true }).click();
        await expect(page.getByRole('dialog', { name: 'בחירת תבנית', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'סגור בחירת תבנית', exact: true }).click();
        await expect(page.getByRole('dialog', { name: 'בחירת תבנית', exact: true })).toHaveCount(0);
        await shot(page, `F06-${variant.name}-new-inquiry`);
        const mouseReset = await resetSession(page, 'mouse');
        record(`F06-${variant.name}`, {
            viewport: variant.viewport, theme: variant.theme, roomId: runtime.ids.roomB,
            setup: 'Read-only navigation using freshly authenticated seeded system administrator; no old IDs or assertions files.',
            requests, boardLayout, inquiryLayout, keyboardReset, mouseReset,
            ordinaryMouseSent: true, keyboardTabAndSpace: true, categoryDialogCancelledWithoutWrite: true
        });
    });
}
