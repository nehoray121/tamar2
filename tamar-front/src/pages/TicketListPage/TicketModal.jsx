import {firstTypedFieldError} from '../../features/inquiries/domain/typedFieldValues.js';
import { OperationsActivityProvider, OperationsActivityIndicator } from '../../features/itzi/operations/OperationsActivity.jsx';
import { useOperationsReports } from '../../features/itzi/operations/OperationsReports.jsx';
import { InquiryRequestContext } from '../../features/itzi/components/ItziRequestContext.jsx';
import CustomerNotifications from '../../features/tickets/notifications/CustomerNotifications.jsx';
import { TicketActors } from '../../features/tickets/components/TicketActors.jsx';
import TicketActionHistory from '../../features/tickets/components/TicketActionHistory.jsx';
import { historyLoadError } from '../../features/inquiries/domain/inquiryWorkflow.js';
import SlaDetails from '../../features/sla/SlaDetails.jsx';
import { useSlaRefresh } from '../../features/sla/useSlaRefresh.js';
import React, { useEffect, useRef, useState } from 'react';
import { priorityLabels } from '../../features/tickets/domain/ticketListAdapter.js';
import { createPortal } from 'react-dom';
import { InquiryDetailCard, InquiryDetailHeading } from './InquiryDetailReadView.jsx';
import { inquiryReadPresentation } from './inquiryDetailPresentation.js';
import './ticketView.v1.css';
import Icon from '../../components/common/Icon.jsx';
import useDialogFocus from '../../components/common/useDialogFocus.js';
import { useTransferResolution } from '../../features/tickets/hooks/useTransferResolution.js';
import { InquiryUrgencyBadge } from '../../features/tickets/components/InquiryListRow.jsx';
import { getTicketCapabilities, getTicketModalTabs } from '../../features/tickets/config/ticketCapabilities.js';
import SendInquiryView from '../../features/tickets/components/SendInquiryView.jsx';
import TicketChatDrawer from '../../features/tickets/chat/components/TicketChatDrawer.jsx';
import PersonalAssignmentDrawer from '../../features/tickets/components/PersonalAssignmentDrawer.jsx';
import { useSessionStore } from '../../store/session.store.js';
import { ticketsApi } from '../../features/tickets/api/ticketsApi.js';
import { subscribeBoardRealtime } from '../../features/tickets/boards/realtime/boardSocket.js';
import { useRoomSettings } from '../../features/settings/hooks/useRoomSettings.js';
import { inquiryDetailLayout } from '../../features/inquiries/layout/inquiryDetailLayout.js';
import InquiryFormCanvas from '../../features/inquiries/layout/InquiryFormCanvas.jsx';
import { historicalValueLabel, ticketDetailLayout } from '../../features/inquiries/domain/historicalFields.js';
import { availableFieldOptions } from '../../features/inquiries/domain/fieldDependencies.js';
import { ticketDraftKey, readTicketDraft, writeTicketDraft } from '../../features/tickets/domain/ticketEditDraft.js';

const ModalActionButton = ({ children, icon, onClick, tone = 'default', disabled, learningAnchor }) => {
    const tones = {
        default: 'inquiry-control inquiry-secondary-text',
        primary: 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700',
        success: 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 dark:border-emerald-400/25 dark:bg-emerald-500/10 dark:text-emerald-300',
        warning: 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200'
    };

    return (
        <button type="button" data-learning-anchor={learningAnchor} onClick={onClick} disabled={disabled} className={`inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-3 text-[12px] font-black shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${tones[tone]}`}>
            {icon && (
                <span className={`flex h-5 w-5 items-center justify-center rounded-md ${tone === 'primary' ? 'bg-white/15' : 'inquiry-icon-chip'}`}>
                    <Icon name={icon} className="h-3.5 w-3.5" />
                </span>
            )}
            {children}
        </button>
    );
};

const canonicalId = (ticket, viewType) => ticket.ticketId || ticket.ticket?.id || (viewType !== 'external' ? ticket.id : null);

const TicketModalContent = ({
    guidePanel,
    ticket,
    viewType,
    onClose,
    onCloseInquiry,
    onReopenInquiry,
    onTransferred,
    onUpdated,
    transferResolution: sharedTransferResolution
}) => {
    const [detail, setDetail] = useState(null);
    const [detailStatus, setDetailStatus] = useState('loading');
    const [detailError, setDetailError] = useState('');
    const [activeTab, setActiveTab] = useState('info');
    const [isEditing, setIsEditing] = useState(false);
    const [isChatOpen, setIsChatOpen] = useState(false);
    const [isAssignmentOpen, setIsAssignmentOpen] = useState(false);
    const [editDraft, setEditDraft] = useState(null);
    const [editBaseVersion, setEditBaseVersion] = useState(null);
const [workflowStatus, setWorkflowStatus] = useState('idle');
const currentUser = useSessionStore((state) => state.currentUser);
    const selectedRoom = useSessionStore((state) => state.selectedRoom);
    const currentView = useRef(true);
    useEffect(() => {
        currentView.current = true;
        return () => { currentView.current = false; };
    }, []);

    const { settings: layoutSettings, draftReady: layoutReady } = useRoomSettings();
    const detailHierarchy = useSessionStore(state => state.organizationHierarchy);
    const canonicalTicketId = canonicalId(ticket, viewType);
    const editStorageKey = ticketDraftKey(currentUser?.id || currentUser?._id, selectedRoom?.id, canonicalTicketId);
    const draftRestored = useRef(false);
    useEffect(() => {
        // Restore only after the current actor is authorized by the server.
        if (!guidePanel && !draftRestored.current && detailStatus === 'ready' && detail?.capabilities?.canEdit) {
            draftRestored.current = true;
            const saved = readTicketDraft(window.sessionStorage, editStorageKey);
            if (saved) { setEditDraft(saved.draft); setEditBaseVersion(saved.version); setIsEditing(true); }
        }
    }, [detailStatus, detail, editStorageKey, guidePanel]);
    useEffect(() => {
        if (draftRestored.current && isEditing && editDraft) writeTicketDraft(window.sessionStorage, editStorageKey, editDraft, editBaseVersion);
    }, [isEditing, editDraft, editBaseVersion, editStorageKey]);
    const ownTransferResolution = useTransferResolution(canonicalTicketId);
    const transferResolution = sharedTransferResolution || ownTransferResolution;
    const rowTransferId = ticket.transferId || ticket.transfer?.id;
    const activeTransferId = detail?.activeTransferId;
    const resolvingTransfer = transferResolution.busyIds.has(rowTransferId || activeTransferId);
    const operationsTarget = { type: 'inquiry', id: canonicalTicketId };
    const operationsReports = useOperationsReports(operationsTarget);
    const [requestBindingBusy, setRequestBindingBusy] = useState(false);
    const dialogRef = useRef(null), closeButtonRef = useRef(null);
    const dismissDisabled = detailStatus === 'saving' || workflowStatus === 'saving' || resolvingTransfer || requestBindingBusy;
    const dismiss = () => { if (!dismissDisabled) onClose?.(); };
    const handleDialogKeyDown = useDialogFocus({ dialogRef, onClose: dismiss, closeDisabled: dismissDisabled, initialFocusRef: closeButtonRef });
    useSlaRefresh(async () => {
        try {
            const response = await ticketsApi.get(canonicalTicketId);
            if (!currentView.current) return;
            setDetail(response.data); setDetailError('');
        } catch (error) {
            if (currentView.current) setDetailError(error.message || 'נתוני SLA אינם מעודכנים');
        }
    }, Boolean(canonicalTicketId) && !isEditing && detailStatus === 'ready');

    useEffect(() => {
        if (!canonicalTicketId) return undefined;
        const controller = new AbortController();
        setDetailStatus('loading');
        setDetailError('');
        ticketsApi.get(canonicalTicketId, { signal: controller.signal })
            .then((response) => {
                if (controller.signal.aborted || !currentView.current) return;
                setDetail(response.data);
                setDetailStatus('ready');
            })
            .catch((loadError) => {
                if (controller.signal.aborted || !currentView.current || loadError?.name === 'AbortError') return;
                setDetail(null);
                setDetailError(historyLoadError(loadError));
                setDetailStatus('error');
            });
        return () => controller.abort();
    }, [canonicalTicketId]);

useEffect(() => {
    if (!ticket.roomId || !ticket.boardType || !canonicalTicketId) {
        return undefined;
    }
    const controller = new AbortController();
    const unsubscribe = subscribeBoardRealtime({
        roomId: ticket.roomId,
        boardType: ticket.boardType,
        onInvalidate: async () => {
            try {
                const response = await ticketsApi.get(canonicalTicketId, { signal: controller.signal });
                if (controller.signal.aborted || !currentView.current) return;
                setDetail(response.data);
            } catch {
                // The next explicit user action will surface the current error.
            }
        }
    });
    return () => { controller.abort(); unsubscribe(); };
}, [
    canonicalTicketId,
    ticket.boardType,
    ticket.roomId
]);

const resolvedTicket = detail || ticket.ticket || ticket;
    const transferId = activeTransferId && (!rowTransferId || rowTransferId === activeTransferId)
        ? activeTransferId : null;

    const fieldValues = resolvedTicket.fieldValues || ticket.fieldValues || {};
    const serverCapabilities = resolvedTicket.capabilities || {};
    const viewCapabilities = getTicketCapabilities(viewType);
    const capabilities = {
        ...viewCapabilities,
        canEdit: Boolean(serverCapabilities.canEdit),
        canAssign: Boolean(serverCapabilities.canAssign && layoutSettings?.general?.userAssignmentEnabled !== false),
        canClose: Boolean(serverCapabilities.canClose && onCloseInquiry),
        canReopen: Boolean(
            viewCapabilities.canReopen
            && serverCapabilities.canReopen && onReopenInquiry
        ),
            canChat: Boolean(serverCapabilities.canWriteChat),
    canSend: Boolean(viewCapabilities.canSend && serverCapabilities.canTransfer),
    canAcceptTransfer: Boolean(transferId && serverCapabilities.canAcceptTransfer),
    canCancelTransfer: Boolean(transferId && serverCapabilities.canCancelTransfer)
};

    const modalTabs = getTicketModalTabs(viewType).filter((tab) => tab.id !== 'send' || capabilities.canSend);
    const displayTicket = {
        ...ticket,
        ticket: resolvedTicket,
        ticketId: canonicalTicketId,
transferId,
ticketVersion: Number(resolvedTicket.version) || ticket.ticketVersion || 0,

        capabilities: serverCapabilities,
        subject: resolvedTicket.subject || ticket.name || '',
        description: resolvedTicket.description || ticket.description || '',
        priority: resolvedTicket.priority || ticket.priority,
        phone: fieldValues.phone || '',
        customerId: fieldValues.customerId || '',
        treatment: fieldValues.treatment || '',
        network: fieldValues.network || '',
        createdAt: resolvedTicket.createdAt || ticket.createdAt,
        closedAt: resolvedTicket.status === 'CLOSED' ? (resolvedTicket.closure?.closedAt || ticket.closedAt) : null,
        reopenedAt: resolvedTicket.reopenedAt || null
    };
    const status = resolvedTicket.status === 'CLOSED' ? 'הפנייה נסגרה'
        : resolvedTicket.reopenedAt ? 'הפנייה נפתחה מחדש' : 'פתוחה';
    const editingValues = isEditing ? { ...fieldValues, ...editDraft?.fieldValues } : fieldValues;
    const editingPriority = isEditing ? editDraft?.priority : resolvedTicket.priority;
    const { fields: ticketLayoutFields, sections: layoutSections } = ticketDetailLayout(inquiryDetailLayout(layoutSettings), layoutSettings, {
        fieldValues: editingValues, fieldValidationPolicy: resolvedTicket.fieldValidationPolicy, priority: editingPriority
    });
    const dependencyValues = { ...editingValues, priority: { CRITICAL: 'גבוהה-1', HIGH: 'גבוהה-1', MEDIUM: 'בינונית-2', LOW: 'נמוכה-3' }[editingPriority] || editingPriority };
    const layoutFields = ticketLayoutFields.map(field => field.parentId ? { ...field, options: availableFieldOptions(field, dependencyValues) } : field);
    const readOnlyLayoutFieldIds = new Set([
    'status',
    'openDate',
    'closingDate'
]);
    const layoutValues = {
        ...fieldValues,
        ...(isEditing ? editDraft?.fieldValues : {}),
        priority: isEditing ? editDraft?.priority : displayTicket.priority,
        description: isEditing ? editDraft?.description : displayTicket.description,
        phone: isEditing ? editDraft?.fieldValues?.phone : displayTicket.phone,
        customerId: isEditing ? editDraft?.fieldValues?.customerId : displayTicket.customerId,
        treatment: isEditing ? editDraft?.fieldValues?.treatment : displayTicket.treatment,
        network: isEditing ? editDraft?.fieldValues?.network : displayTicket.network,
        status,
        openDate: displayTicket.createdAt ? new Date(displayTicket.createdAt).toISOString().slice(0, 10) : '',
        closingDate: displayTicket.closedAt ? new Date(displayTicket.closedAt).toISOString().slice(0, 10) : ''
    };
    const displayedTransfer = ticket.transfer && ticket.transfer.id !== resolvedTicket.latestTransfer?.id
        ? ticket.transfer : resolvedTicket.latestTransfer;
    const readPresentation = !isEditing && detail ? inquiryReadPresentation(
        layoutReady === false ? {} : layoutSettings, resolvedTicket,
        { values: layoutValues, transfer: displayedTransfer, hierarchy: detailHierarchy, displayId: displayTicket.displayId, fieldValues }
    ) : null;
    const isReadFieldHidden = id => readPresentation?.sections.some(section => section.fields.some(item => item.id === id && !item.visible));
    const chatTitle = 'צ׳אט הפנייה';

    const startEditing = () => {
        // Realtime may refresh the read model while this draft is open. Keep
        // the version that produced the draft so stale edits cannot overwrite
        // another user's intervening changes with a freshly refreshed version.
        setEditBaseVersion(displayTicket.ticketVersion);
        const { customerEmail: _historicalEmail, ...editableFields } = fieldValues;
        setEditDraft({
            subject: displayTicket.subject,
            description: displayTicket.description,
            priority: resolvedTicket.priority,
            fieldValues: editableFields
        });
        setIsEditing(true);
    };
    const updateFieldValue = (key, value) => setEditDraft((current) => ({
        ...current,
        fieldValues: { ...(current?.fieldValues || {}), [key]: value }
    }));
    const saveChanges = async () => {
    if (!editDraft || !canonicalTicketId) return;
    const typedError=firstTypedFieldError(layoutFields,editDraft.fieldValues,fieldValues);
    if(typedError){setDetailError(typedError);return;}
    setDetailError('');
    setDetailStatus('saving');
    try {
        const response = await ticketsApi.update(
            canonicalTicketId,
            editDraft,
            editBaseVersion
        );
        if (!currentView.current) return;
        setDetail(response.data);
        setIsEditing(false);
        writeTicketDraft(window.sessionStorage, editStorageKey, null);
        setEditDraft(null);
        setEditBaseVersion(null);
        setDetailStatus('ready');
        onUpdated?.(response.data);
    } catch (saveError) {
        if (!currentView.current) return;
        setDetailError(
            saveError?.message
            || 'לא ניתן לשמור את השינויים בפנייה.'
        );
        setDetailStatus('error');
    }
};

const resolveTransfer = action => {
    setDetailError('');
    return transferResolution.resolve(displayTicket, action, {
        onResolved: nextTicket => {
            if (!currentView.current) return;
            setDetail(nextTicket);
            setActiveTab('info');
            onUpdated?.(nextTicket);
        }
    });
};

return createPortal(

        <div data-tamar-inquiry-layer="view" className="tamar-ticket-view-layer fixed inset-0 z-[90] flex items-center justify-center p-5" dir="rtl">
            <div className="inquiry-backdrop absolute inset-0" onMouseDown={event => event.preventDefault()} onClick={dismiss} />

            <div ref={dialogRef} tabIndex={-1} onKeyDown={event => { if (!isChatOpen && !operationsReports.previewOpen) handleDialogKeyDown(event); }} data-testid="ticket-details-modal" role="dialog" aria-modal="true" aria-label="פרטי הפנייה" className="tamar-ticket-view-panel inquiry-overlay-panel relative z-10 flex max-h-[88vh] w-full max-w-[1000px] flex-col overflow-hidden rounded-2xl">
                <div className="tamar-ticket-view-header flex shrink-0 items-center justify-between border-b border-[var(--color-border)] px-5 py-3">
                    <div className="tamar-ticket-view-title flex min-w-0 flex-wrap items-center gap-3">
                        <h2 data-learning-anchor={detailStatus === 'ready' ? (guidePanel === 'assignment' && !capabilities.canAssign ? 'assignment-unavailable' : 'ticket-info') : undefined} className="text-[22px] font-black tracking-tight inquiry-primary-text">{isReadFieldHidden('ticketNumber') ? 'פרטי הפנייה' : displayTicket.displayId || displayTicket.ticketNumber || displayTicket.id}</h2>
                        {!isReadFieldHidden('status') && <span className="inline-flex h-8 items-center rounded-lg bg-emerald-500 px-4 text-[12px] font-black text-emerald-950 shadow-sm">{status}</span>}
                        <InquiryUrgencyBadge priority={priorityLabels[displayTicket.priority] || displayTicket.priority || 'בינונית-2'} />
                        <OperationsActivityIndicator target={operationsTarget} detailed />
                    </div>
                    <button ref={closeButtonRef} disabled={dismissDisabled} data-testid="ticket-details-close" aria-label="סגור צפייה בפנייה" type="button" onClick={dismiss} className="inquiry-control flex h-8 w-8 items-center justify-center rounded-lg p-0 inquiry-muted-text hover:border-red-200 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10 dark:hover:text-red-300">
                        <Icon name="close" className="h-4 w-4" />
                    </button>
                </div>

                <div className="tamar-ticket-view-tabs flex shrink-0 flex-wrap items-center gap-x-6 border-b border-[var(--color-border)] px-5">
                    {modalTabs.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            disabled={dismissDisabled}
                            onClick={() => setActiveTab(tab.id)}
                            data-learning-anchor={tab.id === 'send' ? 'ticket-send' : undefined}
                            className={`relative py-3 text-[13px] font-black transition ${activeTab === tab.id ? 'text-[var(--color-primary)]' : 'inquiry-muted-text hover:text-[var(--color-text-primary)]'}`}
                        >
                            {tab.label}
                            {activeTab === tab.id && <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-t bg-[var(--color-primary)]" />}
                        </button>
                    ))}
                </div>

                <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                    <div data-testid="ticket-details-scroll" className="tamar-ticket-view-scroll min-h-0 flex-1 overflow-y-auto px-6 py-4">
                        {detailError && <div className="mx-auto mb-3 max-w-[850px] rounded-xl border border-red-400/25 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-600 dark:text-red-300">{detailError}</div>}
                        {detailStatus === 'loading' && <div className="mx-auto mb-3 max-w-[850px] text-xs font-bold inquiry-muted-text">טוען את פרטי הפנייה…</div>}
                        {activeTab === 'info' && detail && detailStatus !== 'loading' && (
                            <div className="mx-auto max-w-[850px] space-y-4">
                                {isEditing && <TicketActors detail ticket={resolvedTicket} transfer={displayedTransfer} />}
                                <InquiryRequestContext inquiryId={canonicalTicketId} version={resolvedTicket.version} onBusyChange={setRequestBindingBusy} onChanged={async () => {
                                    try { const response = await ticketsApi.get(canonicalTicketId); if (currentView.current) { setDetail(response.data); onUpdated?.(response.data); } } catch { /* The context panel reports binding outcomes; normal refresh retains detail error handling. */ }
                                }} />
                                <div className="flex flex-wrap items-center gap-2">
                                    {capabilities.canEdit && !isEditing && <ModalActionButton icon="filePlus" learningAnchor="ticket-edit" onClick={startEditing}>עריכת פנייה</ModalActionButton>}
                                    {capabilities.canAssign && !isEditing && <ModalActionButton icon="users" onClick={() => setIsAssignmentOpen(true)}>שיוך משתמשים</ModalActionButton>}
                                    {capabilities.canChat && <ModalActionButton icon="chat" learningAnchor="ticket-chat" onClick={() => setIsChatOpen(true)}>{chatTitle}</ModalActionButton>}
                                    {capabilities.canClose && <ModalActionButton icon="check" learningAnchor="ticket-close" tone="success" onClick={onCloseInquiry}>סגירת פנייה</ModalActionButton>}
                                    {capabilities.canReopen && (
                                        <ModalActionButton
                                            icon="refresh"
                                            tone="warning"
                                            onClick={() => onReopenInquiry?.(displayTicket)}
                                        >
                                            החזרה לפתוחות
                                        </ModalActionButton>
                                    )}
{capabilities.canAcceptTransfer && (
    <ModalActionButton
        icon="check"
        tone="primary"
        disabled={resolvingTransfer}
        onClick={() => resolveTransfer('accept')}
    >
        קבלת פנייה
    </ModalActionButton>
)}
{capabilities.canCancelTransfer && (
    <ModalActionButton
        icon="close"
        disabled={resolvingTransfer}
        onClick={() => resolveTransfer('cancel')}
    >
        ביטול העברה
    </ModalActionButton>
)}
{isEditing && (

                                        <>
                                            <ModalActionButton icon="check" tone="primary" onClick={saveChanges}>{detailStatus === 'saving' ? 'שומר…' : 'שמור שינויים'}</ModalActionButton>
                                            <ModalActionButton icon="close" onClick={() => { setIsEditing(false); setEditDraft(null); writeTicketDraft(window.sessionStorage, editStorageKey, null); }}>ביטול</ModalActionButton>
                                        </>
                                    )}
                                </div>

                                {!(readPresentation
                                    ? readPresentation.sections.some(section => section.fields.some(item => item.id === 'treatment' && item.visible))
                                    : layoutFields.some(field => field.id === 'treatment')) && <>{operationsReports.renderKind('TREATMENT_REPORT')}{isEditing && operationsReports.renderUploader('TREATMENT_REPORT')}</>}
                                {!isEditing && <SlaDetails key={`sla:${canonicalTicketId}`} ticketId={canonicalTicketId} sla={detail ? detail.sla : ticket.sla} />}
                                <InquiryFormCanvas
                                    renderFieldFooter={item => { const link = operationsReports.renderFieldFooter(item); const upload = isEditing && operationsReports.renderUploader(item.field.id === 'description' ? 'ISSUE_REPORT' : item.field.id === 'treatment' ? 'TREATMENT_REPORT' : null); const historical = historicalValueLabel(item.field, (readPresentation?.values || layoutValues)[item.field.id], dependencyValues); return link || upload || historical ? <>{link}{upload}{historical && <p className="text-xs" dir="auto">{historical}</p>}</> : null; }}
                                    className={isEditing ? '' : 'tamar-ticket-readview'}
                                    renderSectionHeader={isEditing ? undefined : ({ section, sectionIndex }) => (
                                        <InquiryDetailHeading section={section} sectionIndex={sectionIndex} />
                                    )}
                                    renderField={isEditing ? undefined : ({ field }) => (
                                        <InquiryDetailCard field={field} value={readPresentation.values[field.id]} />
                                    )}
                                    fields={readPresentation?.fields || layoutFields}
                                    sections={readPresentation?.sections || layoutSections}
                                    values={readPresentation?.values || layoutValues}
                                    editableValues={isEditing}
                                    isFieldEditable={(field) => !field.readOnly && !readOnlyLayoutFieldIds.has(field.id)}
                                    onValueChange={(fieldId, value) => {
                                        if (fieldId === 'priority') {
                                            const priority = { 'גבוהה-1': 'HIGH', 'בינונית-2': 'MEDIUM', 'נמוכה-3': 'LOW' }[value] || value;
                                            setEditDraft((current) => ({ ...current, priority }));
                                        } else if (fieldId === 'description') {
                                            setEditDraft((current) => ({ ...current, description: value }));
                                        } else {
                                            updateFieldValue(fieldId, value);
                                        }
                                    }}
                                />
                                {!isEditing && <TicketActionHistory key={canonicalTicketId + ':' + resolvedTicket.version} ticketId={canonicalTicketId} fields={layoutFields} />}
                                {!isEditing && <CustomerNotifications key={`customer-notifications:${canonicalTicketId}`} ticketId={canonicalTicketId} ticketVersion={resolvedTicket.version} />}
                            </div>
                        )}

{activeTab === 'send' && detail && detailStatus !== 'loading' && capabilities.canSend && (
    <div className="mx-auto max-w-[850px]">
        <SendInquiryView
            ticket={resolvedTicket}
            onCancel={() => {
                setActiveTab('info');
                dialogRef.current?.focus({ preventScroll: true });
            }}
            onPendingChange={pending => {
                if (!currentView.current) return;
                if (pending || document.activeElement === document.body) dialogRef.current?.focus({ preventScroll: true });
                setWorkflowStatus(pending ? 'saving' : 'idle');
            }}
            onTransferred={(result) => {
                if (!currentView.current) return;
                if (result?.ticket) setDetail(result.ticket);
                setActiveTab('info');
                onTransferred?.(result);
            }}
        />
    </div>
)}

                    </div>

                    {isChatOpen && canonicalTicketId && (
                        <TicketChatDrawer
                            open
                            ticketId={canonicalTicketId}
                            title={chatTitle}
                            currentUser={currentUser}
                            onClose={() => setIsChatOpen(false)}
                        />
                    )}
                    {(isAssignmentOpen || guidePanel === 'assignment') && capabilities.canAssign && canonicalTicketId && (
                        <PersonalAssignmentDrawer
                            open
                            inquiryId={canonicalTicketId}
                            roomId={resolvedTicket.currentRoomId || ticket.roomId}
                            roomName={selectedRoom?.name || ticket.roomName || 'החדר של הפנייה'}
                            onClose={() => setIsAssignmentOpen(false)}
                            onSaved={async () => {
                                try {
                                    const response = await ticketsApi.get(canonicalTicketId);
                                    if (!currentView.current) return;
                                    setDetail(response.data);
                                    onUpdated?.(response.data);
                                } catch (error) {
                                    if (currentView.current) setDetailError(error.message || 'לא ניתן לרענן את שיוך הפנייה.');
                                }
                            }}
                        />
                    )}
                </div>
            </div>
            {operationsReports.viewer}
        </div>,
        document.body
    );
};

// A different inquiry/view gets fresh UI state immediately; refreshing the same
// inquiry preserves a tab the user explicitly selected. Close/reopen unmounts it.
const TicketModal = (props) => (
    <OperationsActivityProvider targets={props.guidePanel ? [] : [{ type: 'inquiry', id: canonicalId(props.ticket, props.viewType) }]}>
    <TicketModalContent key={JSON.stringify([canonicalId(props.ticket, props.viewType), props.viewType])} {...props} />
    </OperationsActivityProvider>
);

export default TicketModal;
