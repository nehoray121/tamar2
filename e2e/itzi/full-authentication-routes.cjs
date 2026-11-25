'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const express = require('../../tamar-server/node_modules/express');
const mounts = new WeakMap();
let observedApp;
const originalListen = express.application.listen;
express.application.listen = function (...args) { observedApp = this; return originalListen.apply(this, args); };
const originalUse = express.Router.prototype.use;
express.Router.prototype.use = function (...args) {
    const prefix = typeof args[0] === 'string' ? args[0] : '';
    for (const child of args.flat(Infinity)) if (typeof child === 'function' && child.stack) mounts.set(child, prefix);
    return originalUse.apply(this, args);
};
const { startAcceptanceBrowser, request, ok, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { routes: [], probes: [], conflicts: [], concurrency: {} };
const inventory = (router, prefix = '') => {
    for (const layer of router.stack || []) {
        if (layer.route) for (const method of Object.keys(layer.route.methods)) {
            for (const suffix of [layer.route.path].flat()) report.routes.push({ method: method.toUpperCase(), path: (prefix + suffix).replace(/\/+/g, '/').replace(/\/$/, '') || '/' });
        }
        else if (layer.handle?.stack) inventory(layer.handle, prefix + (mounts.get(layer.handle) || ''));
    }
};
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    try {
        inventory(observedApp.router);
        assert.ok(report.routes.length > 80, 'Runtime inventory unexpectedly incomplete');
        const roomId = id(env.fixture.rooms[0]);
        const values = { roomId, systemId: id(env.fixture.system), environmentId: id(env.fixture.environment), subEnvironmentId: id(env.fixture.subEnvironment) };
        for (const route of report.routes) {
            if (!route.path.startsWith('/api/') || route.path.startsWith('/api/health')) continue;
            const url = route.path.replace(/:([A-Za-z0-9_]+)/g, (_, key) => values[key] || '000000000000000000000001');
            const result = await request(env.runtime, url, { method: route.method, ...(!['GET', 'HEAD'].includes(route.method) ? { body: {} } : {}) });
            report.probes.push({ ...route, status: result.status, code: result.body?.error?.code });
            if (route.path.startsWith('/api/integrations/itzi/v2/') && result.status === 503) {
                report.probes.at(-1).limitation = 'Windows connection trust is not configured in this fixture; fail-closed service response, not an authentication pass.';
            } else assert.ok([401, 403].includes(result.status), `${route.method} ${route.path}: ${result.status}`);
        }
        const user = env.fixture.users.manager;
        const call = (url, options = {}) => request(env.runtime, url, { personalNumber: user.personalNumber, ...options });
        const fields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js')();
        const payload = { roomId, subject: 'Synthetic publish regression', description: 'Synthetic concurrent publish', priority: 'LOW', fieldValues: fields,
            clientRequestId: require('node:crypto').randomUUID() };
        const responses = await Promise.all(Array.from({ length: 8 }, () => call('/api/tickets', { method: 'POST', body: payload })));
        for (const response of responses) assert.ok([200, 201].includes(response.status), JSON.stringify(response.body));
        assert.equal(new Set(responses.map(response => ok(response).id)).size, 1);
        const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
        assert.equal(await Ticket.countDocuments({ description: payload.description }), 1);
        report.concurrency = { simultaneousWrites: 8, distinctTickets: 1, statuses: responses.map(response => response.status) };
        const mismatch = await call('/api/tickets', { method: 'POST', body: { ...payload, description: 'Altered content' } });
        assert.equal(mismatch.status, 409);
        assert.equal(mismatch.body.error.code, 'TICKET_CREATION_RETRY_MISMATCH');
        report.conflicts.push({ code: mismatch.body.error.code, status: 409 });
        const reservation = ok(await call('/api/tickets/number-reservations', { method: 'POST', body: { roomId } }));
        const Reservation = require('../../tamar-server/src/modules/tickets/models/TicketNumberReservation.js');
        // expiresAt is immutable: create an already expired synthetic allocation.
        const expiredReservation = await Reservation.create({ userId: user.id, systemId: id(env.fixture.system), roomId,
            sequenceNumber: reservation.sequenceNumber, ticketNumber: reservation.ticketNumber, expiresAt: new Date(Date.now() - 1000), consumedAt: null });
        const expired = await call('/api/tickets', { method: 'POST', body: { ...payload, clientRequestId: require('node:crypto').randomUUID(), reservationId: id(expiredReservation) } });
        assert.equal(expired.status, 409);
        assert.equal(expired.body.error.code, 'TICKET_NUMBER_RESERVATION_INVALID');
        report.conflicts.push({ code: expired.body.error.code, status: 409 });
        report.passed = true;
        console.log(JSON.stringify({ registered: report.routes.length, anonymousProbes: report.probes.length, conflicts: report.conflicts, concurrency: report.concurrency }));
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-routes.json'), JSON.stringify(report, null, 2)));
