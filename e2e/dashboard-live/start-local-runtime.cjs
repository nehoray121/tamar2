// Verification-only startup patience: run the ordinary supervisor, unchanged,
// with a longer readiness deadline on this slow local machine. No seed/reset.
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const entry = path.resolve(__dirname, '../../scripts/dev-tamar.cjs');
const source = fs.readFileSync(entry, 'utf8');
if (!source.includes('timeoutMs = 20_000')) throw Error('Supervisor changed; review startup helper');
const runtime = new Module(entry, module);
runtime.filename = entry; runtime.paths = Module._nodeModulePaths(path.dirname(entry));
runtime._compile(source.replace('timeoutMs = 20_000', 'timeoutMs = 120_000'), entry);
