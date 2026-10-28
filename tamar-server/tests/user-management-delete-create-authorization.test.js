const test = require('node:test');
const assert = require('node:assert/strict');
const { canManage } = require('../src/modules/users/services/UserDeletionService.js');
const row = (role, systemId = 's1', environmentId = 'e1', subEnvironmentId = 'se1', roomId = 'r1') => ({ role, systemId, environmentId, subEnvironmentId, roomId });
const access = (...memberships) => ({ isActive: true, global: false, memberships });

test('independent deletion authorization: system authority does not cross systems', () => {
  assert.equal(canManage(access(row('SUPER_ADMIN')), row('ROOM_USER')), true);
  assert.equal(canManage(access(row('SUPER_ADMIN')), row('ROOM_USER', 's2')), false);
});
test('independent deletion authorization: room manager handles only room users within that room', () => {
  const actor = access(row('ROOM_MANAGER'));
  assert.equal(canManage(actor, row('ROOM_USER')), true);
  assert.equal(canManage(actor, row('ROOM_MANAGER')), false);
  assert.equal(canManage(actor, row('ROOM_USER', 's1', 'e1', 'se1', 'r2')), false);
});
test('independent deletion authorization: environment and subenvironment managers remain bounded', () => {
  assert.equal(canManage(access(row('ENVIRONMENT_ADMIN')), row('ROOM_MANAGER')), true);
  assert.equal(canManage(access(row('ENVIRONMENT_ADMIN')), row('ROOM_USER', 's1', 'e2')), false);
  assert.equal(canManage(access(row('SYSTEM_ADMIN')), row('ROOM_MANAGER')), true);
  assert.equal(canManage(access(row('SYSTEM_ADMIN')), row('ROOM_USER', 's1', 'e1', 'se2')), false);
  assert.equal(canManage(access(row('SYSTEM_ADMIN')), row('ENVIRONMENT_ADMIN')), false);
});
test('independent deletion authorization: displayed role cannot provide authority', () => {
  assert.equal(canManage({ primaryRole: 'SUPER_ADMIN', global: true, memberships: [] }, row('ROOM_USER')), false);
  assert.equal(canManage(access(row('ROOM_USER')), row('ROOM_USER')), false);
});
test('independent deletion authorization: every membership needs coverage, including revoked history', () => {
  const actor = access(row('ROOM_MANAGER'));
  const memberships = [row('ROOM_USER'), { ...row('ROOM_USER', 's1', 'e1', 'se1', 'r2'), isActive: false }];
  assert.equal(memberships.every(target => canManage(actor, target)), false);
  assert.equal(memberships.every(target => canManage(access(row('SUPER_ADMIN')), target)), true);
});
