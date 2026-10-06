const fs = require('node:fs');
const path = require('node:path');
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));
const scrub = text => String(text || '').replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED_TOKEN]');
class Reporter {
    onTestEnd(test, result) {
        const id = test.title.match(/^\[([^\]]+)\]/)?.[1] || test.title;
        const file = path.join(audit.output, 'attempts/browser.jsonl');
        const prior = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(item => item.scenarioId === id).length : 0;
        fs.appendFileSync(file, JSON.stringify({ scenarioId: id, title: test.title, attempt: prior + 1, startedAt: result.startTime.toISOString(), durationMs: result.duration,
            runnerStatus: result.status, status: test.annotations.find(item => item.type === 'product-status')?.description || (result.status === 'passed' ? 'PASS' : result.status === 'skipped' ? 'NOT_RUN' : 'FAIL'),
            evidenceType: 'REAL_UI_API', source: path.relative(process.cwd(), test.location.file).replaceAll('\\', '/'),
            errors: result.errors.map(error => scrub(error.message)), annotations: test.annotations }) + '\n');
    }
}
module.exports = Reporter;
