import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';

// Render the actual header, radio group and icon. CSS behaviour is covered by
// the real-browser suite, rather than substituting a fake source selector.
const require = createRequire(import.meta.url), cache = new Map();
function load(file) {
    if (cache.has(file)) return cache.get(file);
    if (file.endsWith('.css')) return {};
    const module = { exports: {} }; cache.set(file, module.exports);
    const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'jsx', format: 'cjs' }).code;
    new Function('require', 'module', 'exports', code)(name => name.startsWith('.') ? load(path.resolve(path.dirname(file), name)) : require(name), module, module.exports);
    cache.set(file, module.exports); return module.exports;
}
const Header = load(fileURLToPath(new URL('../src/features/dashboard/components/DashboardHeader.jsx', import.meta.url))).default;
const render = props => renderToStaticMarkup(React.createElement(Header, { totalInquiries: 31, ...props }));

for (const sourceEligible of [true, false]) for (const canManage of [true, false]) {
    test(`normal header hides source inputs, retains role-appropriate edit: eligible=${sourceEligible}, manager=${canManage}`, () => {
        const html = render({ sourceEligible, canManage });
        assert.doesNotMatch(html, /radiogroup|type="radio"|<select/);
        assert.equal(html.includes('עריכת מדדים'), canManage);
        assert.equal(html.includes('tamar-claude-page-header__actions'), canManage);
    });
    for (const sourceControlVisible of [true, false]) test(`expanded header only exposes eligible primary-chart controls: ${sourceEligible}/${canManage}/${sourceControlVisible}`, () => {
        const html = render({ sourceEligible, canManage, expanded: true, sourceControlVisible, source: 'ITZI' });
        assert.doesNotMatch(html, /עריכת מדדים|<select/);
        assert.equal((html.match(/role="radiogroup"/g) || []).length, Number(sourceEligible && sourceControlVisible));
        assert.equal((html.match(/type="radio"/g) || []).length, sourceEligible && sourceControlVisible ? 3 : 0);
        assert.equal(html.includes('tamar-claude-page-header__actions'), sourceEligible && sourceControlVisible);
    });
}
for (const [source, label] of [['all','הכול'], ['TAMAR','תמר'], ['ITZI','אפליקציות']]) test(`single selected radio uses stable wire value ${source}`, () => {
    const html = render({ expanded: true, sourceEligible: true, sourceControlVisible: true, source });
    assert.equal((html.match(/checked=""/g) || []).length, 1);
    assert.match(html, new RegExp(`aria-label="${label}"[^>]*checked=""[^>]*value="${source}"`));
    assert.doesNotMatch(html, /dashboard-source-status/);
});
test('normal non-default source is explained without an interactive control', () => {
    const html = render({ sourceEligible: true, source: 'ITZI' });
    assert.match(html, /dashboard-source-status[^>]*> · מקור: אפליקציות/);
    assert.doesNotMatch(html, /radiogroup|type="radio"|<select|__actions/);
    assert.doesNotMatch(render({ sourceEligible: false, source: 'ITZI' }), /מקור: אפליקציות/);
});
