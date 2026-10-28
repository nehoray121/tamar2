'use strict';
// Runs the collected SLA pure-function and client-contract tests against the selected
// source snapshot. Native test registration is replaced only to expose verify().
// No application startup, database connection, npm, external network, or filesystem writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const { fileURLToPath, pathToFileURL } = require('node:url');
const SOURCES = new Set([
    'tamar-server/tests/sla-core.v1.test.cjs',
    'tamar-server/src/modules/sla/slaCore.js',
    'tamar-server/src/shared/errors/AppError.js',
    'tamar-front/src/features/sla/__tests__/sla-contracts.v1.test.js',
    'tamar-front/src/features/sla/refreshClock.js', 'tamar-front/src/features/sla/slaPresentation.js',
    'tamar-front/src/features/tickets/boards/api/boardQuerySerializer.js',
    'tamar-front/src/features/tickets/boards/domain/boardTypes.js',
    'tamar-front/src/features/tickets/boards/domain/boardItemAdapter.js',
    'tamar-front/src/features/tickets/domain/ticketListAdapter.js',
    'tamar-front/src/features/tickets/domain/ticketStatus.js'
]);
const READ_ONLY = new Set([...SOURCES,
    'tamar-front/src/features/dashboard/components/WorkloadPanel.jsx','tamar-front/src/features/dashboard/components/ImmediateTreatmentPanel.jsx',
    'tamar-front/src/features/sla/SlaControls.jsx','tamar-front/src/features/sla/SlaSettingsCard.jsx',
    'tamar-front/src/features/sla/slaApi.js','tamar-front/src/features/tickets/components/InquiryListRow.jsx',
    'tamar-front/src/pages/TicketListPage/TicketModal.jsx','tamar-front/src/features/dashboard/hooks/useDashboardData.js',
    'tamar-front/src/pages/DashboardPage/DashboardPage.jsx','tamar-front/src/features/dashboard/components/DashboardFilterToolbar.jsx',
    'tamar-front/src/features/dashboard/components/UrgencyBreakdownCard.jsx'
]);
function compiler(root) {
    const local = Module.createRequire(path.join(root, 'tamar-front/package.json'));
    for (const loader of [local, require]) {
        try { const e = loader('esbuild'); return (rel, code) => e.transformSync(code, {loader:'js',format:'cjs',target:'es2022',sourcefile:rel,logLevel:'silent'}).code; } catch {}
        try { const t = loader('typescript'); return (rel, code) => t.transpileModule(code, {fileName:rel,compilerOptions:{allowJs:true,module:t.ModuleKind.CommonJS,target:t.ScriptTarget.ES2022,esModuleInterop:true}}).outputText; } catch {}
    }
    throw new Error('An already-installed esbuild or TypeScript is required. Nothing will be downloaded.');
}
async function verify(root, {read = rel => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'), log = console.log} = {}) {
    root = path.resolve(root);
    const compile = compiler(root), cache = new Map(), tests = [];
    function relative(value) {
        const absolute = value instanceof URL ? fileURLToPath(value) : path.resolve(String(value));
        const rel = path.relative(root, absolute).split(path.sep).join('/');
        if (!rel || rel.startsWith('../') || path.isAbsolute(rel) || !READ_ONLY.has(rel)) throw new Error('Unexpected SLA test read: ' + rel);
        return rel;
    }
    const register = (name, fn) => { if (typeof fn !== 'function') throw new Error('Unsupported SLA test options'); tests.push({name,fn}); };
    const builtin = {
        'node:test': register, 'node:assert/strict': assert, 'node:crypto': require('node:crypto'),
        'node:fs': {readFileSync(value, encoding) { const content = read(relative(value)); return encoding ? content : Buffer.from(content); }},
        'node:vm': {runInNewContext: vm.runInNewContext},
        'node:url': {fileURLToPath},
        'node:module': {createRequire() { return value => load(relative(value)); }}
    };
    function load(rel) {
        if (!SOURCES.has(rel)) throw new Error('Unreviewed SLA test dependency: ' + rel);
        if (cache.has(rel)) return cache.get(rel).exports;
        const module = {exports:{}}; cache.set(rel, module);
        const req = name => {
            if (Object.hasOwn(builtin, name)) return builtin[name];
            if (!name.startsWith('.')) throw new Error('External SLA test dependency forbidden: ' + name);
            return load(path.posix.normalize(path.posix.join(path.posix.dirname(rel), name)));
        };
        let code = read(rel).replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
        // This existing ESM test has a local binding called "require". Rename that
        // binding only, to avoid collision with the CommonJS wrapper used here.
        if (rel.endsWith('sla-contracts.v1.test.js')) {
            code = code.replace('const require=createRequire(import.meta.url);', 'const projectRequire=createRequire(import.meta.url);')
                .replace('const core=require(fileURLToPath(', 'const core=projectRequire(fileURLToPath(');
        }
        code = code.replace(/import\.meta\.url/gu, JSON.stringify(pathToFileURL(path.join(root, ...rel.split('/'))).href));
        if (!rel.startsWith('tamar-server/')) code = compile(rel, code);
        new vm.Script('(function(require,module,exports){\n' + code + '\n})', {filename:rel}).runInThisContext()(req,module,module.exports);
        return module.exports;
    }
    load('tamar-server/tests/sla-core.v1.test.cjs');
    const serverCount = tests.length;
    load('tamar-front/src/features/sla/__tests__/sla-contracts.v1.test.js');
    assert.equal(serverCount, 53, 'All existing SLA core tests must be registered');
    assert.equal(tests.length - serverCount, 14, 'All existing SLA client contracts must be registered');
    const results = [];
    for (const {name,fn} of tests) {
        try { await fn(); results.push({name,result:'PASS'}); log('[PASS] '+name); }
        catch (error) { results.push({name,result:'FAIL',message:error.stack||error.message}); log('[FAIL] '+name+'\n'+(error.stack||error.message)); }
    }
    const failed = results.filter(r => r.result === 'FAIL').length;
    const summary = {passed:results.length-failed,total:results.length,failed,results,scope:'existing SLA pure functions and client contracts; no live DB/browser'};
    if (failed) { const error = new Error('SLA contract checks failed: '+failed+'/'+results.length); error.results=summary; throw error; }
    return summary;
}
module.exports = {verify};
if (require.main === module) {
    const i=process.argv.indexOf('--root'); const root=i>=0?process.argv[i+1]:process.argv[2];
    if (!root) { console.error('Use --root <Tamar directory>'); process.exitCode=1; }
    else verify(root).then(r=>console.log(`SLA CHECKS: ${r.passed}/${r.total} PASS (isolated)`)).catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
}
