'use strict';
// Passive capture of the application's actual Engine.IO WebSocket transport.
// Never retain sent frames: Socket.IO auth packets can contain bearer tokens.
function attachTrace(page, label) {
  const rows = [], sockets = [];
  const append = row => rows.push({ at: new Date().toISOString(), ms: Date.now(), label, ...row });
  page.on('websocket', ws => {
    if (!new URL(ws.url()).pathname.startsWith('/socket.io/')) return;
    const index = sockets.length; sockets.push(ws);
    append({ kind: 'transport-open', index, path: new URL(ws.url()).pathname });
    ws.on('framereceived', ({ payload }) => {
      const text = String(payload);
      if (text.startsWith('42')) {
        try {
          const [event, data] = JSON.parse(text.slice(2));
          // Email functionality belongs to a separate explicitly excluded audit.
          if (/email|notification/i.test(event)) return;
          append({ kind: 'event', index, event, data });
        } catch { append({ kind: 'unparsed-event', index, bytes: Buffer.byteLength(text) }); }
      } else if (text.startsWith('40')) append({ kind: 'namespace-connected', index });
      else if (text.startsWith('44')) append({ kind: 'namespace-error', index, error: text.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED]') });
    });
    ws.on('socketerror', error => append({ kind: 'transport-error', index, error: String(error).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED]') }));
    ws.on('close', () => append({ kind: 'transport-close', index }));
  });
  return {
    label, rows,
    snapshot: () => ({ label, transport: 'passive actual app WebSocket; polling fallback is not captured', rows: [...rows] }),
    events: (name, ticketId, since = 0) => rows.filter(row => row.kind === 'event' && row.event === name && (!ticketId || row.data?.ticketId === ticketId) && row.ms >= since),
    connected: () => rows.filter(row => row.kind === 'namespace-connected').length,
    closed: () => rows.filter(row => row.kind === 'transport-close').length
  };
}
module.exports = { attachTrace };
