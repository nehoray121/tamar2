'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const normalize = text => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
const patch = (id, before, after, variants = []) => ({ id, variants: [{ before, after }, ...variants] });

const files = [
    { path: 'tamar-front/src/features/superAdmin/components/OrganizationalScopeSelector.jsx', category: 'Product', patches: [
        patch('selector-prop', 'const OrganizationalScopeSelector = ({ scope, setScope, resetScope, options }) => {', 'const OrganizationalScopeSelector = ({ scope, setScope, options }) => {'),
        patch('selector-button', [
            '                onChange={(roomId) => setScope({ roomId })}',
            '            />',
            '            <button type="button" onClick={resetScope} className="inquiry-control h-8 rounded-lg px-3 text-[12px] font-black">',
            '                איפוס לכל המערכת',
            '            </button>',
            '        </div>'
        ].join('\n'), [
            '                onChange={(roomId) => setScope({ roomId })}',
            '            />',
            '        </div>'
        ].join('\n'))
    ] },
    { path: 'tamar-front/src/features/superAdmin/hooks/useSuperAdminScope.js', category: 'Product', patches: [
        patch('hook-callback', "    const resetScope = useCallback(() => setScope({ environmentId: '', subEnvironmentId: '', roomId: '' }), [setScope]);\n    return { activeTab:", '    return { activeTab:', [
            { before: "    const resetScope = useCallback(() => setScope({ environmentId: '', subEnvironmentId: '', roomId: '' }), [setScope]);\n\n    useEffect(() => {\n        const handlePopState", after: '\n    useEffect(() => {\n        const handlePopState' }
        ]),
        patch('hook-return', 'scope: guidedScope || scope, setScope, resetScope };', 'scope: guidedScope || scope, setScope };')
    ] },
    { path: 'tamar-front/src/pages/SuperAdminPage/SuperAdminPage.jsx', category: 'Product', patches: [
        patch('page-destructure', '    const { activeTab, setActiveTab, scope, setScope, resetScope } = useSuperAdminScope(guidedScope);', '    const { activeTab, setActiveTab, scope, setScope } = useSuperAdminScope(guidedScope);'),
        patch('page-prop', [
            '            <OrganizationalScopeSelector scope={scope} setScope={(updates) => runSettingsGuardedTransition(() => setScope(updates))}',
            '                resetScope={() => runSettingsGuardedTransition(resetScope)} options={options} />'
        ].join('\n'), [
            '            <OrganizationalScopeSelector scope={scope} setScope={(updates) => runSettingsGuardedTransition(() => setScope(updates))}',
            '                options={options} />'
        ].join('\n'))
    ] },
    { path: 'tamar-front/src/features/users/__tests__/userRemediation.test.js', category: 'Test', patches: [
        patch('test-mock', "setActiveTab: tab => selections.push(tab), resetScope: () => selections.push('reset')", 'setActiveTab: tab => selections.push(tab)'),
        patch('test-blocked-transition', "    selector.props.setScope({ environmentId: 'B' }); selector.props.resetScope(); tabs.props.onTabChange('organization');", "    selector.props.setScope({ environmentId: 'B' }); tabs.props.onTabChange('organization');"),
        patch('test-allowed-transition', "    allowTransition = true; selector.props.setScope({ environmentId: 'B' }); selector.props.resetScope(); tabs.props.onTabChange('organization');", "    allowTransition = true; selector.props.setScope({ environmentId: 'B' }); tabs.props.onTabChange('organization');"),
        patch('test-expected-transition', "    assert.deepEqual(selections, [{ environmentId: 'B' }, 'reset', 'organization']);", "    assert.deepEqual(selections, [{ environmentId: 'B' }, 'organization']);")
    ] },
    { path: 'e2e/itzi/acceptance-browser-runtime.cjs', category: 'Test', patches: [
        patch('runtime-retain-option', "authMode = 'personal_number', browserApiOrigin, windowsOnly = false } = {}) {", "authMode = 'personal_number', browserApiOrigin, windowsOnly = false, retainDatabase = false } = {}) {", [
            { before: "authMode = 'personal_number' } = {}) {", after: "authMode = 'personal_number', retainDatabase = false } = {}) {" }
        ]),
        patch('runtime-retain-close', [
            '        else if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));',
            '        await dropAndDisconnectTestDatabase();',
            '    };'
        ].join('\n'), [
            '        else if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));',
            "        if (retainDatabase) await require('../../tamar-server/node_modules/mongoose').disconnect();",
            '        else await dropAndDisconnectTestDatabase();',
            '    };'
        ].join('\n'))
    ] },
    { path: 'e2e/control-center-reset-removal/acceptance.cjs', category: 'Test', create: true },
    { path: 'docs/control-center-reset-removal.he.md', category: 'Documentation', create: true }
];

files[1].patches[0].variants[0].context = 'const location = useLocation(), navigate = useNavigate();';
files[1].patches[0].variants[1].context = 'const readStateFromUrl = () => {';

for (const file of files) {
    const after = fs.readFileSync(path.join(root, file.path));
    file.referenceAfterSha256 = sha(after);
    file.referenceAfterTextSha256 = sha(normalize(after.toString('utf8')));
    if (file.create) { file.contentBase64 = after.toString('base64'); continue; }
    let before = normalize(after.toString('utf8'));
    for (const change of [...file.patches].reverse()) {
        const variant = change.variants[0];
        if (before.split(variant.after).length !== 2) throw Error('Non-unique verified after fragment: ' + file.path + ' ' + change.id);
        before = before.replace(variant.after, variant.before);
    }
    file.referenceBeforeTextSha256 = sha(before);
    let replay = before;
    for (const change of file.patches) replay = replay.replace(change.variants[0].before, change.variants[0].after);
    if (replay !== normalize(after.toString('utf8'))) throw Error('Round trip failed: ' + file.path);
}
const guardPaths = ['e2e/itzi/run-isolated.cjs', 'e2e/itzi/fixture.cjs', 'tamar-server/tests/helpers/testDatabase.js',
    'e2e/system-e2e-remediation/mongo-ownership.cjs', 'e2e/itzi/sourceSnapshot.cjs'];
const payload = { schema: 1, repairId: 'TAMAR-CONTROL-CENTER-REMOVE-RESET-20261118-v1', version: '1.0.0',
    referenceGitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    originalReport: 'docs/control-center-reset-removal.he.md', files,
    e2eGuards: guardPaths.map(file => ({ path: file, sha256: sha(normalize(fs.readFileSync(path.join(root, file), 'utf8'))) })) };
const json = Buffer.from(JSON.stringify(payload));
const compressed = zlib.gzipSync(json, { level: 9 }).toString('base64');
const template = fs.readFileSync(path.join(__dirname, 'Repair.template.ps1'), 'utf8');
if (!template.includes('__PAYLOAD__') || !template.includes('__PAYLOAD_SHA256__')) throw Error('Missing payload placeholders');
const target = path.join(root, 'Repair-Tamar-ControlCenter-RemoveReset-FORCE.ps1');
fs.writeFileSync(target, '\uFEFF' + template.replace('__PAYLOAD__', compressed).replace('__PAYLOAD_SHA256__', sha(json)).replace(/^\uFEFF/, ''), 'utf8');
console.log(JSON.stringify({ script: target, files: files.length, patchCount: files.reduce((count, file) => count + (file.patches?.length || 0), 0), payloadSha256: sha(json) }));
