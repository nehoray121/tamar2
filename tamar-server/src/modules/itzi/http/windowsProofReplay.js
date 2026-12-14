const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { fail } = require('../validation.js');

const proofWindowMs = 30000;
const retentionMs = 5 * 60 * 1000;
const sweepIntervalMs = 30000;
const markerPattern = /^(\d{13})-[a-f0-9]{64}\.nonce$/;

function createWindowsProofReplay(directory, now) {
    let nextSweep = 0;
    return async (clientId, nonce, time) => {
        const replay = () => fail(401, 'ITZI_WINDOWS_PROOF_REPLAY', 'The IIS request proof was already used');
        const unavailable = () => fail(503, 'ITZI_WINDOWS_REPLAY_STORE_UNAVAILABLE', 'The IIS proof replay store is unavailable');
        const expired = () => fail(401, 'ITZI_WINDOWS_PROOF_INVALID', 'The IIS connection proof is invalid or expired');
        const initially = now();
        if (Math.abs(initially - time) > proofWindowMs) expired();
        if (typeof directory !== 'string' || !path.isAbsolute(directory)
            || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(directory))) unavailable();
        const parent = path.resolve(directory);
        try {
            const actual = await fs.realpath(parent);
            const nativePath = value => process.platform === 'win32' ? value.toLowerCase() : value;
            if (nativePath(actual) !== nativePath(parent) || !(await fs.stat(parent)).isDirectory()) unavailable();
            if (initially >= nextSweep) {
                nextSweep = initially + sweepIntervalMs;
                const entries = await fs.readdir(parent, { withFileTypes: true });
                for (const entry of entries) {
                    const match = entry.isFile() && markerPattern.exec(entry.name);
                    if (!match || Number(match[1]) >= initially - retentionMs) continue;
                    await fs.unlink(path.join(parent, entry.name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
                }
            }
        } catch { unavailable(); }
        if (Math.abs(now() - time) > proofWindowMs) expired();
        const key = createHash('sha256').update(clientId + '\n' + nonce).digest('hex');
        const file = path.join(parent, time + '-' + key + '.nonce');
        try {
            const handle = await fs.open(file, 'wx', 0o600);
            try { await handle.sync(); } finally { await handle.close(); }
        } catch (error) {
            if (error.code === 'EEXIST') replay();
            unavailable();
        }
        if (Math.abs(now() - time) > proofWindowMs) expired();
    };
}

module.exports = { createWindowsProofReplay, proofWindowMs };
