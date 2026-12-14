'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { spawnSync, execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const scriptPath = path.join(root, 'Repair-Tamar-ControlCenter-RemoveReset-FORCE.ps1');
const script = fs.readFileSync(scriptPath, 'utf8');
const payload = JSON.parse(zlib.gunzipSync(Buffer.from(script.match(/FromBase64String\('([A-Za-z0-9+/=]{100,})'\)/)[1], 'base64')));
const host = process.env.TAMAR_REPAIR_POWERSHELL || path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const output = path.resolve(root, 'artifacts/control-center-reset-removal-installer', new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex'));
fs.mkdirSync(output, { recursive: true });
const report = { host, output, startedAt: new Date().toISOString(), tests: [], runs: [], source: { scriptSha256: sha(fs.readFileSync(scriptPath)), payloadRepairId: payload.repairId } };
let sequence = 0;
function sha(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function text(buffer) { return buffer.toString('utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n'); }
function save() { fs.writeFileSync(path.join(output, 'script-tests.json'), JSON.stringify(report, null, 2)); }
function write(directory, relative, bytes) { const file = path.join(directory, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); }
function inverse(file, after) {
    const source = after.toString('utf8');
    const bom = source.startsWith('\uFEFF');
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    let value = text(after);
    for (const change of [...file.patches].reverse()) {
        const variant = change.variants[0];
        assert.equal(value.split(variant.after).length, 2, file.path + ' ' + change.id);
        value = value.replace(variant.after, variant.before);
    }
    return Buffer.from((bom ? '\uFEFF' : '') + value.replaceAll('\n', newline));
}
function fixture(label, { head = false, after = false } = {}) {
    const directory = path.join(output, String(++sequence).padStart(2, '0') + ' ' + label + ' Tamar Copy');
    fs.mkdirSync(directory, { recursive: true });
    for (const file of payload.files) {
        if (file.create) { if (after) write(directory, file.path, Buffer.from(file.contentBase64, 'base64')); continue; }
        const current = fs.readFileSync(path.join(root, file.path));
        const before = head ? execFileSync('git', ['show', 'HEAD:' + file.path], { cwd: root }) : inverse(file, current);
        write(directory, file.path, after ? current : before);
    }
    for (const relative of ['tamar-front/package.json', 'tamar-server/package.json', 'tamar-front/src/features/superAdmin/constants.js', 'tamar-server/src/api/routes/analytics.routes.js', 'e2e/itzi/fixture.cjs', 'tamar-server/tests/helpers/ticketCustomerFields.js']) {
        write(directory, relative, fs.readFileSync(path.join(root, relative)));
    }
    for (const file of payload.files.filter(file => !file.create)) {
        const source = fs.readFileSync(path.join(root, file.path), 'utf8');
        const imports = [...source.matchAll(/^\s*import\s+(?:[^;\n]*?\s+from\s+)?['"](\.[^'"]+)['"]/gm), ...source.matchAll(/\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g)];
        for (const [, relative] of imports) {
            if (relative.includes('node_modules')) continue;
            const absolute = path.resolve(path.dirname(path.join(root, file.path)), relative);
            const target = path.relative(root, absolute);
            if (!fs.existsSync(path.join(directory, target)) && fs.statSync(absolute, { throwIfNoEntry: false })?.isFile()) write(directory, target, fs.readFileSync(absolute));
        }
    }
    write(directory, 'tamar-front/src/auth-preserve.js', 'export const originalAuthorizationPolicy = "preserved";\n');
    write(directory, 'tamar-server/src/business-preserve.js', 'module.exports = { neverModify: true };\n');
    return directory;
}
function snapshot(directory, backups = false) {
    const result = {};
    function visit(relative = '') {
        const absolute = path.join(directory, relative);
        const stat = fs.lstatSync(absolute);
        if (stat.isSymbolicLink()) { result[relative] = 'LINK:' + fs.readlinkSync(absolute); return; }
        if (stat.isDirectory()) for (const name of fs.readdirSync(absolute).sort()) {
            if (!backups && ['.tamar-backups', 'node_modules', '.git', 'artifacts'].includes(name)) continue;
            visit(path.join(relative, name));
        }
        else result[relative.replaceAll('\\', '/')] = sha(fs.readFileSync(absolute));
    }
    visit(); return result;
}
function run(directory, options = [], { expectCode = 0, timeout = 120000, hostOverride, scriptOverride } = {}) {
    const selectedHost = hostOverride || host;
    const result = spawnSync(selectedHost, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptOverride || scriptPath, '-Root', directory, ...options], { cwd: output, windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 });
    const number = report.runs.length + 1;
    fs.writeFileSync(path.join(output, `run-${number}.stdout.log`), result.stdout || '');
    fs.writeFileSync(path.join(output, `run-${number}.stderr.log`), result.stderr || '');
    const summaryPath = result.stdout?.match(/SUMMARY_JSON=(.+)/)?.[1].trim();
    const summary = summaryPath && fs.existsSync(summaryPath) ? JSON.parse(fs.readFileSync(summaryPath, 'utf8').replace(/^\uFEFF/, '')) : null;
    report.runs.push({ number, directory, options, host: selectedHost, exitCode: result.status, error: result.error?.message, summaryPath, summary }); save();
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, expectCode, (result.stdout || '') + '\n' + (result.stderr || ''));
    assert.ok(summary, 'Missing summary JSON: ' + result.stdout + result.stderr);
    return summary;
}
function sameSources(directory, expected) { assert.deepEqual(snapshot(directory), expected); }
function originals(directory) {
    for (const file of payload.files) assert.deepEqual(fs.readFileSync(path.join(directory, file.path)), fs.readFileSync(path.join(root, file.path)), file.path);
}
async function test(name, action) {
    const started = Date.now();
    try { await action(); report.tests.push({ name, status: 'PASS', elapsedMs: Date.now() - started }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', elapsedMs: Date.now() - started, error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); process.exitCode = 1; }
    save();
}

async function main() {
    let clean, cleanBefore, installed;
    await test('CheckOnly על גרסה נקייה מלפני התיקון אינו משנה אף קובץ', () => {
        clean = fixture('clean-before'); cleanBefore = snapshot(clean);
        const before = snapshot(clean, true);
        const result = run(clean, ['-CheckOnly']);
        assert.equal(result.status, 'CHECK_REQUIRED'); assert.equal(result.repairRequired, true);
        assert.equal(result.filesChecked.filter(file => file.status === 'UPDATE').length, 5);
        assert.equal(result.filesChecked.filter(file => file.status === 'CREATE').length, 2);
        assert.equal(result.backupPath, null); assert.deepEqual(snapshot(clean, true), before);
    });
    await test('התקנה משחזרת בדיוק את שבעת הקבצים המאומתים ואת הגיבויים', () => {
        installed = run(clean);
        assert.equal(installed.status, 'INSTALLED'); assert.equal(installed.changedFiles.length, 7);
        originals(clean);
        const manifest = JSON.parse(fs.readFileSync(path.join(installed.backupPath, 'manifest.json'), 'utf8'));
        assert.equal(manifest.runId, installed.runId); assert.equal(manifest.files.length, 7);
        for (const file of manifest.files.filter(file => file.existed)) assert.equal(sha(fs.readFileSync(path.join(installed.backupPath, file.backupRelative))), cleanBefore[file.path]);
        assert.ok(installed.validations.some(check => check.name === 'FrontendTests' && check.status === 'NOT RUN'));
    });
    await test('הרצה שנייה ו־CheckOnly מזהים תיקון מותקן ללא שינוי נוסף', () => {
        const before = snapshot(clean);
        const second = run(clean);
        assert.equal(second.status, 'ALREADY_INSTALLED'); assert.equal(second.changedFiles.length, 0); assert.equal(second.backupPath, null);
        sameSources(clean, before);
        const checked = run(clean, ['-CheckOnly']); assert.equal(checked.status, 'CHECK_ALREADY_INSTALLED'); sameSources(clean, before);
    });
    await test('Rollback אמיתי משחזר כל byte ומסיר רק את שני הקבצים שנוצרו', () => {
        const result = run(clean, ['-Rollback', '-BackupPath', installed.backupPath]);
        assert.equal(result.status, 'ROLLED_BACK'); sameSources(clean, cleanBefore);
        const second = run(clean, ['-Rollback', '-BackupPath', installed.backupPath]);
        assert.equal(second.changedFiles.length, 0); sameSources(clean, cleanBefore);
    });
    await test('שינויים עסקיים אחרים באותם קבצים נשמרים בהתקנה רגילה ובשחזור', () => {
        const copy = fixture('unrelated-edits');
        for (const file of payload.files.filter(file => !file.create)) {
            const absolute = path.join(copy, file.path); const newline = fs.readFileSync(absolute, 'utf8').includes('\r\n') ? '\r\n' : '\n';
            fs.appendFileSync(absolute, newline + '// preserved business customization 005' + newline);
        }
        const before = snapshot(copy); const result = run(copy);
        for (const file of payload.files.filter(file => !file.create)) {
            assert.ok(text(fs.readFileSync(path.join(copy, file.path))).endsWith('// preserved business customization 005\n'));
        }
        run(copy, ['-Rollback', '-BackupPath', result.backupPath]); sameSources(copy, before);
    });
    await test('גרסת HEAD קודמת אינה מקבלת את ה־Refactor או את שינויי SharePoint הקודמים', () => {
        const copy = fixture('git-head-before', { head: true });
        const before = snapshot(copy); const hookBefore = fs.readFileSync(path.join(copy, payload.files[1].path), 'utf8');
        const result = run(copy);
        const hookAfter = fs.readFileSync(path.join(copy, payload.files[1].path), 'utf8');
        assert.ok(hookBefore.includes('window.history.pushState')); assert.ok(hookAfter.includes('window.history.pushState'));
        assert.ok(!hookAfter.includes('useNavigate'));
        const runtime = fs.readFileSync(path.join(copy, payload.files[4].path), 'utf8');
        assert.ok(runtime.includes("USER_ID: window.__TAMAR_FIXTURE_PROFILE_NUMBER__"));
        assert.ok(!runtime.includes('browserApiOrigin')); assert.ok(runtime.includes('retainDatabase = false'));
        run(copy, ['-Rollback', '-BackupPath', result.backupPath]); sameSources(copy, before);
    });
    await test('Force מתיר שינויי רווחים מזוהים; ללא Force ההתקנה נעצרת', () => {
        const copy = fixture('force-spacing');
        const target = path.join(copy, payload.files[0].path);
        fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace('scope, setScope, resetScope, options', 'scope ,  setScope , resetScope , options'));
        const before = snapshot(copy);
        run(copy, [], { expectCode: 2 }); sameSources(copy, before);
        const result = run(copy, ['-Force']); assert.equal(result.status, 'INSTALLED');
        assert.ok(result.filesChecked.some(file => file.compatibility === 'FORCE_KNOWN_TOKENS_ONLY'));
        run(copy, ['-Rollback', '-BackupPath', result.backupPath]); sameSources(copy, before);
    });
    await test('Force אינו מחייב שינוי נוסף בגרסה שכבר תואמת בדיוק', () => {
        const copy = fixture('force-exact'); const before = snapshot(copy);
        const result = run(copy, ['-Force']); originals(copy);
        run(copy, ['-Rollback', '-BackupPath', result.backupPath]); sameSources(copy, before);
    });
    await test('Force עוצר מול handler הכולל לוגיקה לא מזוהה, לפני שינוי כלשהו', () => {
        const copy = fixture('force-unknown-code'); const target = path.join(copy, payload.files[1].path);
        fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace("roomId: '' }), [setScope]);", "roomId: '' }); preserveBusinessRule(); }, [setScope]);"));
        const before = snapshot(copy); const result = run(copy, ['-Force'], { expectCode: 2 });
        assert.equal(result.status, 'BLOCKED'); sameSources(copy, before); assert.equal(result.changedFiles.length, 0);
    });
    await test('References נוספים ל־resetScope עוצרים גם Force בלי למחוק משתמשים משותפים', () => {
        const copy = fixture('shared-reference'); write(copy, 'tamar-front/src/shared-reset-usage.js', 'export const callback = resetScope;\n');
        const before = snapshot(copy); run(copy, ['-Force'], { expectCode: 2 }); sameSources(copy, before);
    });
    await test('עוגן כפול או קובץ חדש עם תוכן אחר אינם נדרסים', () => {
        for (const variant of ['duplicate', 'new-file-conflict']) {
            const copy = fixture(variant);
            if (variant === 'duplicate') fs.appendFileSync(path.join(copy, payload.files[1].path), "\nconst resetScope = useCallback(() => setScope({ environmentId: '', subEnvironmentId: '', roomId: '' }), [setScope]);\n    return { activeTab:\n");
            else write(copy, payload.files[6].path, 'existing local documentation\n');
            const before = snapshot(copy); run(copy, ['-Force'], { expectCode: 2 }); sameSources(copy, before);
        }
    });
    await test('קובץ חובה חסר או import מקומי שבור עוצרים לפני כתיבה', () => {
        for (const variant of ['missing-file', 'missing-import']) {
            const copy = fixture(variant);
            const removed = variant === 'missing-file' ? payload.files[1].path : 'tamar-front/src/components/common/Icon.jsx';
            fs.unlinkSync(path.join(copy, removed));
            const before = snapshot(copy); run(copy, [], { expectCode: 2 }); sameSources(copy, before);
        }
    });
    await test('שלוש תצורות UTF-8 ושמירת CRLF/LF נשמרות ללא שינוי קוד אחר', () => {
        for (const format of [{ bom: false, newline: '\n' }, { bom: true, newline: '\r\n' }, { bom: true, newline: '\n' }]) {
            const copy = fixture('encoding-' + (format.bom ? 'bom' : 'plain') + '-' + format.newline.length);
            for (const file of payload.files.filter(file => !file.create)) {
                const absolute = path.join(copy, file.path);
                fs.writeFileSync(absolute, (format.bom ? '\uFEFF' : '') + text(fs.readFileSync(absolute)).replaceAll('\n', format.newline));
            }
            const before = snapshot(copy); const result = run(copy);
            for (const file of payload.files.filter(file => !file.create)) {
                const actual = fs.readFileSync(path.join(copy, file.path), 'utf8');
                assert.equal(actual.startsWith('\uFEFF'), format.bom);
                assert.equal(actual.includes('\r\n'), format.newline === '\r\n');
                assert.equal(text(Buffer.from(actual)), text(fs.readFileSync(path.join(root, file.path))));
            }
            run(copy, ['-Rollback', '-BackupPath', result.backupPath]); sameSources(copy, before);
        }
    });
    await test('Rollback מסרב לגיבוי לא מזוהה או לגיבוי השייך לעותק אחר', () => {
        const copy = fixture('rollback-wrong-root'); const result = run(copy);
        const other = fixture('other-root'); const before = snapshot(other);
        run(other, ['-Rollback', '-BackupPath', result.backupPath], { expectCode: 5 }); sameSources(other, before);
        run(other, ['-Rollback', '-BackupPath', path.join(output, 'unknown-backup')], { expectCode: 5 }); sameSources(other, before);
    });
    await test('Rollback אינו דורס עריכה מאוחרת בקובץ קיים או בקובץ שנוצר בהתקנה', () => {
        for (const index of [0, 5]) {
            const copy = fixture('rollback-edited-' + index); const result = run(copy);
            const absolute = path.join(copy, payload.files[index].path); const newline = fs.readFileSync(absolute, 'utf8').includes('\r\n') ? '\r\n' : '\n';
            fs.appendFileSync(absolute, newline + '// preserve later edits' + newline);
            const before = snapshot(copy); run(copy, ['-Rollback', '-BackupPath', result.backupPath], { expectCode: 5 }); sameSources(copy, before);
        }
    });
    await test('Rollback מאמת את הגיבוי ואת ה־postimage ואינו סומך על JSON ששונה', () => {
        for (const variant of ['backup-bytes', 'manifest-postimage', 'manifest-path']) {
            const copy = fixture(variant); const result = run(copy); const before = snapshot(copy);
            const manifestPath = path.join(result.backupPath, 'manifest.json'); const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            if (variant === 'backup-bytes') fs.appendFileSync(path.join(result.backupPath, manifest.files[0].backupRelative), '\nchanged\n');
            else { if (variant === 'manifest-postimage') manifest.files[0].afterSha256 = '0'.repeat(64); else manifest.files[0].path = '../outside.txt'; fs.writeFileSync(manifestPath, JSON.stringify(manifest)); }
            run(copy, ['-Rollback', '-BackupPath', result.backupPath], { expectCode: 5 }); sameSources(copy, before);
        }
    });
    await test('התקנה חלקית מוכרת ממשיכה בבטחה ו־Rollback משחזר את המצב החלקי המקורי', () => {
        const copy = fixture('partial-install');
        write(copy, payload.files[0].path, fs.readFileSync(path.join(root, payload.files[0].path)));
        const hookFile = path.join(copy, payload.files[1].path);
        const change = payload.files[1].patches[0].variants[0];
        fs.writeFileSync(hookFile, fs.readFileSync(hookFile, 'utf8').replace(change.before.replaceAll('\n', '\r\n'), change.after.replaceAll('\n', '\r\n')));
        const before = snapshot(copy); const result = run(copy); originals(copy);
        assert.ok(result.changedFiles.length < 7);
        run(copy, ['-Rollback', '-BackupPath', result.backupPath]); sameSources(copy, before);
    });
    await test('זיהוי תיקיית הפרויקט מתוך tamar-front ומתוך תיקיית אב יחידה', () => {
        const copy = fixture('root-detection'); const before = snapshot(copy, true);
        assert.equal(run(path.join(copy, 'tamar-front'), ['-CheckOnly']).root, copy);
        const parent = path.dirname(copy);
        const container = path.join(output, 'single-parent'); fs.mkdirSync(container);
        const moved = path.join(container, 'Tamar'); fs.renameSync(copy, moved);
        assert.equal(run(container, ['-CheckOnly']).root, moved);
        assert.deepEqual(snapshot(moved, true), before); assert.ok(parent.startsWith(output));
    });
    await test('Junction בקובץ יעד נדחה; לא נכתבים קבצים מחוץ לעותק הבדיקה', () => {
        const copy = fixture('junction'); const source = path.join(copy, 'tamar-front/src/features/superAdmin/components');
        const outside = path.join(output, 'junction-owned-target');
        assert.ok(source.startsWith(output + path.sep)); assert.ok(outside.startsWith(output + path.sep));
        fs.renameSync(source, outside); fs.symlinkSync(outside, source, 'junction');
        const before = snapshot(outside, true); run(copy, ['-Force'], { expectCode: 2 }); assert.deepEqual(snapshot(outside, true), before);
    });
    await test('ה־PS1 פועל כקובץ עצמאי לאחר העתקה לתיקייה ללא משאבים נלווים', () => {
        const standalone = path.join(output, 'standalone script', path.basename(scriptPath));
        fs.mkdirSync(path.dirname(standalone)); fs.copyFileSync(scriptPath, standalone);
        const copy = fixture('standalone'); const before = snapshot(copy);
        const result = run(copy, [], { scriptOverride: standalone }); originals(copy);
        run(copy, ['-Rollback', '-BackupPath', result.backupPath], { scriptOverride: standalone }); sameSources(copy, before);
    });
    await test('התקנה, זיהוי התקנה חוזרת ושחזור פועלים גם ב־PowerShell 7', () => {
        const copy = fixture('powershell-7'); const before = snapshot(copy);
        const selected = process.env.TAMAR_REPAIR_PWSH || 'pwsh.exe';
        const result = run(copy, [], { hostOverride: selected }); originals(copy);
        assert.equal(run(copy, [], { hostOverride: selected }).status, 'ALREADY_INSTALLED');
        run(copy, ['-Rollback', '-BackupPath', result.backupPath], { hostOverride: selected }); sameSources(copy, before);
    });
    if (process.argv.includes('--integration') && !report.tests.some(test => test.status === 'FAIL')) {
        await test('עותק מלא מלפני התיקון: התקנה, בדיקות Frontend, בניית production ו־E2E מבודד', () => {
            // בדיקות המוצר הקיימות משתמשות לעיתים ב־URL.pathname כנתיב קובץ.
            // בדיקות המתקין לעיל מכסות נתיבים עם רווחים; לרגרסיה המלאה נדרש נתיב ללא רווחים.
            const copy = path.join(output, 'full-integration-Tamar-Copy');
            fs.mkdirSync(copy);
            const entries = ['package.json', 'package-lock.json', 'tamar-front', 'tamar-server', 'e2e', 'scripts', 'tests', 'docs'];
            for (const entry of entries) {
                const source = path.join(root, entry); const target = path.join(copy, entry);
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.cpSync(source, target, { recursive: true, filter: sourcePath => {
                    const relative = path.relative(root, sourcePath).replaceAll('\\', '/');
                    return !relative.split('/').some(part => ['node_modules', 'dist', '.git', '.vite', '.tamar-backups', 'artifacts', 'test-results', 'playwright-report'].includes(part)) && !/(?:^|\/)(?:active-run|before-run)\.json$/.test(relative);
                } });
            }
            for (const relative of ['node_modules', 'tamar-front/node_modules', 'tamar-server/node_modules']) fs.symlinkSync(path.join(root, relative), path.join(copy, relative), 'junction');
            write(copy, '.git', 'gitdir: ' + path.join(root, '.git').replaceAll('\\', '/') + '\n');
            for (const file of payload.files) {
                if (file.create) {
                    const target = path.join(copy, file.path);
                    if (fs.existsSync(target)) fs.unlinkSync(target);
                } else write(copy, file.path, inverse(file, fs.readFileSync(path.join(root, file.path))));
            }
            const before = snapshot(copy);
            const result = run(copy, [], { timeout: 600000 });
            report.integration = { root: copy, runId: result.runId, backupPath: result.backupPath, summaryPath: report.runs.at(-1).summaryPath, validations: result.validations };
            originals(copy);
            for (const name of ['JavaScriptSyntax', 'FrontendTests', 'ProductionBuild', 'IsolatedBrowserE2E']) assert.ok(result.validations.some(check => check.name === name && check.status === 'PASS'), name + ': ' + JSON.stringify(result.validations));
            run(copy, ['-Rollback', '-BackupPath', result.backupPath], { timeout: 180000 }); sameSources(copy, before);
        });
    }
}

main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; })
    .finally(() => { report.finishedAt = new Date().toISOString(); report.passed = report.tests.filter(test => test.status === 'PASS').length; report.failed = report.tests.filter(test => test.status === 'FAIL').length; save(); console.log(JSON.stringify({ output, passed: report.passed, failed: report.failed })); });
