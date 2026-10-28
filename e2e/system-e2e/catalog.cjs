const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const parser = require('@babel/parser');
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));
const families = {
    AUTH: ['authentication', 'docs/local-development-auth.md'], USER: ['user_management', 'tamar-front/src/features/users/constants/userRoles.js'],
    ACCESS: ['access_requests', 'tamar-server/docs/access-request-api-phase2b.md'], HIER: ['hierarchy', 'tamar-server/docs/organization-hierarchy-phase3a.md'],
    SET: ['settings', 'docs/central-field-editor-tabs-and-height.md'], FORM: ['new_complaint', 'tamar-server/docs/typed-fields.md'],
    BOARD: ['boards', 'docs/phase9-frontend-board-integration.md'], TICKET: ['ticket_details', 'tamar-server/docs/phase4-ticket-core.md'],
    XFER: ['external', 'tamar-server/docs/phase6-ticket-transfers.md'], DASH: ['dashboard', 'docs/workload-manager-confirmation.md'],
    SLA: ['sla', 'tamar-front/src/features/sla/SlaSettingsCard.jsx'], CHAT: ['chat', 'docs/phase10-ticket-chat-frontend.md'],
    CTRL: ['super_admin', 'tamar-front/src/features/superAdmin/constants.js'], VIS: ['visual_accessibility', 'docs/central-field-editor-tabs-and-height.md'],
    RES: ['resilience', 'docs/runtime-integration-verification-matrix.md'], JOURNEY: ['connected_journey', 'user request section 6']
};
// A row is a business scenario, not an assertion, screenshot or test execution.
// Expand variants only with documented equivalence classes, never by multiplying totals.
const definitions = `
AUTH-01|valid local login and canonical roles|all five roles; no membership|submit supported synthetic number; verify auth/me, scope and final destination
AUTH-02|invalid login and numeric contract|unauthenticated|empty, whitespace, invalid length, Hebrew/Latin prefix, unknown numeric identity; verify errors and no authorized session
AUTH-03|logout and user switching|room A then room B|reset local session; authenticate as another user; inspect cached UI and requests
AUTH-04|reload and expiry session behavior|room user|reload ordinary session; exercise supported local token expiry/recovery without forged claims
AUTH-05|unauthenticated HTTP and socket denial|unauthenticated|request protected endpoints and connect socket without credentials; expect server denial
USER-01|create numeric user with leading zeros|super admin|create via user form; fresh API/database read; login new identity
USER-02|edit profile validation and identity preservation|super admin|clear name; replace; save, fail/retry, reload; compare identity unchanged without exporting hash
USER-03|grant and revoke memberships|admin tiers|add room and environment memberships through UI; verify another session loses/gains access
USER-04|deactivate and reactivate|super admin|toggle own synthetic target status; confirm server/socket denial then recovery
USER-05|management authorization boundaries|all five roles|same room, other room, other environment/system; UI controls and unauthorized-ID requests
USER-06|search normalization and selection identity|room manager; super admin|Hebrew key, uppercase, lowercase, numeric-only, leading zeros, clear/paste/caret; select returned ID
USER-07|positive alphanumeric lookup contract|super admin|attempt supported fixture creation; classify precise identity-contract blocker without changing identity
USER-08|multiple memberships and effective authority|mixed memberships|verify union of allowed rooms, manager exclusions and nonleaking role transitions
ACCESS-01|request access and cancel|no access|submit role/scope/reason; fresh read; cancel own pending request
ACCESS-02|manager approval and resulting access|no access; room manager|submit in one session; approve in another; verify membership and usable room
ACCESS-03|rejection and restricted role changes|admin tiers|reject, reason, approved-with-changes where allowed; deny role escalation/cross-scope
ACCESS-04|request validation duplicate failure retry|no access|reason boundaries, duplicate request, injected failure; retained input and real retry
HIER-01|environment creation|super admin|create environment through exposed UI; API/database/reload; scope denial
HIER-02|sub-environment creation|super and environment admins|create under authorized environment; name validation; forbidden parent
HIER-03|room creation and field copying|authorized manager tiers|create room, choose source fields; new field IDs and copied configuration after reload
HIER-04|navigation singleton back switch|all access roles|actual environment/subenvironment/room controls; singleton auto-entry; Back without loops
HIER-05|search details and empty states|manager; room user|search Hebrew/English, clear, selection details, no-match; no scope leakage
HIER-06|open creation draft and background refresh|manager|type name and field choices; authorized refresh from another session; keep draft
HIER-07|hierarchy edit deactivate delete capabilities|super admin|discover exposed operations; exercise supported synthetic operations or justify non-applicability
SET-01|central required/protected fields and explicit Save|room manager|empty field name, protected deletion, draft isolation, Save then reload
SET-02|all supported field-type configuration|room manager|create each type through templates; save; verify in inquiry form
SET-03|option tiles reorder rename X identities|room manager|full tile pointer drag and keyboard; independent X; persisted order and mapped identity
SET-04|five-value parent pages|room manager|0/1/5/6/10/11/13 values, boundaries, RTL keyboard, active mapping and unsaved selections
SET-05|large dependency child pagination|room manager|30 parents, 50 children; reach every option; save mapping and verify new inquiry
SET-06|dependency chains empty mappings visibility|room manager|save independent/dependent chain; change ancestors; clear invalid descendants
SET-07|interactive isolated preview and accordions|room manager|exclusive accordion, parent/child interaction, no settings/ticket writes from preview
SET-08|central save failure retry navigation guard|room manager|pending/failure; keep/discard/save; unchanged DB before retry and explicit recovery
SET-09|two-session settings concurrency|two managers|unrelated merge and overlapping property/mapping conflict; no silent overwrite
SET-10|display layout sections and placement|room manager|empty/valid section names, order/width/visibility; reload and actual inquiry layout
SET-11|general behavior controls|room manager|assignment switches, page size, sound selection; autosave and downstream effect
SET-12|template empty content and final deletion|room manager|one/two templates, whitespace, duplicate content IDs, optional title, final [], missing initialization
SET-13|template and autosave resilience|room manager|debounce, blur, rerender, failure/retry, pending replacement, reload and guards
SET-14|links configuration and inquiry rendering|room manager|label/url/type/style/new-tab; validation, save/reload and safe local target
SET-15|settings denied scopes|room user; foreign manager|hidden UI actions, denied settings writes, unchanged database
FORM-01|required fields and empty validation|room user|empty and whitespace; no invalid write; preserved draft; valid replacement
FORM-02|all field types in creation|room user|time/date/checkboxes/text/longtext/select/multiselect and actual additional types; zero/false/boundaries
FORM-03|parent-child rules after saved configuration|room user|saved mappings, empty map, ancestor changes, conditional requirements
FORM-04|template insertion and customer history|room user|choose configured template; insert exact content; normalized customer lookup; returned-record selection
FORM-05|draft reset reload and cancel|room user|draft autosave, reload restoration, clean content, cancel and room switching
FORM-06|publication duplicate and lost response|room manager|rapid submit, lost response retry and reload; one persisted ticket/client request
FORM-07|manual assignment after publication|room manager|publish then use assignment drawer; classify missing ticket ID as product failure if reproduced
FORM-08|manager recommendation approval|room manager|enable approved settings; approve recommendation; real assignment/task/workload effect
FORM-09|recommendation decline no candidate stale|room manager|decline, Escape, no candidate, stale count, failed recommendation; no silent assignment
TICKET-01|details and supported editing|room user; manager|edit each editable type; read-only protected controls; save/cancel/reload
TICKET-02|assignment unassignment and My Tasks|room manager; assignee|supported UI assign/unassign; other session task visibility; denied ordinary user
TICKET-03|closure validation and history|authorized room actor|summary boundary; close UI; fresh read, closed board/history/dashboard consistency
TICKET-04|reopening and propagation|authorized manager|reopen through exposed UI; open/tasks/dashboard/history consistency
TICKET-05|stale edits and operation failures|two sessions|conflicting update, retained input, failed close, real retry
BOARD-01|Open board filters sorting paging|room user|search, clear, priorities, SLA, sort directions, full and partial pages
BOARD-02|My Tasks semantics and controls|room user; manager|created/assigned membership rules; search/filter/order/page; no duplicates
BOARD-03|History board controls|room user|closed rows, filtering/sort/page; detail/history/creator preserved
BOARD-04|External Sent board controls|source room|transfer row identity, status filters, history and read-only details
BOARD-05|External Received board controls|destination room|pending/accepted/cancelled labels, counters, filters/sort/page
BOARD-06|categories colors and archive|room manager|create/edit category, choose color, assign/unassign, archive; scoped persistence
BOARD-07|pins and personal order|two users|pin/unpin/reorder and reload; per-user isolation
BOARD-08|selection and bulk actions|manager; user|multi-selection, select-all, each exposed bulk action, partial failure and permission denial
BOARD-09|scope and cache isolation|different rooms/users|rapid board/room/user switch; delayed old response cannot leak data
XFER-01|manual pending and acceptance|source manager; destination manager|UI initiate, pending restrictions, destination accept, attribution and counts
XFER-02|cancellation restores immediate source|destination manager|pending cancel through UI; no assignment revival; source/destination states
XFER-03|A-B-C transfer chain|three room sessions|send/accept sequentially; creator/chat/history/visible scope preserved; no double counting
XFER-04|eligible manager auto-acceptance|multi-room manager|UI send with eligible authority; verify acceptedBy and final state
XFER-05|unauthorized and concurrent transfer outcomes|foreign actor; two managers|invalid targets, cross-system, duplicate send, racing accept/cancel; one winner
XFER-06|close/reopen propagation after transfer|destination and previous rooms|UI close/reopen; historical visibility and immutable transfer outcomes
DASH-01|controlled totals KPI and drilldowns|room user; manager|compare exact controlled dataset with boards/detail; each KPI opens expected rows
DASH-02|KPI configuration|manager; ordinary user|edit available metrics; save/reload; authorization and failure retention
DASH-03|period chart controls and final response|room user|date filters, grouping, sort, category, expansion; wait matching response/render
DASH-04|empty single multi-bar and pagination|room user|0/1/multiple bars, centered one bar, large values, partial final page
DASH-05|donut implemented interactions|room user|segments/legend/selection and expanded view according to current approved implementation
DASH-06|workload boundaries and deduplication|manager; users|0, threshold, threshold+1; excluded managers, transfer/closure, search independence
DASH-07|immediate attention boundaries|room user|urgent, breached, <=2h inclusive, >2h, closed exclusions, deduplication
DASH-08|actual export contents and authorization|different scopes|download and parse artifact; exact filtered rows, no unauthorized data
SLA-01|preview activation UI reachability|room manager|select date/select source; attempt approved preview/confirm/activation actions
SLA-02|existing policy and missing values|room user; manager|safe supported setup for policy; inquiry/detail/dashboard status and missing values
SLA-03|08:00 Jerusalem date basis|deterministic server clock seam|date/select modes, timezone/DST and duration boundaries; source-approved contract
SLA-04|6h warning and 2h attention distinction|deterministic server clock seam|boundary before/equal/after; same due timestamp distinct UI rules
SLA-05|actual worker cadence catch-up deduplication|owned worker|startup, real five-minute cycles, due processing, repeated checks and events
SLA-06|transfer and closure SLA preservation|room actors|origin policy/time survives transfer; closed snapshots/history and reopen effects
CHAT-01|ticket message send and second-session receive|two authorized users|real UI send, realtime receive, DB/fresh reload and ordered display
CHAT-02|own edit/delete and denied override|author; other user; manager|UI edit/delete, tombstone, original author permissions; unauthorized server ID
CHAT-03|retry idempotency and concurrent edits|two sessions|failed/lost message response, same client ID retry, conflict draft retention
CHAT-04|pagination ordering reconnect and revoke|two users|older pages/anchors, reconnect, duplicate invalidation, membership loss and cache clearing
CHAT-05|closed/transferred chat continuity|three rooms|same ticket messages on closed and A-B-C transfer; historical authorization
CHAT-06|internal chat actual behavior|room user|open internal drawer, send/receive/persist or identify concrete missing contract
CHAT-07|attachments capability|room user|inspect current controls/contracts; exercise only if supported; otherwise justified N/A
CTRL-01|overview filters periods exports drilldown|super admin|each actual overview control; scoped data and responsive results
CTRL-02|performance operations|super admin|filters, sorting, rows and any exposed actions; fresh authorized data
CTRL-03|organizational management|super admin|environment/subenvironment/room operations and confirmation dialogs on synthetic records
CTRL-04|users and permissions tab|super admin|search/filters, drawer actions, role/scope changes, real persisted effects
CTRL-05|system controls|super admin|inspect and execute safe local synthetic controls; classify unavailable external actions
CTRL-06|audit/change history|super admin|actions appear with actor/record, date/search filters and scoped visibility
CTRL-07|control-center denied roles and system scopes|all non-super roles; other system|hidden navigation and server denial, no data leakage
RES-01|offline reconnect and stale responses|room user; manager|offline, reconnect, slow requests, old context response; persisted state unchanged or reconciled
RES-02|background refresh and simultaneous sessions|two managers|preserve open forms and unsaved settings; no duplicate events or overwritten draft
RES-03|console requests and stuck loaders|all executed sessions|collect uncaught/console/request failures and classify expected injections separately
VIS-01|desktop small desktop narrow themes|manager; room user|1600x900,1280x900,420x740 light/dark; RTL, focus, dropdowns, footers and charts
VIS-02|active toast and guard actions|room manager|420x740, active error, ordinary Save/Discard/Keep clicks in both themes
VIS-03|native browser zoom and installed browsers|available installed browsers|normal and native 125/150 percent if supported; report unavailable separately
VIS-04|bounded responsiveness|synthetic fixtures|document 30/50 fields, bounded ticket rows and response/UI timings; no uncontrolled load
JOURNEY-01|configuration to inquiry to another user|manager and room user|UI dependency edit; ordinary creation; API/database/reload and realtime board
JOURNEY-02|room creation through assignment chat transfer closure|manager and destination sessions|connected lifecycle; if blocked, record failure and separate downstream setup
JOURNEY-03|built frontend smoke with real backend|supported signed local identity|production build, isolated preview; authenticated authorized pages through supported host contract when available
`.trim().split('\n').map(line => {
    const [id, action, roles, steps] = line.split('|'); const [view, requirementSource] = families[id.split('-')[0]];
    return { id, view, action, requirementSource, roles: roles.split('; '), scope: 'owned synthetic dataset; same-room and supported foreign-scope variants',
        initialState: 'explicit scenario fixture; API/service setup labeled separately from action under test',
        browserSteps: steps.split('; '), allowedBehavior: action, deniedBehavior: 'role/scope rules from requirement source; verify relevant server denials without mutating unauthorized records',
        expectedApiPersistenceAndUi: 'UI action reaches authorized contract; assert outgoing request, fresh read/database where applicable, and downstream UI',
        primaryWorkflow: true, status: 'NOT_RUN', evidenceType: 'NONE', attempts: [], omissions: [] };
});
const files = execFileSync('rg', ['--files', 'tamar-front/src'], { encoding: 'utf8' }).trim().split(/\r?\n/).map(file => file.replaceAll('\\', '/'));
const surfaces = [];
for (const file of files.filter(file => file.endsWith('.jsx'))) {
    const source = fs.readFileSync(file, 'utf8'); const ast = parser.parse(source, { sourceType: 'module', plugins: ['jsx'] }); const actions = [];
    function visit(node) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'JSXOpeningElement') {
            const name = node.name?.name || node.name?.property?.name;
            const attrs = node.attributes.filter(attr => attr.type === 'JSXAttribute');
            if (attrs.some(attr => ['onClick', 'onChange', 'onSubmit', 'onDoubleClick', 'onKeyDown'].includes(attr.name.name))) {
                const attribute = key => { const n = attrs.find(attr => attr.name.name === key); return n?.value ? source.slice(n.value.start, n.value.end).slice(0, 220) : null; };
                actions.push({ sourceLine: node.loc.start.line, element: name, label: attribute('aria-label'), title: attribute('title'), testId: attribute('data-testid'), onClick: attribute('onClick'), onChange: attribute('onChange'), onSubmit: attribute('onSubmit'), disabled: attribute('disabled') });
            }
        }
        for (const [key, child] of Object.entries(node)) if (!['loc', 'tokens', 'comments'].includes(key)) {
            if (Array.isArray(child)) child.forEach(visit); else if (child && typeof child === 'object') visit(child);
        }
    }
    visit(ast);
    if (actions.length || /(?:Page|Tab|Modal|Dialog|Drawer)\.jsx$/.test(file)) surfaces.push({ id: file.replace(/^src\//, '').replace(/\.jsx$/, '').replaceAll('/', '__'), source: file, actions, runtimeReachability: 'requires browser evidence; JSX comments excluded', roleCoverage: [], evidence: [] });
}
fs.writeFileSync(path.join(audit.output, 'SOURCE-SURFACES.json'), JSON.stringify(surfaces, null, 2));
const previousPath = path.join(audit.output, 'COVERAGE.json');
const previous = fs.existsSync(previousPath) ? JSON.parse(fs.readFileSync(previousPath)).scenarios : [];
for (const row of definitions) { const saved = previous.find(old => old.id === row.id); if (saved) Object.assign(row, { status: saved.status, evidenceType: saved.evidenceType, attempts: saved.attempts, omissions: saved.omissions }); }
fs.writeFileSync(previousPath, JSON.stringify({ runId: audit.runId, denominator: { primaryScenariosPlanned: definitions.length, sourceSurfaceCandidates: surfaces.length, sourceActionDeclarations: surfaces.reduce((n, s) => n + s.actions.length, 0), note: 'Source declarations are not unique workflows or executed tests. Runtime page index and explicit scenario results determine acceptance.' }, scenarios: definitions }, null, 2));
let index = '# אינדקס משטחי Tamar\n\nמיפוי JSX נוכחי (הערות אינן נספרות). מועמד מקור אינו הוכחת נגישות או PASS. פעולות משותפות ודינמיות מסווגות בתרחישים; אין לספור הצהרות כבדיקות.\n\n| משטח | מקור | הצהרות פעולה | מצב גילוי |\n|---|---|---:|---|\n';
for (const surface of surfaces) {
    index += `| [${path.basename(surface.source)}](PAGES/${surface.id}.md) | ${surface.source} | ${surface.actions.length} | מקור; ממתין לאימות תפקיד/מסלול |\n`;
    const pageFile = path.join(audit.output, 'PAGES', `${surface.id}.md`);
    if (!fs.existsSync(pageFile)) fs.writeFileSync(pageFile, `# ${surface.source}\n\nמצב: NOT_RUN — מיפוי מקור בלבד. אין אישור תפקודי.\n\n| שורה | רכיב | תווית/handler |\n|---:|---|---|\n` + surface.actions.map(action => `| ${action.sourceLine} | ${action.element} | ${(action.label || action.title || action.onClick || action.onChange || action.onSubmit || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')} |`).join('\n') + '\n');
}
fs.writeFileSync(path.join(audit.output, 'PAGE-INDEX.md'), index);
console.log(JSON.stringify({ scenarios: definitions.length, surfaces: surfaces.length, actionDeclarations: surfaces.reduce((n, s) => n + s.actions.length, 0) }));
