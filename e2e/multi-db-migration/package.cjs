'use strict';
// Scoped, non-destructive packaging. Never copies raw databases or private runtime state.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const migration = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'tamar-multi-db-current.json')));
const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
const results = JSON.parse(fs.readFileSync(path.join(migration.output, 'RESULTS.json')));
if (results.acceptance?.status !== 'PASS' || results.finalFrozenCandidate?.aggregate !== run.aggregate) throw Error('Final isolated acceptance and matching candidate required');
const candidate = JSON.parse(fs.readFileSync(path.join(run.output, 'manifests/candidate.json')));
const baseline = JSON.parse(fs.readFileSync(path.join(migration.output, 'evidence/BASELINE.json')));
const prior = new Map(baseline.files.map(file => [file.path, file]));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
for (const file of candidate.files) for (const root of [run.root, run.candidate]) {
    if (sha(fs.readFileSync(path.join(root, file.path))) !== file.sha256) throw Error('Candidate changed before packaging: ' + file.path);
}
const staging = path.join(migration.output, 'private', 'acceptance-package');
if (fs.existsSync(staging)) throw Error('Never overwrite package staging');
fs.mkdirSync(staging);
const included = [], excludedImages = [], redactions = { tokens: 0, secretProperties: 0, identifiers: 0 };
function put(relative, bytes, sourceBytes = bytes) {
    if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) throw Error('Unsafe package path');
    const target = path.join(staging, relative); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx' });
    included.push({ path: relative.replaceAll('\\', '/'), size: bytes.length, sha256: sha(bytes), sourceSha256: sha(sourceBytes) });
}
const identifier = value => { redactions.identifiers++; return `[SYNTHETIC_ID length=${String(value).length} digest=${sha(String(value)).slice(0, 12)}]`; };
function sanitizeText(value) {
    return value.replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, () => { redactions.tokens++; return '[REDACTED_PRIVATE_KEY]'; })
        .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, () => { redactions.tokens++; return '[REDACTED_TOKEN]'; })
        .replace(/Bearer\s+(?!\[)[A-Za-z0-9._~+\/-]{16,}/gi, () => { redactions.tokens++; return 'Bearer [REDACTED_TOKEN]'; })
        .replace(/([?&]sid=)[A-Za-z0-9_-]+/gi, '$1[REDACTED_SESSION_ID]')
        .replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/gi, '[ISOLATED_MONGO_URI_OMITTED]')
        .replace(/(?<![A-Za-z0-9])(?:\d{10}|\d{9}|\d{7})(?![A-Za-z0-9])/g, identifier)
        .replace(/C:[\\/]Users[\\/]nehor(?=[\\/])/gi, '<USERPROFILE>');
}
function sanitizeJson(value, key = '') {
    if (/^(?:accessToken|refreshToken|sessionToken|sessionId|confirmationToken|previewToken|authorization|cookie|set-cookie|password|secret|privateKey|jwt)$/i.test(key) && value) {
        redactions.secretProperties++; return '[REDACTED_SECRET]';
    }
    if (/^(?:personalNumber|personal_number|phone|phoneNumber|customerId|customerPersonalNumber)$/i.test(key) && ['number', 'string'].includes(typeof value)) return identifier(value);
    if (typeof value === 'string') return sanitizeText(value);
    if (Array.isArray(value)) return value.map(item => sanitizeJson(item));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, sanitizeJson(item, name)]));
    return value;
}
function evidence(source, target) {
    const bytes = fs.readFileSync(source); const raw = bytes.toString('utf8');
    const sanitized = source.endsWith('.json') ? JSON.stringify(sanitizeJson(JSON.parse(raw)), null, 2)
        : source.endsWith('.jsonl') ? raw.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.stringify(sanitizeJson(JSON.parse(line)))).join('\n')
        : sanitizeText(raw);
    put(target, Buffer.from(sanitized + '\n'), bytes);
}
const changes = candidate.files.filter(file => prior.get(file.path)?.sha256 !== file.sha256);
const scoped = changes.filter(file => /^(?:tamar-front\/src\/|tamar-server\/(?:src|scripts|tests|migrations)\/|scripts\/|e2e\/|tests\/)/.test(file.path)
    || ['docs/multi-db-migration.md', 'docs/local-auth-verification-matrix.md', 'tamar-server/.env.example', 'package.json', 'tamar-server/package.json'].includes(file.path));
let diff = '';
for (const file of scoped) {
    if (/\.(?:woff2?|ttf|otf|pem|key|png|zip)$/i.test(file.path)) throw Error('Unexpected binary/private changed source: ' + file.path);
    const current = path.join(run.candidate, file.path), bytes = fs.readFileSync(current);
    if (file.path !== 'docs/multi-db-migration.md') put('changes/files/' + file.path, bytes);
    const before = path.join(migration.baseline, file.path);
    if (fs.existsSync(before)) {
        let output;
        try { output = execFileSync('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-ext-diff', '--', before, current], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
        catch (error) { if (error.status !== 1) throw error; output = error.stdout; }
        for (const [absolute, replacement] of [[before, 'baseline/' + file.path], [current, 'current/' + file.path]]) {
            output = output.replaceAll(absolute.replaceAll('\\', '/'), replacement).replaceAll(absolute, replacement);
        }
        diff += output;
    } else diff += `diff --git a/${file.path} b/${file.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${file.path}\n@@ -0,0 +1,${bytes.toString('utf8').trimEnd().split(/\r?\n/).length} @@\n` + bytes.toString('utf8').trimEnd().split(/\r?\n/).map(line => '+' + line).join('\n') + '\n';
}
put('changes/migration.patch', Buffer.from(diff));
put('changes/changed-files.json', Buffer.from(JSON.stringify({ basis: 'Complete captured working tree, not HEAD', baselineAggregate: baseline.aggregate, candidateAggregate: run.aggregate, files: scoped }, null, 2)));
for (const name of ['REPORT.md', 'RESULTS.json']) evidence(path.join(migration.output, name), name);
put('docs/multi-db-migration.md', fs.readFileSync(path.join(run.candidate, 'docs/multi-db-migration.md')));
for (const directory of ['results', 'database', 'manifests']) for (const name of fs.readdirSync(path.join(run.output, directory))) {
    if (!name.endsWith('.json') || name === 'git-state.json') continue;
    evidence(path.join(run.output, directory, name), 'evidence/final/' + directory + '/' + name);
}
for (const name of fs.readdirSync(path.join(run.output, 'logs')).filter(name => name.endsWith('.log'))) evidence(path.join(run.output, 'logs', name), 'evidence/final/logs/' + name);
for (const name of ['event-review.json', 'manual-event-dispositions.json']) {
    const source = path.join(run.output, 'network', name); if (fs.existsSync(source)) evidence(source, 'evidence/final/network/' + name);
}
evidence(path.join(run.output, 'attempts/browser.jsonl'), 'evidence/final/attempts/browser.jsonl');
for (const name of ['BASELINE.json', 'INDEPENDENT-QA.json', 'PERSISTENCE-WORKFLOW-PEER-REVIEW.json', 'WORKFLOW-REVIEW-FIXES.json']) evidence(path.join(migration.output, 'evidence', name), 'evidence/review/' + name);
for (const name of ['backend-integration-first.log', 'backend-integration-targeted-fixes.log', 'backend-recommendation-denial-recheck.log', 'migration-expanded-first.log', 'migration-postwrite-refusal-check.log', 'frontend-dashboard-dependencies-recheck.log']) {
    const source = path.join(migration.output, 'logs', name); if (fs.existsSync(source)) evidence(source, 'evidence/diagnosis/' + name);
}
for (const [label, names] of [
    ['integrated-01', ['logs/migration.log', 'results/migration.json']],
    ['integrated-02', ['logs/frontend-all.log', 'logs/local-auth-matrix.log', 'logs/backend-package.log', 'results/backend-package.json', 'results/backend-package-interruption.json']],
    ['integrated-04', ['logs/browser.log', 'results/browser.json', 'attempts/browser.jsonl']]
]) for (const name of names) {
    const source = path.join(migration.output, 'private', label, name);
    if (fs.existsSync(source)) evidence(source, 'evidence/diagnosis/' + label + '/' + name);
}
// Screenshots must carry a matching mask observation from this exact run.
const masked = new Set();
for (const name of fs.readdirSync(path.join(run.output, 'assertions')).filter(name => name.endsWith('event-coverage.json'))) {
    const data = JSON.parse(fs.readFileSync(path.join(run.output, 'assertions', name)));
    for (const event of data.events || []) if (event.kind === 'privacy-masked-screenshot' && event.file) masked.add(path.basename(event.file));
}
const screenshots = fs.readdirSync(path.join(run.output, 'screenshots')).filter(name => name.endsWith('.png'));
const selected = screenshots.filter(name => /JOURNEY-03|SLA-F03|CHAT-F01|SET-13|USER-07|ROOM-/.test(name)).slice(0, 12);
for (const name of selected) {
    if (!masked.has(name)) { excludedImages.push(name); continue; }
    put('evidence/screenshots/' + name, fs.readFileSync(path.join(run.output, 'screenshots', name)));
}
const leaks = [];
for (const file of included.filter(file => !file.path.endsWith('.png'))) {
    const text = fs.readFileSync(path.join(staging, file.path), 'utf8');
    if (/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) leaks.push(file.path);
}
if (leaks.length) throw Error('Secret scan failed: ' + leaks.join(', '));
put('evidence/package-scan.json', Buffer.from(JSON.stringify({ status: 'PASS', candidateAggregate: run.aggregate, redactions, excludedImages,
    sourcePolicy: 'Scoped source and tests retain exact bytes, including explicitly synthetic fixtures. Runtime credentials, private sessions, real data, fonts, raw databases and dependencies are excluded. Evidence text is sanitized; selected images require current-run masking observations.',
    filesScanned: included.length, imageCount: included.filter(file => file.path.endsWith('.png')).length }, null, 2)));
const manifestBytes = Buffer.from(JSON.stringify({ runId: migration.runId, candidateAggregate: run.aggregate,
    note: 'Sizes and SHA256 cover packaged bytes. This manifest excludes itself; ZIP verification records its hash and the ZIP hash outside the archive.', files: included.sort((a, b) => a.path.localeCompare(b.path)) }, null, 2));
fs.writeFileSync(path.join(staging, 'SHA256SUMS.json'), manifestBytes, { flag: 'wx' });
const archive = path.join(path.dirname(migration.output), 'tamar-multi-db-' + migration.runId + '.zip');
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, '../full-system-acceptance/verify-zip.ps1'),
    '-Source', staging, '-Zip', archive, '-ManifestSha', sha(manifestBytes), '-Result', path.join(migration.output, 'PACKAGE-VERIFICATION.json')], { windowsHide: true, stdio: 'inherit' });
