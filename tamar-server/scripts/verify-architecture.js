const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const executableRoots = ['src', 'tests', 'scripts'];
const routeRoot = path.join(projectRoot, 'src', 'api', 'routes');
// These dedicated adapters moved into the IT-Zi module. Other modules retain
// the existing HTTP boundary; this is not a general exception for business code.
const itziHttpRoutes = new Set([
    'src/modules/itzi/http/itzi.routes.js',
    'src/modules/itzi/http/itziOperations.routes.js'
]);
const itziHttpController = 'src/modules/itzi/http/ItziOperationsController.js';
const emailIntegrationFile = 'src/modules/customerNotifications/integrations/emailIntegration.js';
const emailWorkerFile = 'src/modules/customerNotifications/CustomerNotificationWorker.js';
const migrationValidatorAlias = 'src/modules/itzi/operationsActivityValidators.js';
const allowedDynamicJoseImports = new Set([
    'src/shared/auth/AccessTokenVerifier.js',
    'src/modules/itzi/ExternalUserIdentityVerifier.js',
    'tests/local-auth.unit.test.js',
    'tests/helpers/authFixture.js',
    'tests/phase5r-commonjs-routes.test.js',
    'scripts/check-deployment.js',
    'scripts/smoke-test.js',
    'scripts/local-auth/server.js'
]);
const sourceDirectories = ['api', 'config', 'infrastructure', 'modules', 'shared'];
const topologyPath = 'src/infrastructure/database/topology.js';
const factoryPath = 'src/infrastructure/database/modelFactory.js';
// These are the existing schema entry points, not new registrations. Topology
// loads them lazily, after modelFactory has exported its shared definition map.
const modelCatalog = [
    'modules/users/models/User.js',
    'modules/memberships/models/OrganizationMembership.js',
    'modules/accessRequests/models/AccessRequest.js',
    'modules/learning/LearningProgress.js',
    'modules/users/models/UserLifecycleLock.js',
    'modules/users/models/UserDeletionReceipt.js',
    'modules/users/models/DeletedUserIdentity.js',
    'modules/users/models/RevokedAccessSession.js',
    'modules/organization/models/System.js',
    'modules/organization/models/Environment.js',
    'modules/organization/models/SubEnvironment.js',
    'modules/organization/models/Room.js',
    'modules/settings/models/OrganizationSetting.js',
    'modules/tickets/models/Ticket.js',
    'modules/tickets/models/TicketAssignment.js',
    'modules/tickets/models/TicketHistory.js',
    'modules/tickets/models/TicketSequence.js',
    'modules/tickets/models/TicketNumberReservation.js',
    'modules/tickets/transfers/models/TicketTransfer.js',
    'modules/tickets/messages/models/TicketMessage.js',
    'modules/tickets/boards/models/TicketBoardCategory.js',
    'modules/tickets/boards/models/TicketBoardItemState.js',
    'modules/sla/slaSchemas.js',
    'modules/customerNotifications/CustomerNotification.js',
    'modules/itzi/models.js',
    'modules/itzi/operations/operationsActivityModels.js',
    'modules/itzi/OperationsReport.js'
].map((file) => `src/${file}`);

function listFiles(directory, predicate) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const target = path.join(directory, entry.name);
        if (entry.isDirectory()) return listFiles(target, predicate);
        return entry.isFile() && predicate(target) ? [target] : [];
    });
}

function relative(file) {
    return path.relative(projectRoot, file).replaceAll('\\', '/');
}

function fail(errors, message) {
    errors.push(message);
}

function stronglyConnectedComponents(graph) {
    let nextIndex = 0;
    const indices = new Map();
    const lowLinks = new Map();
    const stack = [];
    const active = new Set();
    const components = [];
    function visit(file) {
        indices.set(file, nextIndex);
        lowLinks.set(file, nextIndex++);
        stack.push(file);
        active.add(file);
        for (const target of graph.get(file) || []) {
            if (!graph.has(target)) continue;
            if (!indices.has(target)) {
                visit(target);
                lowLinks.set(file, Math.min(lowLinks.get(file), lowLinks.get(target)));
            } else if (active.has(target)) {
                lowLinks.set(file, Math.min(lowLinks.get(file), indices.get(target)));
            }
        }
        if (lowLinks.get(file) !== indices.get(file)) return;
        const component = [];
        let member;
        do {
            member = stack.pop();
            active.delete(member);
            component.push(member);
        } while (member !== file);
        if (component.length > 1 || graph.get(file)?.has(file)) components.push(component.sort());
    }
    for (const file of graph.keys()) if (!indices.has(file)) visit(file);
    return components;
}

// Resolve files without loading source, opening connections or depending on the
// Windows filesystem's case-insensitive lookup. Every segment must match disk.
function resolveRelativeImport(file, specifier, errors, label, directoryEntries = new Map()) {
    const requested = path.resolve(path.dirname(file), specifier);
    const target = [requested, `${requested}.js`, `${requested}.json`, path.join(requested, 'index.js')]
        .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!target) {
        fail(errors, `Unresolved relative import in ${label}: ${specifier}`);
        return null;
    }
    const parsed = path.parse(target);
    let directory = parsed.root;
    for (const segment of target.slice(parsed.root.length).split(path.sep)) {
        // All checks in one inspection observe the same synchronous source
        // snapshot. Cache directory listings per inspection, not across calls:
        // Windows Temp can contain thousands of unrelated entries, and reading
        // every ancestor for every import otherwise exhausts runtime test time.
        if (!directoryEntries.has(directory)) directoryEntries.set(directory, fs.readdirSync(directory));
        const names = directoryEntries.get(directory);
        if (!names.includes(segment)) {
            fail(errors, `Import path casing mismatch in ${label}: ${specifier}`);
            return null;
        }
        directory = path.join(directory, segment);
    }
    return target;
}

function inspectSourceLayout(root = projectRoot) {
    const errors = [];
    const directoryEntries = new Map();
    const sourceRoot = path.join(root, 'src');
    const rel = (file) => path.relative(root, file).replaceAll('\\', '/');
    const entries = fs.readdirSync(sourceRoot, { withFileTypes: true });
    const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    if (JSON.stringify(directories) !== JSON.stringify(sourceDirectories)) {
        fail(errors, `Backend src must contain exactly five directories (${sourceDirectories.join(', ')}); found ${directories.join(', ')}`);
    }
    for (const entry of entries.filter((item) => !item.isDirectory())) {
        if (!entry.isFile() || !['app.js', 'server.js'].includes(entry.name)) {
            fail(errors, `Unexpected source-root entry: ${entry.name}`);
        }
    }
    for (const entry of ['app.js', 'server.js']) {
        if (!entries.some((item) => item.isFile() && item.name === entry)) fail(errors, `Missing source entry point: ${entry}`);
    }
    const files = listFiles(sourceRoot, (file) => /\.(?:js|cjs)$/.test(file));
    const sources = new Map(files.map((file) => [rel(file), fs.readFileSync(file, 'utf8')]));
    const graph = new Map([...sources.keys()].map((file) => [file, new Set()]));
    const sourceText = sources.get(topologyPath) || '';
    const catalogMatch = sourceText.match(/function\s+loadModelCatalog\(\)\s*\{\s*for\s*\(const\s+file\s+of\s*\[([\s\S]*?)\]\)\s*require\(file\);\s*\}/);
    const catalogEntries = catalogMatch ? [...catalogMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1]) : [];
    const actualCatalog = catalogEntries.map((entry) => rel(path.resolve(root, path.dirname(topologyPath), entry)));
    if (!catalogMatch || JSON.stringify(actualCatalog) !== JSON.stringify(modelCatalog)) {
        fail(errors, `Deferred model catalog must retain the complete canonical ${modelCatalog.length}-entry registration order`);
    }

    let relativeImports = 0;
    const registrations = new Map();
    for (const [file, source] of sources) {
        if ((file.includes('/controllers/') || /Controller\.(?:js|cjs)$/.test(file)) && !file.startsWith('src/api/controllers/') && file !== itziHttpController) {
            fail(errors, `HTTP controller outside src/api/controllers: ${file}`);
        }
        if ((file.includes('/routes/') || /\.routes\.(?:js|cjs)$/.test(file)) && !file.startsWith('src/api/routes/') && !itziHttpRoutes.has(file)) {
            fail(errors, `HTTP routes outside src/api/routes: ${file}`);
        }
        if (file.startsWith('src/api/routes/') && /\basyncHandler\s*\(\s*async\b/.test(source)) {
            fail(errors, `HTTP handler implementation must be in api/controllers: ${file}`);
        }
        const migrationAlias = file === migrationValidatorAlias
            && source.replace(/\/\/[^\n]*/g, '').trim() === "module.exports = require('./operations/operationsActivityValidators.js');";
        if (/module\.exports\s*=\s*require\s*\(/.test(source) && !migrationAlias) {
            fail(errors, `Obsolete implementation re-export shim: ${file}`);
        }
        const calls = [...source.matchAll(/\brequire\s*\(\s*([^)]*)\)/g)];
        if (file === topologyPath && calls.filter((call) => call[1].trim() === 'file').length !== 1) {
            fail(errors, 'Topology must have exactly one deferred catalog require(file)');
        }
        for (const call of calls) {
            if (!/^(['"])[^'"]+\1\s*$/.test(call[1])
                && !(file === topologyPath && call[1].trim() === 'file' && catalogMatch)) {
                fail(errors, `Unapproved computed require in ${file}: ${call[1]}`);
            }
        }
        for (const match of source.matchAll(/\bregisterModel\s*\(\s*['"]([^'"]+)['"]/g)) {
            const previous = registrations.get(match[1]);
            if (previous) fail(errors, `Duplicate model registration ${match[1]}: ${previous} and ${file}`);
            registrations.set(match[1], file);
        }
        const specifiers = [...source.matchAll(/\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]);
        if (file === topologyPath && specifiers.some((specifier) => modelCatalog.includes(rel(path.resolve(root, path.dirname(file), specifier))))) {
            fail(errors, 'Topology model registrations must stay in the deferred catalog, not eager literal imports');
        }
        if (file === topologyPath) specifiers.push(...catalogEntries);
        for (const specifier of specifiers.filter((entry) => entry.startsWith('.'))) {
            relativeImports++;
            const resolved = resolveRelativeImport(path.join(root, file), specifier, errors, file, directoryEntries);
            if (!resolved) continue;
            const target = rel(resolved);
            if (sources.has(target)) graph.get(file).add(target);
            if ((file.startsWith('src/modules/') || file.startsWith('src/shared/'))
                && !itziHttpRoutes.has(file) && file !== itziHttpController
                && (target.startsWith('src/api/') || target.startsWith('src/infrastructure/bootstrap/')
                    || itziHttpRoutes.has(target) || target === itziHttpController)) {
                fail(errors, `Business/shared code imports an HTTP adapter or bootstrap composition: ${file} -> ${target}`);
            }
        }
    }

    // Exact pre-refactor cycle edges: deferred topology registration, model
    // factories, and the existing Ticket/SLA schema relationship. A new edge in
    // the same component is rejected too, not just a newly discovered component.
    const edge = (from, to) => `${from} -> ${to}`;
    const allowedCycleEdges = new Set([
        edge(factoryPath, topologyPath), edge(topologyPath, factoryPath),
        edge(factoryPath, 'src/modules/organization/models/Environment.js'),
        edge('src/modules/tickets/models/Ticket.js', 'src/modules/sla/slaSchemas.js'),
        ...modelCatalog.flatMap((file) => [edge(topologyPath, file), edge(file, factoryPath)])
    ]);
    const cycles = stronglyConnectedComponents(graph);
    for (const component of cycles) {
        const members = new Set(component);
        for (const from of component) {
            for (const to of graph.get(from)) {
                if (members.has(to) && !allowedCycleEdges.has(edge(from, to))) {
                    fail(errors, `New circular dependency: ${edge(from, to)}`);
                }
            }
        }
    }
    return { errors, directories, sourceFiles: files.length, relativeImports, modelCatalogEntries: actualCatalog.length,
        modelRegistrations: registrations.size,
        existingDeferredCatalogCycles: cycles.length };
}

function verify() {
    const structure = inspectSourceLayout();
    const errors = [...structure.errors];
    const jsFiles = executableRoots.flatMap((root) => listFiles(
        path.join(projectRoot, root), (file) => file.endsWith('.js')
    ));
    const mjsFiles = executableRoots.flatMap((root) => listFiles(
        path.join(projectRoot, root), (file) => file.endsWith('.mjs')
    ));
    if (mjsFiles.length) fail(errors, `Forbidden .mjs files: ${mjsFiles.map(relative).join(', ')}`);

    const staticImport = new RegExp('^\\s*' + 'im' + 'port' + '\\s', 'm');
    const esmExport = new RegExp('^\\s*' + 'ex' + 'port' + '(?:\\s|\\{)', 'm');
    const importMeta = new RegExp('im' + 'port' + '\\.meta');
    const dynamicImport = new RegExp('\\b' + 'im' + 'port' + '\\s*\\(');
    for (const file of jsFiles) {
        const source = fs.readFileSync(file, 'utf8');
        const rel = relative(file);
        if (rel === emailIntegrationFile) continue;
        if (staticImport.test(source)) fail(errors, `${rel} uses ESM import syntax`);
        if (esmExport.test(source)) fail(errors, `${rel} uses ESM export syntax`);
        if (importMeta.test(source)) fail(errors, rel + ' uses im' + 'port.meta');
        if (dynamicImport.test(source)) {
            const literalImports = [...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)];
            const dynamicCount = (source.match(/\bimport\s*\(/g) || []).length;
            const allowedSpecifier = rel === emailWorkerFile ? './integrations/emailIntegration.js'
                : allowedDynamicJoseImports.has(rel) ? 'jose' : null;
            if (!allowedSpecifier
                || literalImports.length !== dynamicCount
                || literalImports.some((match) => match[1] !== allowedSpecifier)) {
                fail(errors, `${rel} uses unapproved dynamic import`);
            }
        }
    }

    const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
    if (packageJson.type !== 'commonjs') fail(errors, 'package.json must declare type=commonjs');
    if (packageJson.engines?.node !== '>=20.11.1') fail(errors, 'package.json must support the fixed Node 20.11.1 target');

    const routePattern = /\b(?:router|app)\.(?:get|post|put|patch|delete)\s*\(/;
    const routeDefinitionFiles = jsFiles.filter((file) => relative(file).startsWith('src/') && routePattern.test(fs.readFileSync(file, 'utf8')));
    for (const file of routeDefinitionFiles) {
        const rel = relative(file);
        if (path.dirname(file) !== routeRoot && !itziHttpRoutes.has(rel)) {
            fail(errors, `HTTP route outside src/api/routes: ${rel}`);
        }
    }

    const appSource = fs.readFileSync(path.join(projectRoot, 'src', 'app.js'), 'utf8');
    const centralMounts = [...appSource.matchAll(/app\.use\(['"]\/api['"]/g)];
    if (centralMounts.length !== 1) fail(errors, 'app.js must mount exactly one central /api router');
    if (/app\.(?:get|post|put|patch|delete)\s*\(/.test(appSource)) fail(errors, 'app.js contains endpoint definitions');

    const registrySource = fs.readFileSync(path.join(routeRoot, 'index.js'), 'utf8');
    const slaRouteSource = fs.readFileSync(path.join(projectRoot, 'src', 'api', 'routes', 'sla.routes.js'), 'utf8');
    if (!/router\.(?:get|post|put|patch|delete)\s*\(/.test(slaRouteSource)) {
        fail(errors, 'Reviewed SLA router contains no endpoints');
    }
    if (!registrySource.includes("const createSlaRoutes = require('./sla.routes.js');")
        || !registrySource.includes("router.use('/sla', createSlaRoutes(")) {
        fail(errors, 'SLA routes must remain mounted only through the central route registry');
    }
    const messageMount = registrySource.lastIndexOf("createTicketMessageRoutes");
    const transferMount = registrySource.lastIndexOf("createTicketTransferRoutes");
    const assignmentMount = registrySource.lastIndexOf("createTicketAssignmentRoutes");
    const ticketMount = registrySource.lastIndexOf("createTicketRoutes");
    if (messageMount < 0 || transferMount < 0 || assignmentMount < 0 || ticketMount < 0
        || messageMount >= transferMount || transferMount >= assignmentMount || assignmentMount >= ticketMount) {
        fail(errors, 'Message, Transfer and Assignment routes must precede parameterized Ticket routes');
    }

    const assignmentSource = fs.readFileSync(path.join(routeRoot, 'ticketAssignments.routes.js'), 'utf8');
    if (!assignmentSource.includes("router.post('/bulk/assignees'")) fail(errors, 'Canonical bulk assignment route is missing');
    const sourceTree = jsFiles.filter((file) => relative(file).startsWith('src/'))
        .map((file) => fs.readFileSync(file, 'utf8')).join('\n');
    if (sourceTree.includes("'/assignees/bulk'") || sourceTree.includes('"/assignees/bulk"')) {
        fail(errors, 'Obsolete bulk assignment route remains mounted');
    }
    if (/assign-me|\/transfer|\/messages|\/attachments|\/categories|\/reopen/.test(assignmentSource)) {
        fail(errors, 'Future Phase routes are present in assignment routes');
    }

    const transferSource = fs.readFileSync(path.join(routeRoot, 'ticketTransfers.routes.js'), 'utf8');
    const requiredTransferRoutes = [
        "router.post('/tickets/:id/transfers'",
        "router.get('/tickets/:id/transfers'",
        "router.get('/tickets/:id/transfer-targets'",
        "router.get('/ticket-transfers'",
        "router.get('/ticket-transfers/:id'",
        "router.post('/ticket-transfers/:id/accept'",
        "router.post('/ticket-transfers/:id/cancel'"
    ];
    for (const route of requiredTransferRoutes) {
        if ((transferSource.split(route).length - 1) !== 1) fail(errors, `Missing or duplicate Transfer route: ${route}`);
    }

    const messageSource = fs.readFileSync(path.join(routeRoot, 'ticketMessages.routes.js'), 'utf8');
    const requiredMessageRoutes = [
        "router.get('/tickets/:id/messages'",
        "router.post('/tickets/:id/messages'",
        "router.patch('/tickets/:id/messages/:messageId'",
        "router.delete('/tickets/:id/messages/:messageId'"
    ];
    for (const route of requiredMessageRoutes) {
        if ((messageSource.split(route).length - 1) !== 1) fail(errors, `Missing or duplicate Message route: ${route}`);
    }
    if (/attachment|upload|download|internal.?note|private.?message|hidden.?message|reaction|read.?receipt/i.test(messageSource)) {
        fail(errors, 'Forbidden later-phase surface is present in Message routes');
    }
    const boardSource = fs.readFileSync(path.join(routeRoot, 'ticketBoards.routes.js'), 'utf8');
    const requiredBoardRoutes = [
        "router.get(`${board}/items`",
        "router.get(`${board}/categories`",
        "router.post(`${board}/categories`",
        "router.patch(`${board}/categories/:categoryId`",
        "router.post(`${board}/categories/:categoryId/archive`",
        "router.get(`${board}/items/:itemId/state`",
        "router.patch(`${board}/items/:itemId/state`"
    ];
    for (const route of requiredBoardRoutes) {
        if ((boardSource.split(route).length - 1) !== 1) fail(errors, `Missing or duplicate Board route: ${route}`);
    }
    if (/personalOrder|userOrder|dragOrder|sortIndex|userBoardPreference|attachments|notifications/i.test(boardSource)) {
        fail(errors, 'Forbidden later-phase or personal Board surface is present');
    }
    const boardRouteDefinitions = routeDefinitionFiles.filter((file) =>
        fs.readFileSync(file, 'utf8').includes('/boards/'));
    if (boardRouteDefinitions.some((file) => relative(file) !== 'src/api/routes/ticketBoards.routes.js')) {
        fail(errors, 'Board route is defined outside src/api/routes/ticketBoards.routes.js');
    }
    for (const model of ['TicketBoardCategory.js', 'TicketBoardItemState.js']) {
        if (!fs.existsSync(path.join(projectRoot, 'src', 'modules', 'tickets', 'boards', 'models', model))) {
            fail(errors, `Missing canonical Board model: ${model}`);
        }
    }
    const ticketModelSource = fs.readFileSync(path.join(projectRoot, 'src', 'modules', 'tickets', 'models', 'Ticket.js'), 'utf8');
    if (/\b(?:categoryId|isPinned|pinnedAt|pinnedBy)\s*:/.test(ticketModelSource)) {
        fail(errors, 'Global Board metadata was added to Ticket');
    }
    if (/PersonalBoard|UserBoard|BoardPreference/.test(sourceTree)) {
        fail(errors, 'Personal Board model or service exists');
    }
    const messageRouteDefinitions = routeDefinitionFiles.flatMap((file) => {
        const source = fs.readFileSync(file, 'utf8');
        return [...source.matchAll(/router\.(?:get|post|patch|delete)\('([^']*\/messages[^']*)'/g)]
            .map((match) => ({ file: relative(file), route: match[1] }));
    });
    if (messageRouteDefinitions.some((definition) => definition.file !== 'src/api/routes/ticketMessages.routes.js')) {
        fail(errors, 'Message route is defined outside src/api/routes/ticketMessages.routes.js');
    }
    const routeSources = routeDefinitionFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
    if (/\/messages\/(?:attachments|uploads|download|internal|private|hidden)/i.test(routeSources)) {
        fail(errors, 'Forbidden later-phase Message endpoint exists in the central route registry');
    }
    if (!fs.existsSync(path.join(projectRoot, 'docs', 'phase7a-verification-matrix.md'))) {
        fail(errors, 'Phase 7A verification matrix is missing');
    }
    if (jsFiles.some((file) => relative(file).includes('.local-backups/'))) {
        fail(errors, 'Immutable local backups must be excluded from architecture scanning');
    }

    const requiredRouteFiles = [
        'index.js', 'health.routes.js', 'auth.routes.js', 'accessRequestOptions.routes.js',
        'accessRequests.routes.js', 'organizationHierarchy.routes.js', 'tickets.routes.js', 'ticketAssignments.routes.js', 'ticketTransfers.routes.js',
        'ticketMessages.routes.js', 'ticketBoards.routes.js', 'settings.routes.js', 'users.routes.js',
        'analytics.routes.js', 'sla.routes.js'
    ];
    for (const file of requiredRouteFiles) {
        if (!fs.existsSync(path.join(routeRoot, file))) fail(errors, `Missing central route file: src/api/routes/${file}`);
    }
    for (const file of [...itziHttpRoutes, itziHttpController]) {
        if (!fs.existsSync(path.join(projectRoot, file))) fail(errors, `Missing IT-Zi HTTP adapter: ${file}`);
    }

    const nestedRouteFiles = jsFiles.filter((file) => {
        const rel = relative(file);
        return rel.startsWith('src/') && rel.includes('/routes/') && path.dirname(file) !== routeRoot;
    });
    if (nestedRouteFiles.length) fail(errors, `Nested route files remain: ${nestedRouteFiles.map(relative).join(', ')}`);

    if (errors.length) {
        const error = new Error(errors.map((item) => `- ${item}`).join('\n'));
        error.architectureErrors = errors;
        throw error;
    }
    return {
        result: 'PASS',
        structure: { ...structure, errors: undefined },
        commonJsFiles: jsFiles.length,
        routeDefinitionFiles: routeDefinitionFiles.map(relative).sort(),
        centralRegistry: 'src/api/routes/index.js',
        canonicalBulkRoute: '/api/tickets/bulk/assignees'
    };
}

if (require.main === module) {
    try {
        console.log(JSON.stringify(verify()));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

module.exports = verify;
module.exports.inspectSourceLayout = inspectSourceLayout;
