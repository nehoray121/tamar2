const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), net = require('node:net');
const audit = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || require('node:path').join(__dirname,'active-run.json'))); const runtime = require(path.join(audit.output, 'private/runtime.json'));
const owner = require(path.join(runtime.temporary, 'owner.json'));
if (owner.runId !== audit.runId || runtime.origin !== 'http://127.0.0.1:38326') throw Error('Owner mismatch');
const root = path.resolve(audit.output, 'private/build');
const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/socket.io/')) {
        const proxy = http.request({ hostname: '127.0.0.1', port: 38325, method: req.method, path: req.url, headers: { ...req.headers, host: '127.0.0.1:38325' } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        proxy.setTimeout(15000, () => proxy.destroy(new Error('Isolated preview upstream timeout')));
        proxy.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(proxy); return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.resolve(root, `.${pathname}`);
    if (!file.startsWith(root + path.sep)) file = path.join(root, 'index.html');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'index.html');
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); fs.createReadStream(file).pipe(res);
});
server.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith('/socket.io/')) return socket.destroy();
    const upstream = net.connect(38325, '127.0.0.1', () => { upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${Object.entries(req.headers).map(([k,v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`); if(head.length)upstream.write(head); socket.pipe(upstream).pipe(socket); });
    upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy());
});
server.listen({ host: '127.0.0.1', port: 38327, exclusive: true }, () => {
    fs.writeFileSync(path.join(audit.output, 'BUILT-SERVER.json'), JSON.stringify({ runId: audit.runId, pid: process.pid, port: 38327, root, proxy: '127.0.0.1:38325', status: 'RUNNING' }, null, 2)); console.log('owned build server ready on 38327');
});
let closing = false;
function close() {
    if (closing) return; closing = true; clearInterval(timer);
    const deadline = setTimeout(() => process.exit(124), 5000);
    server.closeAllConnections(); server.close(() => { clearTimeout(deadline); process.exit(0); });
}
const timer = setInterval(() => { if(fs.existsSync(path.join(runtime.temporary,'stop-build'))) close(); }, 500);
process.on('message', message => { if (message?.type === 'tamar-owned-stop' && message.runId === audit.runId) close(); });
process.once('SIGINT', close); process.once('SIGTERM', close);
