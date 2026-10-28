'use strict';
// Read-only source/history inventory; writes only this agent's run evidence.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const run = read('e2e/system-socket-qa/active-run.json');
const original = read('artifacts/system-users-acceptance/20261011T080822138Z-fc6c173b/RESULTS.json');
const remediation = read('artifacts/user-audit-remediation/20261011T125002322Z-93008fe4/RESULTS.json');
const files = [
  'tamar-server/src/shared/auth/authorization/AuthorizationService.js',
  'tamar-server/src/shared/auth/authorization/HierarchyIntegrityService.js',
  'tamar-server/src/modules/users/services/UserManagementService.js',
  'tamar-server/src/modules/users/services/UserDeletionService.js',
  'tamar-server/src/modules/memberships/services/MembershipService.js',
  'tamar-server/src/modules/accessRequests/services/AccessRequestApprovalPolicy.js',
  'tamar-server/src/modules/accessRequests/services/AccessRequestService.js',
  'tamar-server/src/modules/accessRequests/models/AccessRequest.js',
  'tamar-server/src/shared/auth/policy/constants.js',
  'tamar-server/src/shared/auth/policy/validators.js',
  'tamar-server/src/api/routes/users.routes.js',
  'tamar-server/src/api/routes/accessRequests.routes.js',
  'tamar-front/src/features/superAdmin/components/UsersPermissionsTab.jsx',
  'tamar-front/src/features/users/hooks/useUserManagement.js',
  'tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx',
  'e2e/system-socket-qa/users/remaining-actions.spec.cjs',
  'e2e/system-socket-qa/users/connected-journey.spec.cjs',
  'e2e/system-socket-qa/users/environment-request-contract.test.cjs'
];
const hashes = files.map(file => ({ file, sha256: createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex') }));
const priorGaps = original.remainingGaps.gaps.filter(gap => !['GAP-LIMITS', 'GAP-AUTH-EXPIRY-LIMIT'].includes(gap.id));
const actions = original.userActions.map(row => ({
  id: row.id, surface: row.surface, action: row.action,
  actorRoleScope: row.actorRoleScope, targetStateScope: row.targetStateScope,
  status: ['U.STATUS.UI','U.MEMBERSHIP.CHANGE','U.LIST.SORT.SIZE.UI'].includes(row.id) ? 'NOT_APPLICABLE' : 'BLOCKED',
  reason: ['U.STATUS.UI','U.MEMBERSHIP.CHANGE','U.LIST.SORT.SIZE.UI'].includes(row.id)
    ? ({'U.STATUS.UI':'No activate/deactivate control exists; supported API is separate.','U.MEMBERSHIP.CHANGE':'No membership PATCH exists; use authorized add/remove.','U.LIST.SORT.SIZE.UI':'No exposed user-selectable sorting/page-size controls.'}[row.id])
    : 'Fresh disposable MongoDB launch is blocked by Windows Application Control; no current normal-auth runtime execution.',
  proposedCurrentCases: row.browserEvidence.map(test => test.scenarioId),
  originalUntestedVariants: row.untestedVariants,
  sourceCorrection: row.id === 'U.LIST.CONTROL' ? 'Current source is server-side search/primaryRole/status and fixed five-item server page; original first100/local filtering description is obsolete.' : null,
  historyOnly: { productOutcome: row.productOutcome, coverageOutcome: row.coverageOutcome, findings: row.findingIds }
}));
const finding = {
  id: 'SQA-USERS-F01', severity: 'P2', status: 'FAIL', confidence: 'CONFIRMED_AT_PRODUCTION_CONTRACT_BOUNDARY',
  title: 'Advertised ENVIRONMENT_ADMIN Access Request has an unsatisfiable scope contract',
  impact: 'The supported API cannot create an Environment-administrator access request or accept unchanged Environment-administrator approval. No privilege escalation is claimed; this blocks an advertised requestable role.',
  reproduced: [
    'REQUESTABLE_ROLES explicitly contains ENVIRONMENT_ADMIN.',
    'Valid ENVIRONMENT scope omits subEnvironmentId. Actual POST handler returns400 VALIDATION_ERROR: subEnvironmentId must be a valid identifier, before service invocation.',
    'Supplying subEnvironmentId satisfies the route parser but actual assertHierarchyReferences rejects it: ENVIRONMENT scope references are inconsistent.',
    'Actual unchanged-approval handler also rejects canonical Environment scope400 because its parser requires subEnvironmentId.',
    'Source additionally marks AccessRequest.subEnvironmentId required unconditionally, so changing only HTTP parsing would remain incomplete.'
  ],
  sources: ['tamar-server/src/domain/access/constants.js:31','tamar-server/src/routes/accessRequests.routes.js:55','tamar-server/src/routes/accessRequests.routes.js:69','tamar-server/src/domain/access/validators.js:101','tamar-server/src/models/AccessRequest.js:37'],
  evidence: ['agents/users-contract-01.log','agents/users-contract-01.json','e2e/system-socket-qa/users/environment-request-contract.test.cjs'],
  execution: { tests: 4, pass: 1, fail: 3, exitCode: 1, noAutomaticRetry: true },
  boundary: 'Production route handlers and production domain validator invoked directly as database-free units; service is a capture stub. Middleware/authentication and actual HTTP browser/database workflow were not executed. ROOM_USER control passes. No live authentication policy changed.',
  proposalOnly: 'Make subEnvironmentId optional or required conditionally by scope in request/decision parsing and AccessRequest schema; preserve strict canonical lineage validation. Add normal authenticated ENVIRONMENT_ADMIN request/approval/downgrade plus malformed-lineage integration coverage. Implementation requires new user approval.'
};
const output = {
  runId: run.runId, agent: 'users_qa', at: new Date().toISOString(), status: 'PARTIAL',
  historyBoundary: { originalRun: original.runId, reportedRemediation: remediation.status, reportedRemediationFindings: remediation.closureMatrix.map(row => ({ id: row.id, priorStatus: row.status })), inheritedPasses: 0 },
  currentSourceHashes: hashes,
  roleScopeMatrix: original.roleScopeMatrix.map(row => ({ ...row, sourceExpectationOnly: true, currentRuntimeStatus: 'BLOCKED' })),
  actionMatrix: actions,
  previousGaps: priorGaps.map(row => ({ id: row.id, previousStatus: row.status, remaining: row.remaining })),
  newBrowserCases: [
    { id: 'SQA-USERS-JOURNEY', purpose: 'Mandatory real UI account→normal login→assigned ticket→My Tasks→chat→UI membership revoke→existing HTTP denial and actual app socket event isolation→retained history', actorCount: 3, status: 'BLOCKED', note: 'Passive app WebSocket frames from all three sessions; one post-revoke committed message received by authorized operator and absent at revoked client for bounded750ms. Separate account deletion remains separate test.' },
    { id: 'SQA-USERS-REVIEW', purpose: 'All five reviewer roles: unchanged ordinary/manager approvals, room boundary denials, rejection/cancel, fresh persistence and reload', status: 'BLOCKED', note: 'API actions in normally authenticated browsers; not mislabeled as UI review interactions.' },
    { id: 'SQA-USERS-MEMBERSHIP-RACES', purpose: 'Distinct admins grant same membership200/409, revoke same membership200/404, competing exact Room-manager removals200/403', status: 'BLOCKED' },
    { id: 'SQA-USERS-CONFIRMATION', purpose: 'Tampered/cross-actor confirmation409, concurrent original replay200/200 one receipt, foreign replay409, DB absence/reload', status: 'BLOCKED' },
    { id: 'SQA-USERS-ASSIGN-DELETE', purpose: 'Three bounded simultaneous assignment/deletion pairs; only allowed serializable outcomes, fresh-confirmation recovery, retained ticket/history and no active dangling assignee', status: 'BLOCKED' }
  ],
  existingBrowserSelection: ['SUA-AUTH-01..06','SUA-ACCESS-ERROR-01','ULC-01..15','ULC-26','ULC-27','QA-USERS-376','QA-OFFPAGE-JOURNEY','QA-DELIVERED-LATE','QA-DIRTY-CONCURRENCY','QA-CREATE-ROLE-SCOPE','QA-EMAIL-RETRY (user profile email only)'],
  existingCurrentSourceCoverageForInactiveScopes: { file: 'tamar-server/tests/phase3a-authorization.integration.test.js', cases: ['Parent deactivation removes descendant access and reactivation restores it','Inactive or archived scope grants no effective access','Access Request rejects inactive, archived and cross-System scopes','Membership assignment rejects inconsistent lineage and inactive parent chain'], currentStatus: 'BLOCKED', note: 'Real Mongo integration required; source inspection alone is not current PASS.' },
  findings: [finding],
  localExecution: [
    { command: 'node --check each of three new test files', status: 'PASS', boundary: 'Syntax only; no browser or DB claims' },
    { command: 'playwright --list --grep SQA-USERS with shared broad config', status: 'FAIL', exitCode: 1, evidence: 'agents/users-discovery-01.log', cause: 'Unrelated older helpers require absent runtime.json even in enumeration. No product/browser test ran.' },
    { command: 'playwright --list system-socket-qa/users/.*spec.cjs with explicit enumeration mode', status: 'PASS', exitCode: 0, testsDiscovered: 5, files: 2, evidence: 'agents/users-discovery-02.log', boundary: 'Discovery only; no browser/DB connection' },
    { command: 'node --test --test-reporter=tap e2e/system-socket-qa/users/environment-request-contract.test.cjs', status: 'FAIL', exitCode: 1, tests: 4, pass: 1, fail: 3, evidence: 'agents/users-contract-01.log' }
  ],
  remaining: ['All current browser/database outcomes remain BLOCKED until approved disposable replica set is available.', 'Cross-Environment socket cases owned by socket agent, not merged into same uninterrupted one-Room UI journey.', 'Every actor/scope/state cross-product is not exhaustively authored or executed.', 'Wall-clock five-minute confirmation expiry, actual UI receipt replay after loss, fault injection through normal UI, and all create/search maximum boundaries remain unexecuted.'],
  safety: { productionEdits: 0, regularMongoConnections: 0, realAdministratorUsed: false, customerEmailTests: false, smtpTests: false, commits: false, customerEmailBoundary: 'Profile email is distinct. Journey uses normal ticket creation/chat without customer email input/status or delivery assertions.' }
};
const destination = path.join(run.output, 'agents/users-inventory.json');
fs.writeFileSync(destination, JSON.stringify(output, null, 2));
console.log(JSON.stringify({ destination, actions: actions.length, roles: output.roleScopeMatrix.length, browserTests: output.newBrowserCases.length, confirmedContractFindings: 1, inheritedPasses: 0 }));
