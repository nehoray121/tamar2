const { randomUUID } = require('node:crypto');
const {
  test, expect, runtime, login, fresh, dbRead, record, shot, expectDenied
} = require('./authorization/helpers.cjs');

test('[SUA-ACCESS-ERROR-01] duplicate pending access request explains the conflict and preserves the draft', async ({ page }) => {
  const evidenceName = `SUA-ACCESS-ERROR-01-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const reason = `Duplicate access explanation ${randomUUID()}`;
  const observations = {
    scenarioId: 'SUA-ACCESS-ERROR-01',
    actor: 'Fresh normal local-auth identity with no application membership',
    target: { requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: runtime.ids.roomA },
    expected: { firstStatus: 201, duplicateStatus: 409, duplicateCode: 'ACCESS_REQUEST_DUPLICATE',
      explanation: 'An equivalent access request is already pending; not an unrelated board error',
      draftPreserved: true, pendingRequestCount: 1 },
    sourceInference: [
      'tamar-server/src/services/accessRequests/AccessRequestService.js:54-60 rejects equivalent pending requests with ACCESS_REQUEST_DUPLICATE',
      'tamar-front/src/features/accessRequests/api/accessRequestsApi.js uses the shared authenticatedHttpClient without an access-specific error adapter',
      'tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js:28,61-63 defaults to toBoardApiError and notifies its message',
      'tamar-front/src/features/tickets/boards/api/boardApiErrors.js:36-46 has no duplicate-access mapping and falls back to board wording',
      'tamar-front/src/pages/AccessRequestsPage/AccessRequestsPage.jsx:179-185 clears the reason only after success and displays submitError.message'
    ],
    steps: []
  };
  const save = step => { observations.steps.push({ at: new Date().toISOString(), ...step }); record(evidenceName, observations); };
  await login(page, fresh());
  const heading = page.getByRole('heading', { name: 'בקשת גישה לחדר', exact: true });
  await expect(heading).toBeVisible();
  const selects = [
    ['מערכת', runtime.ids.system], ['סביבה', runtime.ids.environment],
    ['תת־סביבה', runtime.ids.subEnvironment], ['חדר', runtime.ids.roomA], ['תפקיד', 'ROOM_USER']
  ];
  for (const [label, value] of selects) {
    const control = page.getByRole('combobox', { name: label, exact: true });
    if (await control.inputValue() !== value) await control.selectOption(value);
    await expect(control).toHaveValue(value);
  }
  const draft = page.getByRole('textbox', { name: 'סיבת הבקשה (אופציונלי)', exact: true });
  const submit = page.getByRole('button', { name: 'שליחת בקשה', exact: true });
  const requestResponse = () => page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/access-requests' && response.request().method() === 'POST');
  await draft.fill(reason);
  let pendingResponse = requestResponse();
  await submit.click();
  const first = await pendingResponse;
  const firstBody = await first.json();
  save({ action: 'First real UI request', status: first.status(), code: firstBody.error?.code,
    requestId: firstBody.data?.id, requestStatus: firstBody.data?.status, reason });
  expect(first.status()).toBe(201);
  const requestId = firstBody.data.id;
  const article = page.locator('article').filter({ hasText: reason });
  await expect(article).toHaveCount(1);
  await expect(article).toContainText('ממתינה לאישור');
  await expect(submit).toBeEnabled();
  await expect(draft).toHaveValue('');
  const projection = { _id: 1, requesterUserId: 1, requestedRole: 1, requestedScopeType: 1,
    requestedScopeId: 1, status: 1, reason: 1, createdAt: 1, updatedAt: 1 };
  const before = await dbRead('accessRequests', { reason }, projection);
  save({ action: 'Persistence before duplicate', rows: before });
  expect(before).toHaveLength(1);
  expect(String(before[0]._id)).toBe(requestId);

  await draft.fill(reason);
  expectDenied(page, 'POST', '/api/access-requests', 409, 'Equivalent pending access request duplicate');
  pendingResponse = requestResponse();
  await submit.click();
  const duplicate = await pendingResponse;
  const duplicateBody = await duplicate.json();
  save({ action: 'Duplicate real UI request', status: duplicate.status(),
    code: duplicateBody.error?.code, serverMessage: duplicateBody.error?.message });
  // Complete draft and physical-persistence evidence before the UX assertion.
  await expect(submit).toBeEnabled();
  const after = await dbRead('accessRequests', { reason }, projection);
  const selectedValues = {};
  for (const [label] of selects) selectedValues[label] = await page.getByRole('combobox', { name: label, exact: true }).inputValue();
  // The page's inline error is the direct div after its header (the source has no role=alert).
  const inlineError = heading.locator('..').locator('..').locator(':scope > div');
  const inlineMessages = await inlineError.allTextContents();
  const draftValue = await draft.inputValue();
  save({ action: 'Duplicate rendered result and persistence', inlineMessages, draftValue, selectedValues,
    pendingArticles: await article.count(), before, after,
    productOutcome: inlineMessages.some(message => message.includes('לא ניתן להשלים את הפעולה בלוח.'))
      ? 'FAIL: unrelated board error shown for duplicate access request' : 'Awaiting semantic assertions' });
  await shot(page, `${evidenceName}-duplicate-result`);

  expect(duplicate.status()).toBe(409);
  expect(duplicateBody.error?.code).toBe('ACCESS_REQUEST_DUPLICATE');
  expect(draftValue).toBe(reason);
  for (const [label, value] of selects) expect(selectedValues[label], `${label} draft preserved`).toBe(value);
  expect(after).toHaveLength(1);
  expect(after).toEqual(before);
  expect(after[0].status).toBe('PENDING');
  expect(after[0].requestedRole).toBe('ROOM_USER');
  expect(after[0].requestedScopeType).toBe('ROOM');
  expect(String(after[0].requestedScopeId)).toBe(runtime.ids.roomA);
  await expect(article).toHaveCount(1);
  save({ action: 'Duplicate guard, draft and unchanged physical request assertions', productOutcome: 'PASS' });

  // Assert semantic content, not an invented exact translation. Both domain and
  // already-pending explanation must be present in the actual inline error.
  const explanation = inlineMessages.join(' ');
  expect.soft(explanation, 'Duplicate error must identify access requests').toMatch(/בקשת גישה|בקשות גישה|access request/i);
  expect.soft(explanation, 'Duplicate error must explain an existing or pending request').toMatch(/כבר|קיימת|ממתינ|already|pending|duplicate/i);
  expect.soft(explanation, 'An access request conflict must not be labelled as a board failure').not.toContain('לא ניתן להשלים את הפעולה בלוח.');
});
