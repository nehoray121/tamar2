'use strict';
// Read-only independent reconciliation of saved evidence. No app, browser, or DB jobs.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, '../active-run.json')));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => fs.existsSync(path.join(run.output, file)) ? JSON.parse(fs.readFileSync(path.join(run.output, file))) : null;
const lines = file => fs.existsSync(path.join(run.output, file)) ? fs.readFileSync(path.join(run.output, file), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const manifest = read('manifests/candidate.json');
const sourceChecks = (manifest?.files || []).map(row => {
  const candidate = path.join(run.candidate, row.path);
  return { path: row.path, exists: fs.existsSync(candidate), matches: fs.existsSync(candidate) && hash(fs.readFileSync(candidate)) === row.sha256 };
});
const productionChecks = (read('manifests/production-before.json') || []).map(row => {
  const file = path.join(run.root, row.path);
  return { path: row.path, exists: fs.existsSync(file), matches: fs.existsSync(file) && hash(fs.readFileSync(file)) === row.sha256 };
});
const attempts = lines('attempts/browser.jsonl');
const byCase = new Map();
for (const a of attempts) { const id = a.caseId || `${a.source}::${a.title}`; const rows = byCase.get(id) || []; rows.push(a); byCase.set(id, rows); }
const selected = read('SELECTED-TESTS.json');
const selectedIds = new Set((selected?.tests || []).map(a => `${a.source}::${a.title}`));
const count = rows => rows.reduce((counts, a) => { counts[a.runnerStatus] = (counts[a.runnerStatus] || 0) + 1; return counts; }, {});
const byStage = {};
for (const a of attempts) (byStage[a.stage] ||= []).push(a);
const inventory = directory => fs.existsSync(path.join(run.output, directory)) ? fs.readdirSync(path.join(run.output, directory)).sort() : [];
const result = {
  at: new Date().toISOString(), runId: run.runId, revision: run.revision || 1, aggregate: run.aggregate,
  source: { frozenFiles: sourceChecks.length, candidateMismatches: sourceChecks.filter(r => !r.matches), productionFiles: productionChecks.length, productionMismatches: productionChecks.filter(r => !r.matches) },
  counts: { selectedUniqueCases: selectedIds.size, attempts: attempts.length, executedUniqueCases: byCase.size, first: count([...byCase.values()].map(a => a[0])), latest: count([...byCase.values()].map(a => a.at(-1))), stages: Object.fromEntries(Object.entries(byStage).map(([key, rows]) => [key, { attempts: rows.length, ...count(rows) }])) },
  selectedNotExecuted: [...selectedIds].filter(id => !byCase.has(id)),
  executedNotSelected: [...byCase.keys()].filter(id => !selectedIds.has(id)),
  repeatedCases: [...byCase.entries()].filter(([, a]) => a.length > 1).map(([caseId, rows]) => ({ caseId, attempts: rows.map(a => ({ attempt: a.attempt, stage: a.stage, startedAt: a.startedAt, runnerStatus: a.runnerStatus })) })),
  firstFailures: [...byCase.entries()].filter(([, a]) => a[0].runnerStatus !== 'passed').map(([caseId, rows]) => ({ caseId, first: rows[0], latest: rows.at(-1) })),
  files: { results: inventory('results'), screenshots: inventory('screenshots'), emails: inventory('emails'), evidence: inventory('evidence') },
  caution: 'Runner PASS counts are case execution outcomes only, not per-action or per-role completeness. Raw event logs, direct screenshots and the final action matrix require independent semantic review.'
};
const stamp = new Date().toISOString().replace(/[-:.]/g, '');
const destination = path.join(run.output, 'agents', `independent-qa-reconciliation-${stamp}.json`);
fs.writeFileSync(destination, JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ destination, source: result.source, counts: result.counts, selectedNotExecuted: result.selectedNotExecuted.length, firstFailures: result.firstFailures.map(a => a.caseId) }, null, 2));
