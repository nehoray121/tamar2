'use strict';
// Reproducible read-only source inventory. Writes only evidence under artifacts.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'artifacts/itzi-20261026');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const roots = ['tamar-front/src', 'tamar-front/tests', 'tamar-server/src', 'tamar-server/tests', 'e2e/itzi'];
const files = [];
function visit(relative) {
    const target = path.join(root, relative);
    if (!fs.existsSync(target)) return;
    const info = fs.lstatSync(target);
    if (info.isSymbolicLink()) throw Error(`Unexpected source symlink: ${relative}`);
    if (info.isDirectory()) {
        for (const entry of fs.readdirSync(target).sort()) visit(relative + '/' + entry);
    } else if (info.isFile()) files.push({ path: relative, bytes: info.size, sha256: hash(target) });
}
roots.forEach(visit);
visit('scripts/verify-real-data-integration.cjs');
visit('e2e/customer-email-notifications/browser.cjs');
for (const directory of ['', 'tamar-front', 'tamar-server']) {
    for (const name of ['package.json', 'package-lock.json']) visit(directory ? `${directory}/${name}` : name);
}
for (const name of fs.readdirSync(path.join(root, 'tamar-server/scripts')).filter(name => name.includes('itzi'))) visit(`tamar-server/scripts/${name}`);
for (const name of fs.readdirSync(path.join(root, 'docs')).filter(name => name.startsWith('itzi-') && name !== 'itzi-implementation-report.md' && name !== 'itzi-test-evidence.md' && name !== 'itzi-ui-parity.md')) visit(`docs/${name}`);
files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
const baseline = JSON.parse(fs.readFileSync(path.join(output, 'baseline-lock-hashes.json'), 'utf8').replace(/^\uFEFF/, ''));
const locks = baseline.map(item => ({ path: path.relative(root, item.Path).replaceAll('\\', '/'), before: item.Hash.toLowerCase(), after: hash(item.Path) }));
const result = {
    createdAt: new Date().toISOString(),
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    note: 'Checkout was already dirty. This manifest identifies actual tested source; HEAD alone does not identify it. Evidence/report prose is outside source digest.',
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    fileCount: files.length,
    sourceDigest: crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex'),
    lockfilesUnchangedFromTaskBaseline: locks.every(item => item.before === item.after),
    locks,
    files
};
fs.writeFileSync(path.join(output, 'final-source-sha256.json'), JSON.stringify(result, null, 2) + '\n');
const groups = {
    backend: JSON.parse(fs.readFileSync(path.join(output, 'backend-touched-files.json'), 'utf8').replace(/^\uFEFF/, '')),
    inbox: [
        'app/AppRoutes.jsx', 'components/layout/AppShell.jsx', 'store/session.store.js',
        'pages/IntakeRequestsPage/IntakeRequestsPage.jsx', 'pages/TicketListPage/TicketListPage.jsx', 'pages/TicketListPage/TicketModal.jsx',
        'features/itzi/api/itziApi.js', 'features/itzi/domain/intakePresentation.js', 'features/itzi/components/IntakeReviewDialog.jsx', 'features/itzi/hooks/useItziAvailability.js', 'features/itzi/itzi.css',
        'features/inquiries/layout/inquiryDetailLayout.js', 'features/tickets/components/InquiryListRow.jsx', 'features/tickets/hooks/useInquiryOrganization.js', 'features/tickets/services/bulkTableSelectionService.js',
        'features/tickets/boards/api/boardApiErrors.js', 'features/tickets/boards/api/boardQuerySerializer.js', 'features/tickets/boards/api/ticketBoardsApi.js',
        'features/tickets/boards/domain/boardTypes.js', 'features/tickets/boards/domain/boardItemAdapter.js', 'features/tickets/boards/hooks/useTicketBoard.js', 'features/tickets/boards/realtime/boardSocket.js',
        'features/itzi/__tests__/intake.test.js', 'features/tickets/boards/__tests__/boardSocketLifecycle.cjs', 'features/rooms/__tests__/environmentRoomNavigation.test.js'
    ].map(file => 'tamar-front/src/' + file),
    adminAndFields: [
        'tamar-server/src/modules/itzi/managedFields.js', 'tamar-server/src/modules/settings/services/SettingsService.js', 'tamar-server/src/modules/organization/services/RoomFieldCopyService.js',
        'tamar-server/tests/itzi-managed-fields.unit.test.cjs', 'tamar-front/src/features/settings/services/settingsRepository.js', 'tamar-front/src/features/settings/hooks/useRoomSettings.js',
        'tamar-front/src/pages/SettingsPage/SettingsPage.jsx', 'tamar-front/src/features/settings/components/CentralFieldEditor.jsx', 'tamar-front/src/features/settings/components/InquiryLayoutBuilder.jsx',
        'tamar-front/src/features/superAdmin/components/ItziEnvironmentSettings.jsx', 'tamar-front/src/features/superAdmin/components/OrganizationTab.jsx',
        'tamar-front/src/features/superAdmin/__tests__/organizationPresentation.test.cjs', 'scripts/verify-real-data-integration.cjs'
    ],
    qaAndDelivery: [
        ...fs.readdirSync(path.join(root, 'e2e/itzi')).filter(name => name.endsWith('.cjs')).map(name => 'e2e/itzi/' + name),
        ...fs.readdirSync(path.join(root, 'tamar-server/tests')).filter(name => name.startsWith('itzi-')).map(name => 'tamar-server/tests/' + name),
        'tamar-server/tests/multi-db-independent-factory.integration.test.js', 'tamar-server/tests/multi-db-migration.integration.test.js',
        'tamar-server/tests/customer-notification-integration.test.js', 'e2e/customer-email-notifications/browser.cjs',
        'docs/itzi-implementation-contract.md', 'docs/itzi-implementation-report.md', 'docs/itzi-test-evidence.md', 'docs/itzi-ui-parity.md', 'docs/itzi-client-handoff.md'
    ]
};
const listed = new Set();
const implementation = { createdAt: result.createdAt, gitHead: result.gitHead, groups: {} };
for (const [group, paths] of Object.entries(groups)) {
    implementation.groups[group] = paths.filter(relative => !listed.has(relative)).map(relative => {
        listed.add(relative);
        return { path: relative, sha256: hash(path.join(root, relative)) };
    });
}
implementation.fileCount = listed.size;
fs.writeFileSync(path.join(output, 'implemented-files.json'), JSON.stringify(implementation, null, 2) + '\n');
console.log(JSON.stringify({ gitHead: result.gitHead, fileCount: files.length, sourceDigest: result.sourceDigest, lockfilesUnchangedFromTaskBaseline: result.lockfilesUnchangedFromTaskBaseline }));
if (!result.lockfilesUnchangedFromTaskBaseline) process.exitCode = 1;
