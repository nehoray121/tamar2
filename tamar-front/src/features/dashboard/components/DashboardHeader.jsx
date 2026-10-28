import React from 'react';
import Icon from '../../../components/common/TamarIcon.jsx';
import DashboardSourceSelect, { dashboardSourceLabel } from './DashboardSourceSelect.jsx';

const DashboardHeader = ({
    totalInquiries,
    onEdit,
    canManage = false,
    expanded = false,
    sourceEligible = false,
    sourceControlVisible = false,
    source = 'all',
    onSourceChange,
    onCreateInquiry
}) => (
    <header className="tamar-claude-page-header" dir="rtl">
        <div className="dashboard-header-title">
        <div className="tamar-claude-page-header__text">
            <h1>דשבורד</h1>
            <p>{totalInquiries} פניות במערכת · מבט ניהולי כולל
                {sourceEligible && !sourceControlVisible && source !== 'all' && <span className="dashboard-source-status"> · מקור: {dashboardSourceLabel(source)}</span>}
            </p>
        </div>
        </div>

        {(expanded ? sourceEligible && sourceControlVisible : canManage) && <div className="tamar-claude-page-header__actions">
            {sourceEligible && expanded && sourceControlVisible && <DashboardSourceSelect value={source} onChange={onSourceChange} />}
            {canManage && !expanded && <button
                type="button"
                onClick={onEdit}
                className="tamar-claude-btn tamar-claude-btn--secondary"
            >
                <Icon name="edit" className="h-3.5 w-3.5" />
                עריכת מדדים
            </button>}

            {/* <button
                type="button"
                onClick={onCreateInquiry}
                className="tamar-claude-btn tamar-claude-btn--primary"
            >
                <Icon name="plus" className="h-3.5 w-3.5" />
                פנייה חדשה
            </button> */}
        </div>}
    </header>
);

export default DashboardHeader;
