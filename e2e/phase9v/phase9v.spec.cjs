const { test, expect } = require('@playwright/test');
const { Phase9VHarness, sleep } = require('./support/harness.cjs');

let harness;

const row = (page, itemId) => page.locator('[data-testid="board-item-row"][data-board-item-id="' + itemId + '"]');
const categoryOption = (page, categoryId) => page.locator('[data-testid="board-category-option"][data-category-id="' + categoryId + '"]');
const categoryEdit = (page, categoryId) => page.locator('[data-testid="board-category-edit"][data-category-id="' + categoryId + '"]');
const openCategoryMenu = async page => {
    const menu = page.getByTestId('board-category-list');
    if (!await menu.isVisible()) await page.getByTestId('board-category-menu').click();
    await expect(menu).toBeVisible();
};
const openBarePage = options => harness.openBarePage(options);
const waitForSessionStatus = async (page, expected) => {
    await expect.poll(() => page.evaluate(async () => {
        const module = await import('/src/store/session.store.js');
        return module.useSessionStore.getState().authStatus;
    }), { timeout: 15000 }).toBe(expected);
    if (expected === 'authenticated') {
        await expect.poll(() => page.evaluate(async () => {
            const module = await import('/src/store/session.store.js');
            const state = module.useSessionStore.getState();
            return `${state.authStatus}:${state.hierarchyStatus}`;
        }), { timeout: 15000 }).toBe('authenticated:ready');
        await page.waitForTimeout(150);
    }
};
const setRuntimeView = (page, { room = 'a', view = 'open_complaints' } = {}) =>
    harness.setBoardContext(page, { room, view, waitForBoard: false });

test.beforeAll(async () => {
    harness = new Phase9VHarness();
    await harness.start();
});

test.afterAll(async () => {
    if (harness) await harness.close();
});
test.afterEach(async () => { if (harness) await harness.closePages(); });

test('P9V-E2E-001 real React OPEN Board uses signed Bearer token, remote JWKS and canonical Room ObjectId', async () => {
    const opened = await harness.newPage({ actor: 'A1', room: 'a', view: 'open_complaints' });
    const page = opened.page;
    const boardResponse = opened.boardResponse;
    expect(boardResponse.status()).toBe(200);
    expect(boardResponse.url()).toContain('/rooms/' + harness.fixture.rooms.a.id + '/boards/OPEN/items');
    expect(boardResponse.request().headers().authorization).toMatch(/^Bearer [^.]+\.[^.]+\.[^.]+$/);
    await expect(row(page, harness.fixture.tickets.openA)).toBeVisible();
    expect(harness.jwksRequests).toBeGreaterThan(0);

    const statePath = harness.boardPath('a', 'OPEN') + '/items/' + harness.fixture.tickets.openA + '/state';
    const virtual = await harness.api('A1', statePath);
    expect(virtual.response.status).toBe(200);
    expect(virtual.response.headers.get('etag')).toBe('"0"');
    expect(virtual.body.data.version).toBe(0);

    const pin = row(page, harness.fixture.tickets.openA).getByTestId('board-item-pin');
    const pinnedResponse = page.waitForResponse((response) => (
        response.request().method() === 'PATCH'
        && response.url().includes('/items/' + harness.fixture.tickets.openA + '/state')
    ));
    await pin.click();
    expect((await pinnedResponse).status()).toBe(200);
    await expect(pin).toHaveAttribute('aria-pressed', 'true');

    const unpinnedResponse = page.waitForResponse((response) => (
        response.request().method() === 'PATCH'
        && response.url().includes('/items/' + harness.fixture.tickets.openA + '/state')
    ));
    await pin.click();
    expect((await unpinnedResponse).status()).toBe(200);
    await expect(pin).toHaveAttribute('aria-pressed', 'false');
});

test('P9V-E2E-002 category create, update, assignment, archive and archived-reference removal use real UI and REST', async () => {
    const { page } = await harness.newPage({ actor: 'A_MANAGER', room: 'a', view: 'open_complaints' });
    await openCategoryMenu(page);
    await page.getByTestId('board-category-create').click();
    await page.getByTestId('board-category-name').fill('P9V Shared UI');
    const createResponsePromise = page.waitForResponse((response) => (
        response.request().method() === 'POST'
        && response.url().endsWith('/boards/OPEN/categories')
    ));
    await page.getByTestId('board-category-submit').click();
    const createResponse = await createResponsePromise;
    expect(createResponse.status()).toBe(201);
    const sharedCategoryId = (await createResponse.json()).data.id;

    await expect(page.getByRole('dialog', { name: 'יצירת קטגוריה' })).toHaveCount(0);
    await openCategoryMenu(page);
    await page.getByTestId('board-category-create').click();
    await page.getByTestId('board-category-name').fill('P9V Shared UI');
    const duplicateResponsePromise = page.waitForResponse((response) => (
        response.request().method() === 'POST'
        && response.url().endsWith('/boards/OPEN/categories')
    ));
    await page.getByTestId('board-category-submit').click();
    expect((await duplicateResponsePromise).status()).toBe(409);
    const createDialog = page.getByRole('dialog', { name: 'יצירת קטגוריה' });
    await expect(createDialog.getByRole('alert')).toBeVisible();
    await createDialog.locator('button').first().click();

    await openCategoryMenu(page);
    await categoryOption(page, sharedCategoryId).hover();
    await categoryEdit(page, sharedCategoryId).click();
    await page.getByTestId('board-category-name').fill('P9V Shared UI Updated');
    const updateResponsePromise = page.waitForResponse((response) => (
        response.request().method() === 'PATCH'
        && response.url().includes('/categories/' + sharedCategoryId)
    ));
    await page.getByTestId('board-category-submit').click();
    const updateResponse = await updateResponsePromise;
    expect(updateResponse.status()).toBe(200);
    expect(updateResponse.headers().etag).toBe('"2"');

    const openRow = row(page, harness.fixture.tickets.openA);
    await openRow.getByTestId('board-item-category').click();
    const assignResponsePromise = page.waitForResponse((response) => (
        response.request().method() === 'PATCH'
        && response.url().includes('/items/' + harness.fixture.tickets.openA + '/state')
    ));
    await page.locator('[data-testid="board-item-category-option"][data-category-id="' + sharedCategoryId + '"]').click();
    expect((await assignResponsePromise).status()).toBe(200);
    await expect(openRow).toContainText('P9V Shared UI Updated');

    await openCategoryMenu(page);
    await categoryOption(page, sharedCategoryId).hover();
    await categoryEdit(page, sharedCategoryId).click();
    const archiveResponsePromise = page.waitForResponse((response) => (
        response.request().method() === 'POST'
        && response.url().includes('/categories/' + sharedCategoryId + '/archive')
    ));
    await page.getByTestId('board-category-archive').click();
    await page.getByRole('dialog', { name: 'העברת קטגוריה לארכיון' })
        .getByRole('button', { name: 'העברה לארכיון', exact: true }).click();
    expect((await archiveResponsePromise).status()).toBe(200);
    await expect(openRow).toContainText('P9V Shared UI Updated');

    const unassignedRow = row(page, harness.fixture.tickets.bulkA1);
    await unassignedRow.getByTestId('board-item-category').click();
    await expect(page.locator('[data-testid="board-item-category-option"][data-category-id="' + sharedCategoryId + '"]')).toHaveCount(0);
    await unassignedRow.getByTestId('board-item-category').click();

    await openRow.getByTestId('board-item-category').click();
    const removeResponsePromise = page.waitForResponse((response) => (
        response.request().method() === 'PATCH'
        && response.url().includes('/items/' + harness.fixture.tickets.openA + '/state')
    ));
    await page.getByTestId('board-item-category-remove').click();
    expect((await removeResponsePromise).status()).toBe(200);
    const state = await harness.api('A1', harness.boardPath('a', 'OPEN') + '/items/' + harness.fixture.tickets.openA + '/state');
    expect(state.body.data.category).toBeNull();
});

test('P9V-E2E-003 real Board-state and category version conflicts recover without overwriting current server state', async () => {
    const categoryCreated = await harness.api('A_MANAGER', harness.boardPath('a', 'OPEN') + '/categories', {
        method: 'POST',
        body: { name: 'P9V Conflict Category', description: null, color: '#2563EB' }
    });
    expect(categoryCreated.response.status).toBe(201);
    const categoryId = categoryCreated.body.data.id;
    const { page } = await harness.newPage({ actor: 'A_MANAGER', room: 'a', view: 'open_complaints' });

    await openCategoryMenu(page);
    await categoryOption(page, categoryId).hover();
    await categoryEdit(page, categoryId).click();
    await page.getByTestId('board-category-name').fill('P9V Browser Stale Name');
    const categoryUrlPart = '/categories/' + categoryId;
    let categoryIntercepted = false;
    await page.route('**' + categoryUrlPart, async (route) => {
        if (route.request().method() !== 'PATCH' || categoryIntercepted) return route.continue();
        categoryIntercepted = true;
        const external = await harness.api('SYSTEM_ADMIN', harness.boardPath('a', 'OPEN') + categoryUrlPart, {
            method: 'PATCH',
            headers: { 'If-Match': '"1"' },
            body: { name: 'P9V Server Current Name' }
        });
        expect(external.response.status).toBe(200);
        await route.continue();
    });
    const staleCategoryResponse = page.waitForResponse((response) => (
        response.request().method() === 'PATCH' && response.url().includes(categoryUrlPart)
    ));
    await page.getByTestId('board-category-submit').click();
    expect((await staleCategoryResponse).status()).toBe(409);
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('dialog').locator('button').first().click();
    await page.unroute('**' + categoryUrlPart);

    const conflictTicket = harness.fixture.tickets.conflictA;
    const stateUrlPart = '/items/' + conflictTicket + '/state';
    let stateIntercepted = false;
    await page.route('**' + stateUrlPart, async (route) => {
        if (route.request().method() !== 'PATCH' || stateIntercepted) return route.continue();
        stateIntercepted = true;
        const external = await harness.api('A2', harness.boardPath('a', 'OPEN') + stateUrlPart, {
            method: 'PATCH',
            headers: { 'If-Match': '"0"' },
            body: { categoryId }
        });
        expect(external.response.status).toBe(200);
        await route.continue();
    });
    const staleStateResponse = page.waitForResponse((response) => (
        response.request().method() === 'PATCH' && response.url().includes(stateUrlPart)
    ));
    await row(page, conflictTicket).getByTestId('board-item-pin').click();
    expect((await staleStateResponse).status()).toBe(409);
    await expect(page.getByTestId('board-conflict-retry')).toBeVisible();
    const retryResponse = page.waitForResponse((response) => (
        response.request().method() === 'PATCH' && response.url().includes(stateUrlPart)
    ));
    await page.getByTestId('board-conflict-retry').click();
    const retryResult = await retryResponse;
    const retryBody = await retryResult.text();
    expect(retryResult.status(), retryBody).toBe(200);
    await page.unroute('**' + stateUrlPart);
});

test('P9V-E2E-004 OPEN, CLOSED, EXTERNAL_SENT and EXTERNAL_RECEIVED remain independent and transfers use Transfer IDs', async () => {
    const { page } = await harness.newPage({ actor: 'A1', room: 'a', view: 'open_complaints' });
    await expect(row(page, harness.fixture.tickets.openA)).toBeVisible();
    await expect(row(page, harness.fixture.tickets.closedA)).toHaveCount(0);

    await harness.setBoardContext(page, { room: 'a', view: 'history' });
    await expect(row(page, harness.fixture.tickets.closedA)).toBeVisible();
    await expect(row(page, harness.fixture.tickets.openA)).toHaveCount(0);
    const closedState = await harness.api('A1', harness.boardPath('a', 'CLOSED') + '/items/' + harness.fixture.tickets.closedA + '/state');
    expect(closedState.body.data.version).toBe(0);

    await harness.setBoardContext(page, { room: 'a', view: 'external' });
    const sentAResponse = page.waitForResponse((response) => response.url().includes('/boards/EXTERNAL_SENT/items'));
    await page.getByTestId('external-board-sent').click();
    expect((await sentAResponse).status()).toBe(200);
    await expect(row(page, harness.fixture.transfers.ab)).toBeVisible();
    expect(await row(page, harness.fixture.transfers.ab).getAttribute('data-board-type')).toBe('EXTERNAL_SENT');

    const bClient = await harness.newPage({ actor: 'B1', room: 'b', view: 'external' });
    await expect(row(bClient.page, harness.fixture.transfers.ab)).toBeVisible();
    const sentBResponse = bClient.page.waitForResponse((response) => response.url().includes('/boards/EXTERNAL_SENT/items'));
    await bClient.page.getByTestId('external-board-sent').click();
    expect((await sentBResponse).status()).toBe(200);
    await expect(row(bClient.page, harness.fixture.transfers.bc)).toBeVisible();
    await expect(row(bClient.page, harness.fixture.transfers.ab)).toHaveCount(0);

    const cClient = await harness.newPage({ actor: 'C1', room: 'c', view: 'external' });
    await expect(row(cClient.page, harness.fixture.transfers.bc)).toBeVisible();
    expect(await row(cClient.page, harness.fixture.transfers.bc).getAttribute('data-board-type')).toBe('EXTERNAL_RECEIVED');
    expect(harness.fixture.transfers.ab).not.toBe(harness.fixture.transfers.bc);
});

test('P9V-E2E-005 room-switch and board-switch races cannot commit stale items or stale categories', async () => {
    const categoryA = await harness.api('A_MANAGER', harness.boardPath('a', 'OPEN') + '/categories', {
        method: 'POST',
        body: { name: 'P9V Race Room A', description: null, color: '#3B82F6' }
    });
    const categoryB = await harness.api('B_MANAGER', harness.boardPath('b', 'OPEN') + '/categories', {
        method: 'POST',
        body: { name: 'P9V Race Room B', description: null, color: '#14B8A6' }
    });
    expect(categoryA.response.status).toBe(201);
    expect(categoryB.response.status).toBe(201);

    const { page } = await harness.newPage({ actor: 'SYSTEM_ADMIN', room: 'b', view: 'open_complaints' });
    const roomAId = harness.fixture.rooms.a.id;
    await page.route('**/rooms/' + roomAId + '/boards/OPEN/**', async (route) => {
        await sleep(650);
        await route.continue();
    });
    const oldRoomPath = harness.boardPath('a', 'OPEN');
    const oldRoomRequests = Promise.all(['items', 'categories'].map(resource =>
        page.waitForRequest(request => new URL(request.url()).pathname === oldRoomPath + '/' + resource)));
    await harness.setBoardContext(page, { room: 'a', view: 'open_complaints', waitForBoard: false });
    await oldRoomRequests;
    await harness.setBoardContext(page, { room: 'b', view: 'open_complaints', waitForBoard: false });
    await expect(row(page, harness.fixture.tickets.openB)).toBeVisible();
    await sleep(750);
    await expect(row(page, harness.fixture.tickets.openA)).toHaveCount(0);
    await page.getByTestId('board-category-menu').click();
    await expect(page.getByText('P9V Race Room B', { exact: true })).toBeVisible();
    await expect(page.getByText('P9V Race Room A', { exact: true })).toHaveCount(0);
    await page.getByTestId('board-category-menu').click();
    await page.unroute('**/rooms/' + roomAId + '/boards/OPEN/**');

    const roomBId = harness.fixture.rooms.b.id;
    await page.route('**/rooms/' + roomBId + '/boards/EXTERNAL_RECEIVED/**', async (route) => {
        await sleep(650);
        await route.continue();
    });
    const oldBoardRequest = page.waitForRequest(request => {
        const url = new URL(request.url());
        return url.pathname === harness.boardPath('b', 'EXTERNAL_RECEIVED') + '/items' && url.searchParams.get('limit') !== '1';
    });
    await harness.setBoardContext(page, { room: 'b', view: 'external', waitForBoard: false });
    await oldBoardRequest;
    const sentResponse = page.waitForResponse((response) => response.url().includes('/boards/EXTERNAL_SENT/items'));
    await page.getByTestId('external-board-sent').click();
    expect((await sentResponse).status()).toBe(200);
    await expect(row(page, harness.fixture.transfers.bc)).toBeVisible();
    await sleep(750);
    await expect(row(page, harness.fixture.transfers.ab)).toHaveCount(0);
    await page.unroute('**/rooms/' + roomBId + '/boards/EXTERNAL_RECEIVED/**');
});

test('P9V-E2E-006 two authenticated clients synchronize through Socket.IO, reconnect and coalesce invalidations', async () => {
    const first = await harness.newPage({ actor: 'A1', room: 'a', view: 'open_complaints' });
    const second = await harness.newPage({ actor: 'A2', room: 'a', view: 'open_complaints' });
    const page1 = first.page;
    const page2 = second.page;
    const targetId = harness.fixture.tickets.openA;
    const pin1 = row(page1, targetId).getByTestId('board-item-pin');
    const pin2 = row(page2, targetId).getByTestId('board-item-pin');

    const currentState = await harness.api('A1', harness.boardPath('a', 'OPEN') + '/items/' + targetId + '/state');
    if (currentState.body.data.isPinned) {
        const response = page1.waitForResponse((item) => item.request().method() === 'PATCH' && item.url().includes('/items/' + targetId + '/state'));
        await pin1.click();
        await response;
        await expect(pin2).toHaveAttribute('aria-pressed', 'false');
    }
    const page1Mutation = page1.waitForResponse((item) => item.request().method() === 'PATCH' && item.url().includes('/items/' + targetId + '/state'));
    await pin1.click();
    expect((await page1Mutation).status()).toBe(200);
    await expect(pin2).toHaveAttribute('aria-pressed', 'true');

    let refreshCount = 0;
    page2.on('response', (response) => {
        if (response.request().method() === 'GET' && response.url().includes('/boards/OPEN/items')) refreshCount += 1;
    });
    const statePath = harness.boardPath('a', 'OPEN') + '/items/' + targetId + '/state';
    const latest = await harness.api('A1', statePath);
    const firstUpdate = await harness.api('A1', statePath, {
        method: 'PATCH',
        headers: { 'If-Match': latest.response.headers.get('etag') },
        body: { isPinned: false }
    });
    const secondUpdate = await harness.api('A1', statePath, {
        method: 'PATCH',
        headers: { 'If-Match': firstUpdate.response.headers.get('etag') },
        body: { isPinned: true }
    });
    expect(firstUpdate.response.status).toBe(200);
    expect(secondUpdate.response.status).toBe(200);
    await expect.poll(() => refreshCount, { timeout: 5000 }).toBe(1);
    await sleep(400);
    expect(refreshCount).toBe(1);

    await second.context.setOffline(true);
    await sleep(250);
    const reconnectRefresh = page2.waitForResponse((response) => (
        response.request().method() === 'GET' && response.url().includes('/boards/OPEN/items')
    ));
    await second.context.setOffline(false);
    expect((await reconnectRefresh).status()).toBe(200);
});

test('P9V-E2E-007 bulk category mutation reports honest partial success after one item becomes ineligible', async () => {
    const created = await harness.api('A_MANAGER', harness.boardPath('a', 'OPEN') + '/categories', {
        method: 'POST',
        body: { name: 'P9V Bulk Category', description: null, color: '#8B5CF6' }
    });
    expect(created.response.status).toBe(201);
    const categoryId = created.body.data.id;
    const { page } = await harness.newPage({ actor: 'A1', room: 'a', view: 'open_complaints' });
    await page.getByTestId('board-bulk-toggle').click();
    await row(page, harness.fixture.tickets.bulkA1).locator('label').first().click();
    await row(page, harness.fixture.tickets.bulkA2).locator('label').first().click();

    const failingId = harness.fixture.tickets.bulkA2;
    let madeIneligible = false;
    await page.route('**/items/' + failingId + '/state', async (route) => {
        if (route.request().method() !== 'PATCH' || madeIneligible) return route.continue();
        madeIneligible = true;
        const closed = await harness.api('A1', '/api/tickets/' + failingId + '/close', {
            method: 'POST',
            headers: { 'If-Match': '"1"' },
            body: { closureSummary: 'P9V makes one bulk item ineligible' }
        });
        expect(closed.response.status).toBe(200);
        await route.continue();
    });

    const outcomes = [];
    const listener = (response) => {
        if (response.request().method() === 'PATCH' && response.url().includes('/items/') && response.url().includes('/state')) {
            outcomes.push(response.status());
        }
    };
    page.on('response', listener);
    await page.getByTestId('board-bulk-category').selectOption(categoryId);
    await expect.poll(() => outcomes.length).toBe(2);
    page.off('response', listener);
    expect(outcomes.filter((status) => status === 200)).toHaveLength(1);
    expect(outcomes.filter((status) => status !== 200)).toHaveLength(1);

    const successState = await harness.api('A1', harness.boardPath('a', 'OPEN') + '/items/' + harness.fixture.tickets.bulkA1 + '/state');
    expect(successState.response.status).toBe(200);
    expect(successState.body.data.category.id).toBe(categoryId);
    const failedState = await harness.api('A1', harness.boardPath('a', 'OPEN') + '/items/' + failingId + '/state');
    expect(failedState.response.status).toBe(404);
    await page.unroute('**/items/' + failingId + '/state');
});
test('RTI-E2E-008 hierarchy selection supplies the canonical Room ObjectId without injecting Room state', async () => {
    const { page } = await openBarePage({ actor: 'NAVIGATOR' });
    await waitForSessionStatus(page, 'authenticated');
    const environmentOption = page.locator(
        '[data-testid="organization-environment-option"][data-environment-id="' + harness.fixture.environment + '"]'
    );
    await expect(environmentOption).toBeVisible();
    await environmentOption.click();
    await page.getByTestId('organization-environment-confirm').click();

    const subEnvironmentCard = page.locator(
        '[data-testid="organization-entity-card"][data-entity-level="sub_envs"][data-entity-id="' + harness.fixture.subEnvironment + '"]'
    );
    await expect(subEnvironmentCard).toBeVisible();
    await subEnvironmentCard.getByTestId('organization-entity-open').click();
    const roomCard = page.locator(
        '[data-testid="organization-entity-card"][data-entity-level="rooms"][data-entity-id="' + harness.fixture.rooms.a.id + '"]'
    );
    await expect(roomCard).toBeVisible();
    await roomCard.getByTestId('organization-entity-open').click();
    await expect.poll(() => page.evaluate(async () => {
        const module = await import('/src/store/session.store.js');
        return module.useSessionStore.getState().selectedRoom?.id || '';
    })).toBe(harness.fixture.rooms.a.id);

    const boardResponse = page.waitForResponse((response) => (
        response.request().method() === 'GET'
        && response.url().includes('/api/rooms/' + harness.fixture.rooms.a.id + '/boards/OPEN/items')
    ));
    await page.evaluate(async () => {
        const module = await import('/src/store/session.store.js');
        module.useSessionStore.getState().navigate('open_complaints');
    });
    expect((await boardResponse).status()).toBe(200);
    await expect(row(page, harness.fixture.tickets.openA)).toBeVisible();
});

test('RTI-E2E-009 a missing Room keeps the user in hierarchy and never starts a Board request', async () => {
    const { page } = await openBarePage({ actor: 'NAVIGATOR' });
    await waitForSessionStatus(page, 'authenticated');
    await expect(page.locator('[data-testid="organization-environment-option"]').first()).toBeVisible();
    const boardRequests = await page.evaluate(() => performance.getEntriesByType('resource')
        .filter((entry) => entry.name.includes('/api/rooms/') && entry.name.includes('/boards/'))
        .length);
    expect(boardRequests).toBe(0);
});
test('RTI-E2E-010 missing SSO is one authentication error, not a Room-selection or empty state', async () => {
    const { page } = await openBarePage({ authenticated: false });
    await waitForSessionStatus(page, 'unavailable');
    let boardRequests = 0;
    page.on('request', (request) => {
        if (request.url().includes('/api/rooms/') && request.url().includes('/boards/')) boardRequests += 1;
    });
    await page.evaluate(async () => {
        const module = await import('/src/store/session.store.js');
        module.useSessionStore.setState({ currentView: 'open_complaints', showEnvModal: false });
    });
    const authGate = page.getByRole('heading', { name: 'לא ניתן לפתוח את תמר' });
    await expect(authGate).toBeVisible();
    await expect(page.getByText('לא נמצא הקשר משתמש פעיל. יש לפתוח מחדש את תמר.', { exact: true })).toBeVisible();
    await expect(page.getByTestId('inquiry-runtime-state-auth_error')).toHaveCount(0);
    await expect(page.getByTestId('inquiry-runtime-state-context_error')).toHaveCount(0);
    await expect(page.getByTestId('inquiry-runtime-state-empty')).toHaveCount(0);
    await sleep(250);
    expect(boardRequests).toBe(0);
});

test('RTI-E2E-011 initial Board API failure is exclusive and retry issues exactly one current-Room request', async () => {
    const { page } = await openBarePage();
    await waitForSessionStatus(page, 'authenticated');
    const itemsPattern = '**/api/rooms/' + harness.fixture.rooms.a.id + '/boards/OPEN/items*';
    let itemRequests = 0;
    await page.route(itemsPattern, async (route) => {
        itemRequests += 1;
        if (itemRequests === 1) {
            await route.fulfill({
                status: 503,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: false,
                    error: { code: 'RTI_FORCED_FAILURE', message: 'כשל זמני מבוקר', requestId: 'rti-e2e-011' }
                })
            });
            return;
        }
        await route.continue();
    });
    await setRuntimeView(page);
    const apiError = page.getByTestId('inquiry-runtime-state-api_error');
    await expect(apiError).toBeVisible();
    await expect(apiError).toContainText('שירות הלוחות אינו זמין כרגע');
    await expect(apiError).toContainText('rti-e2e-011');
    await expect(page.getByTestId('inquiry-runtime-state-empty')).toHaveCount(0);
    await page.getByTestId('inquiry-runtime-action').click();
    await expect(row(page, harness.fixture.tickets.openA)).toBeVisible();
    expect(itemRequests).toBe(2);
    await page.unroute(itemsPattern);
});

test('RTI-E2E-012 successful global empty and filtered empty states are distinct', async () => {
    const { page } = await openBarePage();
    await waitForSessionStatus(page, 'authenticated');
    const itemsPattern = '**/api/rooms/' + harness.fixture.rooms.a.id + '/boards/OPEN/items*';
    await page.route(itemsPattern, (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
            success: true,
            data: {
                items: [],
                pagination: {
                    page: 1,
                    limit: 7,
                    totalItems: 0,
                    totalPages: 0,
                    hasNextPage: false,
                    hasPreviousPage: false
                },
                capabilities: { canChangeCategory: true, canChangePin: true }
            }
        })
    }));
    await setRuntimeView(page);
    await expect(page.getByTestId('inquiry-runtime-state-empty')).toBeVisible();
    const filteredResult = page.waitForResponse(response => new URL(response.url()).searchParams.get('search') === 'אין התאמה'
        && new URL(response.url()).pathname === harness.boardPath('a', 'OPEN') + '/items');
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill('אין התאמה');
    expect((await filteredResult).status()).toBe(200);
    await expect(page.getByTestId('inquiry-runtime-state-filtered_empty')).toBeVisible();
    await expect(page.getByTestId('inquiry-runtime-state-empty')).toHaveCount(0);
    await page.unroute(itemsPattern);
});
test('RTI-E2E-013 major routes render without console errors, Mojibake or viewport overflow', async () => {
    const { page } = await openBarePage();
    const consoleErrors = [];
    const pageErrors = [];
    const forbiddenResponses = [];
    const boardResponses = new Map();
    page.on('response', (response) => {
        if (response.status() === 403) forbiddenResponses.push(`${response.request().method()} ${response.url()}`);
        const url = new URL(response.url());
        if (response.request().method() === 'GET' && url.pathname.endsWith('/items') && url.searchParams.get('limit') !== '1') {
            boardResponses.set(url.pathname, response.status());
        }
    });
    page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push({ text: message.text(), url: message.location().url });
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await waitForSessionStatus(page, 'authenticated');
    const faviconLink = page.locator('link[rel="icon"]');
    await expect(faviconLink).toHaveAttribute('href', '/favicon.png');
    const favicon = await page.request.get(new URL('/favicon.png', page.url()).href);
    expect(favicon.status()).toBe(200);
    expect(favicon.headers()['content-type']).toContain('image/png');
    expect((await favicon.body()).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const auditSurface = async (name) => {
        await expect(page.getByTestId('learning-welcome')).toBeHidden();
        await page.waitForTimeout(250);
        const result = await page.evaluate(() => ({
            text: document.body.innerText,
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: document.documentElement.clientWidth,
            direction: getComputedStyle(document.body).direction
        }));
        expect(result.text.length, name + ' rendered no content').toBeGreaterThan(20);
        expect(/[�ÃÂ]|â€/.test(result.text), name + ' contains Mojibake').toBe(false);
        expect(result.documentWidth, name + ' has horizontal viewport overflow').toBeLessThanOrEqual(result.viewportWidth + 2);
        expect(result.direction, name + ' lost RTL').toBe('rtl');
    };
    const navigate = (view) => page.evaluate(async (currentView) => {
        const module = await import('/src/store/session.store.js');
        module.useSessionStore.getState().navigate(currentView);
    }, view);
    const expectBoardResponse = boardType => expect.poll(() =>
        boardResponses.get(harness.boardPath('a', boardType) + '/items'), { timeout: 15000 }).toBe(200);
    const navigateBoard = async (view, boardType) => {
        await harness.setBoardContext(page, { room: 'a', view, waitForBoard: false });
        await expectBoardResponse(boardType);
        await auditSurface(view + ':' + boardType);
    };

    await setRuntimeView(page, { view: 'dashboard' });
    await auditSurface('dashboard');
    for (const view of ['new_complaint', 'my_tasks', 'settings', 'user_management', 'hierarchy']) {
        await navigate(view);
        await auditSurface(view);
    }
    await navigateBoard('open_complaints', 'OPEN');
    await row(page, harness.fixture.tickets.openA).getByTitle('צפה בפנייה').click();
    const details = page.getByTestId('ticket-details-modal');
    await expect(details).toBeVisible();
    await expect(details).toContainText('P9V OPEN Room A');
    await auditSurface('ticket details');
    await details.getByTestId('ticket-details-close').click();
    await navigateBoard('history', 'CLOSED');
    await navigateBoard('external', 'EXTERNAL_RECEIVED');
    await page.getByTestId('external-board-sent').click();
    await expectBoardResponse('EXTERNAL_SENT');
    await expect(row(page, harness.fixture.transfers.ab)).toBeVisible();
    await auditSurface('external:EXTERNAL_SENT');
    await navigate('super_admin');
    await expect(page.getByText('מרכז השליטה זמין למנהלים בלבד.', { exact: true })).toBeVisible();
    await auditSurface('super_admin:forbidden');
    await page.evaluate(() => { location.hash = '/missing-route'; });
    await expect(page.getByRole('button', { name: 'החלף סביבה', exact: true })).toBeVisible();
    await expect(page.getByTestId('board-item-row')).toHaveCount(0);
    await auditSurface('fallback');

    expect(pageErrors).toEqual([]);
    expect(forbiddenResponses).toEqual([]);
    expect(consoleErrors).toEqual([]);
});
