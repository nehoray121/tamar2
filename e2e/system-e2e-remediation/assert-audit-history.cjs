'use strict';

// The details dialog intentionally has no Change History tab. Keep the
// persistence/authorization assertions through the real fixture's read API.
async function assertAuditHistory({ page, modal, ticket, api, expect, events }) {
    await expect(modal.getByRole('button', { name: 'היסטוריית שינויים', exact: true })).toHaveCount(0);
    await expect(modal.getByRole('button', { name: 'הפנייה הנוכחית', exact: true })).toBeVisible();
    const history = await api(page, `/api/tickets/${ticket.id}/history?limit=100`);
    expect(history.ok, JSON.stringify(history)).toBe(true);
    expect(history.data.items.map(entry => entry.eventType)).toEqual(expect.arrayContaining(events));
    return history.data;
}

module.exports = { assertAuditHistory };
