'use strict';
// Opt-in diagnostic preload for the owned synthetic backend only. It observes
// the real endpoint, existing services and driver commands; it never rewrites
// response bodies, authorization results, queries, clocks or business state.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');

function install({ appRoot, output, approvedUri, runId }) {
    if (!appRoot || !output || !approvedUri || !runId) throw Error('Explicit owned diagnostic configuration required');
    const uri = new URL(approvedUri);
    if (uri.hostname !== '127.0.0.1' || uri.port === '27017' || !uri.searchParams.get('replicaSet')) throw Error('Diagnostic preload refuses non-isolated MongoDB');
    const logPath = path.resolve(output);
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const write = value => fs.appendFileSync(logPath, JSON.stringify({ runId, pid: process.pid, ...value }) + '\n');
    const als = new AsyncLocalStorage();
    const restores = [];
    const wrapMethod = (prototype, method, label) => {
        const original = prototype[method];
        if (typeof original !== 'function') throw Error(`Missing diagnostic method ${label}`);
        prototype[method] = async function (...args) {
            const row = als.getStore();
            if (!row) return original.apply(this, args);
            const started = performance.now();
            const metric = row.services[label] ||= { count: 0, inclusiveMs: 0, maxMs: 0, failures: 0 };
            metric.count++;
            try { return await original.apply(this, args); }
            catch (error) { metric.failures++; throw error; }
            finally { const elapsed = performance.now() - started; metric.inclusiveMs += elapsed; metric.maxMs = Math.max(metric.maxMs, elapsed); }
        };
        restores.push(() => { prototype[method] = original; });
    };
    const serverSource = p => require(path.join(appRoot, 'tamar-server/src', p));
    const mongoose = require(path.join(appRoot, 'tamar-server/node_modules/mongoose'));
    const originalConnect = mongoose.connect;
    mongoose.connect = async function (target, options = {}, ...rest) {
        if (target !== approvedUri) throw Error('Diagnostic connection differs from approved disposable URI');
        const result = await originalConnect.call(this, target, { ...options, monitorCommands: true }, ...rest);
        const client = mongoose.connection.getClient(), pending = new Map();
        client.on('commandStarted', event => {
            const row = als.getStore();
            if (!row) return;
            const collection = typeof event.command[event.commandName] === 'string' ? event.command[event.commandName] : null;
            const key = `${event.databaseName}.${collection || '-'}:${event.commandName}`;
            const metric = row.mongo.byNamespaceAndCommand[key] ||= { count: 0, elapsedMs: 0, failures: 0 };
            metric.count++; row.mongo.count++;
            pending.set(event.requestId, { row, metric, start: performance.now() });
        });
        const finishCommand = (event, failed) => {
            const item = pending.get(event.requestId); if (!item) return;
            pending.delete(event.requestId); item.metric.elapsedMs += performance.now() - item.start;
            if (failed) { item.metric.failures++; item.row.mongo.failures++; }
        };
        client.on('commandSucceeded', event => finishCommand(event, false));
        client.on('commandFailed', event => finishCommand(event, true));
        return result;
    };
    restores.push(() => { mongoose.connect = originalConnect; });
    wrapMethod(serverSource('modules/organization/services/RoomFieldCopyService.js').RoomFieldCopyService.prototype, 'list', 'fieldCopy.list');
    wrapMethod(serverSource('modules/organization/services/RoomFieldCopyService.js').RoomFieldCopyService.prototype, 'source', 'fieldCopy.source');
    wrapMethod(serverSource('shared/auth/authorization/ScopeResolver.js').prototype, 'resolveEffectiveAccess', 'authorization.resolveEffectiveAccess');
    wrapMethod(serverSource('modules/organization/services/OrganizationIntegrityService.js').prototype, 'resolveRoom', 'hierarchy.resolveRoom');
    const originalEmit = http.Server.prototype.emit;
    http.Server.prototype.emit = function (event, ...args) {
        const [request, response] = args;
        if (event !== 'request' || !/^\/api\/sub-environments\/[a-f0-9]{24}\/field-copy-sources(?:\?|$)/i.test(request.url || '')) return originalEmit.call(this, event, ...args);
        const started = performance.now(), cpu = process.cpuUsage();
        const row = { type: 'field-copy-request', id: randomUUID(), startedAt: new Date().toISOString(), pathname: request.url.split('?')[0],
            services: {}, mongo: { count: 0, failures: 0, byNamespaceAndCommand: {} }, responseBytes: 0, rssStart: process.memoryUsage().rss };
        for (const method of ['write', 'end']) {
            const original = response[method];
            response[method] = function (chunk, encoding, ...rest) {
                if (typeof chunk === 'string') row.responseBytes += Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined);
                else if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) row.responseBytes += chunk.byteLength;
                return original.call(this, chunk, encoding, ...rest);
            };
        }
        let recorded = false;
        const finish = result => {
            if (recorded) return; recorded = true;
            write({ ...row, result, statusCode: response.statusCode, backendElapsedMs: performance.now() - started,
                cpuMicroseconds: process.cpuUsage(cpu), rssEnd: process.memoryUsage().rss,
                caveat: 'Service timings are inclusive and nested; do not sum them. Process CPU/RSS may include concurrent activity. Mongo counts include request-context driver commands without command documents or result values.' });
        };
        response.once('finish', () => finish('finished'));
        response.once('close', () => finish(response.writableFinished ? 'finished' : 'aborted'));
        return als.run(row, () => originalEmit.call(this, event, ...args));
    };
    restores.push(() => { http.Server.prototype.emit = originalEmit; });
    write({ type: 'diagnostic-installed', at: new Date().toISOString(), customerEmailObserved: false });
    return () => restores.reverse().forEach(restore => restore());
}

module.exports = { install };
if (process.env.TAMAR_QA_PROFILE_ENABLE === '1') {
    const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
    if (!run.productionReadOnly || !run.customerEmailExcluded) throw Error('Wrong audit contract');
    const output = path.resolve(process.env.TAMAR_QA_PROFILE_OUTPUT || path.join(run.output, 'agents/system-field-copy-backend.jsonl'));
    if (!output.startsWith(path.resolve(run.output) + path.sep)) throw Error('Diagnostic output outside run directory');
    install({ appRoot: process.env.TAMAR_E2E_APP_ROOT || process.cwd(), output,
        approvedUri: process.env.MONGODB_URI, runId: run.runId });
}
