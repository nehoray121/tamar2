'use strict';
const net = require('node:net');
// Failure injection only. This server has no outbound sockets or relay capability.
async function reviewCapture() {
    const sockets = new Set(), messages = [], sessions = [];
    const state = { mode: 'accept' };
    const server = net.createServer(socket => {
        if (socket.remoteAddress !== '127.0.0.1') return socket.destroy();
        sockets.add(socket); socket.setEncoding('utf8');
        const session = { commands: [], partialDataLines: 0, closed: false }; sessions.push(session);
        socket.on('error', () => {}); socket.on('close', () => { sockets.delete(socket); session.closed = true; });
        let buffer = '', data = false, body = [], recipient = '', sender = '';
        socket.write('220 review.invalid synthetic capture\r\n');
        socket.on('data', chunk => {
            buffer += chunk;
            while (buffer.includes('\r\n')) {
                const split = buffer.indexOf('\r\n'), line = buffer.slice(0, split); buffer = buffer.slice(split + 2);
                if (data) {
                    if (state.mode === 'drop-during-data') { session.partialDataLines++; socket.destroy(); return; }
                    if (line === '.') {
                        data = false; messages.push({ sender, recipient, raw: body.join('\r\n') + '\r\n', mode: state.mode, acceptedByCapture: true });
                        if (state.mode === 'ack-drop') { socket.destroy(); return; }
                        if (state.mode !== 'hold-ack') socket.write('250 2.0.0 accepted locally\r\n');
                    } else { session.partialDataLines++; body.push(line.startsWith('..') ? line.slice(1) : line); }
                    continue;
                }
                const command = line.split(' ')[0]; session.commands.push(command);
                if (command === 'EHLO' || command === 'HELO') socket.write('250 review.invalid\r\n');
                else if (command === 'MAIL') { sender = line.slice(10).replace(/[<>]/g, ''); socket.write('250 sender\r\n'); }
                else if (command === 'RCPT') {
                    recipient = line.slice(8).replace(/[<>]/g, '');
                    socket.write(state.mode === 'reject' ? '550 synthetic rejection\r\n' : state.mode === 'temporary' ? '450 synthetic retry\r\n' : '250 recipient\r\n');
                } else if (command === 'DATA') { data = true; body = []; socket.write('354 data\r\n'); }
                else if (command === 'QUIT') socket.end('221 bye\r\n');
                else socket.write('250 ok\r\n');
            }
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { state, sessions, messages, port: server.address().port, get activeSockets() { return sockets.size; },
        async close() { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); } };
}
module.exports = { reviewCapture };
