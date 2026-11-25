import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const read = (relative) => readFile(resolve(process.cwd(), relative), 'utf8');

test('LOCAL-AUTH-FE-001 local modules are reachable only through explicit development dynamic imports', async () => {
    const runtime = await read('src/features/auth/runtimeAuthentication.js');
    const appShell = await read('src/components/layout/AppShell.jsx');
    assert.match(runtime, /config\.loginMode === 'LOCAL'\) assertLocalDevelopmentAvailable\(\)/);
    assert.equal(runtime.includes("import('./local/localDevelopmentAuth.js')"), true);
    assert.equal(runtime.includes("import('./local/LocalDevelopmentAuthUi.jsx')"), true);
    assert.equal(appShell.includes("from '../../features/auth/local/"), false);
});

test('LOCAL-AUTH-FE-002 local login requires an opaque nonempty identifier without truncation', async () => {
    const ui = await read('src/features/auth/local/LocalDevelopmentAuthUi.jsx');
    assert.equal(ui.includes('isUserIdentifier(normalized)'), true);
    assert.equal(ui.includes('1 עד 10 תווים'), false);
    assert.equal(ui.includes('maxLength={9}'), false);
    assert.equal(ui.includes('inputMode="text"'), true);
});

test('LOCAL-AUTH-FE-003 remembers only a confirmed number scoped to the current API, and clears it on logout', async () => {
    const rows = new Map();
    const browser = globalThis.window;
    globalThis.window = { addEventListener() {}, localStorage: {
        getItem: k => rows.get(k) ?? null, setItem: (k, v) => rows.set(k, v), removeItem: k => rows.delete(k)
    } };
    try {
        const { localDevelopmentAuth: auth } = await import('../local/localDevelopmentAuth.js');
        await auth.login('001Ab');
        auth.confirmAuthorized('unrelated');
        assert.equal(rows.size, 0);
        auth.confirmAuthorized('001Ab');
        const saved = JSON.parse(rows.get('tamar:local-personal-number:v2'));
        assert.equal(saved.personalNumber, '001Ab');
        assert.ok(saved.contextKey.includes('https://api.tamar.invalid'));
        assert.equal(await auth.restore(), true);
        await auth.logout();
        assert.equal(await auth.restore(), false);
        assert.equal(rows.size, 0);
    } finally { globalThis.window = browser; }
});

test('LOCAL-AUTH-FE-004 development login rejects a non-loopback browser origin', async () => {
    const { assertLocalDevelopmentAvailable } = await import('../../../config/runtimeConfiguration.js');
    const browser = globalThis.window;
    try {
        globalThis.window = { location: { hostname: 'sharepoint.example.org' } };
        assert.throws(assertLocalDevelopmentAvailable, { code: 'TAMAR_CONFIG_INVALID' });
        globalThis.window.location.hostname = '127.0.0.1';
        assert.doesNotThrow(assertLocalDevelopmentAvailable);
    } finally { globalThis.window = browser; }
});

test('LOCAL-AUTH-FE-005 protected application is gated by explicit authentication states', async () => {
    const shell = await read('src/components/layout/AppShell.jsx');
    const store = await read('src/store/session.store.js');
    for (const state of ['initializing', 'local-login-required', 'obtaining-token', 'authenticated', 'unavailable', 'expired', 'forbidden', 'failed']) {
        assert.equal((shell + store).includes(state), true, state);
    }
    assert.equal(store.includes('loadRuntimeOrganizationContext'), true);
    assert.equal(store.includes('USER_NOT_PROVISIONED'), true);
    assert.equal(store.includes('NO_ACTIVE_MEMBERSHIPS'), true);
});
