import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createTamarConfig } from '../vite.config.js';

test('development and production use only the main .env, and only two public keys are exposed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-build-environment-'));
    const bytes = 'VITE_TAMAR_LOGIN_MODE=LOCAL\nVITE_API_BASE_URL=http://127.0.0.1:4000\n';
    fs.writeFileSync(path.join(root, '.env'), bytes);
    const saved = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('VITE_')));
    try {
        for (const key of Object.keys(saved)) delete process.env[key];
        assert.throws(() => createTamarConfig({ command: 'build', mode: 'production' }, root), /LOCAL is development-only/);
        process.env.VITE_TAMAR_LOGIN_MODE = 'PROD';
        process.env.VITE_API_BASE_URL = 'https://tamar-build.example.invalid';
        assert.throws(() => createTamarConfig({ command: 'build', mode: 'production' }, root), /conflicts/);
        assert.equal(fs.readFileSync(path.join(root, '.env'), 'utf8'), bytes);
        delete process.env.VITE_TAMAR_LOGIN_MODE;
        delete process.env.VITE_API_BASE_URL;
        fs.writeFileSync(path.join(root, '.env'), 'VITE_TAMAR_LOGIN_MODE=PROD\nVITE_API_BASE_URL=https://tamar-build.example.invalid\n');
        const config = createTamarConfig({ command: 'build', mode: 'production' }, root);
        assert.equal(config.define['import.meta.env.VITE_TAMAR_LOGIN_MODE'], '"PROD"');
        assert.equal(config.define['import.meta.env.VITE_API_BASE_URL'], '"https://tamar-build.example.invalid"');
        assert.equal(config.cacheDir, path.join(root, '.vite'));
        assert.deepEqual(config.resolve.dedupe, ['react', 'react-dom']);
        assert.ok(config.optimizeDeps.include.includes('react-router-dom'));
        assert.deepEqual(createTamarConfig({ command: 'serve', mode: 'example' }, root).define, config.define);
        fs.appendFileSync(path.join(root, '.env'), 'VITE_TEST_KEY=ignored-test-value\n');
        assert.throws(() => createTamarConfig({ command: 'build', mode: 'production' }, root), /Unsupported public settings/);
        fs.writeFileSync(path.join(root, '.env'), 'VITE_TAMAR_LOGIN_MODE=PROD\nVITE_API_BASE_URL=http://127.0.0.1:4000\n');
        assert.throws(() => createTamarConfig({ command: 'build', mode: 'production' }, root), /HTTPS/);
        fs.writeFileSync(path.join(root, '.env'), bytes);
        assert.equal(createTamarConfig({ command: 'serve', mode: 'development' }, root).define['import.meta.env.VITE_TAMAR_LOGIN_MODE'], '"LOCAL"');
        fs.writeFileSync(path.join(root, '.env.local'), 'VITE_TAMAR_LOGIN_MODE=PROD');
        assert.throws(() => createTamarConfig({ command: 'serve', mode: 'development' }, root), /Only tamar-front\/.env is active/);
    } finally {
        for (const key of Object.keys(process.env).filter(key => key.startsWith('VITE_'))) delete process.env[key];
        Object.assign(process.env, saved);
        fs.rmSync(root, { recursive: true, force: true });
    }
});
