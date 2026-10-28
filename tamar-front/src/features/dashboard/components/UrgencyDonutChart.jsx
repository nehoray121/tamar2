import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { distributionSegments, contrastText } from '../utils/dashboardDistribution.js';
import './dashboardPie.css';

export default function UrgencyDonutChart({ data = [], onSegmentClick, isExpanded = false, hideCenter = false,
    chartType = 'doughnut', totalOverride, totalLabel = 'סה״כ פניות', selectedId }) {
    const [hovered, setHovered] = useState(null);
    const [focused, setFocused] = useState(null);
    const [tooltipPosition, setTooltipPosition] = useState(null);
    const chart = useRef(null), tooltip = useRef(null), tooltipId = useId();
    const size = isExpanded ? 196 : 176, isPie = chartType === 'pie';
    const layout = distributionSegments(data, size);
    const { segments, center, dense } = layout;
    const total = totalOverride ?? layout.total;
    const strokeWidth = isExpanded ? 34 : 22;
    const radius = isPie ? layout.radius : (size - strokeWidth) / 2;
    const point = (angle, r = radius) => ({ x: center + r * Math.cos(angle * Math.PI / 180), y: center + r * Math.sin(angle * Math.PI / 180) });
    const arc = (item, r = radius, filled = isPie, trim = 0) => {
        const start = point(item.start + trim, r), end = point(item.end - trim, r);
        const curve = `A ${r} ${r} 0 ${item.degrees - 2 * trim > 180 ? 1 : 0} 1 ${end.x} ${end.y}`;
        return filled ? `M ${center} ${center} L ${start.x} ${start.y} ${curve} Z` : `M ${start.x} ${start.y} ${curve}`;
    };
    const active = segments.find(item => item.id === (hovered || focused));
    const dataKey = segments.map(item => `${item.id}:${item.value}`).join('|');
    useEffect(() => { setHovered(null); setFocused(null); }, [chartType, isExpanded, dataKey]);
    useLayoutEffect(() => {
        if (!active) { setTooltipPosition(null); return undefined; }
        const position = () => {
            if (!chart.current || !tooltip.current) return;
            const anchor = chart.current.getBoundingClientRect(), box = tooltip.current.getBoundingClientRect();
            const top = anchor.top - box.height - 8;
            setTooltipPosition({ left: Math.max(8, Math.min(innerWidth - box.width - 8, anchor.left + (anchor.width - box.width) / 2)),
                top: Math.max(8, Math.min(innerHeight - box.height - 8, top >= 8 ? top : anchor.bottom + 8)) });
        };
        position(); const observer = new ResizeObserver(position); observer.observe(chart.current); observer.observe(tooltip.current);
        window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
        return () => { observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
    }, [active?.id, active?.label, active?.value]);
    if (!segments.length) return <div className="dashboard-pie-empty" role="status">אין פניות להצגה</div>;
    const cue = (item, kind, r) => {
        const props = { className: `dashboard-chart-${kind}`, fill: 'none', stroke: contrastText(item.color),
            strokeWidth: kind === 'focus' ? 3 : 2, pointerEvents: 'none', 'aria-hidden': true,
            ...(kind === 'focus' ? { strokeDasharray: '4 3' } : {}) };
        return item.degrees >= 359.999999 ? <circle {...props} cx={center} cy={center} r={r} />
            : <path {...props} d={arc(item, r, false, Math.min(3, item.degrees / 5))} />;
    };
    return <div className="dashboard-distribution-visual">
        <div ref={chart} data-chart-type={chartType} style={{ '--donut-center-inset': `${(strokeWidth + 3) * 100 / size}%` }}
            className={`tamar-claude-donut ${isExpanded ? 'tamar-claude-donut--expanded' : ''}`}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="group"
                aria-label={`${isPie ? 'תרשים עוגה' : 'תרשים טבעת'} · ${total} פניות`}>
                {segments.map(item => {
                    const props = { fill: isPie ? item.color : 'none', stroke: isPie ? 'none' : item.color,
                        strokeWidth: isPie ? 0 : strokeWidth, className: 'tamar-claude-donut__segment',
                        'data-category-id': item.id, role: 'button', tabIndex: 0,
                        'aria-pressed': selectedId === item.id, 'aria-describedby': active?.id === item.id ? tooltipId : undefined,
                        'aria-label': `${item.label}: ${item.value} · ${item.percentage}`,
                        onMouseEnter: () => setHovered(item.id), onMouseLeave: () => setHovered(null),
                        onFocus: event => { if (event.currentTarget.matches(':focus-visible')) setFocused(item.id); }, onBlur: () => setFocused(null),
                        onClick: () => onSegmentClick?.(item), onKeyDown: event => {
                            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSegmentClick?.(item); }
                            if (event.key === 'Escape') { event.stopPropagation(); setHovered(null); setFocused(null); }
                            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                                event.preventDefault(); const buttons = [...event.currentTarget.ownerSVGElement.querySelectorAll('.tamar-claude-donut__segment')];
                                const index = buttons.indexOf(event.currentTarget);
                                buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
                            }
                        } };
                    return <g key={item.id} className="dashboard-chart-sector">
                        {item.degrees >= 359.999999 ? <circle {...props} cx={center} cy={center} r={radius} />
                            : <path {...props} d={arc(item)} />}
                        {selectedId === item.id && cue(item, 'selection', isPie ? radius * 0.86 : radius - strokeWidth / 2 + 4)}
                        {cue(item, 'focus', isPie ? radius - 3 : radius)}
                        {isPie && !dense && <g pointerEvents="none" aria-hidden="true">
                            {item.external && <path d={`M ${point((item.start + item.end) / 2).x} ${point((item.start + item.end) / 2).y} L ${item.x < center ? item.x + 19 : item.x - 19} ${item.y}`}
                                fill="none" stroke={item.color} strokeWidth="1" />}
                            <text className="dashboard-pie-percentage" data-category-id={item.id} x={item.degrees >= 359.999999 ? center : item.x}
                                y={item.degrees >= 359.999999 ? center : item.y} textAnchor="middle" dominantBaseline="central" direction="ltr"
                                fill={item.external ? 'var(--color-text-primary)' : contrastText(item.color)}>{item.percentage}</text>
                        </g>}
                    </g>;
                })}
            </svg>
            {!hideCenter && !isPie && <div className="tamar-claude-donut__center"><strong>{total}</strong><span>{totalLabel}</span></div>}
            {active && createPortal(<div ref={tooltip} id={tooltipId} className="dashboard-pie-tooltip" role="tooltip"
                style={{ left: tooltipPosition?.left || 0, top: tooltipPosition?.top || 0, visibility: tooltipPosition ? 'visible' : 'hidden' }}>
                <span style={{ background: active.color }} />{active.label}: {active.value} · <bdi dir="ltr">{active.percentage}</bdi></div>, document.body)}
        </div>
        {isPie && dense && <details className="dashboard-pie-details"><summary>תרשים צפוף — פירוט כל {segments.length} האחוזים</summary>
            <ul>{segments.map(item => <li key={item.id}><span style={{ background: item.color }} />{item.label}: {item.value} · <bdi dir="ltr">{item.percentage}</bdi></li>)}</ul>
        </details>}
    </div>;
}
