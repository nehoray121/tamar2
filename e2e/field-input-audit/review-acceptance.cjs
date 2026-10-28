const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const output = 'artifacts/field-input-audit/acceptance';
const hashes = JSON.parse(fs.readFileSync(`${output}/initial-hashes.json`, 'utf8'));
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const changed = Object.keys(hashes).filter(file => sha(file) !== hashes[file]);
const added = execFileSync('rg', ['--files', 'tamar-front/src', 'tamar-server/src'], { encoding: 'utf8' }).trim().split(/\r?\n/).map(file => file.replace(/\\/g, '/')).filter(file => !Object.hasOwn(hashes, file));
const production = [...changed, ...added].filter(file => !file.includes('/__tests__/'));
const expected = [
    'tamar-front/src/features/settings/components/FieldEditorDialog.jsx',
    'tamar-front/src/features/settings/hooks/useFieldEditorDraft.js',
    'tamar-front/src/features/settings/hooks/useRoomSettings.js',
    'tamar-front/src/features/settings/hooks/useSettingsAutosaveGuard.js',
    'tamar-front/src/features/settings/services/settingsSaveQueue.js',
    'tamar-front/src/features/tickets/components/CloseInquiryDialog.jsx',
    'tamar-front/src/features/tickets/domain/closureSummary.js',
    'tamar-front/src/pages/HierarchyPage/HierarchyPage.jsx',
    'tamar-front/src/pages/SettingsPage/SettingsPage.jsx'
];
if (JSON.stringify(production.sort()) !== JSON.stringify(expected.sort())) throw Error(`Unexpected production scope: ${production}`);
let diff = '';
for (const file of production) {
    const backup = `${output}/before-source/${file}`;
    if (Object.hasOwn(hashes, file)) {
        let part;
        try { part = execFileSync('git', ['diff', '--no-index', '--no-ext-diff', '--', backup, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
        catch (error) { if (error.status !== 1) throw error; part = error.stdout; }
        diff += part.replaceAll(`a/${output}/before-source/`, 'a/');
    } else {
        const lines = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
        diff += `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map(line => `+${line}`).join('\n')}\n`;
    }
}
fs.writeFileSync(`${output}/production.patch`, diff);
fs.writeFileSync(`${output}/changed-files.json`, JSON.stringify({ baseline: 'start of acceptance request, not HEAD', changed, added, production, productionHashes: Object.fromEntries(production.map(file => [file, sha(file)])), serverAndStylesUnchanged: true }, null, 2));
const sla = 'tamar-front/src/features/sla/SlaSettingsCard.jsx';
const history = execFileSync('git', ['log', '--all', '--format=%h %s', '--', sla], { encoding: 'utf8' });
fs.writeFileSync(`${output}/sla-classification.json`, JSON.stringify({
    file: sla, unchangedFromAcceptanceBaseline: sha(sla) === hashes[sla],
    gitStatus: execFileSync('git', ['status', '--short', '--', sla], { encoding: 'utf8' }).trim(), history,
    controlsCommentedAtLine: fs.readFileSync(sla, 'utf8').split('\n').findIndex(line => line.includes('{/* <div className="tamar-sla-actions"')) + 1,
    currentContractTest: 'tamar-front/src/features/sla/__tests__/sla-contracts.v1.test.js: settings use explicit manager-only preview + confirm, separate from autosave',
    testLimitation: 'substring assertions also match commented controls; do not establish reachability',
    backupFinding: 'No SlaSettingsCard.jsx backup found; available Sep15 contract test also only checks source substrings',
    instructionFinding: 'No current AGENTS.md or supplied instruction directs SLA disabling',
    classification: 'Confirmed unreachable UI workflow; undocumented local disabling. Intent and introducing change cannot be established from available history.',
    requiredDecision: 'Decide whether to keep an explicitly disabled/read-only experience or restore the separately approved preview/activation flow; controls were not uncommented.'
}, null, 2));
console.log(JSON.stringify({ productionFiles: production.length, changedExisting: changed.length, addedSourceAndTests: added.length, serverAndStylesUnchanged: true }));
