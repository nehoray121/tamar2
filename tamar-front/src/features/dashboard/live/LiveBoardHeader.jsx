import React from 'react';
import { timeInIsrael, TZ } from './liveBoardModel.js';

export default function LiveBoardHeader({ room, now, connection = 'retry', connectionLabel = 'בודק עדכונים', modeControl }) {
    const roomTitle = 'לוח פניות | ' + (room?.name || 'טוען…');
    return <header className="hd"><div className="lg"><i aria-hidden="true">ת</i><div><h1 id="ttl" title={roomTitle}>{roomTitle}</h1><small id="path" title={room?.path}>{room?.path || 'מערכת תמר'}</small></div></div>{modeControl && <div className="tamar-live-header-mode">{modeControl}</div>}<div className="cl"><span className={'pill ' + connection} id="cn">{{ ok: '● ', retry: '◐ ', stale: '⚠ ', down: '✕ ' }[connection]}{connectionLabel}</span><div><strong className="n" id="ck">{timeInIsrael(now)}</strong><small id="dt">{new Date(now).toLocaleDateString('he-IL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</small></div></div></header>;
}
