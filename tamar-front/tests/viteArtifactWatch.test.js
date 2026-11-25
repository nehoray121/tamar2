import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, appendFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createLogger, createServer, mergeConfig } from 'vite';
import { createTamarConfig } from '../vite.config.js';

async function observed(predicate, timeout = 5000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (predicate()) return true;
    await delay(20);
  }
  return predicate();
}

test('generated verification HTML does not reload the application; application HTML stays watched', { timeout: 20000 }, async t => {
  const prefix = path.join(await realpath(os.tmpdir()), 'tamar-vite-artifact-watch-');
  const root = await mkdtemp(prefix);
  let server;
  t.after(async () => {
    await server?.close();
    const resolved = await realpath(root);
    assert.ok(resolved.startsWith(prefix), 'Only the owned temporary fixture may be removed');
    await rm(resolved, { recursive: true, force: true });
  });
  await mkdir(path.join(root, 'artifacts', 'generated'), { recursive: true });
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src', 'ready.txt'), 'Recursive watcher readiness');
  await writeFile(path.join(root, 'index.html'), '<main>Application</main>');
  const artifact = path.join(root, 'artifacts', 'generated', 'index.html');
  await writeFile(artifact, '<main>Generated package</main>');
  const events = [];
  const logger = createLogger('silent');
  const originalInfo = logger.info.bind(logger);
  logger.info = (message, options) => {
    events.push(String(message));
    originalInfo(message, options);
  };
  await writeFile(path.join(root, '.env'), 'VITE_TAMAR_LOGIN_MODE=LOCAL\nVITE_API_BASE_URL=http://127.0.0.1:1\n');
  assert.ok(createTamarConfig({ command: 'serve', mode: 'development' }, root).server.watch);
  const appConfig = createTamarConfig({ command: 'serve', mode: 'watch' }, root);
  server = await createServer(mergeConfig(appConfig, {
    configFile: false,
    root,
    envDir: root,
    cacheDir: path.join(root, '.vite'),
    customLogger: logger,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: '127.0.0.1',
      port: 5397,
      strictPort: true,
      proxy: {
        '/api': { target: 'http://127.0.0.1:1' },
        '/socket.io': { target: 'http://127.0.0.1:1' }
      }
    }
  }));
  await server.listen();
  assert.equal(await observed(() => Object.keys(server.watcher.getWatched()).some(directory => path.resolve(directory) === path.join(root, 'src'))), true, 'Recursive source watcher must be ready');
  const address = server.httpServer.address();
  const response = await fetch(`http://127.0.0.1:${address.port}`);
  assert.equal(response.status, 200);
  await response.text();
  const applicationReloads = () => events.filter(message => message.includes('page reload') && !message.includes('artifacts')).length;
  await appendFile(path.join(root, 'index.html'), '<!-- First source edit -->');
  assert.equal(await observed(() => applicationReloads() === 1), true, 'Normal HTML change must reload');
  await appendFile(artifact, '<!-- Packaging evidence edit -->');
  assert.equal(await observed(() => events.some(message => message.includes('page reload') && message.includes('artifacts'))), false, 'Generated verification packages must not reload the live application');
  await appendFile(path.join(root, 'index.html'), '<!-- Second source edit -->');
  assert.equal(await observed(() => applicationReloads() === 2), true, 'Application watching must remain active after generated artifacts change');
});

test('ordinary dev mode invalidates cached modules on disk edits without enabling HMR', { timeout: 20000 }, async t => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), 'tamar-vite-module-refresh-'));
  let server;
  t.after(async () => { await server?.close(); await rm(root, { recursive: true, force: true }); });
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, '.env'), 'VITE_TAMAR_LOGIN_MODE=LOCAL\nVITE_API_BASE_URL=http://127.0.0.1:1\n');
  const source = path.join(root, 'src', 'columns.js');
  await writeFile(source, 'export const revision = "before-repair";');
  const config = createTamarConfig({ command: 'serve', mode: 'development' }, root);
  assert.equal(config.server.hmr, false);
  server = await createServer(mergeConfig(config, { configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { port: 0, strictPort: false } }));
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/src/columns.js`;
  assert.match(await (await fetch(url)).text(), /before-repair/);
  assert.equal(await observed(() => Object.keys(server.watcher.getWatched()).some(directory => path.resolve(directory) === path.join(root, 'src'))), true, 'Watch the source directory before editing it');
  const changed = new Promise(resolve => server.watcher.once('change', resolve));
  await appendFile(source, '\nexport const installed = "after-repair";');
  await changed;
  let text;
  for (let attempt = 0; attempt < 20; attempt++) {
    text = await (await fetch(url)).text();
    if (text.includes('after-repair')) break;
    await delay(50);
  }
  assert.match(text, /after-repair/, 'same URL must return the edited module, not Vite’s cached transform');
});
