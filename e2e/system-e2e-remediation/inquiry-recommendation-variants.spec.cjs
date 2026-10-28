// DRAFT ONLY. Copy into e2e/system-e2e-remediation after the frozen run ends.
// No response mocking: all recommendation, stale conflict, creation and
// assignment results below come from the owned real API/database environment.
const {
    test, expect, fixture, fill, responseFor, created, api, dbRead, ObjectId,
    login, enterRoom, openTicket, record, shot
} = require('./qa-fixtures.cjs');

const recommendationPath = '/api/tickets/assignment-recommendation';
const recommendationDialog = page => page.getByRole('dialog', { name: 'המלצת שיוך לפני פרסום', exact: true });
const targetFilter = f => ({ currentRoomId: new ObjectId(f.room.id), 'fieldValues.customerId': f.customer });

async function recommendFromUi(page) {
    const pending = responseFor(page, recommendationPath);
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const response = await pending;
    expect(response.status()).toBe(200);
    const data = (await response.json()).data;
    await expect(recommendationDialog(page)).toBeVisible();
    return data;
}

async function dismissPostPublicationAssignment(page) {
    const drawer = page.locator('aside[aria-hidden="false"]').filter({
        has: page.getByRole('heading', { name: 'שיוך משתמשים', exact: true })
    });
    await expect(page.locator('.inquiry-tab-button--active')).toHaveText('טופס');
    await expect(drawer).toHaveCount(0);
    await page.getByRole('button', {name: /^שיוך משתמשים/}).click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'ביטול', exact: true }).click();
    await expect(drawer).toHaveCount(0);
}

test('[FORM-09-NO-CANDIDATE] room manager sees empty recommendation; Escape preserves draft and explicit unassigned publish persists', async ({ page, browser }) => {
    const f = await fixture(page, { assignment: true, automatic: true, users: ['ROOM_MANAGER'] });
    const context = await browser.newContext();
    const manager = await context.newPage();
    const creationRequests = [];
    manager.on('request', request => {
        if (new URL(request.url()).pathname === '/api/tickets' && request.method() === 'POST') {
            const input = request.postDataJSON();
            // Record only non-secret facts. Never archive signed confirmation tokens.
            creationRequests.push({ roomId: input.roomId, customerId: input.fieldValues?.customerId, hasConfirmation: Boolean(input.assignmentConfirmation) });
        }
    });
    try {
        await login(manager, f.users[0].number); await enterRoom(manager, f.room.name); await fill(manager, f);
        const first = await recommendFromUi(manager);
        expect(first.candidate).toBeNull(); expect(first.confirmationToken).toBeNull();
        const dialog = recommendationDialog(manager);
        await expect(dialog).toContainText('אין בחדר נציג זכאי לשיוך');
        await expect(dialog.getByRole('button', { name: 'אישור שיוך ופרסום', exact: true })).toHaveCount(0);
        expect(creationRequests).toHaveLength(0);
        expect(await dbRead('tickets', targetFilter(f), { ticketNumber: 1 })).toHaveLength(0);
        await shot(manager, `FORM-09-no-candidate-${f.room.id}-empty`);

        await manager.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(manager.getByRole('textbox', { name: 'שם הלקוח', exact: true })).toHaveValue(f.label);
        await expect(manager.locator('main textarea').first()).toHaveValue(`תיאור ${f.label}`);
        expect(await dbRead('tickets', targetFilter(f), { ticketNumber: 1 })).toHaveLength(0);

        const second = await recommendFromUi(manager);
        expect(second.candidate).toBeNull();
        const pending = responseFor(manager, '/api/tickets');
        await dialog.getByRole('button', { name: 'פרסום ללא שיוך', exact: true }).click();
        const ticket = await created(await pending);
        expect(ticket.activeAssigneeIds).toEqual([]);
        expect(creationRequests).toEqual([{ roomId: f.room.id, customerId: f.customer, hasConfirmation: false }]);
        const fresh = await api(manager, `/api/tickets/${ticket.id}`);
        expect(fresh.ok).toBe(true); expect(fresh.data.activeAssigneeIds).toEqual([]);
        const persisted = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { ticketNumber: 1, activeAssigneeIds: 1, fieldValues: 1, status: 1 });
        expect(persisted).toHaveLength(1); expect(persisted[0].activeAssigneeIds).toEqual([]);
        expect(await dbRead('ticketAssignments', { ticketId: new ObjectId(ticket.id) }, { userId: 1, isActive: 1 })).toHaveLength(0);
        await dismissPostPublicationAssignment(manager);
        await manager.reload(); await enterRoom(manager, f.room.name);
        const modal = await openTicket(manager, ticket);
        await expect(modal).toContainText(`תיאור ${f.label}`);
        await shot(manager, `FORM-09-no-candidate-${ticket.id}-reloaded`);
        record(`FORM-09-no-candidate-${ticket.id}`, {
            roomId: f.room.id, ticketId: ticket.id, actorRole: 'ROOM_MANAGER',
            eligibleRoomUsers: 0, candidate: null, escapePreservedDraft: true,
            explicitUnassignedPublication: true, creationRequests, persisted,
            noAssignmentRecords: true, freshReadAndReload: true, faultInjection: null
        });
    } finally { await context.close(); }
});

test('[FORM-09-STALE] changed real workload rejects old consent without creation or substitution; manager explicitly confirms fresh candidate', async ({ page, browser }) => {
    const f = await fixture(page, { assignment: true, automatic: true, users: ['ROOM_MANAGER', 'ROOM_USER', 'ROOM_USER'] });
    const context = await browser.newContext();
    const manager = await context.newPage();
    const creationRequests = [];
    manager.on('request', request => {
        if (new URL(request.url()).pathname === '/api/tickets' && request.method() === 'POST') {
            const input = request.postDataJSON();
            creationRequests.push({ roomId: input.roomId, customerId: input.fieldValues?.customerId, hasConfirmation: Boolean(input.assignmentConfirmation) });
        }
    });
    try {
        await login(manager, f.users[0].number); await enterRoom(manager, f.room.name); await fill(manager, f);
        const initial = await recommendFromUi(manager);
        const candidateIds = f.users.slice(1).map(user => user.id).sort();
        expect(initial.candidate.userId).toBe(candidateIds[0]); expect(initial.candidate.total).toBe(0);
        const initialName = f.users.find(user => user.id === initial.candidate.userId).name;
        await expect(recommendationDialog(manager)).toContainText(initialName);

        // A second authorized session changes real workload through supported
        // endpoints while the first manager's immutable suggestion stays open.
        const loadTicket = await api(page, '/api/tickets', 'POST', {
            roomId: f.room.id, subject: `Workload change ${f.label}`,
            description: 'Synthetic concurrent workload change', priority: 'LOW',
            fieldValues: { customerId: `${f.customer}-workload` }
        });
        expect(loadTicket.ok).toBe(true);
        const assignedLoad = await api(page, `/api/tickets/${loadTicket.data.id}/assignees`, 'PUT', { assigneeIds: [initial.candidate.userId] }, loadTicket.data.version);
        expect(assignedLoad.ok).toBe(true);
        const loadRows = await dbRead('tickets', { _id: new ObjectId(loadTicket.data.id) }, { activeAssigneeIds: 1, currentRoomId: 1 });
        expect(loadRows[0].activeAssigneeIds.map(String)).toEqual([initial.candidate.userId]);
        await expect(recommendationDialog(manager)).toContainText(initialName);
        expect(await dbRead('tickets', targetFilter(f), { ticketNumber: 1 })).toHaveLength(0);

        const stalePending = responseFor(manager, '/api/tickets');
        await recommendationDialog(manager).getByRole('button', { name: 'אישור שיוך ופרסום', exact: true }).click();
        const staleResponse = await stalePending;
        expect(staleResponse.status()).toBe(409);
        const staleBody = await staleResponse.json();
        expect(staleBody.error.code).toBe('ASSIGNMENT_RECOMMENDATION_STALE');
        await expect(manager.getByText('ההמלצה השתנתה. הפנייה לא נוצרה. יש ללחוץ על פרסום ולקבל המלצה ואישור חדשים.', { exact: true }).first()).toBeVisible();
        await expect(manager.getByRole('textbox', { name: 'שם הלקוח', exact: true })).toHaveValue(f.label);
        await expect(manager.locator('main textarea').first()).toHaveValue(`תיאור ${f.label}`);
        expect(await dbRead('tickets', targetFilter(f), { ticketNumber: 1 })).toHaveLength(0);
        expect(await dbRead('tickets', { currentRoomId: new ObjectId(f.room.id) }, { ticketNumber: 1 })).toHaveLength(1);
        expect(await dbRead('ticketAssignments', { roomId: new ObjectId(f.room.id), isActive: true }, { userId: 1, ticketId: 1 })).toHaveLength(1);
        expect(creationRequests).toHaveLength(1);
        await shot(manager, `FORM-09-stale-${f.room.id}-rejected`);

        const refreshed = await recommendFromUi(manager);
        expect(refreshed.candidate.userId).toBe(candidateIds[1]); expect(refreshed.candidate.total).toBe(0);
        await expect(recommendationDialog(manager)).toContainText(f.users.find(user => user.id === candidateIds[1]).name);
        // Merely refreshing the suggestion must never create/assign the draft.
        expect(await dbRead('tickets', targetFilter(f), { ticketNumber: 1 })).toHaveLength(0);
        expect(creationRequests).toHaveLength(1);
        const finalPending = responseFor(manager, '/api/tickets');
        await recommendationDialog(manager).getByRole('button', { name: 'אישור שיוך ופרסום', exact: true }).click();
        const ticket = await created(await finalPending);
        expect(ticket.activeAssigneeIds).toEqual([candidateIds[1]]);
        const fresh = await api(manager, `/api/tickets/${ticket.id}`);
        expect(fresh.ok).toBe(true); expect(fresh.data.activeAssigneeIds).toEqual([candidateIds[1]]);
        const persisted = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { ticketNumber: 1, activeAssigneeIds: 1, fieldValues: 1, status: 1 });
        expect(persisted[0].activeAssigneeIds.map(String)).toEqual([candidateIds[1]]);
        const assignments = await dbRead('ticketAssignments', { ticketId: new ObjectId(ticket.id), isActive: true }, { userId: 1, ticketId: 1, assignmentSource: 1 });
        expect(assignments).toHaveLength(1); expect(String(assignments[0].userId)).toBe(candidateIds[1]);
        expect(creationRequests).toHaveLength(2); expect(creationRequests.every(request => request.hasConfirmation)).toBe(true);
        await dismissPostPublicationAssignment(manager);
        await manager.reload(); await enterRoom(manager, f.room.name);
        const modal = await openTicket(manager, ticket);
        await expect(modal).toContainText(`תיאור ${f.label}`);
        await shot(manager, `FORM-09-stale-${ticket.id}-reloaded`);
        record(`FORM-09-stale-${ticket.id}`, {
            roomId: f.room.id, ticketId: ticket.id, actorRole: 'ROOM_MANAGER',
            initialCandidate: initial.candidate, refreshedCandidate: refreshed.candidate,
            workloadTicketId: loadTicket.data.id, loadRows, staleStatus: staleResponse.status(),
            staleCode: staleBody.error.code, staleAttemptCreatedNoTicket: true,
            draftRetained: true, explicitFreshConfirmation: true, creationRequests,
            persisted, assignments, freshReadAndReload: true, faultInjection: null
        });
    } finally { await context.close(); }
});
