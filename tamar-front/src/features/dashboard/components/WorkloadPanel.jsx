import React from 'react';
import {isWorkloadBusy, WORKLOAD_BUSY_OPEN_TICKETS_THRESHOLD} from '../constants/dashboard.constants.js';
import { getWorkloadBarSegments } from '../utils/dashboardWorkloadBar.js';
import './dashboardSlaChart.css';
import Icon from '../../../components/common/TamarIcon.jsx';
import { DashboardCard } from './DashboardPrimitives.jsx';
import SectionExpandButton from './SectionExpandButton.jsx';

const WorkloadPanel = ({
    rows = [],
    expanded,
    onToggle,
    onTitleClick
}) => {
    const visible = rows;
    const maxTotal = Math.max(...rows.map((row) => Number(row.total || 0)), 1);

    return (
        <DashboardCard
            className={`tamar-claude-dashboard-card ${
                expanded ? 'tamar-claude-dashboard-card--bottom-expanded' : ''
            }`}
            dir="rtl"
            data-dashboard-panel="workload"
            data-panel-expanded={expanded ? 'true' : 'false'}
            data-panel-empty={rows.length === 0 ? 'true' : 'false'}
        >
            <div className="tamar-claude-card-header">
                <div className="tamar-claude-card-header__main">
                    <span className="tamar-claude-icon-chip">
                        <Icon name="users" className="h-[15px] w-[15px]" />
                    </span>
                    <div>
                        <button
                            type="button"
                            className="tamar-claude-card-title tamar-claude-card-title--clickable"
                            onClick={onTitleClick}
                            aria-label="פתח פירוט עומס נציגים"
                        >
                            עומס נציגים
                        </button>
                        <p className="tamar-claude-card-subtitle">
                            פניות פתוחות בחדר · נציג עמוס: מעל {WORKLOAD_BUSY_OPEN_TICKETS_THRESHOLD} פניות
                        </p>
                    </div>
                </div>

                <SectionExpandButton
                    expanded={expanded}
                    onClick={onToggle}
                    title={expanded ? 'מזער' : 'הרחב'}
                />
            </div>

            <div
                className={`tamar-claude-workload-list ${
                    expanded ? 'tamar-claude-workload-list--expanded' : ''
                } ${
                    rows.length > 2 ? 'tamar-claude-workload-list--scroll' : ''
                }`}
            >
                {visible.length === 0 ? (
                    <div className="tamar-claude-empty">
                        אין נציגים משויכים לחדר
                    </div>
                ) : (
                    visible.map((row) => {
                        const total = Number(row.total || 0);
                        const urgent = Number(row.urgent || 0);
                        const bar = getWorkloadBarSegments(row, maxTotal);
                        const initial = String(row.name || 'מ').trim().charAt(0) || 'מ';

                        return (
                            <article
                                key={row.userId || row.id || row.name}
                                data-workload-user={row.userId || row.id}
                                data-assigned-open-count={total}
                                data-busy={isWorkloadBusy(total)}
                                className="tamar-claude-workload-row"
                            >
                                <span className="tamar-claude-avatar">{initial}</span>

                                <div className="tamar-claude-workload-row__body">
                                    <div className="tamar-claude-workload-row__head">
                                        <strong title={row.name}>{row.name}</strong>
                                        <span
                                            className={`tamar-claude-status ${
                                                isWorkloadBusy(total)
                                                    ? 'tamar-claude-status--warning'
                                                    : 'tamar-claude-status--success'
                                            }`}
                                        >
                                            {isWorkloadBusy(total) ? 'עמוס' : 'תקין'}
                                        </span>
                                    </div>

                                    <div className="tamar-claude-workload-row__meta">
                                        <span>{total} פניות</span>
                                        <span>{urgent} דחופות</span>
                                    </div>

                                    <div
                                        className="tamar-claude-progress tamar-claude-progress--sla"
                                        role="img"
                                        aria-label={`${total} פניות פתוחות, מתוכן ${bar.breached} בחריגת SLA`}
                                        title={`${bar.breached} מתוך ${total} פניות בחריגת SLA`}
                                    >
                                        <span className="tamar-claude-progress__fill" style={{ width: `${bar.width}%` }}>
                                            {bar.breached > 0 && <span
                                                className="tamar-claude-progress__breached"
                                                data-workload-segment="breached"
                                                data-count={bar.breached}
                                                style={{ width: `${bar.breachedPercent}%` }}
                                            />}
                                            {bar.regular > 0 && <span
                                                className="tamar-claude-progress__regular"
                                                data-workload-segment="regular"
                                                data-count={bar.regular}
                                                style={{ width: `${bar.regularPercent}%` }}
                                            />}
                                        </span>
                                    </div>
                                </div>
                            </article>
                        );
                    })
                )}
            </div>
        </DashboardCard>
    );
};

export default WorkloadPanel;
