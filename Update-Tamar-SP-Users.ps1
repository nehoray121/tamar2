#requires -Version 5.1
<#
Tamar - SharePoint current-user retrieval and alphanumeric user identifiers.
Run in the Tamar root, after stopping the frontend/server/local-auth processes:
  .\Update-Tamar-SP-Users.ps1 -ProjectRoot .
Optional preview with no writes:
  .\Update-Tamar-SP-Users.ps1 -ProjectRoot . -CheckOnly

The script is self-contained and uses the Node.js already installed for Tamar.
It makes source backups, validates all matches before writing, and is repeatable.
It changes no database records or permissions and runs no test suites.
SharePoint JSOM must already be loaded in the host page.
The existing Tamar server token/authentication provider is retained.
#>
[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$node = Get-Command node -CommandType Application -ErrorAction Stop
$resolvedRoot = (Resolve-Path -LiteralPath $ProjectRoot).ProviderPath
$runner = Join-Path ([IO.Path]::GetTempPath()) ('tamar-sp-users-' + [Guid]::NewGuid().ToString('N') + '.cjs')
$script = @'
// Tamar SP/current-user + user identifiers, 2026-11-02.
// No downloads, database writes, package installations or test-suite execution.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TextDecoder } = require('node:util');
const root = fs.realpathSync(path.resolve(process.argv[2] || '.'));
const checkOnly = process.argv[3] === '--check';
const policy = '^[A-Za-z0-9]{1,10}$';
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const count = (text, token) => text.split(token).length - 1;
const cache = new Map();
const [major, minor, patch] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && (minor < 11 || (minor === 11 && patch < 1)))) {
    throw new Error('Node.js 20.11.1 or newer is required.');
}
for (const folder of ['tamar-front', 'tamar-server']) {
    if (!fs.existsSync(path.join(root, folder, 'src'))) {
        throw new Error('Select the Tamar root containing tamar-front and tamar-server.');
    }
}
function locate(relative) {
    const target = path.resolve(root, relative);
    if (!target.startsWith(root + path.sep)) throw new Error('Invalid patch path.');
    // Do not follow a link out of the selected project.
    let cursor = root;
    for (const part of path.relative(root, target).split(path.sep)) {
        cursor = path.join(cursor, part);
        if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) {
            throw new Error('Linked source path is not supported: ' + relative);
        }
    }
    return target;
}
function getFile(relative, optional = false) {
    if (cache.has(relative)) return cache.get(relative);
    const target = locate(relative);
    if (!fs.existsSync(target)) {
        if (optional) return null;
        throw new Error('Required file is missing: ' + relative);
    }
    if (!fs.statSync(target).isFile()) throw new Error('Not a file: ' + relative);
    const bytes = fs.readFileSync(target);
    let source;
    try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error('Expected UTF-8 text: ' + relative); }
    const file = {
        relative, target, bytes, mode: fs.statSync(target).mode,
        bom: bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([239,187,191])),
        crlf: source.includes('\r\n'),
        original: source.replace(/^\uFEFF/u, '').replace(/\r\n/g, '\n'),
        text: source.replace(/^\uFEFF/u, '').replace(/\r\n/g, '\n')
    };
    cache.set(relative, file);
    return file;
}
function applyEdit(edit) {
    const file = getFile(edit.path, edit.optional);
    if (!file) return;
    const afterCount = count(file.text, edit.after);
    // Checking the final fragment first makes insertion edits idempotent too.
    if (afterCount === 1) {
        if (file.text.replace(edit.after, '').includes(edit.before)) {
            throw new Error('Mixed old/new source fragments: ' + edit.path);
        }
        return;
    }
    if (afterCount !== 0 || count(file.text, edit.before) !== 1) {
        throw new Error('Source differs from the supported version: ' + edit.path);
    }
    file.text = file.text.replace(edit.before, () => edit.after);
}

// Exact source changes.
const edits = [
  { path: "tamar-server/src/config/env.js",
    before: `personalNumberPattern: parsePattern(optionalValue(source, 'SSO_PERSONAL_NUMBER_PATTERN', '^[\\p{L}\\p{N}._/-]{1,128}$'))`,
    after: `personalNumberPattern: parsePattern(optionalValue(source, 'SSO_PERSONAL_NUMBER_PATTERN', '^[A-Za-z0-9]{1,10}$'))` },
  { path: "tamar-server/src/modules/users/services/UserManagementService.js",
    before: `{ personalNumber: normalizePersonalNumberSearch(search) }`,
    after: `{ personalNumber: new RegExp(\`^\${escapedRegex(normalizePersonalNumberSearch(search))}$\`, 'iu') }` },
  { path: "tamar-server/src/modules/users/services/UserManagementService.js",
    before: `fieldErrors: { personalNumber: 'יש להזין מספר אישי בפורמט המותר, ללא שינוי במספר הספרות.' }`,
    after: `fieldErrors: { personalNumber: 'יש להזין מזהה משתמש בן 1 עד 10 תווים, באותיות באנגלית ובספרות בלבד. אפסים מובילים נשמרים.' }` },
  { path: "tamar-server/src/modules/users/services/UserManagementService.js",
    before: `if (!this.personalNumberService.pattern.test(input.personalNumber)
            || input.personalNumber !== input.personalNumber.normalize('NFKC').trim())`,
    after: `if (!/^[A-Za-z0-9]{1,10}$/.test(input.personalNumber)
            || !this.personalNumberService.pattern.test(input.personalNumber)
            || input.personalNumber !== input.personalNumber.normalize('NFKC').trim())` },
  { path: "tamar-server/src/modules/users/services/UserManagementService.js",
    before: `personalNumberHint: this.personalNumberService.pattern.source === '^(?:\\\\d{7}|\\\\d{9})$'
                    ? 'יש להזין מספר אישי בן 7 או 9 ספרות. אפסים מובילים נשמרים.'
                    : 'יש להזין מספר אישי בפורמט המוגדר במערכת.'`,
    after: `personalNumberHint: 'יש להזין מזהה משתמש בן 1 עד 10 תווים, באותיות באנגלית ובספרות בלבד. אפסים מובילים נשמרים.'` },
  { path: "tamar-front/src/features/users/services/userCreationValidation.js",
    before: `value.length > 128 || /[\\u0000-\\u001F\\u007F]/u.test(value) || !pattern.test(value)`,
    after: `!/^[A-Za-z0-9]{1,10}$/.test(value) || /[\\u0000-\\u001F\\u007F]/u.test(value) || !pattern.test(value)` },
  { path: "tamar-front/src/features/users/services/userCreationValidation.js",
    before: `'יש להזין מספר אישי בהתאם לפורמט המוגדר במערכת, כולל אפסים מובילים.'`,
    after: `'יש להזין מזהה משתמש בן 1 עד 10 תווים, באותיות באנגלית ובספרות בלבד. אפסים מובילים נשמרים.'` },
  { path: "tamar-server/scripts/local-auth/identity.js",
    before: `const DEVELOPMENT_PERSONAL_NUMBER_PATTERN = /^(?:[0-9]{7}|[0-9]{9})$/;`,
    after: `const DEVELOPMENT_PERSONAL_NUMBER_PATTERN = /^[A-Za-z0-9]{1,10}$/;` },
  { path: "tamar-server/scripts/local-auth/identity.js",
    before: `const normalized = value.normalize('NFKC').trim();`,
    after: `const normalized = value;` },
  { path: "tamar-server/scripts/local-auth/identity.js",
    before: `return PERSONAL_NUMBER_PATTERN.test(normalized) ? normalized : null;`,
    after: `return PERSONAL_NUMBER_PATTERN.test(normalized) && !/[^A-Za-z0-9]/.test(normalized) ? normalized : null;` },
  { path: "tamar-server/scripts/local-auth/identity.js",
    before: `'A seven- or nine-digit synthetic development personal number is required'`,
    after: `'A 1-10 character ASCII alphanumeric development user identifier is required'` },
  { path: "tamar-server/scripts/local-auth/sessionRevocation.js",
    before: `source.SSO_PERSONAL_NUMBER_PATTERN || '^(?:[0-9]{7}|[0-9]{9})$'`,
    after: `source.SSO_PERSONAL_NUMBER_PATTERN || '^[A-Za-z0-9]{1,10}$'` },
  { path: "tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx",
    before: `const inputPattern = /^(?:[0-9]{7}|[0-9]{9})$/;`,
    after: `const inputPattern = /^[A-Za-z0-9]{1,10}$/;` },
  { path: "tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx",
    before: `const normalized = value.normalize('NFKC').trim();`,
    after: `const normalized = value;` },
  { path: "tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx",
    before: `if (!inputPattern.test(normalized)) {`,
    after: `if (!inputPattern.test(normalized) || /[^A-Za-z0-9]/.test(normalized)) {` },
  { path: "tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx",
    before: `'יש להזין מספר אישי סינתטי בן 7 או 9 ספרות.'`,
    after: `'יש להזין מזהה משתמש בן 1 עד 10 תווים, באותיות באנגלית ובספרות בלבד. אפסים מובילים נשמרים.'` },
  { path: "tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx",
    before: `inputMode="numeric"
                            maxLength={9}`,
    after: `inputMode="text"
                            dir="ltr"` },
  { path: "tamar-front/src/features/auth/__tests__/localAuthentication.test.js",
    optional: true,
    before: `test('LOCAL-AUTH-FE-002 local login accepts the approved seven-digit identity without weakening character validation', async () => {
    const ui = await read('src/features/auth/local/LocalDevelopmentAuthUi.jsx');
    assert.equal(ui.includes('^(?:[0-9]{7}|[0-9]{9})$'), true);
    assert.equal(ui.includes('7 או 9 ספרות'), true);
    assert.equal(ui.includes('maxLength={9}'), true);
});`,
    after: `test('LOCAL-AUTH-FE-002 local login accepts 1-10 ASCII alphanumeric identifiers without truncation', async () => {
    const ui = await read('src/features/auth/local/LocalDevelopmentAuthUi.jsx');
    assert.equal(ui.includes('^[A-Za-z0-9]{1,10}$'), true);
    assert.equal(ui.includes('1 עד 10 תווים'), true);
    assert.equal(ui.includes('maxLength={9}'), false);
    assert.equal(ui.includes('inputMode="text"'), true);
});` },
  { path: "tamar-server/tests/local-auth.unit.test.js",
    optional: true,
    before: `SSO_PERSONAL_NUMBER_PATTERN: '^(?:[0-9]{7}|[0-9]{9})$'`,
    after: `SSO_PERSONAL_NUMBER_PATTERN: '^[A-Za-z0-9]{1,10}$'` },
  { path: "tamar-server/tests/local-auth.unit.test.js",
    optional: true,
    before: `test('local identity normalization accepts approved seven- and nine-digit synthetic identifiers only', () => {
    assert.equal(normalizeDevelopmentPersonalNumber(' 1234567 '), '1234567');
    assert.equal(normalizeDevelopmentPersonalNumber(' 990000001 '), '990000001');
    assert.equal(normalizeDevelopmentPersonalNumber('123456'), null);
    assert.equal(normalizeDevelopmentPersonalNumber('12345678'), null);
    assert.equal(normalizeDevelopmentPersonalNumber('12345A7'), null);
    assert.equal(createDevelopmentSubject('1234567'), createDevelopmentSubject('1234567'));
    assert.notEqual(createDevelopmentSubject('1234567'), createDevelopmentSubject('990000001'));
});`,
    after: `test('local identity normalization accepts 1-10 ASCII alphanumeric identifiers and preserves the raw value', () => {
    assert.equal(normalizeDevelopmentPersonalNumber(' 1234567 '), null);
    assert.equal(normalizeDevelopmentPersonalNumber(' 990000001 '), null);
    assert.equal(normalizeDevelopmentPersonalNumber('123456'), '123456');
    assert.equal(normalizeDevelopmentPersonalNumber('12345678'), '12345678');
    assert.equal(normalizeDevelopmentPersonalNumber('12345A7'), '12345A7');
    assert.equal(normalizeDevelopmentPersonalNumber('Ab12CD3456'), 'Ab12CD3456');
    assert.equal(normalizeDevelopmentPersonalNumber('Ab12CD34567'), null);
    assert.equal(normalizeDevelopmentPersonalNumber('Ab12CD3456\\n'), null);
    assert.equal(createDevelopmentSubject('1234567'), createDevelopmentSubject('1234567'));
    assert.notEqual(createDevelopmentSubject('1234567'), createDevelopmentSubject('990000001'));
});` },
  { path: "tamar-server/tests/user-search-regression.test.cjs",
    optional: true,
    before: `assert.deepEqual(canonicalClause, { personalNumber: canonicalSearch });
        assert.equal(typeof canonicalClause.personalNumber, 'string');`,
    after: `assert.ok(canonicalClause.personalNumber instanceof RegExp);
        assert.equal(canonicalClause.personalNumber.test(canonicalSearch), true);
        assert.equal(canonicalClause.personalNumber.test(canonicalSearch.toUpperCase()), true);
        assert.equal(canonicalClause.personalNumber.test(canonicalSearch + 'extra'), false);
        if (canonicalSearch === '.*') assert.equal(canonicalClause.personalNumber.test('unrelated'), false);` },
  { path: "tamar-front/src/features/auth/__tests__/organizationalSessionInvalidation.test.js",
    optional: true,
    before: `
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const response = (value = { Id: 1, LoginName: 'synthetic' }) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => value });

// Execute production function bodies unchanged, substituting only ESM wiring
`,
    after: `
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

// Execute production function bodies unchanged, substituting only ESM wiring
` },
  { path: "tamar-front/src/features/auth/__tests__/organizationalSessionInvalidation.test.js",
    optional: true,
    before: `function harness({ runtimeGate } = {}) {
    configureAccessTokenProvider(null);
    let principal = 'old-token', profileFetch = async () => response(), contextLoad;
    globalThis.__TAMAR_AUTH__ = { getAccessToken: () => principal, logout() { h.hostLogouts++; } };
    const adapter = createSharePointCurrentUserAdapter({ windowObject: { location: { origin: 'https://synthetic.invalid' }, _spPageContextInfo: { webAbsoluteUrl: 'https://synthetic.invalid/site' } }, fetchImpl: (...args) => profileFetch(...args) });
    const runtime = createOrganizationalAuthentication({ sharePoint: adapter });
    const sockets = [];
`,
    after: `function harness({ runtimeGate } = {}) {
    configureAccessTokenProvider(null);
    let principal = 'old-token', profileLoad = async () => ({ UserName: 'synthetic' }), contextLoad;
    globalThis.__TAMAR_AUTH__ = { getAccessToken: () => principal, logout() { h.hostLogouts++; } };
    let loadedProperties;
    const clientContext = {
        get_url: () => 'https://synthetic.invalid/site',
        load(properties) { loadedProperties = properties; },
        executeQueryAsync(success, failure) {
            const properties = loadedProperties;
            let pending;
            try { pending = profileLoad(); } catch { failure(); return; }
            Promise.resolve(pending).then(value => {
                properties.value = value;
                success();
            }, failure);
        }
    };
    const windowObject = { SP: {
        ClientContext: { get_current: () => clientContext },
        UserProfiles: { PeopleManager: class {
            getMyProperties() {
                return { value: null, get_userProfileProperties() { return this.value; } };
            }
        } }
    } };
    const adapter = createSharePointCurrentUserAdapter({ windowObject });
    const runtime = createOrganizationalAuthentication({ sharePoint: adapter });
    const sockets = [];
` },
  { path: "tamar-front/src/features/auth/__tests__/organizationalSessionInvalidation.test.js",
    optional: true,
    before: `    }, 8).useSessionStore;
    const h = { store, runtime, adapter, socket, sockets, hostLogouts: 0,
        principal: value => { principal = value; }, profileFetch: value => { profileFetch = value; }, contextLoad: value => { contextLoad = value; },
        authority() { store.setState({ authRuntimeMode: 'organizational-sso', authStatus: 'authenticated', currentUser: { id: 'old' }, memberships: [{ id: 'old-membership' }], capabilities: { manageSystem: true }, isAdmin: true, selectedRoom: { id: 'old-room' }, organizationHierarchy: { rooms: [{ id: 'old-room' }] } }); },
        cleanup() { runtime.clear(); socket.closeBoardSocket(); configureAccessTokenProvider(null); delete globalThis.__TAMAR_AUTH__; }
`,
    after: `    }, 8).useSessionStore;
    const h = { store, runtime, adapter, socket, sockets, hostLogouts: 0,
        principal: value => { principal = value; }, profileLoad: value => { profileLoad = value; }, contextLoad: value => { contextLoad = value; },
        authority() { store.setState({ authRuntimeMode: 'organizational-sso', authStatus: 'authenticated', currentUser: { id: 'old' }, memberships: [{ id: 'old-membership' }], capabilities: { manageSystem: true }, isAdmin: true, selectedRoom: { id: 'old-room' }, organizationHierarchy: { rooms: [{ id: 'old-room' }] } }); },
        cleanup() { runtime.clear(); socket.closeBoardSocket(); configureAccessTokenProvider(null); delete globalThis.__TAMAR_AUTH__; }
` },
  { path: "tamar-front/src/features/auth/__tests__/organizationalSessionInvalidation.test.js",
    optional: true,
    before: `    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        h.socket.subscribeSystemRealtime({}); const oldSocket = h.sockets[0];
        assert.equal(h.store.getState().logoutOrganizationalSession(), false);
`,
    after: `    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        await h.runtime.refreshProfile();
        assert.equal(h.adapter.getState().profile.loginName, 'synthetic');
        h.socket.subscribeSystemRealtime({}); const oldSocket = h.sockets[0];
        assert.equal(h.store.getState().logoutOrganizationalSession(), false);
` },
  { path: "tamar-front/src/features/auth/__tests__/organizationalSessionInvalidation.test.js",
    optional: true,
    before: `    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        h.profileFetch(() => pending.promise);
        const restore = h.store.getState().restoreOrganizationalSession(); await Promise.resolve();
        await h.store.getState().invalidateOrganizationalSession();
        pending.resolve(response({ Id: 9, LoginName: 'old-profile' }));
        assert.equal(await restore, false); assert.equal(h.adapter.getState().profile, null);
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(h.store.getState().currentUser, null);
`,
    after: `    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        await h.runtime.refreshProfile();
        assert.equal(h.adapter.getState().profile.loginName, 'synthetic');
        h.profileLoad(() => pending.promise);
        const restore = h.store.getState().restoreOrganizationalSession(); await Promise.resolve();
        await h.store.getState().invalidateOrganizationalSession();
        pending.resolve({ UserName: 'old-profile' });
        assert.equal(await restore, false); assert.equal(h.adapter.getState().profile, null);
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(h.store.getState().currentUser, null);
` },
];

// Complete replacement of the old profile transport and its focused checks.
const replacements = [
  { path: "tamar-front/src/features/auth/sharepoint/sharePointCurrentUser.js",
    expected: "f4880858929d54b45db9f69458f6f041c7b86d2f927ad9fd1fae5214e2e3d4b2",
    content: `// SharePoint supplies an informational profile, never Tamar authorization.
const failure = (code) => Object.assign(new Error(code), { code });
const optionalText = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;

// Retain named imports, but do not retain an alternative REST profile path.
export const resolveSharePointRequest = () => { throw failure('SP_JSOM_ONLY'); };
export const resolveSharePointCurrentUserUrl = () => { throw failure('SP_JSOM_ONLY'); };

export const normalizeSharePointCurrentUser = (properties) => {
    if (!properties || typeof properties !== 'object' || Array.isArray(properties)) throw failure('SP_USER_INVALID');
    const userName = properties.UserName;
    if (typeof userName !== 'string' || !userName.trim()
        || /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(userName)) throw failure('SP_USER_INVALID');
    return Object.freeze({
        // PeopleManager does not supply the numeric SP.User.Id. Do not invent it.
        id: null,
        loginName: userName,
        displayName: optionalText(properties.PreferredName),
        email: optionalText(properties.WorkEmail)
    });
};

const currentContext = (windowObject) => {
    const sp = windowObject?.SP;
    if (typeof sp?.ClientContext?.get_current !== 'function'
        || typeof sp?.UserProfiles?.PeopleManager !== 'function') throw failure('SP_JSOM_UNAVAILABLE');
    const context = sp.ClientContext.get_current();
    if (typeof context?.load !== 'function' || typeof context?.executeQueryAsync !== 'function') {
        throw failure('SP_JSOM_UNAVAILABLE');
    }
    return {
        sp,
        context,
        getCurrent: sp.ClientContext.get_current,
        PeopleManager: sp.UserProfiles.PeopleManager,
        url: typeof context.get_url === 'function' ? context.get_url() : null
    };
};

export const createSharePointCurrentUserAdapter = ({
    windowObject = globalThis.window,
    timeoutMs = 10000
} = {}) => {
    let generation = 0;
    let cancelPending = null;
    let state = Object.freeze({ status: 'idle', profile: null, errorCode: null });
    const clear = () => {
        generation += 1;
        cancelPending?.();
        cancelPending = null;
        state = Object.freeze({ status: 'idle', profile: null, errorCode: null });
    };
    const load = async () => {
        const sequence = ++generation;
        cancelPending?.();
        state = Object.freeze({ status: 'loading', profile: null, errorCode: null });
        try {
            if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw failure('SP_CONFIG_INVALID');
            const profile = await new Promise((resolve, reject) => {
                let settled = false;
                let timer;
                const finish = (error, value) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    if (error) reject(error);
                    else resolve(value);
                };
                cancelPending = () => finish(failure('SP_REQUEST_SUPERSEDED'));
                timer = setTimeout(() => finish(failure('SP_REQUEST_TIMEOUT')), timeoutMs);
                try {
                    const captured = currentContext(windowObject);
                    const assertCurrentContext = () => {
                        let current;
                        try { current = currentContext(windowObject); }
                        catch { throw failure('SP_CONTEXT_CHANGED'); }
                        if (current.sp !== captured.sp
                            || current.getCurrent !== captured.getCurrent
                            || current.PeopleManager !== captured.PeopleManager
                            || current.url !== captured.url) throw failure('SP_CONTEXT_CHANGED');
                    };
                    const manager = new captured.PeopleManager(captured.context);
                    const properties = manager.getMyProperties();
                    captured.context.load(properties);
                    captured.context.executeQueryAsync(
                        () => {
                            // JSOM cannot portably abort an issued request.
                            // Cancelled, replaced and timed-out callbacks are inert.
                            if (settled) return;
                            try {
                                assertCurrentContext();
                                const value = normalizeSharePointCurrentUser(properties.get_userProfileProperties());
                                assertCurrentContext();
                                finish(null, value);
                            } catch (error) { finish(error); }
                        },
                        () => finish(failure('SP_UNAVAILABLE'))
                    );
                } catch (error) { finish(error); }
            });
            if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
            state = Object.freeze({ status: 'ready', profile, errorCode: null });
            return profile;
        } catch (error) {
            if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
            const safeError = typeof error?.code === 'string' && error.code.startsWith('SP_')
                ? error : failure('SP_UNAVAILABLE');
            state = Object.freeze({ status: 'unavailable', profile: null, errorCode: safeError.code });
            throw safeError;
        } finally {
            if (sequence === generation) cancelPending = null;
        }
    };
    return Object.freeze({ load, clear, getState: () => state });
};
` },
  { path: "tamar-front/src/features/auth/runtimeAuthentication.js",
    expected: "40c4857cbbff134eb820ccb271efc9ad060ac2158c96f07c3ba7a4f334587b4a",
    content: `import { createOrganizationalAuthentication } from './organizationalAuthentication.js';
import { createSharePointCurrentUserAdapter } from './sharepoint/sharePointCurrentUser.js';

const isLoopbackHostname = (hostname) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(hostname).toLowerCase());

let runtimePromise;

export const isExplicitLocalDevelopmentMode = () => (
    typeof window !== 'undefined'
    && import.meta.env.DEV
    && import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN === 'true'
    && isLoopbackHostname(window.location.hostname)
);

export const getRuntimeAuthentication = () => {
    if (import.meta.env.DEV && isExplicitLocalDevelopmentMode()) {
        runtimePromise ??= import('./local/localDevelopmentAuth.js')
            .then((module) => module.localDevelopmentAuth);
        return runtimePromise;
    }

    // The host supplies SharePoint JSOM in the current page before bootstrap.
    // This changes profile discovery only; Tamar's token provider is unchanged.
    runtimePromise ??= Promise.resolve(createOrganizationalAuthentication({
        sharePoint: createSharePointCurrentUserAdapter()
    }));
    return runtimePromise;
};

export const loadLocalAuthenticationUi = () => {
    if (!import.meta.env.DEV || !isExplicitLocalDevelopmentMode()) return Promise.resolve(null);
    return import('./local/LocalDevelopmentAuthUi.jsx');
};
` },
  { path: "tamar-front/src/features/auth/__tests__/sharePointCurrentUser.test.js",
    expected: "7fe4586a980f177a7956b5b8f2b14424606d19b3135e8fe5dc124147f6c23a7f",
    optional: true,
    content: `import test from 'node:test';
import assert from 'node:assert/strict';
import * as module from '../sharepoint/sharePointCurrentUser.js';
const { createSharePointCurrentUserAdapter: create, normalizeSharePointCurrentUser: normalize } = module;

const harness = () => {
    const pending = [];
    let nextProperties = { UserName: 'Ab00123', PreferredName: 'Test User', WorkEmail: 'test@example.invalid' };
    let contextUrl = 'https://sharepoint.example.invalid/sites/team';
    let loaded;
    const context = {
        get_url: () => contextUrl,
        load: (properties) => { loaded = properties; },
        executeQueryAsync: (success, failure) => pending.push({ success, failure, properties: loaded })
    };
    const sp = {
        ClientContext: { get_current: () => context },
        UserProfiles: {
            PeopleManager: class {
                constructor(value) { assert.equal(value.get_url(), context.get_url()); assert.equal(value.load, context.load); }
                getMyProperties() {
                    const properties = nextProperties;
                    return { get_userProfileProperties: () => properties };
                }
            }
        }
    };
    return {
        windowObject: { SP: sp }, pending,
        properties: (value) => { nextProperties = value; },
        site: (value) => { contextUrl = value; }
    };
};

test('retains exactly the existing named exports', () => {
    assert.deepEqual(Object.keys(module).sort(), [
        'createSharePointCurrentUserAdapter', 'normalizeSharePointCurrentUser',
        'resolveSharePointCurrentUserUrl', 'resolveSharePointRequest'
    ].sort());
});

test('normalizes only JSOM UserName, preserves case and zeroes, and does not invent an ID', () => {
    assert.deepEqual(normalize({ UserName: ' Ab00123 ', PreferredName: ' Test User ', WorkEmail: ' ', IsSiteAdmin: true }), {
        id: null, loginName: ' Ab00123 ', displayName: 'Test User', email: null
    });
    assert.equal(Object.isFrozen(normalize({ UserName: '0001' })), true);
    // This informational profile does not redefine Tamar's server-side identifier validation.
    assert.equal(normalize({ UserName: 'longUserName123' }).loginName, 'longUserName123');
    for (const properties of [null, [], { AccountName: 'DOMAIN\\\\user' }, { UserName: '' }, { UserName: 123 }, { UserName: 'Ab\\n01' }]) {
        assert.throws(() => normalize(properties), { code: 'SP_USER_INVALID' });
    }
});

test('uses JSOM only and preserves idle/loading/ready snapshots and load result', async () => {
    const h = harness();
    const adapter = create({ windowObject: h.windowObject, fetchImpl() { assert.fail('REST must not run'); } });
    assert.deepEqual(adapter.getState(), { status: 'idle', profile: null, errorCode: null });
    const request = adapter.load();
    assert.deepEqual(adapter.getState(), { status: 'loading', profile: null, errorCode: null });
    assert.equal(h.pending.length, 1);
    h.pending[0].success();
    const profile = await request;
    assert.deepEqual(profile, { id: null, loginName: 'Ab00123', displayName: 'Test User', email: 'test@example.invalid' });
    assert.equal(adapter.getState().status, 'ready');
    assert.equal(adapter.getState().profile, profile);
    assert.equal(Object.isFrozen(adapter), true);
    assert.equal(Object.isFrozen(adapter.getState()), true);
});

test('clear immediately rejects pending work and late success cannot restore the profile', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject });
    const request = adapter.load();
    const rejected = assert.rejects(request, { code: 'SP_REQUEST_SUPERSEDED' });
    adapter.clear(); h.pending[0].success(); await rejected;
    assert.deepEqual(adapter.getState(), { status: 'idle', profile: null, errorCode: null });
});

test('a newer load supersedes the older one; old callbacks cannot overwrite the newer result', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject });
    const first = adapter.load();
    const rejected = assert.rejects(first, { code: 'SP_REQUEST_SUPERSEDED' });
    h.properties({ UserName: 'New0002' });
    const second = adapter.load(); h.pending[1].success();
    assert.equal((await second).loginName, 'New0002');
    h.pending[0].success(); h.pending[0].failure(); await rejected;
    assert.equal(adapter.getState().profile.loginName, 'New0002');
});

test('clear also fences a result whose success callback already fired', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject });
    const request = adapter.load(); const rejected = assert.rejects(request, { code: 'SP_REQUEST_SUPERSEDED' });
    h.pending[0].success(); adapter.clear(); await rejected;
    assert.equal(adapter.getState().profile, null);
    assert.equal(adapter.getState().status, 'idle');
});

test('timeout settles even if SharePoint never calls back and late callbacks stay inert', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject, timeoutMs: 10 });
    await assert.rejects(adapter.load(), { code: 'SP_REQUEST_TIMEOUT' });
    h.pending[0].success(); h.pending[0].failure();
    assert.deepEqual(adapter.getState(), { status: 'unavailable', profile: null, errorCode: 'SP_REQUEST_TIMEOUT' });
});

test('SharePoint failure clears an earlier profile and exposes only a safe error code', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject });
    const initial = adapter.load(); h.pending[0].success(); await initial;
    const request = adapter.load(); const rejected = assert.rejects(request, { code: 'SP_UNAVAILABLE' });
    assert.equal(adapter.getState().profile, null);
    h.pending[1].failure(null, { get_message: () => 'private raw error' }); await rejected;
    assert.deepEqual(adapter.getState(), { status: 'unavailable', profile: null, errorCode: 'SP_UNAVAILABLE' });
});

test('missing UserName fails rather than using AccountName or email as another identity', async () => {
    const h = harness(); h.properties({ AccountName: 'DOMAIN\\\\user', WorkEmail: 'user@example.invalid' });
    const adapter = create({ windowObject: h.windowObject });
    const request = adapter.load(); const rejected = assert.rejects(request, { code: 'SP_USER_INVALID' });
    h.pending[0].success(); await rejected;
    assert.equal(adapter.getState().profile, null);
});

test('changed JSOM context URL rejects the pending profile', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject });
    const request = adapter.load(); const rejected = assert.rejects(request, { code: 'SP_CONTEXT_CHANGED' });
    h.site('https://sharepoint.example.invalid/sites/other'); h.pending[0].success(); await rejected;
    assert.equal(adapter.getState().errorCode, 'SP_CONTEXT_CHANGED');
});

test('a replaced JSOM context rejects the pending profile', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject });
    const request = adapter.load(); const rejected = assert.rejects(request, { code: 'SP_CONTEXT_CHANGED' });
    h.windowObject.SP = harness().windowObject.SP; h.pending[0].success(); await rejected;
    assert.equal(adapter.getState().profile, null);
});

test('get_current may return another context wrapper for the same URL', async () => {
    const h = harness();
    const getCurrent = h.windowObject.SP.ClientContext.get_current;
    h.windowObject.SP.ClientContext.get_current = () => ({ ...getCurrent() });
    const adapter = create({ windowObject: h.windowObject });
    const request = adapter.load(); h.pending[0].success();
    assert.equal((await request).loginName, 'Ab00123');
    assert.equal(adapter.getState().status, 'ready');
});

test('absent JSOM fails without REST, parent-window or token-provider fallbacks', async () => {
    let touched = false;
    const windowObject = { get parent() { touched = true; throw new Error('Must not inspect parent'); } };
    const adapter = create({ windowObject, fetchImpl() { touched = true; } });
    await assert.rejects(adapter.load(), { code: 'SP_JSOM_UNAVAILABLE' });
    assert.equal(touched, false);
});

test('obsolete URL helpers cannot construct an alternate profile request', () => {
    for (const fn of [module.resolveSharePointRequest, module.resolveSharePointCurrentUserUrl]) {
        assert.throws(() => fn({ siteUrl: 'https://example.invalid' }), { code: 'SP_JSOM_ONLY' });
    }
});

test('invalid timeout does not start JSOM work', async () => {
    const h = harness(), adapter = create({ windowObject: h.windowObject, timeoutMs: 0 });
    await assert.rejects(adapter.load(), { code: 'SP_CONFIG_INVALID' });
    assert.equal(h.pending.length, 0);
});
` },
];

for (const edit of edits) applyEdit(edit);
for (const replacement of replacements) {
    const file = getFile(replacement.path, replacement.optional);
    if (!file || file.text === replacement.content) continue;
    if (digest(file.text) !== replacement.expected) {
        throw new Error('Source differs from the supported version: ' + replacement.path);
    }
    file.text = replacement.content;
}
// Update only this policy in existing root/server environment files.
// No other environment values are printed or changed.
for (const folder of ['', 'tamar-server']) {
    const directory = path.join(root, folder);
    for (const name of fs.readdirSync(directory)) {
        if (!/^\.env(?:\.|$)/.test(name)) continue;
        const relative = path.join(folder, name);
        if (!fs.lstatSync(locate(relative)).isFile()) continue;
        const file = getFile(relative);
        const line = /^[ \t]*(?:export[ \t]+)?SSO_PERSONAL_NUMBER_PATTERN[ \t]*=.*$/gm;
        const matches = [...file.text.matchAll(line)];
        if (matches.length > 1) throw new Error('Duplicate identifier policy: ' + relative);
        if (matches.length === 1) {
            file.text = file.text.replace(line, 'SSO_PERSONAL_NUMBER_PATTERN=' + policy);
        }
    }
}
if (process.env.SSO_PERSONAL_NUMBER_PATTERN && process.env.SSO_PERSONAL_NUMBER_PATTERN !== policy) {
    throw new Error('This terminal overrides SSO_PERSONAL_NUMBER_PATTERN. Set it to ' + policy + ' and rerun.');
}
const changes = [];
for (const file of cache.values()) {
    const text = (file.bom ? '\uFEFF' : '') + (file.crlf ? file.text.replace(/\n/g, '\r\n') : file.text);
    file.next = file.text === file.original ? file.bytes : Buffer.from(text, 'utf8');
    if (!file.next.equals(file.bytes)) changes.push(file);
}
if (!changes.length) {
    console.log('Already installed. No files changed.');
    process.exit(0);
}
console.log((checkOnly ? 'Planned changes: ' : 'Validated changes: ') + changes.length);
for (const file of changes) console.log('  ' + file.relative);
if (checkOnly) {
    console.log('Check complete. No files were written.');
    process.exit(0);
}
const suffix = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(4).toString('hex');
const backupRelative = path.join('.tamar-backups', 'sp-users-' + suffix);
const backup = locate(backupRelative);
fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
const manifest = { version: 1, purpose: 'Tamar SP JSOM and alphanumeric IDs', files: [] };
// Complete the backup and verify the plan before touching application files.
for (const file of changes) {
    if (!fs.readFileSync(file.target).equals(file.bytes)) throw new Error('File changed during planning: ' + file.relative);
    const destination = path.join(backup, file.relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    fs.writeFileSync(destination, file.bytes, { flag: 'wx', mode: 0o600 });
    manifest.files.push({ path: file.relative, before: digest(file.bytes), after: digest(file.next) });
}
fs.writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600 });
function atomicWrite(file, bytes) {
    const temp = file.target + '.tamar-sp-' + crypto.randomBytes(6).toString('hex') + '.tmp';
    try {
        fs.writeFileSync(temp, bytes, { flag: 'wx', mode: file.mode & 0o777 });
        fs.renameSync(temp, file.target);
    } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
}
const written = [];
try {
    for (const file of changes) {
        if (!fs.readFileSync(file.target).equals(file.bytes)) throw new Error('File changed during installation: ' + file.relative);
        atomicWrite(file, file.next);
        written.push(file);
    }
} catch (error) {
    const incomplete = [];
    for (const file of [...written].reverse()) {
        try {
            if (!fs.readFileSync(file.target).equals(file.next)) throw new Error('Concurrent edit');
            atomicWrite(file, file.bytes);
        } catch { incomplete.push(file.relative); }
    }
    console.error('Installation failed. Backup: ' + backup);
    if (incomplete.length) console.error('Manual restore needed: ' + incomplete.join(', '));
    throw error;
}
console.log('Installed successfully. Backup: ' + backup);
console.log('Restart the Tamar backend, local-auth process (when used), and frontend.');
console.log('SharePoint must provide SP.ClientContext and SP.UserProfiles before Tamar starts.');
console.log('Tamar server authentication remains configured through the existing token provider.');
console.log('If an external service sets SSO_PERSONAL_NUMBER_PATTERN, set it to ' + policy + '.');

'@
try {
    [IO.File]::WriteAllText($runner, $script, (New-Object System.Text.UTF8Encoding($false)))
    $mode = if ($CheckOnly) { '--check' } else { '--apply' }
    & $node.Source $runner $resolvedRoot $mode
    if ($LASTEXITCODE -ne 0) {
        throw 'Tamar update failed. Read the specific error above; no success was reported.'
    }
}
finally {
    if (Test-Path -LiteralPath $runner) { Remove-Item -LiteralPath $runner -Force }
}
