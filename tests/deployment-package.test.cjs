'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { packageRelease } = require('../scripts/package-split-deployment.cjs');
const root = path.resolve(__dirname, '..');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('split release preserves exact locks and self-contained runtime entrypoints without secrets or installs', () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-package-test-'));
    try {
        const output = packageRelease(path.join(temporary, 'release'));
        const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json')));
        assert.equal(manifest.backendRuntime, '20.11.1');
        assert.equal(manifest.productionUrlsConfigured, false);
        for (const [side, source] of [['frontend', path.join(root, 'tamar-front')], ['backend', path.join(root, 'tamar-server')]]) {
            assert.equal(hash(path.join(output, side, 'package-lock.json')), hash(path.join(source, 'package-lock.json')));
            const status = fs.readFileSync(path.join(output, side, 'RELEASE-STATUS.txt'), 'utf8');
            assert.match(status, /NOT APPROVED FOR PRODUCTION/);
            assert.match(status, /packaging does not run or certify an audit/);
            assert.match(status, /does not prove caller identity/);
            assert.match(status, /Logout does not revoke/);
            assert.doesNotMatch(status, /audit reports \d|zero vulnerabilities/i);
            assert.equal(hash(path.join(output, side, 'ENV-GUIDE.md')), hash(path.join(root, 'ENV-GUIDE.md')));
            for (const document of ['sharepoint-sso-frontend.md', 'sharepoint-sso-backend.md']) {
                assert.equal(hash(path.join(output, side, document)), hash(path.join(root, 'docs', document)));
            }
        }
        const backend = JSON.parse(fs.readFileSync(path.join(output, 'backend/package.json')));
        assert.deepEqual(Object.keys(backend.scripts).sort(), ['check:deployment', 'start', 'start:sla']);
        for (const entry of ['backend/src/server.js', 'backend/scripts/sla-worker.js', 'backend/scripts/check-deployment.js',
            'backend/scripts/migrate-itzi-v2.js', 'backend/scripts/migrate-environment-ou.js', 'backend/scripts/upgrade-itzi-field-visibility.js',
            'backend/scripts/itzi-client-admin.js', 'backend/scripts/fake-itzi-client.js', 'backend/docs/itzi-openapi.json',
            'backend/docs/itzi-configuration.md', 'backend/docs/itzi-client-handoff.md', 'backend/docs/itzi-operations-client-handoff.md',
            'frontend/scripts/build-production.mjs', 'frontend/scripts/build-provenance.mjs', 'frontend/index.html']) {
            assert.ok(fs.existsSync(path.join(output, entry)), entry);
        }
        for (const name of ['migrate-itzi-v2.js', 'migrate-environment-ou.js', 'upgrade-itzi-field-visibility.js', 'itzi-client-admin.js', 'fake-itzi-client.js']) {
            assert.equal(hash(path.join(output, 'backend/scripts', name)), hash(path.join(root, 'tamar-server/scripts', name)), name);
        }
        assert.equal(hash(path.join(output, 'backend/docs/itzi-openapi.json')), hash(path.join(root, 'docs/itzi-openapi.json')));
        assert.ok(!fs.existsSync(path.join(output, 'backend/scripts/bootstrap-local-installation.js')));
        assert.ok(!fs.existsSync(path.join(output, 'backend/scripts/local-auth/server.js')));
        for (const file of manifest.files) {
            assert.doesNotMatch(file.path, /(^|\/)(node_modules|__tests__|\.git)(\/|$)|(^|\/)\.env(?:\.[^/]*)?$/);
            assert.equal(hash(path.join(output, file.path)), file.sha256, file.path);
            if (file.path.startsWith('backend/') && file.path.endsWith('.js')) {
                const absolute = path.join(output, file.path);
                const source = fs.readFileSync(absolute, 'utf8');
                for (const match of source.matchAll(/require\(\s*(['"])(\.[^'"]+)\1\s*\)/g)) {
                    assert.doesNotThrow(() => createRequire(absolute).resolve(match[2]),
                        `${file.path} requires unpackaged relative module ${match[2]}`);
                }
            }
        }
        assert.throws(() => packageRelease(output), /must be a new directory/);
    } finally {
        // Only the unique directory allocated by this test is removed.
        fs.rmSync(temporary, { recursive: true, force: true });
    }
});
