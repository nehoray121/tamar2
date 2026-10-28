'use strict';
// Independent database-free confirmation. Construct and validate actual model
// documents only; no save, query, connection, middleware, or authorization claim.
const test = require('node:test');
const assert = require('node:assert/strict');
const AccessRequest = require('../../../tamar-server/src/modules/accessRequests/models/AccessRequest.js');
const { assertHierarchyReferences } = require('../../../tamar-server/src/shared/auth/policy/validators.js');
const ids = { system: '610000000000000000000001', environment: '610000000000000000000002', sub: '610000000000000000000003', room: '610000000000000000000004' };
const make = (environment, sub = false) => new AccessRequest({
  requesterIdentitySnapshot: { provider: 'independent-unit', subject: 'synthetic', personalNumber: '009130991' },
  requestType: 'INITIAL_ACCESS', requestedRole: environment ? 'ENVIRONMENT_ADMIN' : 'ROOM_USER',
  requestedScopeType: environment ? 'ENVIRONMENT' : 'ROOM', requestedScopeId: environment ? ids.environment : ids.room,
  systemId: ids.system, environmentId: ids.environment,
  ...(!environment || sub ? { subEnvironmentId: ids.sub } : {}),
  ...(!environment ? { roomId: ids.room } : {})
});

test('ROOM_USER actual document validation succeeds without any database', async () => {
  await assert.doesNotReject(make(false).validate());
});

test('canonical ENVIRONMENT_ADMIN scope must remain valid in the actual AccessRequest schema', async t => {
  const document = make(true);
  assert.doesNotThrow(() => assertHierarchyReferences({ role: document.requestedRole, scopeType: document.requestedScopeType,
    scopeId: document.requestedScopeId, systemId: document.systemId, environmentId: document.environmentId }));
  try { await document.validate(); } catch (error) {
    t.diagnostic(JSON.stringify({ name: error.name, message: error.message, paths: Object.keys(error.errors || {}) }));
    throw error;
  }
});

test('adding the schema-required child to Environment scope fails actual pre-validation', async t => {
  await assert.rejects(make(true, true).validate(), error => {
    t.diagnostic(JSON.stringify({ name: error.name, code: error.code, message: error.message }));
    return error.code === 'INVALID_SCOPE_REFERENCE' || /ENVIRONMENT scope references are inconsistent/.test(error.message);
  });
});
