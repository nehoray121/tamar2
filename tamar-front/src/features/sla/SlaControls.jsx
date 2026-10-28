import Icon from '../../components/common/Icon.jsx';
import React, { useId } from 'react';
import { SLA_LABELS, SLA_FILTERS, timePhrase, formatTarget } from './slaPresentation.js';
import './sla.css';
export function SlaFilter({ value = 'all', onChange, disabled = false, label = 'סינון SLA' }) {
    const id = useId();
    return <label className="tamar-sla-filter" htmlFor={id}><Icon name="clock" className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" /><span className="sr-only">{label}</span><select id={id} value={value || 'all'} disabled={disabled} onChange={event => onChange(event.target.value)}>{SLA_FILTERS.map(key => <option key={key} value={key}>{SLA_LABELS[key]}</option>)}</select></label>;
}
export function SlaBadge({ sla, compact = false }) {
    if (!sla || sla.status === 'none') return null;
    const phrase = timePhrase(sla);
    return <span className={`tamar-sla-badge tamar-sla-badge--${sla.status}`} data-sla-state={sla.status} title={`${SLA_LABELS[sla.status] || ''}. ${phrase}. יעד: ${formatTarget(sla.dueAt)}. לפי העדכון האחרון.`}>{SLA_LABELS[sla.status] || 'SLA'}{!compact && phrase ? <span> · {phrase}</span> : null}</span>;
}
