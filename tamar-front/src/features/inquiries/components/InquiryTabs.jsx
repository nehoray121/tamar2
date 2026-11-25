import React from 'react';
import Icon from '../../../components/common/Icon.jsx';

const InquiryTabs = ({
    activeTab,
    onFormClick,
    onChatClick,
    onAssignmentClick,
    onDestinationClick,
    destinationDisabled,
    assignmentEnabled = true,
    assignmentCount = 0
}) => (
    <div className="flex h-full items-end gap-1" dir="rtl">
        <button
            type="button"
            onClick={onFormClick}
            className={`flex h-10 min-w-[136px] items-center justify-center gap-2 rounded-t-2xl border px-6 text-sm font-black transition ${activeTab === 'form' ? 'inquiry-tab-button inquiry-tab-button--active' : 'inquiry-tab-button inquiry-tab-button--inactive'}`}
        >
            טופס
            <Icon name="filePlus" className="h-4 w-4" />
        </button>

        <button
            type="button"
            onClick={onChatClick}
            className={`flex h-10 min-w-[136px] items-center justify-center gap-2 rounded-t-2xl border px-6 text-sm font-black transition ${activeTab === 'chat' ? 'inquiry-tab-button inquiry-tab-button--active' : 'inquiry-tab-button inquiry-tab-button--inactive'}`}
        >
            צ׳אט
            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                <Icon name="chat" className="h-4 w-4 shrink-0" />
            </span>
        </button>

        {assignmentEnabled && (
            <button
                type="button"
                onClick={onAssignmentClick}
                className={`flex h-10 min-w-[156px] items-center justify-center gap-2 rounded-t-2xl border px-5 text-sm font-black transition ${activeTab === 'assignment' ? 'inquiry-tab-button inquiry-tab-button--active' : 'inquiry-tab-button inquiry-tab-button--inactive'}`}
            >
                שיוך משתמשים
                <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    <Icon name="users" className="h-4 w-4 shrink-0" />
                </span>
                <span
                    className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1.5 text-[10px] font-black leading-none text-white shadow-sm"
                    aria-label={`${Number(assignmentCount) || 0} משתמשים משויכים`}
                >
                    {Number(assignmentCount) || 0}
                </span>
            </button>
        )}
        {onDestinationClick && (
            <button
                type="button"
                onClick={onDestinationClick}
                disabled={destinationDisabled}
                aria-haspopup="dialog"
                aria-expanded={activeTab === 'destination'}
                className={`flex h-10 min-w-[136px] items-center justify-center gap-2 rounded-t-2xl border px-6 text-sm font-black transition ${activeTab === 'destination' ? 'inquiry-tab-button inquiry-tab-button--active' : 'inquiry-tab-button inquiry-tab-button--inactive'}`}
            >
                שליחת פנייה
                <Icon name="sendPaperPlane" className="h-4 w-4 shrink-0" />
            </button>
        )}
    </div>
);

export default InquiryTabs;
