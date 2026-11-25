import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import LiveBoard from '/src/features/dashboard/live/LiveBoard.jsx';
import { adaptLiveBoard } from '/src/features/dashboard/live/liveBoardModel.js';

// Explicit, isolated screenshot fixture: no DB, production API or fake connected state.
const data = await (await fetch('/approval-preview-data')).json();
const params = new URLSearchParams(location.search);
if (params.has('longRoom')) data.rooms[1].name = 'חדר תשתיות ותקשורת — מערכות ארגוניות ועמדות שירות במחוז הצפון ובמרכז התמיכה הארצי';
const snapshot = adaptLiveBoard(data.payload, data.rooms[0], data.intakes, data.transfers, data.rooms);
const source = params.get('source') || 'TRANSFER';
snapshot.pending.sort((a, b) => Number(b.source === source) - Number(a.source === source) || a.id.localeCompare(b.id));
function Preview() {
    const [current, setCurrent] = useState(snapshot);
    const arrive = () => setCurrent(previous => ({ ...previous, pending: [...previous.pending, {
        ...previous.pending.find(item => item.source === source), key: `${source}:preview-arrival-${previous.pending.length}`,
        id: `${source === 'ITZI' ? 'ITZI-QA-NEW' : 'TAMAR-QA-NEW'}-${previous.pending.length + 1}`, created: Date.now(), since: Date.now()
    }] }));
    return <LiveBoard snapshot={current} lastOk={Date.now()} pendingKnown
        connectionOverride={['retry', 'סביבת בדיקה']} footerNote="נתונים סינתטיים לבדיקת תצוגה"
        extraControls={params.has('alert') ? <button onClick={arrive}>קבלת בקשה לבדיקה</button> : undefined} />;
}
const root = createRoot(document.getElementById('root'));
root.render(<Preview />);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
