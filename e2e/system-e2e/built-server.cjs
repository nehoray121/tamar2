const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), net = require('node:net');
const audit = require('./active-run.json'); const runtime = require(path.join(audit.output, 'private/runtime.json'));
const owner = require(path.join(runtime.temporary, 'owner.json'));
if (owner.runId !== audit.runId || runtime.origin !== 'http://127.0.0.1:38226') throw Error('Owner mismatch');
const root = path.resolve(audit.output, 'private/build');
const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/socket.io/')) {
        const proxy = http.request({ hostname: '127.0.0.1', port: 38225, method: req.method, path: req.url, headers: { ...req.headers, host: '127.0.0.1:38225' } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        proxy.on('error', () => { res.writeHead(502); res.end(); }); req.pipe(proxy); return;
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
    const upstream = net.connect(38225, '127.0.0.1', () => { upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${Object.entries(req.headers).map(([k,v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`); if(head.length)upstream.write(head); socket.pipe(upstream).pipe(socket); });
    upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy());
});
server.listen({ host: '127.0.0.1', port: 38227, exclusive: true }, () => {
    fs.writeFileSync(path.join(audit.output, 'BUILT-SERVER.json'), JSON.stringify({ runId: audit.runId, pid: process.pid, port: 38227, root, proxy: '127.0.0.1:38225', status: 'RUNNING' }, null, 2)); console.log('owned build server ready on 38227');
});
const timer = setInterval(() => { if(fs.existsSync(path.join(runtime.temporary,'stop-build'))) {clearInterval(timer);server.closeAllConnections();server.close(()=>process.exit(0));} }, 1000);
