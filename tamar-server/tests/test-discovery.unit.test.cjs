'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

test('general discovery includes every suite except the explicitly dedicated exact-runtime probe', () => {
    const root = path.resolve(__dirname, '..');
    const collect = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(dir, entry.name);
        return entry.isDirectory() ? entry.name === 'helpers' ? [] : collect(file)
            : /\.test\.(?:js|cjs)$/.test(entry.name) ? [path.relative(root, file).replaceAll('\\', '/')] : [];
    });
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/run-tests.js'), '--list'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const actual = JSON.parse(result.stdout);
    assert.deepEqual(actual, collect(path.join(root, 'tests')).filter(file => file !== 'tests/node20-runtime.test.cjs').sort());
    assert.ok(actual.includes('tests/phase5r-commonjs-routes.test.js'));
    assert.match(fs.readFileSync(path.join(root, 'scripts/test-node20.js'), 'utf8'), /node20-runtime\.test\.cjs/);
    assert.match(fs.readFileSync(path.join(root, 'tests/node20-runtime.test.cjs'), 'utf8'), /assert\.equal\(process\.versions\.node, '20\.11\.1'\)/);
});
