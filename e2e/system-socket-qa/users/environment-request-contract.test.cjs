'use strict';
// Database-free defect reproduction. Executes the actual HTTP handler's strict
// body parser and actual domain validator. Auth middleware is outside this unit
// boundary; this does not authenticate a browser, listen on a port, or alter it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const routes = require('../../../tamar-server/src/api/routes/accessRequests.routes.js');
const { assertHierarchyReferences } = require('../../../tamar-server/src/shared/auth/policy/validators.js');
const { REQUESTABLE_ROLES } = require('../../../tamar-server/src/shared/auth/policy/constants.js');
const ids = { system: '610000000000000000000001', environment: '610000000000000000000002', sub: '610000000000000000000003', room: '610000000000000000000004', request: '610000000000000000000005' };
const noop = (_req, _res, next) => next();
const scope = (role, includeSub = false) => ({ role, scopeType: role === 'ENVIRONMENT_ADMIN' ? 'ENVIRONMENT' : 'ROOM', scopeId: role === 'ENVIRONMENT_ADMIN' ? ids.environment : ids.room, systemId: ids.system, environmentId: ids.environment,
  ...(includeSub || role !== 'ENVIRONMENT_ADMIN' ? { subEnvironmentId: ids.sub } : {}), ...(role !== 'ENVIRONMENT_ADMIN' ? { roomId: ids.room } : {}) });
const requestBody = canonical => ({ requestType: 'INITIAL_ACCESS', requestedRole: canonical.role, requestedScopeType: canonical.scopeType, requestedScopeId: canonical.scopeId, systemId: canonical.systemId, environmentId: canonical.environmentId,
  ...(canonical.subEnvironmentId ? { subEnvironmentId: canonical.subEnvironmentId } : {}), ...(canonical.roomId ? { roomId: canonical.roomId } : {}) });
async function parseAtProductionHandler(body, approve = false) {
  let serviceInput;
  const router = routes({ authenticateAccessToken: noop, requireActiveUser: noop, requireEffectiveMembership: noop,
    requestThrottle: { assertAllowed() {} }, accessRequestService: {
      createAccessRequest: async input => { serviceInput = input; return { ...input, _id: ids.request }; },
      approveAccessRequest: async input => { serviceInput = input; return { ...input, _id: ids.request }; }
    }
  });
  const route = router.stack.find(layer => layer.route?.path === (approve ? '/:id/approve' : '/') && layer.route.methods.post).route;
  const handler = route.stack.at(-1).handle;
  const result = await new Promise(resolve => {
    const response = { status(code) { this.statusCode = code; return this; }, json(value) { resolve({ status: this.statusCode || 200, value }); } };
    handler({ body, params: { id: ids.request }, auth: { provider: 'unit-contract', subject: 'synthetic', personalNumber: '009130001' }, user: { _id: '610000000000000000000006' } }, response,
      error => resolve({ status: error.statusCode, code: error.code, message: error.message }));
  });
  return { ...result, serviceReached: !!serviceInput, serviceInput };
}
test('ROOM_USER control: supported Room request passes actual route parser and actual scope validator', async () => {
  const canonical = scope('ROOM_USER');
  assert.doesNotThrow(() => assertHierarchyReferences(canonical));
  const result = await parseAtProductionHandler(requestBody(canonical));
  assert.equal(result.status, 201); assert.equal(result.serviceReached, true);
});
test('ENVIRONMENT_ADMIN valid canonical request must reach service without a SubEnvironment field', async t => {
  assert(REQUESTABLE_ROLES.includes('ENVIRONMENT_ADMIN'));
  const canonical = scope('ENVIRONMENT_ADMIN'); assert.doesNotThrow(() => assertHierarchyReferences(canonical));
  const result = await parseAtProductionHandler(requestBody(canonical));
  t.diagnostic(JSON.stringify({ scope: canonical, observed: result }));
  assert.equal(result.status, 201, 'Advertised ENVIRONMENT_ADMIN request is rejected before the service because HTTP requires forbidden subEnvironmentId');
});
test('ENVIRONMENT_ADMIN request with contradictory child scope is rejected by HTTP and domain validation', async t => {
  const canonical = scope('ENVIRONMENT_ADMIN', true);
  const result = await parseAtProductionHandler(requestBody(canonical));
  t.diagnostic(JSON.stringify({ scope: canonical, observed: result }));
  assert.equal(result.status, 400);
  assert.equal(result.serviceReached, false);
  assert.throws(() => assertHierarchyReferences(canonical), /ENVIRONMENT scope references are inconsistent/);
});
test('ENVIRONMENT_ADMIN unchanged approval must accept canonical Environment scope at actual decision parser', async t => {
  const canonical = scope('ENVIRONMENT_ADMIN');
  const result = await parseAtProductionHandler({ approvedRole: canonical.role, approvedScopeType: canonical.scopeType, approvedScopeId: canonical.scopeId, systemId: canonical.systemId, environmentId: canonical.environmentId }, true);
  t.diagnostic(JSON.stringify({ observed: result }));
  assert.equal(result.status, 200, 'Unchanged advertised Environment-admin approval is rejected because decision parser requires forbidden subEnvironmentId');
});
