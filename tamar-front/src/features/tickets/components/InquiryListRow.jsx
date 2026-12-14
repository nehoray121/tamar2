import { inquiryNumberColumn, resolveInquiryTableColumns, inquiryTableValue, tableColumnTrack, tableColumnMinimum, inquiryCreatorName } from '../../inquiries/layout/inquiryTableLayout.js';
import './inquiryTableColumns.css';
import { SlaBadge } from '../../sla/SlaControls.jsx';
import { OperationsActivityIndicator } from '../../itzi/operations/OperationsActivity.jsx';
import { operationsTarget } from '../../itzi/operations/operationsPresentation.js';
import { missingActor } from './TicketActors.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { createInquiryRowActivation } from '../utils/inquiryRowActivation.js';
import Icon from '../../../components/common/Icon.jsx';
import InquiryPinButton from './InquiryPinButton.jsx';
import InquiryCategoryBadge from './InquiryCategoryBadge.jsx';
import PortalMenu from '../../../components/common/PortalMenu.jsx';
import { getTicketWorkflowBadges, ticketWorkflowLabels } from '../utils/ticketWorkflowStatus.js';
import { BOARD_TYPES } from '../boards/domain/boardTypes.js';
import { INTAKE_STATUS_LABELS } from '../../itzi/domain/intakePresentation.js';

const urgencyStyles = {
    high: 'border-red-300 bg-red-100 text-red-800 dark:border-red-400/40 dark:bg-red-500/20 dark:text-red-200',
    medium: 'border-orange-300 bg-orange-100 text-orange-800 dark:border-orange-400/40 dark:bg-orange-500/20 dark:text-orange-200',
    low: 'border-fuchsia-300 bg-fuchsia-100 text-fuchsia-800 dark:border-fuchsia-400/40 dark:bg-fuchsia-500/20 dark:text-fuchsia-200'
};
const acceptActionStyle = 'border-emerald-100 bg-emerald-100 text-emerald-700 hover:border-emerald-400 hover:bg-emerald-200 dark:border-emerald-400/40 dark:bg-emerald-500/20 dark:text-emerald-200 dark:hover:bg-emerald-500/30';

const submissionStatusStyles = {
    pending: {
        label: ticketWorkflowLabels.pending,
        icon: 'clock',
        className:
            'border-amber-200/90 bg-amber-50 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200',
        iconWrapClassName:
            'bg-amber-100 text-amber-700 dark:bg-amber-400/20 dark:text-amber-100'
    },
    processing: {
        label: ticketWorkflowLabels.processing,
        icon: 'activity',
        className:
            'border-blue-200/90 bg-blue-50 text-blue-800 dark:border-blue-500/25 dark:bg-blue-500/10 dark:text-blue-200',
        iconWrapClassName:
            'bg-blue-100 text-blue-700 dark:bg-blue-400/20 dark:text-blue-100 '
    },
    done: {
        label: ticketWorkflowLabels.done,
        icon: 'check',
        className:
            'border-emerald-200/90 bg-emerald-50 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-200',
        iconWrapClassName:
            'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/20 dark:text-emerald-100'
    },
    reopened: {
        label: ticketWorkflowLabels.reopened,
        icon: 'refresh',
        className:
            'border-blue-200/90 bg-blue-50 text-blue-800 dark:border-blue-500/25 dark:bg-blue-500/10 dark:text-blue-200',
        iconWrapClassName:
            'bg-blue-100 text-blue-700 dark:bg-blue-400/20 dark:text-blue-100'
    },
    cancelled: {
        label: ticketWorkflowLabels.cancelled,
        icon: 'close',
        className:
            'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-500/25 dark:bg-slate-500/10 dark:text-slate-200',
        iconWrapClassName:
            'bg-slate-100 text-slate-700 dark:bg-slate-400/20 dark:text-slate-100'
    }
};

const getUrgencyType = (priority = '') => {
    if (priority.includes('גבוהה')) return 'high';
    if (priority.includes('בינונית')) return 'medium';
    return 'low';
};

const fieldIcons = Object.freeze({
    priority: 'target',
    customerId: 'search',
    treatment: 'activity',
    description: 'list',
    location: 'location',
    phone: 'phone',
    status: 'activity',
    openDate: 'calendar',
    closingDate: 'calendar',
    network: 'globe'
});

const LightBlueIcon = ({ children }) => (
    <span data-row-no-open="true" className="inquiry-icon-chip flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
        {children}
    </span>
);

const InquiryUrgencyBadge = ({ priority }) => (
    <span className={`inline-flex h-6 min-w-[82px] items-center justify-center rounded-lg border px-2.5 text-[10px] font-black shadow-sm ${urgencyStyles[getUrgencyType(priority)]}`}>
        {priority}
    </span>
);

const InquirySubmissionStatusBadge = ({ status }) => {
    const config = submissionStatusStyles[status] || submissionStatusStyles.pending;

    return (
        <span
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[10px] font-black ${config.className}`}
            dir="rtl"
            data-testid="ticket-workflow-badge"
            data-workflow-status={status}
        >
            <span className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md ${config.iconWrapClassName}`} aria-hidden="true">
                <Icon name={config.icon} className="h-4 w-4" />
            </span>
            <span>{config.label}</span>
        </span>
    );
};

const InquiryRowField = ({ icon, value, label, columnId, className = '' }) => (
    <div data-column-id={columnId} className={`flex min-w-0 items-center gap-1.5 ${className}`}>
        {icon && <LightBlueIcon>
            {icon === 'hash' ? <span className="text-xs font-black leading-none">#</span> : <Icon name={icon} className="tamar-icon-small" />}
        </LightBlueIcon>}
        <span className="min-w-0"><span title={label} className="block truncate text-[10px] font-bold inquiry-muted-text">{label}</span><span dir="auto" title={typeof value === 'string' ? value : undefined} className="inquiry-secondary-text block truncate text-[12px] font-bold">{value}</span></span>
    </div>
);

const InquiryCreatorCell = ({ value, label }) => {
    const name = inquiryCreatorName(value || missingActor);
    return <div data-column-id="createdBy" className="tamar-table-creator flex min-w-0 items-center gap-1.5" role="group" aria-label={label}>
        <LightBlueIcon><Icon name="user" className="h-3 w-3" /></LightBlueIcon>
        <span dir="auto" className="inquiry-secondary-text block min-w-0 truncate text-[12px] font-bold" title={name.full}>{name.short}</span>
    </div>;
};

const SelectionCheckbox = ({ ticketId, selected, onToggleSelection }) => (
    <label className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center" onClick={(event) => event.stopPropagation()}>
        <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelection}
            className="peer sr-only"
            aria-label={`בחר פנייה ${ticketId}`}
        />
        <span className="inquiry-input-surface flex h-4 w-4 items-center justify-center rounded-[4px] border text-transparent transition peer-focus:ring-2 peer-focus:ring-blue-400/30 peer-checked:border-[#3B82F6] peer-checked:text-[#3B82F6]">
            <Icon name="check" className="h-3 w-3" />
        </span>
    </label>
);

const ActionIconButton = ({ title, className = '', icon, onClick, disabled, learningAnchor }) => (
    <button
        data-learning-anchor={learningAnchor}
        type="button"
        title={title}
        aria-label={title}
        disabled={disabled}
        onClick={(event) => {
            event.stopPropagation();
            onClick?.(event);
        }}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border shadow-sm transition focus:outline-none focus:ring-2 focus:ring-blue-400/40 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
        <Icon name={icon} className="h-4 w-4" />
    </button>
);

const RowMenu = ({ ticket, categories, onAssignCategory, onClose }) => {
    const assignableCategories = categories.filter((item) => !item.system && !item.archived && item.id !== ticket.categoryId);

    return (
        <div className="inquiry-menu-surface w-56 overflow-hidden rounded-2xl p-1.5 text-right" dir="rtl">
            {onAssignCategory && (
                <>
                    <div className="px-2 py-1.5 text-[11px] font-black inquiry-muted-text">שינוי קטגוריה</div>
                    {assignableCategories.map((item) => (
                        <button
                            key={item.id}
                            data-testid="board-item-category-option"
                            data-category-id={item.id}
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation();
                                Promise.resolve(onAssignCategory(ticket.boardItemId, item.id)).catch(() => {});
                                onClose();
                            }}
                            className="inquiry-menu-item flex min-h-[34px] w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-black transition"
                        >
                            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                            <span className="min-w-0 flex-1 truncate">{item.name}</span>
                        </button>
                    ))}
                    {ticket.categoryId && (
                        <button
                            data-testid="board-item-category-remove"
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation();
                                Promise.resolve(onAssignCategory(ticket.boardItemId, 'all')).catch(() => {});
                                onClose();
                            }}
                            className="inquiry-menu-item mt-1 flex min-h-[34px] w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-black transition"
                        >
                            <Icon name="close" className="h-3.5 w-3.5" />
                            הסר קטגוריה
                        </button>
                    )}
                </>
            )}
        </div>
    );
};

const InquiryListRow = ({
    ticket,
    viewType,
    toggleState,
    onView,
    categories = [],
    category,
    columnLayout,
    onTogglePin,
    onAssignCategory,
    onCloseInquiry,
    onReopenInquiry,
    onResolveTransfer,
    resolvingTransfer,
    guided = false,
    loading,
    selectionMode,
    selected,
    lastViewed,
    onMouseHover,
    onToggleSelection,
    manualMode,
    draggable,
    onDragStart,
    onDragOver,
    onDrop,
    onEnterSelectionMode,
    tableFields,
    tableColumnSettings,
    general,
    preview = false,
    fieldDefinitions = []
}) => {
    const [menuOpen, setMenuOpen] = useState(false);
    const triggerRef = useRef(null);
    // One click opens the existing viewer; a short delay preserves double-click selection.
    const activationRef = useRef(null);
    if (!activationRef.current) activationRef.current = createInquiryRowActivation();
    const activation = activationRef.current;
    activation.configure({ ticket, onView: preview ? undefined : onView, selectionMode, onToggleSelection, onEnterSelectionMode, onDragStart });
    useEffect(() => () => activation.cancel(), [activation]);
    useEffect(() => { activation.cancel(); }, [activation, ticket.boardItemId, selectionMode, menuOpen]);
    const showCloseAction = viewType === 'open' && Boolean(onCloseInquiry);
    const showReopenAction = viewType === 'history'
        && Boolean(onReopenInquiry);
    // Includes received transfers, closed rows and reopened ordinary rows.
    const intake = ticket.itemType === 'INTAKE';
    const workflowBadges = intake ? [] : getTicketWorkflowBadges(ticket);
    const receivedPending = !preview && !selectionMode && (guided || Boolean(onResolveTransfer))
        && viewType === 'external' && toggleState === 'received'
        && ticket.boardType === BOARD_TYPES.EXTERNAL_RECEIVED && Boolean(ticket.transferId)
        && workflowBadges.includes('pending');
    const canAcceptTransfer = receivedPending && ticket.capabilities?.canAcceptTransfer === true;
    const canRejectTransfer = receivedPending && ticket.capabilities?.canCancelTransfer === true;
    const rowFields = resolveInquiryTableColumns({ fields: fieldDefinitions, general, tableFields, tableColumnSettings });
    const categoryColumn = columnLayout ? columnLayout.category : Boolean(category);
    const reserveClose = viewType === 'open';
    const reserveReopen = viewType === 'history';
    const reserveTransfer = viewType === 'external' && toggleState === 'received';
    const actionCount = columnLayout
        ? 1 + Number(columnLayout.categoryAction) + Number(columnLayout.pin) + Number(reserveClose)
            + Number(reserveReopen) + 2 * Number(reserveTransfer)
        : 1 + Number(Boolean(onAssignCategory)) + Number(showCloseAction) + Number(showReopenAction)
            + Number(Boolean(onTogglePin || ticket.pinned)) + Number(canAcceptTransfer) + Number(canRejectTransfer);
    const gridCols = [
        selectionMode && '40px', manualMode && '40px', 'minmax(140px, 1.1fr)',
        ...rowFields.map(field => tableColumnTrack(field.width)),
        categoryColumn ? 'minmax(72px, 150px)' : '0px', columnLayout ? 'var(--inquiry-row-trailing-width)' : 'auto'
    ].filter(Boolean).join(' ');
    const fieldMinimum = 140 + (categoryColumn ? 72 : 0) + 24 + (rowFields.length + 2) * 12
        + rowFields.reduce((total, field) => total + tableColumnMinimum(field.width), 0)
        + (selectionMode ? 52 : 0) + (manualMode ? 52 : 0);
    const rowMinWidth = columnLayout
        ? `calc(${fieldMinimum}px + var(--inquiry-row-trailing-width))`
        : fieldMinimum + actionCount * 32 + (actionCount - 1) * 8
            + workflowBadges.reduce((total, key) => total + ticketWorkflowLabels[key].length * 7 + 36, 0);
    // Visible buttons keep the existing callbacks and permissions. A blank slot keeps
    // neighboring actions aligned when a row does not offer a particular action.
    const actionSlot = (name, reserved, control) => {
        if (!columnLayout) return control;
        if (!reserved && !control) return null;
        return <span className="tamar-row-action-slot" data-action-slot={name} aria-hidden={control ? undefined : true}>{control}</span>;
    };



    return (
        <article
            data-testid="board-item-row"
            data-inquiry-table-version="3"
            dir="rtl"
            data-board-item-id={ticket.boardItemId}
            data-board-type={ticket.boardType}
            data-column-layout={columnLayout ? viewType : undefined}
            data-last-viewed={lastViewed ? '' : undefined}
            draggable={draggable}
            onPointerDown={activation.onPointerDown}
            onPointerMove={(event) => {
                activation.onPointerMove(event);
                // A row can move under a stationary pointer during a refresh.
                if (event.pointerType === 'mouse' && event.currentTarget.contains(event.target)) onMouseHover?.();
            }}
            onPointerCancel={activation.onPointerCancel}
            onDragStart={activation.onDragStart}
            onClick={activation.onClick}
            onKeyDown={activation.onKeyDown}
            tabIndex={preview ? -1 : 0}
            aria-label={`${intake ? 'בקשת IT-Zi' : 'פנייה'} ${ticket.displayId || ticket.ticketId}`}
            aria-haspopup={selectionMode ? undefined : 'dialog'}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onDoubleClick={activation.onDoubleClick}
            className={`tamar-configured-inquiry-row group grid min-h-[56px] min-w-0 w-full cursor-pointer items-center gap-x-3 gap-y-2 rounded-2xl px-3 py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60 ${selected ? 'inquiry-row-surface inquiry-row-selected' : 'inquiry-row-surface'}`}
            style={{ gridTemplateColumns: gridCols, minWidth: rowMinWidth, '--inquiry-row-action-count': actionCount }}
        >
            {selectionMode && (
                <div className="flex justify-center">
                    <SelectionCheckbox ticketId={ticket.displayId || ticket.ticketId} selected={selected} onToggleSelection={onToggleSelection} />
                </div>
            )}

            {manualMode && (
                <div className="flex justify-center">
                    <span data-row-no-open="true" className="inquiry-soft-panel flex h-8 w-8 shrink-0 cursor-grab items-center justify-center rounded-xl inquiry-muted-text">
                        <Icon name="grip" className="h-4 w-4" />
                    </span>
                </div>
            )}

            <div className="tamar-sla-row-id tamar-fixed-inquiry-number" data-column-id="ticketNumber"><div className="operations-row-identity"><InquiryRowField
    icon="hash"
    value={ticket.displayId || ticket.ticketId}
    className="min-w-0"
/>{!preview && <span className="operations-row-slot"><OperationsActivityIndicator target={operationsTarget(ticket)} /></span>}</div>{intake
    ? <span className="text-[10px] font-bold inquiry-muted-text" data-testid="intake-received-at">התקבלה <bdi>{ticket.date}</bdi></span>
    : <SlaBadge sla={ticket.sla} compact />}</div>

{rowFields.map((field) => (
    field.id === 'createdBy'
        ? <InquiryCreatorCell key={field.id} value={inquiryTableValue(ticket, field)} label={field.name} />
        : field.id === 'priority'
        ? (
            <div key={field.id} data-column-id={field.id} className="flex flex-col items-start">
                {/* <span className="text-[10px] font-bold inquiry-muted-text">{field.name}</span> */}
                <InquiryUrgencyBadge priority={ticket.priority} />
            </div>
        )
        : (
            <InquiryRowField
                key={field.id}
                label={field.name}
                columnId={field.id}
                icon={field.id === 'createdBy' ? undefined : fieldIcons[field.id] || 'filePlus'}
                value={Array.isArray(inquiryTableValue(ticket, field)) ? inquiryTableValue(ticket, field).join(' · ') || 'לא נבחרו אפשרויות' : String(inquiryTableValue(ticket, field) ?? '') || 'לא זמין'}
                className={field.id === 'createdBy' ? 'min-w-0 tamar-table-creator' : field.wrap ? "min-w-0 tamar-table-wrap" : "min-w-0"}
            />
        )
))}

<div className="flex min-w-0 items-center">
    {category
        ? <InquiryCategoryBadge category={category} compact />
        : <div className="h-6" aria-hidden="true" />}
</div>


            <div className="tamar-row-actions relative flex shrink-0 flex-nowrap items-center justify-start gap-2" dir="ltr">
                {actionSlot('category', columnLayout?.categoryAction, onAssignCategory && (
                <button
                    data-testid="board-item-category"
                    ref={triggerRef}
                    type="button"
                    title="שינוי קטגוריה"
                    aria-label={`שינוי קטגוריה לפנייה ${ticket.displayId || ticket.ticketId}`}
                    aria-expanded={menuOpen}
                    onClick={(event) => {
                        event.stopPropagation();
                        setMenuOpen((value) => !value);
                    }}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border shadow-sm transition focus:outline-none bg-violet-200 hover:border-violet-400 dark:bg-violet-400/15 dark:border-violet-300/35 dark:text-violet-300 dark:hover:bg-violet-400/25 dark:hover:border-violet-300/50 ${menuOpen ? 'border-violet-500 dark:border-violet-300' : 'text-[#3B82F6] dark:text-violet-900'}`}
                >
                    <Icon name="folder" className="h-4 w-4 text-violet-600 dark:text-violet-300" />
                </button>
                ))}

                {actionSlot('close', reserveClose, showCloseAction && (
                    <ActionIconButton
                        title="סגור פנייה"
                        icon="check"
                        onClick={() => onCloseInquiry(ticket)}
                        className={acceptActionStyle}
                    />
                ))}

                {actionSlot('reopen', reserveReopen, showReopenAction && (
                    <span data-testid="board-item-reopen">
                        <ActionIconButton
                            title="החזר פנייה לפתוחות"
                            learningAnchor="ticket-reopen"
                            icon="refresh"
                            onClick={() => onReopenInquiry(ticket)}
                            className="border-amber-200 bg-amber-50 text-amber-700 hover:border-amber-400 hover:bg-amber-100 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
                        />
                    </span>
                ))}

                {actionSlot('details', true, <ActionIconButton
                    title={intake ? 'בדיקת בקשה' : 'צפה בפנייה'}
                    icon="eye"
                    learningAnchor="ticket-details"
                    disabled={preview}
                    onClick={() => selectionMode ? onToggleSelection?.() : onView?.(ticket)}
                    className="border-blue-100 bg-blue-100 text-blue-700 hover:border-blue-400 hover:bg-blue-200 dark:border-blue-400/40 dark:bg-blue-500/20 dark:text-blue-200 dark:hover:bg-blue-500/30"
                />)}

                {actionSlot('pin', columnLayout?.pin, (onTogglePin || ticket.pinned) && (
                    <InquiryPinButton
                        testId="board-item-pin"
                        pinned={ticket.pinned}
                        loading={loading}
                        readOnly={!onTogglePin}
                        onClick={() => Promise.resolve(onTogglePin?.(ticket.boardItemId)).catch(() => {})}
                    />
                ))}

                {actionSlot('accept', reserveTransfer, canAcceptTransfer && (
                    <ActionIconButton title="קבלת פנייה" icon="check" className={acceptActionStyle} learningAnchor="transfer-accept"
                        disabled={guided || resolvingTransfer} onClick={() => onResolveTransfer?.(ticket, 'accept')} />
                ))}
                {actionSlot('reject', reserveTransfer, canRejectTransfer && (
                    <ActionIconButton title="דחיית פנייה" icon="close" learningAnchor="transfer-reject"
                        className="border-red-100 bg-red-100 text-red-700 hover:border-red-400 hover:bg-red-200 dark:border-red-400/40 dark:bg-red-500/20 dark:text-red-200 dark:hover:bg-red-500/30"
                        disabled={guided || resolvingTransfer} onClick={() => onResolveTransfer?.(ticket, 'cancel')} />
                ))}

{(columnLayout || workflowBadges.length > 0) && (
    <div className="tamar-row-workflow flex shrink-0 items-center gap-1.5" dir="rtl"
        data-testid={workflowBadges.length ? 'ticket-workflow-status' : undefined} aria-hidden={!workflowBadges.length ? true : undefined}>
        {workflowBadges.map((key) => <InquirySubmissionStatusBadge key={key} status={key} />)}
    </div>
)}
                {intake && <span data-testid="intake-status" className="inquiry-control inline-flex rounded-lg px-2 py-1 text-[10px] font-black" dir="rtl">{INTAKE_STATUS_LABELS[ticket.status] || ticket.status}</span>}
                {onAssignCategory && (
                <PortalMenu anchorRef={triggerRef} open={menuOpen} onClose={() => setMenuOpen(false)}>
                    <RowMenu ticket={ticket} categories={categories} onAssignCategory={onAssignCategory} onClose={() => setMenuOpen(false)} />
                </PortalMenu>
                )}
            </div>
            {intake && (
                <div className="col-span-full flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--color-border)] pt-1 text-[11px] font-semibold inquiry-secondary-text" data-testid="intake-row-summary">
                    <span className="max-w-full break-words font-black">{ticket.name}</span>
                    <span>לקוח: {ticket.customerName || 'טרם הושלם'} · {ticket.customerId || 'ללא מספר אישי'}</span>
                    <span>מקור הבקשה: IT-Zi</span>
                    <span>מגיש הבקשה: {ticket.intake?.submittedByName || missingActor}</span>
                    {ticket.status !== 'PENDING' && <span>{ticket.status === 'APPROVED' ? 'אושרה על ידי' : 'נדחתה על ידי'}: {ticket.intake?.reviewer?.displayName || missingActor}</span>}
                    <span>מחשב: {ticket.hostname || 'לא דווח'}</span>
                    <span>יעד: {ticket.room || ticket.roomId}</span>
                </div>
            )}
        </article>
    );
};

export { InquiryListRow, InquiryRowField, InquiryUrgencyBadge, InquirySubmissionStatusBadge, LightBlueIcon };
