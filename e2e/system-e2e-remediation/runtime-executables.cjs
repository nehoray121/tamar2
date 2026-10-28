'use strict';
// Acceptance harness only. Resolve/probe before any fixture process or database starts.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const probeSource = 'process.stdout.write(JSON.stringify({execPath:process.execPath,node:process.versions.node,release:process.release.name}))';
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function failure(code) { const error = new Error(code); error.code = code; return error; }
function inspectNodeExecutable(executable, { probe = spawnSync } = {}) {
    if (typeof executable !== 'string' || !path.isAbsolute(executable)) throw failure('ABSOLUTE_NODE_EXECUTABLE_REQUIRED');
    let realpath, before;
    try {
        if (!fs.statSync(executable).isFile()) throw failure('NODE_EXECUTABLE_NOT_FILE');
        realpath = fs.realpathSync.native(executable);
        before = digest(executable);
    } catch (error) {
        throw failure(error.code === 'NODE_EXECUTABLE_NOT_FILE' ? error.code : 'NODE_EXECUTABLE_UNREADABLE');
    }
    let identity;
    if (realpath === fs.realpathSync.native(process.execPath)) {
        identity = { execPath: process.execPath, node: process.versions.node, release: process.release.name };
    } else {
        const result = probe(executable, ['--eval', probeSource], {
            encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 8192,
            // Identity probe must not execute inherited preload code; service environments are unchanged.
            env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' }
        });
        if (result.error || result.signal || result.status !== 0) throw failure('NODE_IDENTITY_PROBE_FAILED');
        try { identity = JSON.parse(result.stdout); } catch { throw failure('NODE_IDENTITY_PROBE_INVALID'); }
    }
    if (identity.release !== 'node' || !/^\d+\.\d+\.\d+$/.test(identity.node || '') ||
        typeof identity.execPath !== 'string' || !path.isAbsolute(identity.execPath)) throw failure('NODE_IDENTITY_PROBE_INVALID');
    let observedPath;
    try { observedPath = fs.realpathSync.native(identity.execPath); } catch { throw failure('NODE_IDENTITY_PATH_MISMATCH'); }
    if (observedPath !== realpath) throw failure('NODE_IDENTITY_PATH_MISMATCH');
    if (digest(executable) !== before) throw failure('NODE_EXECUTABLE_CHANGED_DURING_PROBE');
    return Object.freeze({ executable, realpath, node: identity.node, sha256: before,
        verification: 'Prelaunch executable identity; this is not loaded application-source attestation.' });
}
function prepareRuntimeExecutables({ frontendNode = process.env.TAMAR_E2E_FRONTEND_NODE, inspect = inspectNodeExecutable } = {}) {
    // Reject bad explicit values before even inspecting the default runtime.
    if (frontendNode !== undefined && frontendNode !== '' &&
        (typeof frontendNode !== 'string' || !path.isAbsolute(frontendNode))) throw failure('ABSOLUTE_NODE_EXECUTABLE_REQUIRED');
    const backend = inspect(process.execPath);
    const frontend = frontendNode ? inspect(frontendNode) : backend;
    return Object.freeze({ backend, frontend, frontendOverride: Boolean(frontendNode) });
}
module.exports = { inspectNodeExecutable, prepareRuntimeExecutables };
