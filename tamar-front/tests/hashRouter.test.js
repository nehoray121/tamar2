import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createNavigationRuntime, internalRouteTarget, parseRoute, routeView, viewUrl, VIEW_PATHS } from '../src/app/routing/tamarNavigation.js';

test('every UI route resolves without renaming existing view IDs', () => {
    for (const [view, pathname] of Object.entries(VIEW_PATHS)) assert.equal(routeView(pathname), view);
    for (const tab of ['overview', 'organization', 'operations', 'users', 'control', 'audit']) assert.equal(routeView('/super-admin/' + tab), 'super_admin');
    assert.equal(routeView('/not-a-route'), 'hierarchy');
});
test('legacy room query is consumed once; host pathname/search stay untouched', () => {
    const location = { pathname: '/sites/tamar/index.aspx', search: '?roomId=abc&host=value', hash: '' };
    const navigation = createNavigationRuntime({ location, history: { state: null } });
    assert.equal(navigation.read().pathname, '/dashboard');
    const calls = [];
    navigation.bind((...args) => calls.push(args));
    navigation.navigate('/settings?roomId=abc');
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], '/settings?roomId=abc');
    assert.deepEqual(location, { pathname: '/sites/tamar/index.aspx', search: '?roomId=abc&host=value', hash: '' });
});
test('hash query takes precedence over SharePoint/auth host query', () => {
    const navigation = createNavigationRuntime({ location: { pathname: '/tamar/', search: '?roomId=host&code=callback', hash: '#/history?roomId=real&query=%D7%A9%D7%9C%D7%95%D7%9D' } });
    assert.equal(navigation.read().pathname, '/history');
    assert.equal(new URLSearchParams(navigation.read().search).get('roomId'), 'real');
    assert.equal(new URLSearchParams(navigation.read().search).get('query'), 'שלום');
    assert.equal(new URLSearchParams(navigation.read().search).has('code'), false);
});
test('idempotent store projection does not add history entries and POP is never suppressed', () => {
    const navigation = createNavigationRuntime(null), calls = [];
    navigation.bind((to, options) => calls.push({ to, options }));
    navigation.navigate('/settings?roomId=a', { state: { view: 'settings' } });
    const entry = navigation.read();
    assert.equal(navigation.consumeWrite(entry, 'POP'), false);
    assert.equal(navigation.consumeWrite(entry, 'PUSH'), true);
    navigation.navigate('/settings?roomId=a', { state: { view: 'settings' } });
    assert.equal(calls.length, 1);
    assert.equal(navigation.consumeWrite(entry, 'POP'), false);
});
test('legacy entry canonicalization is a tagged replace, not another authentication navigation', () => {
    const navigation = createNavigationRuntime(null), calls = [];
    navigation.bind((to, options) => calls.push({ to, options }));
    navigation.navigate('/', { replace: true, force: true });
    assert.equal(calls.length, 1); assert.equal(calls[0].options.replace, true);
    assert.equal(navigation.consumeWrite(navigation.read(), 'REPLACE'), true);
});
test('scope and unknown query values survive URL construction; live is dashboard-only', () => {
    const location = parseRoute('/dashboard?search=%D7%A9%D7%9C%D7%95%D7%9D&display=live&roomId=old');
    const snapshot = { intent: 'room', roomId: 'new', environmentId: 'env', subEnvironmentId: 'sub' };
    const next = parseRoute(viewUrl('settings', snapshot, location));
    const params = new URLSearchParams(next.search);
    assert.equal(params.get('roomId'), 'new'); assert.equal(params.get('search'), 'שלום');
    assert.equal(params.has('display'), false);
    assert.equal(new URLSearchParams(parseRoute(viewUrl('dashboard', snapshot, location)).search).get('display'), 'live');
});
test('internal UI links convert; external links, API and downloads remain anchors', () => {
    const location = new URL('https://example.test/tamar/#/dashboard?roomId=1');
    assert.equal(internalRouteTarget('/settings?roomId=2', location), '/settings?roomId=2');
    assert.equal(internalRouteTarget('/?roomId=2', location), '/dashboard?roomId=2');
    assert.equal(internalRouteTarget('https://example.test/tamar/#/history?roomId=2', location), '/history?roomId=2');
    for (const href of ['/api/tickets', '/files/report.pdf', 'https://other.test/settings', 'mailto:test@example.test', 'javascript:alert(1)']) assert.equal(internalRouteTarget(href, location), null);
});
test('production has one HashRouter and no parallel browser-history writer', () => {
    const collect = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? entry.name === '__tests__' ? [] : collect(file) : /\.[jt]sx?$/.test(file) ? [file] : [];
    });
    const source = collect(path.resolve('src')).map(file => fs.readFileSync(file, 'utf8')).join('\n');
    assert.equal((source.match(/<HashRouter\b/g) || []).length, 1);
    assert.doesNotMatch(source, /\b(?:BrowserRouter|createBrowserRouter|createHashRouter|RouterProvider)\b/);
    assert.doesNotMatch(source, /(?:window\.)?history\.(?:pushState|replaceState)\s*\(/);
    assert.doesNotMatch(source, /addEventListener\(['"](?:popstate|hashchange)/);
});
