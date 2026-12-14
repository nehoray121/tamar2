const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sourceRoots = [
    path.join(root, 'tamar-front/src'),
    path.join(root, 'tamar-server', 'src')
];
const requiredDocs = [
    'docs/real-data-integration.md',
    'docs/real-data-verification-matrix.md'
];
const requiredDocumentationMarkers = new Map([
    ['docs/real-data-integration.md', ['GET /api/dashboard', 'GET /api/control-center']],
    ['docs/real-data-verification-matrix.md', ['GET /api/dashboard', 'GET /api/control-center']]
]);
// Draft persistence retains one store: async load plus synchronous teardown commit.
const expectedBrowserStorageCounts = new Map([
    // Actor/room/ticket-scoped unsaved edit draft only; restored after API authorization.
    ['tamar-front/src/pages/TicketListPage/TicketModal.jsx', 4],
    // On a mode/origin change discard the old session and room selection.
    ['tamar-front/src/features/auth/runtimeAuthentication.js', 7],
    ['tamar-front/src/features/auth/local/localDevelopmentAuth.js', 3],
    // Tab-scoped logout marker only; no token, user profile or authorization.
    ['tamar-front/src/features/auth/organizationalAuthentication.js', 2],
    ['tamar-front/src/features/dashboard/utils/dashboard.utils.js', 2],
    ['tamar-front/src/features/dashboard/utils/dashboardDrilldown.js', 7],
    ['tamar-front/src/features/inquiries/services/inquiryDraftRepository.js', 5],
    ['tamar-front/src/features/theme/ThemeContext.jsx', 2],
    // Per-user acknowledgement of the learning invitation.
    ['tamar-front/src/features/learning/welcomeChoice.js', 2],
    // A room preference per personal number, validated against server access.
    ['tamar-front/src/features/rooms/services/lastRoomStorage.js', 3],
    ['tamar-front/src/store/session.store.js', 3]
]);
const expectedDateNowCounts = new Map([
    // Validate signed token issue time; never synthesize business identifiers.
    ['tamar-server/src/shared/auth/AccessTokenVerifier.js', 1],
    // Issuer and session expiry calculations for the supported authentication modes.
    ['tamar-server/src/shared/auth/SharePointProofService.js', 1],
    ['tamar-server/src/shared/auth/SharePointSessionService.js', 2],
    // Signed external person's issued-at and expiry bounds, including presence
    // reconciliation; never requester/ticket identity or fabricated activity.
    ['tamar-server/src/modules/itzi/ExternalUserIdentityVerifier.js', 2],
    // IIS approval and profile expiry use the clock of the server.
    ['tamar-server/src/modules/itzi/http/iisNativeConnection.js', 1],
    ['tamar-server/src/modules/itzi/iisNativeDirectory.js', 1],
    // Schedule an authorized server-count refresh at its lease expiry; the
    // browser does not manufacture counts or business timestamps.
    ['tamar-front/src/features/itzi/operations/OperationsActivity.jsx', 1],
    // Credential-scoped request rate window; never source timestamps or IDs.
    ['tamar-server/src/modules/itzi/ItziService.js', 1],
    // Permanent-deletion confirmation expiry only; never account identity.
    ['tamar-server/src/modules/users/services/UserDeletionService.js', 2],
    // Signed manager recommendation expiry only; never synthetic ticket identity.
    ['tamar-server/src/modules/tickets/services/CreationAssignmentService.js', 2],
    ['tamar-front/src/features/dashboard/utils/dashboardDrilldown.js', 3],
    ['tamar-front/src/features/inquiries/services/draftAutosaver.js', 1],
    ['tamar-front/src/features/inquiries/services/inquiryDraftRepository.js', 2],
    ['tamar-front/src/features/notifications/notificationBus.js', 2],
    ['tamar-front/src/pages/DashboardPage/DashboardPage.jsx', 1],
    // Live-board wall clock, rotation/controls elapsed time; never ticket data or IDs.
    ['tamar-front/src/features/dashboard/live/LiveBoard.jsx', 6],
    // Age of the last successful authorized read for the connection indicator.
    ['tamar-front/src/features/dashboard/live/useLiveBoardData.js', 1],
    ['tamar-server/src/modules/sla/SlaService.js', 5],
    // Existing cycle budgets plus independent Environment cadence scheduling.
    ['tamar-server/src/modules/sla/SlaWorker.js', 6],
    // Migration lease renewal/checkpoint expiry; never business identity/data.
    ['tamar-server/src/infrastructure/database/migrations/engine.js', 2],
    ['tamar-server/src/modules/tickets/services/TicketService.js', 1],
    // Integration credential validity uses the current clock, never generated business data.
    ['tamar-server/src/modules/itzi/credentialExpiry.js', 2],
    ['tamar-server/src/modules/accessRequests/services/IdentityRequestThrottle.js', 1],
    ['tamar-server/src/infrastructure/socket/initializeSocket.js', 1]
]);
const expectedMathRandomCounts = new Map([
    ['tamar-front/src/features/dashboard/utils/dashboardDrilldown.js', 1],
    ['tamar-front/src/features/notifications/notificationBus.js', 1]
]);
const forbiddenFiles = [
    'tamar-front/src/features/dashboard/data/dashboard.mock.js',
    'tamar-front/src/features/users/data/mockUserManagementData.js',
    'tamar-front/src/features/users/data/mockUserDirectory.js',
    'tamar-front/src/features/tickets/data/tickets.mock.js',
    'tamar-front/src/features/tickets/data/mockRoomUsers.js',
    'tamar-front/src/features/tickets/data/mockInquiryOrganizationData.js',
    'tamar-front/src/features/tickets/services/legacyMyTasksService.js',
    'tamar-front/src/features/tickets/services/inquiryOrganizationService.js',
    'tamar-front/src/features/rooms/data/roomHierarchy.mock.js'
];

const normalize = (value) => value.split(path.sep).join('/');
const relative = (value) => normalize(path.relative(root, value));
const failures = [];

const walk = (directory) => {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            if (['__tests__', 'fixtures', 'node_modules', 'coverage', '.local-backups'].includes(entry.name)) return [];
            return walk(fullPath);
        }
        return /\.(?:c?js|jsx)$/u.test(entry.name) ? [fullPath] : [];
    });
};

for (const file of forbiddenFiles) {
    if (fs.existsSync(path.join(root, file))) failures.push(`${file}: forbidden production mock/prototype file exists`);
}

for (const fullPath of sourceRoots.flatMap(walk)) {
    const file = relative(fullPath);
    const source = fs.readFileSync(fullPath, 'utf8');
    const imports = [...source.matchAll(/(?:from\s+|import\s*\(|require\s*\()\s*['"]([^'"]+)['"]/gu)].map((match) => match[1]);

    for (const specifier of imports) {
        if (/(?:^|\/)(?:__tests__|fixtures?)(?:\/|$)/iu.test(specifier)) {
            failures.push(`${file}: production import references a test fixture (${specifier})`);
        }
        if (/(?:mock|fake|dummy|legacyMyTasksService|inquiryOrganizationService)/iu.test(specifier)) {
            failures.push(`${file}: production import references a mock/prototype source (${specifier})`);
        }
    }

    const mathRandomCount = (source.match(/\bMath\.random\s*\(/gu) || []).length;
    const dateNowCount = (source.match(/\bDate\.now\s*\(/gu) || []).length;
    const browserStorageCount = (source.match(/\b(?:localStorage|sessionStorage)\b/gu) || []).length;
    if (mathRandomCount !== (expectedMathRandomCounts.get(file) || 0)) {
        failures.push(`${file}: unexpected Math.random usage count (${mathRandomCount})`);
    }
    if (dateNowCount !== (expectedDateNowCounts.get(file) || 0)) {
        failures.push(`${file}: unexpected Date.now usage count (${dateNowCount})`);
    }
    if (browserStorageCount !== (expectedBrowserStorageCounts.get(file) || 0)) {
        failures.push(`${file}: unexpected browser-storage usage count (${browserStorageCount})`);
    }
    if (/(?:050-\d{7}|מנדיי|generateDashboardMockData|initialTickets|initialInquiryCategories|mockUserDirectory|mockRoomUsers|mockTasks)/u.test(source)) {
        failures.push(`${file}: known hardcoded business-data marker found`);
    }
    if (/catch\s*(?:\([^)]*\))?\s*\{[\s\S]{0,500}(?:mock|sampleTickets|fakeUsers|initialTickets)/iu.test(source)) {
        failures.push(`${file}: API failure path appears to activate mock fallback data`);
    }
}

for (const file of requiredDocs) {
    const fullPath = path.join(root, file);
    if (!fs.existsSync(fullPath)) failures.push(`${file}: required real-data document is missing`);
    else {
        const source = fs.readFileSync(fullPath, 'utf8');
        for (const marker of requiredDocumentationMarkers.get(file) || []) {
            if (!source.includes(marker)) failures.push(`${file}: canonical route marker is missing (${marker})`);
        }
    }
}

if (failures.length) {
    console.error('Real-data integration verification failed:');
    failures.forEach((failure) => console.error(`- ${failure}`));
    process.exitCode = 1;
} else {
    console.log('Real-data integration verification passed.');
}
