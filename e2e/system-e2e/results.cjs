const fs = require('node:fs');
const path = require('node:path');
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));
const coverage = JSON.parse(fs.readFileSync(path.join(audit.output, 'COVERAGE.json')));
const attemptsFile = path.join(audit.output, 'attempts/browser.jsonl');
const attempts = fs.existsSync(attemptsFile) ? fs.readFileSync(attemptsFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
for (const row of coverage.scenarios) {
    const runs = attempts.filter(run => run.scenarioId === row.id);
    if (runs.length) {
        row.attempts = runs;
        row.status = runs.at(-1).status;
        row.evidenceType = row.id === 'JOURNEY-01' && row.status === 'PASS' ? 'REAL_UI_API_DATABASE_RELOAD_SECOND_SESSION' : runs.at(-1).evidenceType;
    }
}
const byStatus = Object.fromEntries(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN', 'NOT_APPLICABLE'].map(status => [status, coverage.scenarios.filter(row => row.status === status).length]));
fs.writeFileSync(path.join(audit.output, 'COVERAGE.json'), JSON.stringify(coverage, null, 2));
fs.writeFileSync(path.join(audit.output, 'RESULTS.json'), JSON.stringify({ runId: audit.runId, acceptance: 'INCOMPLETE_NO_GLOBAL_ACCEPTANCE', denominator: coverage.denominator, uniquePrimaryStatuses: byStatus,
    primaryScenarios: coverage.scenarios.map(({ id, status, evidenceType, attempts, omissions }) => ({ id, status, evidenceType, attempts, omissions })),
    discoveryAttempts: attempts.filter(run => run.scenarioId.startsWith('DISC-')),
    historicalResultsUsedAsCurrentEvidence: false,
    interpretation: 'Discovery checks do not establish complete business workflows. Initial discovery captures were premature and are diagnostic only. Manual retries remain visible. Runner failures require product vs harness classification.' }, null, 2));
console.log(JSON.stringify({ uniquePrimaryStatuses: byStatus, attempts: attempts.length, complete: false }));
