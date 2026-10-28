'use strict';
const net = require('node:net');

// A loopback socket parser only: no DNS, outbound sockets, or relay capability.
async function createCapture() {
    const messages = [], sessions = [], sockets = new Set();
    const state = { mode: 'accept', connections: 0 };
    const server = net.createServer(socket => {
        if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(socket.remoteAddress)) return socket.destroy();
        sockets.add(socket); state.connections++; socket.setEncoding('utf8');
        let buffer = '', data = false, body = [], recipient = '', sender = '';
        const session = { commands: [] }; sessions.push(session);
        socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
        socket.write('220 capture.invalid ESMTP synthetic capture\r\n');
        socket.on('data', chunk => {
            buffer += chunk;
            while (buffer.includes('\n')) {
                const index = buffer.indexOf('\n'), line = buffer.slice(0, index).replace(/\r$/, ''); buffer = buffer.slice(index + 1);
                if (data) {
                    if (line === '.') {
                        data = false;
                        messages.push({ sender, recipient, raw: body.join('\r\n') + '\r\n', mode: state.mode }); body = [];
                        if (state.mode === 'ack-drop') socket.destroy();
                        else if (state.mode !== 'data-timeout') socket.write('250 2.0.0 captured locally\r\n');
                    } else body.push(line.startsWith('..') ? line.slice(1) : line);
                    continue;
                }
                const command = line.split(' ')[0].toUpperCase(); session.commands.push(command);
                if (command === 'EHLO' || command === 'HELO') socket.write('250-capture.invalid\r\n250 8BITMIME\r\n');
                else if (command === 'MAIL') { sender = line.slice(10).replace(/[<>]/g, '').trim(); socket.write('250 sender accepted\r\n'); }
                else if (command === 'RCPT') {
                    recipient = line.slice(8).replace(/[<>]/g, '').trim();
                    if (state.mode === 'reject') socket.write('550 5.1.1 synthetic rejection\r\n');
                    else if (state.mode === 'temporary') socket.write('450 4.2.0 synthetic temporary rejection\r\n');
                    else if (state.mode !== 'rcpt-timeout') socket.write('250 recipient accepted\r\n');
                } else if (command === 'DATA') { data = true; body = []; socket.write('354 end with dot\r\n'); }
                else if (command === 'QUIT') socket.end('221 goodbye\r\n');
                else if (command === 'RSET' || command === 'NOOP') socket.write('250 ok\r\n');
                else socket.write('502 command unavailable\r\n');
            }
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { messages, sessions, state, port: server.address().port,
        async close() { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); } };
}
function decodeMime(raw) {
    return raw.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}
function utf8QuotedPrintable(raw) { return Buffer.from(decodeMime(raw), 'latin1').toString('utf8'); }
module.exports = { createCapture, utf8QuotedPrintable };
