const fs = require('node:fs/promises');
const path = require('node:path');
const { createHmac, timingSafeEqual } = require('node:crypto');
const AppError = require('../errors/AppError.js');

const PROVIDER = 'windows-ad';
const PROOF_HEADER = 'x-tamar-windows-proof';
const MAX_AGE_MS = 30_000;
const { invalidWindowsIdentity: invalidProof, singleHeader, validSid, readPromotedIdentity } = require('./windowsIdentityReader.js');

const shaKey = bytes => Buffer.from(bytes.trim(), 'base64');

class WindowsIdentityService {
    constructor({ config, personalNumberService, logger, now = Date.now }) {
        Object.assign(this, { config, personalNumberService, logger, now });
        this.nextSweep = 0;
    }

    async reserveNonce(time, nonce) {
        const directory = path.resolve(this.config.replayDirectory);
        const now = this.now();
        if (Math.abs(now - time) > MAX_AGE_MS) throw invalidProof();
        try {
            const nativePath = value => process.platform === 'win32' ? value.toLowerCase() : value;
            if (nativePath(await fs.realpath(directory)) !== nativePath(directory)) throw new Error('Linked replay store');
            const marker = path.join(directory, `${time}-${nonce}.nonce`);
            await fs.writeFile(marker, '', { flag: 'wx', mode: 0o600 });
            if (now >= this.nextSweep) {
                this.nextSweep = now + MAX_AGE_MS;
                for (const name of await fs.readdir(directory)) {
                    const match = /^(\d{13})-[0-9a-f]{32}\.nonce$/.exec(name);
                    if (match && Number(match[1]) < now - 5 * 60_000) {
                        await fs.unlink(path.join(directory, name)).catch(error => {
                            if (error.code !== 'ENOENT') throw error;
                        });
                    }
                }
            }
        } catch (error) {
            if (error.code === 'EEXIST') {
                throw new AppError({ statusCode: 401, code: 'WINDOWS_PROOF_REPLAY', message: 'IIS request proof already used' });
            }
            throw new AppError({ statusCode: 503, code: 'WINDOWS_REPLAY_UNAVAILABLE', message: 'IIS proof replay storage is unavailable' });
        }
        if (Math.abs(this.now() - time) > MAX_AGE_MS) throw invalidProof();
    }

    async readProof(request) {
        const header = singleHeader(request, PROOF_HEADER);
        const match = typeof header === 'string' && header.length <= 8192
            && /^([A-Za-z0-9+/]+={0,2})\.([a-f0-9]{64})$/.exec(header);
        if (!match) throw invalidProof();
        const [, payload, signature] = match;
        let signingKey;
        try {
            const encoded = (await fs.readFile(this.config.keyPath, 'utf8')).trim();
            signingKey = shaKey(encoded);
            if (signingKey.length !== 32 || signingKey.toString('base64') !== encoded) throw new Error('Invalid key');
        } catch {
            throw new AppError({ statusCode: 503, code: 'WINDOWS_BRIDGE_KEY_UNAVAILABLE', message: 'IIS proof verification key is unavailable' });
        }
        const expected = createHmac('sha256', signingKey)
            .update(`TAMAR-WINDOWS-2\n${request.method}\n${request.originalUrl || request.url}\n${payload}`)
            .digest();
        if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw invalidProof();
        let claims;
        try { claims = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')); } catch { throw invalidProof(); }
        if (!claims || claims.version !== 2 || !Number.isSafeInteger(claims.time)
            || !/^[0-9a-f]{32}$/.test(claims.nonce)) throw invalidProof();
        const identity = readPromotedIdentity(request, claims, this.config.domain);
        await this.reserveNonce(claims.time, claims.nonce);
        return identity;
    }

    async fromHttp(request) {
        const { sid, domain, samAccountName, personalNumber } = await this.readProof(request);
        return Object.freeze({
            provider: PROVIDER, subject: sid, sid, domain, authenticationMode: 'windows',
            username: samAccountName, personalNumber: this.personalNumberService.normalize(personalNumber)
        });
    }
}

module.exports = { WindowsIdentityService, PROVIDER, validSid };
