// New audit specifications derived from existing live regressions. Originals stay read-only.
// Only runtime/output/navigation/fixture-cardinality adaptations; preserve all business assertions.
const fs = require('node:fs'); const path = require('node:path'); const parser = require('@babel/parser');
const audit = require('./active-run.json');
const output = path.join(audit.output, 'adapted-live'); fs.mkdirSync(output, { recursive: true });
let helper = fs.readFileSync('e2e/field-editor/live-helpers.cjs', 'utf8');
helper = helper.replace(/const runtime = [\s\S]*?const editor =/, "const base = require('./helpers.cjs');\nconst { runtime } = base;\nconst editor =");
helper = helper.replace(/async function login\([\s\S]*?async function api\(/, `async function login(page, number = '990000003') { await base.login(page, number); }
async function openSettings(page) {
    const room = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Room A', exact: true }) });
    if (await room.count()) await room.getByRole('button', { name: 'פתח חדר', exact: true }).click();
    await page.locator('aside nav').getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'בחרו תבנית', exact: true })).toBeVisible();
}
async function api(`);
fs.writeFileSync(path.join(__dirname, 'adapted-helpers.cjs'), helper);
function adapt(sourceFile, targetFile, selected, transform = text => text) {
    let source = fs.readFileSync(sourceFile, 'utf8');
    const ast = parser.parse(source, { sourceType: 'script' }); const edits = [];
    for (const node of ast.program.body) {
        if (node.type !== 'ExpressionStatement' || node.expression.type !== 'CallExpression' || node.expression.callee.name !== 'test') continue;
        const title = node.expression.arguments[0]?.value;
        if (!(title in selected)) edits.push([node.start, node.end, '']);
        else edits.push([node.expression.arguments[0].start, node.expression.arguments[0].end, JSON.stringify(`[${selected[title]}] ${title}`)]);
    }
    for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) source = source.slice(0, start) + value + source.slice(end);
    source = source.replace("require('@playwright/test')", "require('./helpers.cjs')").replaceAll("require('./live-helpers.cjs')", "require('./adapted-helpers.cjs')").replaceAll("require('../field-editor/live-helpers.cjs')", "require('./adapted-helpers.cjs')");
    source = source.replace(/const output = path.resolve\([^;]+;/, `const output = ${JSON.stringify(output)};`);
    source = transform(source);
    fs.writeFileSync(path.join(__dirname, targetFile), source);
}
adapt('e2e/field-editor/live-acceptance.spec.cjs', 'adapted-editor.spec.cjs', {
 'live properties, option rename/reorder, dependent maps: explicit save, database, GET and full reload': 'SET-03',
 'live dependency draft preview never writes settings or inquiries; saved mapping survives reload': 'SET-07',
 'transport failure retains draft, blocks navigation, retry persists once; keep/discard/save navigation': 'SET-08',
 'two actual sessions preserve unrelated edits and reject overlapping properties and mappings': 'SET-09',
 'parent option rename or delete while child mapping is open rejects stale mapping': 'SET-09-parent-delete',
 'actual authorization denies nonmanager and absent tokens; protected controls remain disabled': 'SET-15',
 'parent rename cannot erase mappings of a child created by another editor session': 'SET-09-new-child',
 'actual backend version race returns 409, retains draft and safely retries against fresh unrelated settings': 'SET-09-race',
 'corrected dependency navigation fits the reference viewport and stays reachable in smaller layouts': 'SET-05'
}, source => source
 .replace("await choose(page, 'שכונה'); const before = (await api(page)).data; const writes = track(page);", "await choose(page, 'שכונה'); const before = (await api(page)).data; const initialTicketCount = (await databaseSnapshot()).ticketCount; const writes = track(page);")
 .replace('expect((await databaseSnapshot()).ticketCount).toBe(0);', 'expect((await databaseSnapshot()).ticketCount).toBe(initialTicketCount);')
 .replace("await save(page).evaluate(button => { button.click(); button.click(); button.click(); });", "await save(page).dblclick();")
 .replace("await other.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().navigate('settings'));", "await expect(other.locator('aside nav').getByRole('button', { name: 'הגדרות מערכת', exact: true })).toHaveCount(0);"));
adapt('e2e/field-input-audit/review-live.spec.cjs', 'adapted-template.spec.cjs', {
 'real unchanged server contract accepts empty content, whitespace and an explicit empty collection': 'SET-12-api-contract',
 'General Settings deleting the final template saves an empty collection and reloads it unchanged': 'SET-12-final-delete',
 'empty template draft survives failed autosave and guarded retry with the original precondition': 'SET-13',
 'replacement typed during a pending empty-content save is not overwritten by the earlier response': 'SET-13-pending'
}, source => source.replaceAll("    test.skip(process.env.TAMAR_TEMPLATE_BEFORE === '1');\n", '').replace('`General Settings preserves a cleared template among ${count}', '`[SET-12-${count}] General Settings preserves a cleared template among ${count}'));
adapt('e2e/field-input-audit/live-acceptance.spec.cjs', 'adapted-input.spec.cjs', {
 'real settings autosave retry keeps a failed draft and releases navigation only after the persisted write': 'SET-13-title',
 'actual room creation: copied fields, existing empty-name fallback, cancel, failed save and real persistence': 'HIER-03',
 'actual board/dashboard controls send filters, clear values and retain authorized results': 'DASH-03',
 'actual dashboard workload dialog searches, clears and resets on reopen': 'DASH-06-dialog',
 'access request application path: failure retention, real submit/cancel and unauthorized ticket access': 'ACCESS-04',
 'actual board and ticket modal: editing cancellation/failure, chat retry/edit, transfer validation and real transfer': 'TICKET-01'
}, source => source.replace(/async function login\([\s\S]*?async function request\(/, `async function login(page, number = '990000003') { await require('./helpers.cjs').login(page, number); }
async function request(`));
fs.writeFileSync(path.join(audit.output, 'ADAPTED-TESTS.md'), '# New isolated audit specifications\n\nOriginal test files and expectations remain unmodified. Adapted copies use this owned runtime and evidence directory. Store-based navigation replaced by visible room/sidebar clicks. Preview no-write assertion compares the before/after ticket count instead of assuming an empty database. Repeated Save uses pointer double-click. Forbidden settings route is verified through absent UI control plus original server denials. Historical before-fix tests and diagnostic tests expecting known defects are excluded from these copies; separate audit tests retain FAIL/BLOCKED business outcomes. Template roundtrip expectations preserved. Fixture setup remains real authorized API and is not counted as UI creation.\n');
console.log(output);
