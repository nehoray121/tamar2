const { randomUUID } = require('node:crypto');
const { test, expect, runtime, login, api, shot, record, enterRoom, navigate, dbRead } = require('./helpers.cjs');
const { ObjectId } = require('../../tamar-server/node_modules/mongoose').Types;

const messagePath = (ticket, id) => `/api/tickets/${ticket.id}/messages${id ? `/${id}` : ''}`;
const responseFor = (page, path, method) => page.waitForResponse((response) => new URL(response.url()).pathname === path && response.request().method() === method);
const messageRow = (page, id) => page.locator(`[data-message-id="${id}"]`);

function tracePages(label, pages) {
    const name = `${label}-trace-${Date.now()}`;
    const events = [];
    const mark = (stage, details = {}) => {
        events.push({ at: new Date().toISOString(), stage, ...details });
        record(name, events);
    };
    pages.forEach((page, tab) => {
        page.on('response', (response) => {
            const path = new URL(response.url()).pathname;
            if (path.startsWith('/api/')) mark('response', { tab, path, method: response.request().method(), status: response.status() });
        });
        page.on('requestfailed', (request) => mark('requestfailed', { tab, path: new URL(request.url()).pathname, method: request.method(), failure: request.failure()?.errorText }));
    });
    const step = (stage, action) => test.step(stage, async () => {
        mark(`${stage}:start`);
        try { const result = await action(); mark(`${stage}:complete`); return result; }
        catch (error) { mark(`${stage}:failed`, { errorName: error.name }); throw error; }
    }, { timeout: 15000 });
    const screenshot = (page, filename, tab) => step(`screenshot ${filename}`, async () => {
        // Observe font readiness without awaiting it, so a stalled shared shot()
        // font wait can be distinguished from screenshot capture or API work.
        mark('screenshot-environment', { tab, ...(await page.evaluate(() => ({ visibility: document.visibilityState, fontStatus: document.fonts.status, fonts: [...document.fonts].map((font) => ({ family: font.family, status: font.status })) }))) });
        await shot(page, filename);
    });
    return { mark, step, screenshot };
}

async function fixture(page) {
    await login(page, '990000004');
    const name = `Chat remediation ${randomUUID().slice(0, 8)}`;
    const room = await api(page, `/api/sub-environments/${runtime.ids.subEnvironment}/rooms`, 'POST', { name, description: 'Isolated chat regression room' });
    expect(room.ok).toBe(true);
    const ticket = await api(page, '/api/tickets', 'POST', { roomId: room.data.id, subject: `F-01 ${randomUUID()}`, description: 'Synthetic independent chat regression', priority: 'LOW', fieldValues: {} });
    expect(ticket.ok).toBe(true);
    await page.reload();
    return { room: room.data, ticket: ticket.data };
}

async function openChat(page, data) {
    await enterRoom(page, data.room.name);
    await navigate(page, 'פניות פתוחות');
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(data.ticket.ticketNumber);
    await page.getByTestId('board-item-row').filter({ hasText: data.ticket.ticketNumber }).getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    await page.getByTestId('ticket-details-modal').getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
    await expect(page.getByTestId('ticket-chat-composer')).toBeVisible();
    await expect(page.getByTestId('ticket-chat-realtime-status')).toHaveAttribute('data-connected', 'true');
}

async function sendMessage(page, data, text) {
    await page.getByTestId('ticket-chat-composer').fill(text);
    const pending = responseFor(page, messagePath(data.ticket), 'POST');
    await page.getByTestId('ticket-chat-send').click();
    const response = await pending; expect(response.status()).toBe(201);
    const message = (await response.json()).data.message;
    await expect(messageRow(page, message.id)).toContainText(text);
    return message;
}

async function beginEdit(page, id, draft) {
    await page.getByTestId(`chat-message-edit-${id}`).click();
    await page.getByTestId(`chat-message-edit-input-${id}`).fill(draft);
}

async function persisted(page, data, id, content, version) {
    const fresh = await api(page, `${messagePath(data.ticket)}?limit=50`);
    expect(fresh.ok).toBe(true);
    const message = fresh.data.items.find((item) => item.id === id);
    expect(message).toMatchObject({ content, version });
    const db = await dbRead('ticketmessages', { _id: new ObjectId(id) }, { ticketId: 1, content: 1, version: 1, isDeleted: 1 });
    expect(db).toHaveLength(1); expect(db[0]).toMatchObject({ content, version });
    return { fresh: message, db };
}

test('[F-01-CHAT-03] two author tabs retain immutable edit revision, reject stale edit and explicitly re-edit the latest version', async ({ page, context }) => {
    const data = await fixture(page); await openChat(page, data);
    const original = `Concurrent ${randomUUID()}`;
    const created = await sendMessage(page, data, original);
    const other = await context.newPage();
    const trace = tracePages('F-01-CHAT-03', [page, other]);
    try {
        await other.goto(runtime.origin); await openChat(other, data);
        const pages = [page, other]; const drafts = [`${original} first writer`, `${original} retained stale draft`];
        const outgoing = [];
        for (let i = 0; i < pages.length; i += 1) {
            pages[i].on('request', (request) => {
                if (new URL(request.url()).pathname === messagePath(data.ticket, created.id) && request.method() === 'PATCH') outgoing.push({ tab: i, ifMatch: request.headers()['if-match'], body: request.postDataJSON() });
            });
            await beginEdit(pages[i], created.id, drafts[i]);
            await expect(messageRow(pages[i], created.id)).toHaveAttribute('data-message-version', '1');
        }
        const first = responseFor(page, messagePath(data.ticket, created.id), 'PATCH');
        await page.getByTestId(`chat-message-edit-save-${created.id}`).click(); expect((await first).status()).toBe(200);
        await expect(messageRow(other, created.id)).toHaveAttribute('data-message-version', '2');
        const staleInput = other.getByTestId(`chat-message-edit-input-${created.id}`);
        await expect(staleInput).toHaveValue(drafts[1]);
        await shot(other, 'F-01-realtime-keeps-original-edit-base');
        const stale = responseFor(other, messagePath(data.ticket, created.id), 'PATCH');
        await other.getByTestId(`chat-message-edit-save-${created.id}`).click();
        const conflictResponse = await stale;
        record('F-01-stale-save-observed', { statuses: [200, conflictResponse.status()], outgoing,
            messageId: created.id, ticketId: data.ticket.id,
            persistence: await dbRead('ticketmessages', { _id: new ObjectId(created.id) }, { content: 1, version: 1, isDeleted: 1 }) });
        await shot(other, 'F-01-stale-save-observed');
        expect(conflictResponse.status()).toBe(409);
        await expect(staleInput).toHaveValue(drafts[1]);
        await expect(staleInput).toHaveAttribute('data-edit-base-version', '1');
        await expect(other.getByTestId(`chat-message-edit-save-${created.id}`)).toBeDisabled();
        await expect(other.getByTestId('ticket-chat-edit-reload')).toBeVisible();
        expect(outgoing.map((item) => item.ifMatch)).toEqual(['"1"', '"1"']);
        const conflictPersistence = await persisted(other, data, created.id, drafts[0], 2);
        await expect(messageRow(page, created.id)).toContainText(drafts[0]);
        await shot(other, 'F-01-conflict-retains-draft');
        await staleInput.fill(`${drafts[1]} changed after conflict`); await staleInput.press('Control+Enter');
        await expect(other.getByTestId(`chat-message-edit-save-${created.id}`)).toBeDisabled();
        expect(outgoing).toHaveLength(2);
        const refreshed = responseFor(other, messagePath(data.ticket), 'GET');
        await other.getByTestId('ticket-chat-edit-reload').click(); expect((await refreshed).ok()).toBe(true);
        await expect(staleInput).toHaveValue(drafts[0]); await expect(staleInput).toHaveAttribute('data-edit-base-version', '2');
        const finalContent = `${original} explicit re-edit`;
        await staleInput.fill(finalContent);
        const resolved = responseFor(other, messagePath(data.ticket, created.id), 'PATCH');
        await other.getByTestId(`chat-message-edit-save-${created.id}`).click(); expect((await resolved).status()).toBe(200);
        expect(outgoing.map((item) => item.ifMatch)).toEqual(['"1"', '"1"', '"2"']);
        for (const [index, tab] of pages.entries()) {
            await tab.bringToFront();
            await trace.step(`verify live revision tab ${index}`, async () => {
                await expect(messageRow(tab, created.id)).toHaveAttribute('data-message-version', '3');
                await expect(messageRow(tab, created.id)).toContainText(finalContent);
            });
            await trace.step(`reload tab ${index}`, () => tab.reload());
            // The complete room -> board -> details -> chat journey has several
            // individually bounded actions; it is not one 15-second action.
            await openChat(tab, data);
            await trace.step(`verify persisted revision tab ${index}`, async () => {
                await expect(messageRow(tab, created.id)).toHaveAttribute('data-message-version', '3');
                await expect(messageRow(tab, created.id)).toContainText(finalContent);
            });
        }
        const finalPersistence = await trace.step('verify final API and database', () => persisted(page, data, created.id, finalContent, 3));
        record('F-01-CHAT-03', { fixture: { roomId: data.room.id, ticketId: data.ticket.id }, messageId: created.id, statuses: [200, 409, 200], outgoing, conflictPersistence, finalPersistence, bothViewsReloaded: true });
        await trace.screenshot(page, 'F-01-resolved-first-view', 0);
        await trace.screenshot(other, 'F-01-resolved-second-view', 1);
    } finally { trace.mark('second-tab-close:start'); await other.close(); trace.mark('second-tab-close:complete'); }
});

test('[F-01-delete-edit] realtime deletion preserves the local edit draft and cannot resurrect deleted content', async ({ page, context }) => {
    const data = await fixture(page); await openChat(page, data);
    const created = await sendMessage(page, data, `Delete race ${randomUUID()}`);
    const other = await context.newPage();
    try {
        await other.goto(runtime.origin); await openChat(other, data);
        const draft = 'Local text retained after remote deletion'; await beginEdit(page, created.id, draft);
        await other.getByTestId(`chat-message-delete-${created.id}`).click();
        const deletion = responseFor(other, messagePath(data.ticket, created.id), 'DELETE');
        await other.getByTestId('ticket-chat-delete-confirm').click(); expect((await deletion).status()).toBe(200);
        await expect(messageRow(page, created.id)).toHaveAttribute('data-message-version', '2');
        await expect(page.getByTestId(`chat-message-edit-input-${created.id}`)).toHaveValue(draft);
        await expect(page.getByTestId(`chat-message-edit-save-${created.id}`)).toBeDisabled();
        await expect(messageRow(page, created.id).getByTestId('ticket-chat-tombstone')).toBeVisible();
        await shot(page, 'F-01-deleted-message-retains-local-draft');
        const stale = await api(page, messagePath(data.ticket, created.id), 'PATCH', { content: draft }, 1);
        expect(stale).toMatchObject({ ok: false, status: 409, code: 'MESSAGE_CANNOT_EDIT_DELETED' });
        const persistence = await persisted(page, data, created.id, null, 2); expect(persistence.db[0].isDeleted).toBe(true);
        await messageRow(page, created.id).getByRole('button', { name: 'ביטול', exact: true }).click();
        await expect(page.getByTestId(`chat-message-edit-input-${created.id}`)).toHaveCount(0);
        for (const tab of [page, other]) {
            await tab.reload(); await openChat(tab, data);
            await expect(messageRow(tab, created.id).getByTestId('ticket-chat-tombstone')).toBeVisible();
            await expect(tab.getByTestId(`chat-message-edit-${created.id}`)).toHaveCount(0);
        }
        record('F-01-delete-edit', { ticketId: data.ticket.id, messageId: created.id, staleProtocolAttempt: stale, persistence, bothViewsReloaded: true });
    } finally { await other.close(); }
});

test('[F-01-edit-retry] labeled 503 fault retains edit text/base; real retry persists once; delete retry and edit cancellation remain usable', async ({ page }) => {
    const data = await fixture(page); await openChat(page, data);
    const created = await sendMessage(page, data, `Retry ${randomUUID()}`);
    const path = messagePath(data.ticket, created.id); const attempts = []; const failed = new Set();
    await page.route((url) => url.pathname === path, async (route) => {
        const request = route.request(); const method = request.method();
        if (!['PATCH', 'DELETE'].includes(method)) return route.fallback();
        attempts.push({ method, ifMatch: request.headers()['if-match'] });
        if (!failed.has(method)) {
            failed.add(method);
            return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'TEMPORARY_TEST_FAILURE', message: 'Labeled synthetic pre-write failure' } }) });
        }
        return route.fallback();
    });
    const draft = 'Retry text survives service failure'; await beginEdit(page, created.id, draft);
    const failure = responseFor(page, path, 'PATCH'); await page.getByTestId(`chat-message-edit-save-${created.id}`).click(); expect((await failure).status()).toBe(503);
    await expect(messageRow(page, created.id).getByRole('alert')).toBeVisible();
    await expect(page.getByTestId(`chat-message-edit-input-${created.id}`)).toHaveValue(draft);
    await expect(page.getByTestId(`chat-message-edit-save-${created.id}`)).toBeEnabled();
    await persisted(page, data, created.id, created.content, 1);
    const retry = responseFor(page, path, 'PATCH'); await page.getByTestId(`chat-message-edit-save-${created.id}`).click(); expect((await retry).status()).toBe(200);
    await persisted(page, data, created.id, draft, 2);
    await beginEdit(page, created.id, 'Cancelled text must never persist');
    await messageRow(page, created.id).getByRole('button', { name: 'ביטול', exact: true }).click();
    await expect(page.getByTestId(`chat-message-edit-input-${created.id}`)).toHaveCount(0);
    await page.getByTestId(`chat-message-delete-${created.id}`).click();
    const deleteFailure = responseFor(page, path, 'DELETE'); await page.getByTestId('ticket-chat-delete-confirm').click(); expect((await deleteFailure).status()).toBe(503);
    await expect(page.getByTestId('ticket-chat-delete-confirm')).toBeEnabled();
    const deleted = responseFor(page, path, 'DELETE'); await page.getByTestId('ticket-chat-delete-confirm').click(); expect((await deleted).status()).toBe(200);
    await expect(page.getByTestId('ticket-chat-delete-confirm')).toHaveCount(0);
    const persistence = await persisted(page, data, created.id, null, 3);
    expect(attempts).toEqual([{ method: 'PATCH', ifMatch: '"1"' }, { method: 'PATCH', ifMatch: '"1"' }, { method: 'DELETE', ifMatch: '"2"' }, { method: 'DELETE', ifMatch: '"2"' }]);
    await page.reload(); await openChat(page, data);
    await expect(messageRow(page, created.id).getByTestId('ticket-chat-tombstone')).toBeVisible();
    record('F-01-edit-retry', { ticketId: data.ticket.id, messageId: created.id, faultInjection: 'First PATCH and DELETE return labeled synthetic 503 before reaching the backend; retries use the real API and database', attempts, persistence, reloadVerified: true });
    await shot(page, 'F-01-failure-retry-final');
});

test('[F-01-old-edit-reload] explicit conflict resolution reads the actual old message beyond the bounded realtime window', async ({ page, context }) => {
    // 202 real persisted messages plus two-tab pagination took almost 120 s in
    // the full accumulated acceptance fixture. Keep action/expect deadlines,
    // while allowing a bounded three-minute budget for this complete scenario.
    test.setTimeout(180000);
    const data = await fixture(page); await openChat(page, data);
    const created = await sendMessage(page, data, `Old target ${randomUUID()}`);
    await page.getByTestId('ticket-chat-close').click();
    await page.getByTestId('ticket-details-close').click();
    // Synthetic records are setup through the real authorized API while no chat
    // is open, avoiding a realtime refresh per fixture insertion.
    for (let index = 0; index < 201; index += 1) {
        const result = await api(page, messagePath(data.ticket), 'POST', { clientMessageId: randomUUID(), content: `Newer pagination fixture ${index}` });
        expect(result.ok).toBe(true);
    }
    const loadAll = async (tab) => {
        await openChat(tab, data);
        for (let index = 0; index < 4; index += 1) {
            await tab.getByTestId('ticket-chat-load-older').click();
            await expect(tab.getByTestId('ticket-chat-message')).toHaveCount(Math.min((index + 2) * 50, 202));
        }
        await expect(messageRow(tab, created.id)).toHaveAttribute('data-message-version', '1');
    };
    await page.reload(); await loadAll(page);
    const other = await context.newPage();
    try {
        await other.goto(runtime.origin); await loadAll(other);
        const localDraft = 'Old target local draft must survive the bounded conflict refresh';
        const remoteContent = 'Old target freshly edited in the other tab';
        await beginEdit(page, created.id, localDraft); await beginEdit(other, created.id, remoteContent);
        const activeReads = new Set();
        const trackRead = (request) => {
            if (new URL(request.url()).pathname === messagePath(data.ticket) && request.method() === 'GET') activeReads.add(request);
        };
        const finishRead = (request) => activeReads.delete(request);
        page.on('request', trackRead); page.on('requestfinished', finishRead); page.on('requestfailed', finishRead);
        const winner = responseFor(other, messagePath(data.ticket, created.id), 'PATCH');
        await other.getByTestId(`chat-message-edit-save-${created.id}`).click(); expect((await winner).status()).toBe(200);
        const conflict = responseFor(page, messagePath(data.ticket, created.id), 'PATCH');
        await page.getByTestId(`chat-message-edit-save-${created.id}`).click(); expect((await conflict).status()).toBe(409);
        await expect(page.getByTestId(`chat-message-edit-input-${created.id}`)).toHaveValue(localDraft);
        await expect(page.getByTestId('ticket-chat-edit-reload')).toBeVisible();
        await expect(messageRow(page, created.id)).toHaveAttribute('data-message-version', '1');
        await expect.poll(() => activeReads.size).toBe(0);
        page.off('request', trackRead); page.off('requestfinished', finishRead); page.off('requestfailed', finishRead);
        const freshPages = [];
        const onResponse = (response) => {
            const url = new URL(response.url());
            if (url.pathname !== messagePath(data.ticket) || response.request().method() !== 'GET') return;
            freshPages.push(response.json().then((body) => ({ before: url.searchParams.get('before'), status: response.status(), count: body.data.items.length, targetVersion: body.data.items.find((item) => item.id === created.id)?.version || null })));
        };
        page.on('response', onResponse);
        await page.getByTestId('ticket-chat-edit-reload').click();
        await expect(page.getByTestId(`chat-message-edit-input-${created.id}`)).toHaveValue(remoteContent);
        await expect(page.getByTestId(`chat-message-edit-input-${created.id}`)).toHaveAttribute('data-edit-base-version', '2');
        page.off('response', onResponse);
        const resolutionReads = await Promise.all(freshPages);
        expect(resolutionReads).toHaveLength(5);
        expect(resolutionReads.map((item) => item.count)).toEqual([50, 50, 50, 50, 2]);
        expect(resolutionReads.slice(0, 4).every((item) => item.targetVersion === null)).toBe(true);
        expect(resolutionReads[4].targetVersion).toBe(2);
        expect(resolutionReads.every((item) => item.status === 200)).toBe(true);
        const finalContent = 'Explicit re-edit of the freshly loaded old target';
        await page.getByTestId(`chat-message-edit-input-${created.id}`).fill(finalContent);
        const saved = responseFor(page, messagePath(data.ticket, created.id), 'PATCH');
        await page.getByTestId(`chat-message-edit-save-${created.id}`).click();
        const savedResponse = await saved; expect(savedResponse.status()).toBe(200);
        expect(savedResponse.request().headers()['if-match']).toBe('"2"');
        const db = await dbRead('ticketmessages', { _id: new ObjectId(created.id) }, { content: 1, version: 1, isDeleted: 1 });
        expect(db).toHaveLength(1); expect(db[0]).toMatchObject({ content: finalContent, version: 3, isDeleted: false });
        await other.reload(); await openChat(other, data);
        for (let index = 0; index < 4; index += 1) {
            await other.getByTestId('ticket-chat-load-older').click();
            await expect(other.getByTestId('ticket-chat-message')).toHaveCount(Math.min((index + 2) * 50, 202));
        }
        await expect(messageRow(other, created.id)).toHaveAttribute('data-message-version', '3');
        await expect(messageRow(other, created.id)).toContainText(finalContent);
        record('F-01-old-edit-reload', { ticketId: data.ticket.id, messageId: created.id, totalMessages: 202, resolutionReads, db, otherViewReloaded: true });
        await messageRow(page, created.id).scrollIntoViewIfNeeded(); await shot(page, 'F-01-old-target-resolved');
    } finally { await other.close(); }
});
