const fs = require('node:fs');
const path = require('node:path');

const sensitiveKey = /(?:password|secret|token|authorization|cookie|credential|private.?key|signing.?key|personal.?number|mongodb.?uri)/i;

const createDiagnostics = (directory) => {
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `supervisor-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.jsonl`);
    fs.writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
    const secrets = new Set();
    const addSecrets = (source) => {
        for (const [key, value] of Object.entries(source)) {
            if (sensitiveKey.test(key) && typeof value === 'string' && value.length >= 4) secrets.add(value);
        }
    };
    addSecrets(process.env);
    const redactText = (value) => {
        let text = String(value);
        for (const secret of [...secrets].sort((a, b) => b.length - a.length)) text = text.split(secret).join('[REDACTED]');
        return text
            .replace(/\b(?:mongodb(?:\+srv)?|https?):\/\/[^\s/@]+:[^\s/@]+@/gi, match => match.slice(0, match.indexOf('://') + 3) + '[REDACTED]@')
            .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
            .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
            .replace(/((?:password|secret|token|authorization|cookie|credential|private.?key|signing.?key|personal.?number)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[REDACTED]')
            .replace(/\b(?:\d{7}|\d{9})\b/g, '[REDACTED_ID]');
    };
    const redact = (value) => {
        if (typeof value === 'string') return redactText(value);
        if (Array.isArray(value)) return value.map(redact);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitiveKey.test(key) ? '[REDACTED]' : redact(item)]));
        return value;
    };
    let writeFailed = false;
    const record = (event, data = {}) => {
        const line = JSON.stringify(redact({ at: new Date().toISOString(), supervisorPid: process.pid, event, ...data }));
        try { fs.appendFileSync(file, line + '\n'); }
        catch (error) {
            if (!writeFailed) process.stderr.write(JSON.stringify({ event: 'dev-tamar.diagnostics-write-failed', code: error.code }) + '\n');
            writeFailed = true;
        }
        return line;
    };
    const capture = (stream, { service, processId, channel }, output) => {
        let pending = '';
        let droppingLine = false;
        let privateKey = false;
        const writeLine = (line) => {
            if (/-----BEGIN .*PRIVATE KEY-----/.test(line)) privateKey = true;
            let safe;
            if (privateKey) safe = '[REDACTED_PRIVATE_KEY]';
            else {
                try { safe = JSON.stringify(redact(JSON.parse(line))); }
                catch { safe = redactText(line); }
            }
            if (/-----END .*PRIVATE KEY-----/.test(line)) privateKey = false;
            record('dev-tamar.child-output', { service, processId, channel, text: safe });
            output?.write(safe + '\n');
        };
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
            pending += chunk;
            let newline;
            while ((newline = pending.indexOf('\n')) !== -1) {
                const line = pending.slice(0, newline).replace(/\r$/, '');
                pending = pending.slice(newline + 1);
                if (!droppingLine) writeLine(line.length <= 65536 ? line : '[OVERSIZED_LOG_LINE_SUPPRESSED]');
                droppingLine = false;
            }
            if (pending.length > 65536) {
                pending = '';
                droppingLine = true;
                writeLine('[OVERSIZED_LOG_LINE_SUPPRESSED]');
            }
        });
        stream.once('end', () => { if (pending && !droppingLine) writeLine(pending); });
    };
    return { file, record, capture, addSecrets, error: (error) => redact({ name: error?.name, code: error?.code, message: error?.message || String(error), stack: error?.stack }) };
};

module.exports = { createDiagnostics };
