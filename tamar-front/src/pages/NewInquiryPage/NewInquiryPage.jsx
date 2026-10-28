import React, { useEffect, useRef, useState } from 'react';
import ManagerAssignmentDialog from '../../features/inquiries/components/ManagerAssignmentDialog.jsx';
import PageHeader from '../../components/common/PageHeader.jsx';
import { PageErrorState, PageLoadingState } from '../../components/common/PageLoadingState.jsx';
import SystemFieldsCard from '../../features/inquiries/components/SystemFieldsCard.jsx';
import RoomFieldsCard from '../../features/inquiries/components/RoomFieldsCard.jsx';
import '../../features/inquiries/components/roomFieldsCard.css';
import InquiryTabs from '../../features/inquiries/components/InquiryTabs.jsx';
import InternalChatDrawer from '../../features/inquiries/components/InternalChatDrawer.jsx';
import CustomerHistoryDrawer from '../../features/inquiries/components/CustomerHistoryDrawer.jsx';
import PublishActions from '../../features/inquiries/components/PublishActions.jsx';
import PersonalAssignmentDrawer from '../../features/tickets/components/PersonalAssignmentDrawer.jsx';
import { useInquiryForm } from '../../features/inquiries/hooks/useInquiryForm.js';
import { registerInquiryShortcuts } from '../../features/inquiries/domain/inquiryShortcuts.js';
import TicketModal from '../TicketListPage/TicketModal.jsx';
import './newInquiryLayout.css';

const NewInquiryPage = () => {
    const form = useInquiryForm();
    const workflowRef = useRef(null);
    const [historyTicket, setHistoryTicket] = useState(null);
    const requestPublishAndClose = () => {
        if (!form.publishing) form.setIsPublishConfirmOpen((value) => !value);
    };

    useEffect(() => { setHistoryTicket(null); }, [form.draftKey]);

    useEffect(() => registerInquiryShortcuts(window, (event) => {
        const target = event.target;
        const root = workflowRef.current;
        return {
            active: !form.initialLoading && !form.initialLoadError,
            pending: form.publishing,
            overlayOpen: form.activeTab !== 'form' || form.isHistoryOpen || Boolean(historyTicket)
                || form.isTemplateOpen || form.isPublishConfirmOpen || form.isClearConfirmOpen
                || Boolean(form.assignmentRecommendation) || Boolean(target?.closest?.('[role="dialog"], [aria-modal="true"]'))
                || Boolean(document.querySelector('[aria-modal="true"]:not([aria-hidden="true"])')),
            withinWorkflow: Boolean(root && (root.contains(target) || target === document.body)),
            editable: Boolean(target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'))
        };
    }, {
        publish: () => form.publishInquiry(),
        publishAndClose: requestPublishAndClose,
        templates: () => form.setIsTemplateOpen(true)
    }), [form, historyTicket]);

    if (form.initialLoadError) {
        return (
            <div className="inquiry-page-surface relative flex h-full min-h-0 flex-col overflow-hidden" dir="rtl">
                <PageErrorState onRetry={form.reloadInitialData} />
            </div>
        );
    }

    if (form.initialLoading) {
        return (
            <div className="inquiry-page-surface relative flex h-full min-h-0 flex-col overflow-hidden" dir="rtl">
                <PageLoadingState />
            </div>
        );
    }

    const displayTitle = form.currentRoomName ? `פנייה חדשה - ${form.currentRoomName}` : 'פנייה חדשה';

    return (
        <div ref={workflowRef} className="inquiry-workspace inquiry-page-surface relative flex h-full min-h-0 flex-col overflow-clip" dir="rtl">
            <div className="inquiry-workspace__header inquiry-page-surface shrink-0">
                <PageHeader
                    title={displayTitle}
                    description="יצירת פנייה חדשה ומילוי פרטי הפנייה בחדר הנוכחי."
                />

                <div className="inquiry-workspace__tabs border-b border-[var(--color-border-strong)]">
                    <InquiryTabs activeTab={form.activeTab} onFormClick={form.closeChat} onChatClick={form.openChat} onAssignmentClick={form.openAssignment} assignmentEnabled={form.assignmentEnabled}
                        assignmentCount={form.assignedUsers?.length || 0}
                    />
                </div>
            </div>

            <div className="inquiry-workspace__scroll">
            <main className="inquiry-room-form">
                <SystemFieldsCard
                    inquiryId={form.inquiryId}
                    inquiryNumber={form.inquiryNumber}
                    fields={form.fields}
                    setField={form.setField}
                    templates={form.templates}
                    isTemplateOpen={form.isTemplateOpen}
                    setIsTemplateOpen={form.setIsTemplateOpen}
                    selectTemplate={form.selectTemplate}
                    incidentDescriptionSettings={form.incidentDescriptionSettings}
                    onOpenHistory={() => form.setIsHistoryOpen(true)}
                    openedBy={form.currentUser?.displayName}
                    historyCount={form.openCustomerInquiries.length}
                />

                <RoomFieldsCard
                    fields={form.fields}
                    dynamicFields={form.dynamicFields}
                    setField={form.setField}
                    environments={form.environments}
                    selectedEnvironment={form.selectedEnvironment}
                    selectedSubEnvironment={form.selectedSubEnvironment}
                    environmentId={form.environmentId}
                    setEnvironmentId={form.setEnvironmentId}
                    subEnvironmentId={form.subEnvironmentId}
                    setSubEnvironmentId={form.setSubEnvironmentId}
                    roomId={form.roomId}
                    setRoomId={form.setRoomId}
                    requiredDone={form.requiredDone}
                    requiredTotal={form.requiredTotal}
                    optionalTotal={form.optionalTotal}
                    assignmentEnabled={form.assignmentEnabled}
                    assignedUsersSummary={form.assignedUsersSummary}
                />
            </main>
            </div>

            <InternalChatDrawer
                open={form.activeTab === 'chat'}
                onClose={form.closeChat}
                currentUserId={form.currentUser?.id}
                messages={form.chatMessages}
                draft={form.chatDraft}
                setDraft={form.setChatDraft}
                onSend={form.sendChatMessage}
            />

            {form.assignmentEnabled && (
                <PersonalAssignmentDrawer
                    key={form.ticketId || 'unpublished'}
                    open={form.activeTab === 'assignment'}
                    inquiryId={form.ticketId}
                    roomId={form.assignmentRoomId}
                    roomName={form.assignmentRoomName}
                    onClose={() => form.closeAssignment(form.ticketId)}
                    onSaved={() => form.refreshAssignment(form.ticketId)}
                />
            )}

            <CustomerHistoryDrawer
                open={form.isHistoryOpen}
                onClose={() => form.setIsHistoryOpen(false)}
                inquiries={form.openCustomerInquiries}
                status={form.historyStatus}
                error={form.historyError}
                onRetry={form.refreshHistory}
                onView={(inquiry) => setHistoryTicket({ id: inquiry.id, ticketId: inquiry.id, ticketNumber: inquiry.ticketNumber })}
            />

            {historyTicket && <TicketModal
                key={historyTicket.id}
                ticket={historyTicket}
                viewType="default"
                onClose={() => setHistoryTicket(null)}
                onUpdated={form.refreshHistory}
            />}

            <ManagerAssignmentDialog state={form.assignmentRecommendation} onChoose={form.chooseRecommendedAssignment} onRetry={form.loadAssignmentRecommendation} />

            <PublishActions
                closureSummary={form.fields.closureSummary}
                setClosureSummary={(value) => form.setField('closureSummary', value)}
                treatmentRequired={form.treatmentRequiredForClosure}
                treatmentField={form.treatmentFieldForClosure}
                treatmentMode={form.fields.treatmentMode}
                setTreatmentMode={(value) => form.setField('treatmentMode', value)}
                isShortcutsOpen={form.isShortcutsOpen}
                setIsShortcutsOpen={form.setIsShortcutsOpen}
                isPublishConfirmOpen={form.isPublishConfirmOpen}
                setIsPublishConfirmOpen={form.setIsPublishConfirmOpen}
                isClearConfirmOpen={form.isClearConfirmOpen}
                setIsClearConfirmOpen={form.setIsClearConfirmOpen}
                onClearContent={form.resetFormContent}
                onPublish={form.publishInquiry}
                onPublishAndClose={() => form.publishInquiry({closeAfter:true})}
                onRequestPublishAndClose={requestPublishAndClose}
                publishing={form.publishing}
            />
        </div>
    );
};

export default NewInquiryPage;
