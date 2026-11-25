import React from 'react';
import TamarIcon from '../../../components/common/TamarIcon.jsx';
import { BOARD_LABELS, BOARD_TYPES } from '../../tickets/boards/domain/boardTypes.js';

function sourcePresentation(item) {
    if (item.source === 'TRANSFER') return { kind: 'transfer', icon: 'arrowDownUp', label: 'מחדר אחר', detail: item.sourceRoom || 'שם החדר אינו זמין' };
    if (item.source === 'ITZI') return { kind: 'intake', icon: 'inbox', label: `מטאב ${BOARD_LABELS[BOARD_TYPES.INTAKE]}`, detail: 'IT‑Zi' };
    return { kind: 'unknown', icon: 'inbox', label: 'מקור לא זמין', detail: '' };
}

export function ApprovalSourceCard({ item }) {
    const source = sourcePresentation(item);
    const description = `${source.label} · ${source.detail}`;
    return <div className={`live-source-card live-source-${source.kind}`} data-approval-source={item.source} title={description}>
        <small><TamarIcon name={source.icon} /> מקור הבקשה</small>
        <span className="live-source-stack"><b>{source.label}</b><span>{source.detail}</span></span>
    </div>;
}

export function ApprovalSourceTag({ item }) {
    const source = sourcePresentation(item);
    const description = `מקור הבקשה: ${source.label} · ${source.detail}`;
    return <span className={`live-source-tag live-source-${source.kind}`} data-approval-source={item.source} title={description} aria-label={description}>
        <TamarIcon name={source.icon} /><span className="live-source-kind">{source.label}</span><span className="live-source-detail">{source.detail}</span>
    </span>;
}
