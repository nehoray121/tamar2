const fs = require('node:fs');
const path = require('node:path');
const { scrub } = require('./supervision.cjs');
const audit = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, 'active-run.json')));
const scenarioId = test => test.title.match(/^\[([^\]]+)\]/)?.[1] || test.title;
class Reporter {
    constructor() { this.completed = 0; this.passed = 0; this.failed = 0; this.total = 0; this.current = null; }
    write(kind) {
        const progress = { at: new Date().toISOString(), kind, currentScenario: this.current, completed: this.completed, passed: this.passed, failed: this.failed, remaining: this.total - this.completed, total: this.total };
        fs.writeFileSync(path.join(audit.output, 'private/browser-progress.json'), JSON.stringify(progress));
        fs.appendFileSync(path.join(audit.output, 'browser-progress.jsonl'), JSON.stringify(progress) + '\n');
    }
    onBegin(config, suite) {
        const tests = suite.allTests(); this.total = tests.length;
        const selected = tests.map(test => ({ scenarioId: scenarioId(test), title: test.title, source: path.relative(process.cwd(), test.location.file).replaceAll('\\', '/'), line: test.location.line, timeoutMs: test.timeout }));
        const stage = process.env.TAMAR_STAGE_LABEL;
        const name = process.argv.includes('--list') ? 'SELECTED-TESTS.json' : stage && stage !== 'browser-full' ? `selections/${stage}.json` : 'EXECUTED-SELECTION.json';
        fs.mkdirSync(path.dirname(path.join(audit.output, name)), { recursive: true });
        fs.writeFileSync(path.join(audit.output, name), JSON.stringify({ at: new Date().toISOString(), count: selected.length, filters: { grep: config.grep.toString(), grepInvert: config.grepInvert?.toString() || null }, tests: selected }, null, 2));
        if (!process.argv.includes('--list')) this.write('suite-begin');
    }
    onTestBegin(test) { this.current = scenarioId(test); this.write('scenario-begin'); }
    onTestEnd(test, result) {
        const id = scenarioId(test), file = path.join(audit.output, 'attempts/browser.jsonl');
        const caseId = `${path.relative(process.cwd(), test.location.file).replaceAll('\\', '/')}::${test.title}`;
        const prior = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(item => (item.caseId || `${item.source}::${item.title}`) === caseId).length : 0;
        fs.appendFileSync(file, JSON.stringify({ scenarioId: id, caseId, stage: process.env.TAMAR_STAGE_LABEL || 'browser', title: test.title, attempt: prior + 1, startedAt: result.startTime.toISOString(), durationMs: result.duration,
            runnerStatus: result.status, status: test.annotations.find(item => item.type === 'product-status')?.description || (result.status === 'passed' ? 'PASS' : result.status === 'skipped' ? 'NOT_RUN' : 'FAIL'),
            evidenceType: test.annotations.find(item => item.type === 'evidence-type')?.description || (id.startsWith('RES-03-') ? 'SYNTHETIC_OBSERVER_SELF_TEST_WITH_REAL_DENIAL' : 'REAL_UI_API'), source: path.relative(process.cwd(), test.location.file).replaceAll('\\', '/'),
            errors: result.errors.map(error => scrub(error.message)), failureDetails: result.errors.map(error => ({ message: scrub(error.message), stack: error.stack ? scrub(error.stack) : null, location: error.location || null })), annotations: test.annotations }) + '\n');
        this.completed++; if (result.status === 'passed') this.passed++; else this.failed++; this.write('scenario-end'); this.current = null;
    }
    onEnd(result) { if (process.argv.includes('--list')) return; this.current = null; this.write(`suite-${result.status}`); }
}
module.exports = Reporter;
