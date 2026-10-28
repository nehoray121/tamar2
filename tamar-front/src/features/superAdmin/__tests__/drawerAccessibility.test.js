import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSync } from 'esbuild';

test('management drawer close button has a Hebrew accessible name', () => {
    const require = createRequire(import.meta.url);
    const source = fileURLToPath(new URL('../components/SuperAdminPrimitives.jsx', import.meta.url));
    const result = buildSync({ entryPoints: [source], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react'] });
    const module = { exports: {} };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
    const html = renderToStaticMarkup(React.createElement(module.exports.Drawer, { title: 'פרטי משתמש', item: { id: 'synthetic' }, onClose() {} }));
    assert.match(html, /<button[^>]+aria-label="סגור חלונית"/u);
    assert.match(html, /<aside[^>]+role="dialog"[^>]+aria-modal="true"[^>]+aria-label="פרטי משתמש"/u);
    assert.equal(renderToStaticMarkup(React.createElement(module.exports.Drawer, { title: 'פרטי משתמש', item: null })), '');
});
