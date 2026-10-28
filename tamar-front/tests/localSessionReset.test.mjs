import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const compiled = await build({ entryPoints: ['src/features/auth/local/LocalDevelopmentAuthUi.jsx'], bundle: true,
  write: false, platform: 'node', format: 'cjs', packages: 'external' });
const mod = { exports: {} };
Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);

test('local-only authentication toolbar exposes the documented reset action and invokes its existing guarded handler', () => {
  let calls = 0;
  const element = mod.exports.LocalSessionResetButton({ onReset: () => { calls++; } });
  const html = renderToStaticMarkup(element);
  assert.match(html, /data-testid="local-development-toolbar"/);
  assert.match(html, /<button[^>]*type="button"[^>]*>איפוס התחברות מקומית<\/button>/);
  element.props.children[0].props.onClick();
  assert.equal(calls, 1);
  assert.equal(React.isValidElement(element), true);
});
