import { useTicketListRoute, ticketIdOf } from '../../features/tickets/hooks/useTicketListRoute.js';
import { inquiryTableFields } from '../../features/inquiries/layout/inquiryTableLayout.js';
import PortalMenu from '../../components/common/PortalMenu.jsx';
import { OperationsActivityProvider } from '../../features/itzi/operations/OperationsActivity.jsx';
import { useLearningStore } from '../../features/learning/learning.store.js';
import { operationsTarget } from '../../features/itzi/operations/operationsPresentation.js';
import { SlaFilter } from '../../features/sla/SlaControls.jsx';
import { useSlaRefresh } from '../../features/sla/useSlaRefresh.js';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/common/Icon.jsx';
import PageHeader from '../../components/common/PageHeader.jsx';
import { PageErrorState, PageLoadingState } from '../../components/common/PageLoadingState.jsx';
import TicketModal from './TicketModal.jsx';
import IntakeReviewDialog from '../../features/itzi/components/IntakeReviewDialog.jsx';
import { INTAKE_STATUS_LABELS, intakeRowFields } from '../../features/itzi/domain/intakePresentation.js';
import '../../features/itzi/itzi.css';
import { InquiryListRow } from '../../features/tickets/components/InquiryListRow.jsx';
import InquiryCategoriesDropdown from '../../features/tickets/components/InquiryCategoriesDropdown.jsx';
import InquiryBulkActions from '../../features/tickets/components/InquiryBulkActions.jsx';
import CloseInquiryDialog from '../../features/tickets/components/CloseInquiryDialog.jsx';
import ReopenInquiryDialog from '../../features/tickets/components/ReopenInquiryDialog.jsx';
import { useInquiryOrganization } from '../../features/tickets/hooks/useInquiryOrganization.js';
import { useTransferResolution } from '../../features/tickets/hooks/useTransferResolution.js';
import { resolveBoardTypeFromView } from '../../features/tickets/boards/domain/boardTypes.js';
import { INQUIRY_RUNTIME_STATE } from '../../features/tickets/boards/domain/inquiryRuntimeState.js';
import { useRoomSettings } from '../../features/settings/hooks/useRoomSettings.js';
import {
    clearDashboardListTarget,
    readDashboardListTarget
} from '../../features/dashboard/utils/dashboardDrilldown.js';

const toolbarButton = 'inquiry-control flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-[12px] font-black shadow-[0_4px_12px_rgba(37,99,235,0.08)] transition';
const dropdownMenu = ' z-[140] min-w-[180px] overflow-hidden rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-1.5 shadow-[0_20px_48px_rgba(2,6,23,0.42)]';
const priorityValues = {
    'דחיפות גבוהה': 'HIGH',
    'דחיפות בינונית': 'MEDIUM',
    'דחיפות נמוכה': 'LOW'
};
const pinLabels = { ALL: 'כל הפניות', PINNED: 'נעוצות', UNPINNED: 'לא נעוצות' };

const RuntimeStatePanel = ({ state, onAction }) => {
    const loading = [INQUIRY_RUNTIME_STATE.AUTH_LOADING, INQUIRY_RUNTIME_STATE.INITIAL_LOADING].includes(state.kind);
    const error = [INQUIRY_RUNTIME_STATE.AUTH_ERROR, INQUIRY_RUNTIME_STATE.API_ERROR, INQUIRY_RUNTIME_STATE.CONTEXT_ERROR].includes(state.kind);
    const actionLabel = state.action === 'select_room'
        ? 'בחירת חדר'
        : state.action === 'retry_auth'
            ? 'בדיקה מחדש'
            : state.action === 'retry_board'
                ? 'נסה שוב'
                : '';
    const iconName = loading ? 'history' : error ? 'shield' : 'filePlus';

    return (
        <section
            data-testid={`inquiry-runtime-state-${state.kind}`}
            className={`flex min-h-[300px] flex-1 flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center ${error ? 'border-red-400/35 bg-red-500/[0.035]' : 'border-[var(--color-border-strong)] bg-[var(--color-surface-raised)]'}`}
            role={error ? 'alert' : 'status'}
            aria-live={error ? 'assertive' : 'polite'}
        >
            <span className={`mb-4 flex h-12 w-12 items-center justify-center rounded-2xl ${error ? 'bg-red-500/10 text-red-500' : 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]'}`}>
                {loading ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" /> : <Icon name={iconName} className="h-5 w-5" />}
            </span>
            <h2 data-learning-anchor={[INQUIRY_RUNTIME_STATE.EMPTY, INQUIRY_RUNTIME_STATE.FILTERED_EMPTY].includes(state.kind) ? "list-empty" : undefined} className="text-base font-black text-[var(--color-text-primary)]">{state.title}</h2>
            {state.message && <p className="mt-2 max-w-lg text-sm font-semibold leading-6 text-[var(--color-text-secondary)]">{state.message}</p>}
            {state.requestId && <p className="mt-2 text-[11px] font-bold text-[var(--color-text-muted)]">מזהה פנייה: {state.requestId}</p>}
            {actionLabel && (
                <button data-testid="inquiry-runtime-action" type="button" onClick={onAction} className="mt-5 rounded-xl bg-[var(--color-primary)] px-5 py-2 text-sm font-black text-[var(--color-on-primary)] shadow-sm transition hover:bg-[var(--color-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)]">
                    {actionLabel}
                </button>
            )}
        </section>
    );
};

const TicketListPage = ({ title, description, showToggle = false, viewType = 'default' }) => {
    const intakeView = viewType === 'intake';
    // Activity summaries can refresh server-side aggregates. A guided tour
    // observes the screen without triggering that background write path.
    const guidedStep = useLearningStore(state => state.tour?.step);
    const observingTour = Boolean(guidedStep);
    const route = useTicketListRoute();
    const [intakeStatus, setIntakeStatus] = route.field('IntakeStatus', 'PENDING');
    const [dashboardListTarget] = useState(
        () => readDashboardListTarget(viewType)
    );
    const [userToggleState, setToggleState] = route.field('Toggle', dashboardListTarget?.toggleState || 'received');
    const toggleState = viewType === 'external' && guidedStep?.tab ? guidedStep.tab : userToggleState;
    const selectedId = route.params.get(intakeView ? 'intakeId' : 'ticketId');
    const userTicket = selectedId ? (intakeView ? { intakeRequestId: selectedId } : { ticketId: selectedId }) : null;
    const setSelectedTicket = (next) => {
        const ticket = typeof next === 'function' ? next(userTicket) : next;
        const id = intakeView ? ticket?.intakeRequestId : ticketIdOf(ticket);
        route.update({ [intakeView ? 'intakeId' : 'ticketId']: id || null }, { replace: !id });
    };
    const [closingTicket, setClosingTicket] = useState(null);
    const [reopeningTicket, setReopeningTicket] = useState(null);
    const [searchQuery, setSearchQuery] = route.field('Search', dashboardListTarget?.search || '');
    const sortAnchor = useRef(null), priorityAnchor = useRef(null), pinAnchor = useRef(null);
    const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
    const [priorityDropdownOpen, setPriorityDropdownOpen] = useState(false);
    const [pinDropdownOpen, setPinDropdownOpen] = useState(false);
    const [sortBy, setSortBy] = route.field('Sort', intakeView ? 'זמן קבלה' : 'מספר פנייה');
    const [priorityFilter, setPriorityFilter] = route.field('Priority', 'בחר דחיפות');
    const [slaStatus, setSlaStatus] = route.field('Sla', 'all');
    const [pinMode, setPinMode] = route.field('Pin', 'ALL');
    const [currentPage, setCurrentPage] = route.field('Page', 1, { page: true });
    const deferredSearchQuery = useDeferredValue(searchQuery.trim());
    const { settings, loaded: settingsLoaded, loadError: settingsLoadError, reload: reloadSettings } = useRoomSettings({ reuseRecentSettings: true });
    const pageSize = Number(settings.general?.inquiriesPerPage) || 7;
    const closeSound = settings.general?.closeSound || 'off';
    const boardType = resolveBoardTypeFromView({ viewType, toggleState });
    const externalBoard = boardType?.startsWith('EXTERNAL_');
    const showPinFilter = false;
    const serverQuery = useMemo(() => {
        const chronologicalSort = intakeView ? 'receivedAt' : externalBoard ? 'initiatedAt' : 'createdAt';
        return {
            page: currentPage,
            limit: pageSize,
            search: deferredSearchQuery || undefined,
            priority: priorityValues[priorityFilter],
            slaStatus: intakeView || slaStatus === 'all' ? undefined : slaStatus,
            ...(intakeView ? { status: intakeStatus } : {}),
            pinMode: showPinFilter ? pinMode : undefined,
            sortBy: sortBy === 'מזהה בקשה' ? 'externalRequestId' : sortBy === 'מספר פנייה' ? 'ticketNumber' : chronologicalSort,
            sortDirection: sortBy === 'ישן יותר' ? 'asc' : 'desc'
        };
    }, [currentPage, deferredSearchQuery, externalBoard, pageSize, pinMode, showPinFilter, priorityFilter, slaStatus, sortBy, intakeStatus, intakeView]);
    const organization = useInquiryOrganization({ viewType, toggleState, query: serverQuery, settingsReady: settingsLoaded });
    const listScope = `${organization.roomId}:${viewType}:${boardType}`;
    const [lastViewedRow, setLastViewedRow] = useState(null);
    if (lastViewedRow && lastViewedRow.scope !== listScope) setLastViewedRow(null);

    const viewInquiry = (ticket) => {
        if (!intakeView && !observingTour) setLastViewedRow({ scope: listScope, key: ticket.rowKey });
        setSelectedTicket(ticket);
    };

    const transferResolution = useTransferResolution(`${organization.roomId}:${boardType}`);
    useSlaRefresh(() => organization.refresh(), !intakeView && organization.loaded && !organization.selectionMode);
    const intakeColumns = intakeRowFields(settings.tableFields, inquiryTableFields(settings));

    const displayTitle = organization.roomName ? `${title} - ${organization.roomName}` : title;

    const closeAllDropdowns = () => {
        setSortDropdownOpen(false);
        setPriorityDropdownOpen(false);
        setPinDropdownOpen(false);
    };
    const categoryById = useMemo(
        () => new Map(organization.rawCategories.map((category) => [category.id, category])),
        [organization.rawCategories]
    );
    const visibleItems = useMemo(() => organization.tickets.map(task => {
        const receipt = transferResolution.receipts.get(task.transferId);
        if (!receipt || task.ticketVersion >= receipt.ticket.version) return task;
        return { ...task, externalState: receipt.transfer.externalState, transfer: receipt.transfer };
    }), [organization.tickets, transferResolution.receipts]);
    const guidePanel = guidedStep?.view === 'open_complaints' && viewType === 'open'
        || guidedStep?.view === 'intake_requests' && intakeView ? guidedStep?.panel : null;
    const selectedTicket = observingTour ? (guidePanel && !organization.viewState.blocking ? visibleItems[0] : null) : (visibleItems.find(item => (intakeView ? item.intakeRequestId : ticketIdOf(item)) === selectedId) || userTicket);
    const lastViewedRowKey = !selectedTicket && lastViewedRow?.scope === listScope ? lastViewedRow.key : null;
    const clearLastViewedRow = () => setLastViewedRow(null);
    const currentPageIds = useMemo(() => visibleItems.map((item) => item.boardItemId), [visibleItems]);
    const allPageSelected = currentPageIds.length > 0 && currentPageIds.every((id) => organization.selectedIds.includes(id));
    const totalPages = Math.max(1, organization.pagination.totalPages || 1);
    const canAssignCategories = organization.capabilities.canChangeCategory;
    const canPin = organization.capabilities.canChangePin;
    const rowColumns = !intakeView ? {
        category: organization.rawCategories.some(item => !item.system || item.archived)
            || visibleItems.some(item => item.category || item.categoryId),
        categoryAction: canAssignCategories || visibleItems.some(item => item.canChangeCategory),
        pin: canPin || visibleItems.some(item => item.canChangePin || item.pinned)
    } : null;
    const showCategoryNavigation = Boolean(organization.boardType);


    useEffect(() => {
        const target = dashboardListTarget;
        if (!target || target.viewType !== viewType) return;

        setSearchQuery(target.search || '');
        setSortBy('מספר פנייה');
        setPriorityFilter('בחר דחיפות');
        setSlaStatus('all');
        setPinMode('ALL');
        setCurrentPage(1);
        if (target.ticketId) route.update({ ticketId: target.ticketId }, { replace: true });
        setClosingTicket(null);
        setReopeningTicket(null);
        closeAllDropdowns();

        if (viewType === 'external') {
            setToggleState(target.toggleState || 'received');
        }

        clearDashboardListTarget(target.requestId);
    }, [dashboardListTarget, viewType]);


    useEffect(() => {
        if (!showPinFilter) setPinDropdownOpen(false);
    }, [showPinFilter]);

    useEffect(() => {
        if (organization.loaded && !organization.loading) setCurrentPage((page) => Math.min(page, totalPages));
    }, [totalPages, organization.loading, organization.loaded]);

    useEffect(() => {
        if (organization.selectionMode) closeAllDropdowns();
    }, [organization.selectionMode]);

    if (settingsLoadError) {
        return (
            <div className="inquiry-page-surface relative flex h-full min-h-0 flex-col overflow-hidden overflow-x-hidden p-4" dir="rtl">
                <PageErrorState onRetry={reloadSettings} />
            </div>
        );
    }

    if (!settingsLoaded) {
        return (
            <div className="inquiry-page-surface relative flex h-full min-h-0 flex-col overflow-hidden overflow-x-hidden p-4" dir="rtl">
                <PageLoadingState />
            </div>
        );
    }

    const priorityOptions = ['בחר דחיפות', 'דחיפות גבוהה', 'דחיפות בינונית', 'דחיפות נמוכה'];
    const sortOptions = intakeView ? ['זמן קבלה', 'מזהה בקשה', 'חדש יותר', 'ישן יותר'] : ['מספר פנייה', 'חדש יותר', 'ישן יותר'];

    const ticketSearchDarkFix = (
        <style data-ticket-search-dark-fix="true">{`
            .ticket-search-shell {
                background: var(--color-surface-raised) !important;
                background-image: none !important;
            }

            .ticket-search-shell input.ticket-search-input-clean,
            .ticket-search-shell input.ticket-search-input-clean:hover,
            .ticket-search-shell input.ticket-search-input-clean:focus,
            .ticket-search-shell input.ticket-search-input-clean:active {
                background: transparent !important;
                background-color: transparent !important;
                background-image: none !important;
                border: 0 !important;
                box-shadow: none !important;
                outline: none !important;
            }

            .ticket-search-shell .ticket-search-icon-clean {
                background: transparent !important;
                background-color: transparent !important;
                box-shadow: none !important;
            }

            .ticket-search-shell input.ticket-search-input-clean:-webkit-autofill,
            .ticket-search-shell input.ticket-search-input-clean:-webkit-autofill:hover,
            .ticket-search-shell input.ticket-search-input-clean:-webkit-autofill:focus {
                -webkit-box-shadow: 0 0 0 1000px var(--color-surface-raised) inset !important;
                box-shadow: 0 0 0 1000px var(--color-surface-raised) inset !important;
                transition: background-color 9999s ease-out 0s;
            }
        `}</style>
    );

    return (
        <OperationsActivityProvider targets={observingTour ? [] : visibleItems.map(operationsTarget)} scopeKey={`${organization.roomId}:${viewType}`}>
        <div className={`inquiry-page-surface relative flex h-full min-h-0 flex-col overflow-hidden overflow-x-hidden p-4 ${intakeView ? 'itzi-inbox' : ''}`} dir="rtl" data-testid={intakeView ? 'itzi-inbox' : undefined}>
            {ticketSearchDarkFix}
            {(!organization.selectionMode && (sortDropdownOpen || priorityDropdownOpen || (showPinFilter && pinDropdownOpen))) && <div className="fixed inset-0 z-30" onClick={closeAllDropdowns} />}

            <PageHeader learningAnchor={!organization.viewState.blocking && settingsLoaded ? 'list-heading' : undefined} title={displayTitle} description={description} toggleState={toggleState} setToggleState={setToggleState} showToggle={showToggle} />

            <div aria-label="מסנני רשימת פניות" role="region" tabIndex={0} className={`tamar-ticket-filter-strip relative z-[80] mb-3 shrink-0 flex-nowrap items-center justify-between gap-3 overflow-visible ${organization.filtersAvailable ? 'flex' : 'hidden'}`}>
                <label className="inquiry-control flex h-9 min-w-[280px] flex-1 items-center rounded-xl px-3 shadow-[0_4px_12px_rgba(37,99,235,0.08)] transition focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-400/20 lg:max-w-[600px] overflow-hidden isolate ticket-search-shell">
                    <input
                        data-learning-anchor="inquiry-search" value={searchQuery}
                        maxLength={100}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        className="h-full w-full py-2 pl-8 pr-1 text-[12px] font-semibold inquiry-secondary-text outline-none placeholder:inquiry-muted-text ! appearance-none ! ticket-search-input-clean !bg-transparent border-0 shadow-none"
                        placeholder={intakeView ? 'חיפוש בקשה, לקוח, טלפון, מחשב או תיאור...' : 'חיפוש לפי מספר פנייה, נושא או תיאור...'}
                        aria-label={intakeView ? 'חיפוש בקשות IT-Zi' : undefined}
                    />
                    <Icon
                        style={{
                            backgroundColor: 'transparent',
                            boxShadow: 'none'
                        }} name="search" className="h-4 w-4 shrink-0 text-[var(--color-primary)] ! !bg-transparent ticket-search-icon-clean !bg-transparent" />
                </label>
                {organization.selectionMode && organization.hasActiveFilters && (
                    <div
                        className="selection-filter-indicator inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 text-[11px] font-black text-amber-700 dark:text-amber-200"
                        title="הבחירה חלה רק על התוצאות המסוננות לפי החיפוש והסינונים הנוכחיים"
                    >
                        <Icon name="filter" className="h-3.5 w-3.5" />
                        סינון פעיל
                    </div>
                )}


                <div className="flex min-w-max shrink-0 items-center gap-2 whitespace-nowrap overflow-visible">
                    {!organization.selectionMode && (
                        <>

                    {intakeView ? (
                        <select aria-label="מצב בקשת IT-Zi" data-learning-anchor="intake-status" data-testid="intake-status-filter" className={toolbarButton} value={intakeStatus} onChange={event => setIntakeStatus(event.target.value)}>
                            {Object.entries(INTAKE_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    ) : <SlaFilter value={slaStatus} onChange={value => { setSlaStatus(value); setCurrentPage(1); }} />}
                    {showCategoryNavigation && (
                        <InquiryCategoriesDropdown
                            categories={organization.categories}
                            counts={organization.categoryCounts}
                            selectedId={organization.selectedCategoryId}
                            onSelect={(categoryId) => {
                                organization.setSelectedCategoryId(categoryId);
                                setCurrentPage(1);
                            }}
                            onCreate={organization.createCategory}
                            onRename={organization.renameCategory}
                            onDelete={organization.deleteCategory}
                            canManage={organization.canManageCategories}
                            loading={organization.pendingCategoryIds.length > 0}
                            boardLabel={organization.boardLabel}
                        />
                    )}
                    <div className="relative shrink-0 overflow-visible">
                        <button ref={sortAnchor} data-learning-anchor="inquiry-sort" type="button" onClick={() => { closeAllDropdowns(); setSortDropdownOpen(!sortDropdownOpen); }} className={toolbarButton}>
                            <Icon
                                name="arrowDownUp"
                                className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]"
                            />
                            {sortBy}
                            <Icon name="chevronDown" className="h-3 w-3 text-[var(--color-primary)]" />
                        </button>
                        {sortDropdownOpen && (
                            <PortalMenu anchorRef={sortAnchor} open={sortDropdownOpen} onClose={closeAllDropdowns}><div dir="rtl" className={`${dropdownMenu} right-0 w-[190px]`}>
                                {sortOptions.map((option) => (
                                    <button type="button" key={option} onClick={() => { setSortBy(option); closeAllDropdowns(); }} className="inquiry-menu-item block min-h-9 w-full rounded-lg px-3 py-2 text-right text-[12px] font-bold transition hover:bg-[var(--color-surface-muted)]">{option}</button>
                                ))}
                            </div></PortalMenu>
                        )}
                    </div>
                    <div className="relative shrink-0 overflow-visible">
                        <button ref={priorityAnchor} data-learning-anchor="inquiry-priority" data-testid="inquiry-priority-filter" aria-label="סינון לפי דחיפות" aria-expanded={priorityDropdownOpen} type="button" onClick={() => { closeAllDropdowns(); setPriorityDropdownOpen(!priorityDropdownOpen); }} className={toolbarButton}>
                            <Icon name="filter" className="h-3.5 w-3.5 text-[var(--color-primary)]" />
                            {priorityFilter}
                            <Icon name="chevronDown" className="h-3 w-3 text-[var(--color-primary)]" />
                        </button>
                        {priorityDropdownOpen && (
                            <PortalMenu anchorRef={priorityAnchor} open={priorityDropdownOpen} onClose={closeAllDropdowns}><div dir="rtl" className={`${dropdownMenu} right-0 w-[190px]`}>
                                {priorityOptions.map((option) => (
                                    <button type="button" key={option} onClick={() => { setPriorityFilter(option); closeAllDropdowns(); }} className="inquiry-menu-item block min-h-9 w-full rounded-lg px-3 py-2 text-right text-[12px] font-bold transition hover:bg-[var(--color-surface-muted)]">{option}</button>
                                ))}
                            </div></PortalMenu>
                        )}
                    </div>
                    {showPinFilter && (
                    <div className="relative shrink-0 overflow-visible">
                        <button ref={pinAnchor} type="button" onClick={() => { closeAllDropdowns(); setPinDropdownOpen(!pinDropdownOpen); }} className={toolbarButton}>
                            <Icon name="pin" className="h-3.5 w-3.5 text-[var(--color-primary)]" />
                            {pinLabels[pinMode]}
                            <Icon name="chevronDown" className="h-3 w-3 text-[var(--color-primary)]" />
                        </button>
                        {pinDropdownOpen && (
                            <PortalMenu anchorRef={pinAnchor} open={pinDropdownOpen} onClose={closeAllDropdowns}><div dir="rtl" className={`${dropdownMenu} right-0 w-[170px]`}>
                                {Object.entries(pinLabels).map(([value, label]) => (
                                    <button type="button" key={value} onClick={() => { setPinMode(value); closeAllDropdowns(); }} className="inquiry-menu-item block min-h-9 w-full rounded-lg px-3 py-2 text-right text-[12px] font-bold transition hover:bg-[var(--color-surface-muted)]">{label}</button>
                                ))}
                            </div></PortalMenu>
                        )}
                    </div>
                    )}
                        </>
                    )}
{(canAssignCategories || canPin) && (
                        <InquiryBulkActions
                            active={organization.selectionMode}
                            selectedCount={organization.selectedIds.length}
                            currentPageCount={currentPageIds.length}
                            currentPageSelected={allPageSelected}
                            totalMatchingCount={organization.totalMatchingCount}
                            allMatchingSelected={organization.allMatchingSelected}
                            selectingAll={organization.selectingAll}
                            hasActiveFilters={organization.hasActiveFilters}
                            categories={organization.rawCategories}
                            onStart={() => {
                                closeAllDropdowns();
                                organization.setSelectionMode(true);
                            }}
                            onCancel={organization.clearSelection}
                            onTogglePage={() => organization.toggleCurrentPage(currentPageIds)}
                            onSelectAllMatching={organization.selectAllMatching}
                            onClearSelected={organization.clearSelected}
                            onAssignCategory={organization.assignManyCategory}
                            onPin={() => organization.setManyPinned(true)}
                            onUnpin={() => organization.setManyPinned(false)}
                            showCategoryAction={canAssignCategories}
                            showPinActions={canPin}
                            bulkRunning={organization.bulkRunning}
                            progress={organization.bulkProgress}
                        />
                    )}
                </div>
            </div>



            {organization.viewState.kind === INQUIRY_RUNTIME_STATE.STALE && (
                <div data-testid="inquiry-runtime-stale" role="alert" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-700 dark:text-amber-200">
                    <span>{organization.viewState.message}</span>
                    <div className="flex shrink-0 gap-2">
                        {organization.conflict && <button data-testid="board-conflict-retry" type="button" onClick={organization.retryConflict} className="rounded-lg border border-current px-2 py-1">נסה שוב עם הגרסה העדכנית</button>}
                        <button type="button" onClick={organization.retryCurrentState} className="rounded-lg border border-current px-2 py-1">נסה שוב</button>
                    </div>
                </div>
            )}

            {intakeView && !organization.viewState.blocking && <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 text-[11px] font-bold inquiry-muted-text">
                <span role="status">{organization.pagination.totalItems} בקשות · דחיפות אפקטיבית נמוכה</span>
                <span>{!organization.realtimeConnected && 'עדכונים חיים מנותקים · '}<button type="button" className="text-[var(--color-primary)] underline" onClick={() => { organization.clearSelection(); organization.refresh(); }}>רענון</button></span>
            </div>}
            <div className="tamar-ticket-rows flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overflow-x-auto pr-1" aria-busy={organization.loading || organization.refreshing}>
                {organization.viewState.blocking ? (
                    <RuntimeStatePanel state={organization.viewState} onAction={organization.retryCurrentState} />
                ) : visibleItems.length > 0 ? visibleItems.map((task) => (
                    <InquiryListRow
                        key={task.rowKey}
                        ticket={intakeView ? { ...task, room: organization.roomName || task.room } : task}
                        viewType={viewType}
                        toggleState={toggleState}
                        categories={organization.rawCategories}
                        category={task.category || categoryById.get(task.categoryId)}
                        columnLayout={rowColumns}
                        guided={observingTour}
                        onTogglePin={task.canChangePin ? organization.togglePin : undefined}
                        onAssignCategory={task.canChangeCategory ? organization.assignCategory : undefined}
                        onResolveTransfer={observingTour ? undefined : (ticket, action) =>
                            transferResolution.resolve(ticket, action, { fromRow: true })}
                        resolvingTransfer={transferResolution.busyIds.has(task.transferId)}
                        onCloseInquiry={viewType === 'open' ? setClosingTicket : undefined}
                        onReopenInquiry={
                            viewType === 'history'
                            && task.capabilities?.canReopen
                                ? setReopeningTicket
                                : undefined
                        }
                        loading={organization.loadingIds.includes(task.boardItemId)}
                        selectionMode={organization.selectionMode}
                        selected={organization.selectedIds.includes(task.boardItemId)}
                        lastViewed={task.rowKey === lastViewedRowKey}
                        onMouseHover={lastViewedRowKey && task.rowKey !== lastViewedRowKey ? clearLastViewedRow : undefined}
                        onToggleSelection={() => organization.toggleSelection(task.boardItemId)}
                        onEnterSelectionMode={() => organization.startSelectionWith(task.boardItemId)}
                        onView={viewInquiry}
    tableFields={intakeView ? intakeColumns.tableFields : settings.tableFields || []}
    tableColumnSettings={settings.tableColumnSettings}
    general={settings.general}
    fieldDefinitions={intakeView ? intakeColumns.fields : settings.fields || []}
/>

                )) : (
                    <RuntimeStatePanel state={organization.viewState} onAction={organization.retryCurrentState} />
                )}
            </div>

            <div className={`mt-3 shrink-0 items-center justify-center gap-3 border-t border-[var(--color-border-strong)]/70 pt-3 dark:border-none ${organization.filtersAvailable ? 'flex' : 'hidden'}`}>
                <button type="button" disabled={currentPage <= 1 || organization.loading} onClick={() => setCurrentPage((page) => Math.max(1, page - 1))} className="inquiry-control rounded-lg px-4 py-1.5 text-xs font-bold shadow-[0_3px_10px_rgba(37,99,235,0.08)] disabled:cursor-not-allowed disabled:opacity-50">&lt; קודם</button>
                <div className="inquiry-control inquiry-control--active rounded-lg px-8 py-1.5 text-xs font-bold shadow-[0_3px_10px_rgba(37,99,235,0.08)]">עמוד {currentPage} מתוך {totalPages}</div>
                <button type="button" disabled={currentPage >= totalPages || organization.loading} onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))} className="inquiry-control rounded-lg px-4 py-1.5 text-xs font-bold shadow-[0_3px_10px_rgba(37,99,235,0.08)] disabled:cursor-not-allowed disabled:opacity-50">הבא &gt;</button>
            </div>

            {selectedTicket && intakeView && <IntakeReviewDialog intakeId={selectedTicket.intakeRequestId} guided={observingTour} onClose={() => setSelectedTicket(null)} onChanged={() => { organization.clearSelection(); organization.refresh(); }} />}
            {selectedTicket && !intakeView && (
                <TicketModal
                    key={ticketIdOf(selectedTicket)}
                    ticket={selectedTicket}
                    guidePanel={guidePanel}
                    viewType={viewType}
                    transferContext={toggleState}
                    onClose={() => setSelectedTicket(null)}
                    onCloseInquiry={() => setClosingTicket(selectedTicket)}
                    onReopenInquiry={setReopeningTicket}
                    onTransferred={() => organization.refresh()}
                    onUpdated={() => organization.refresh()}
                    transferResolution={transferResolution}
                />
            )}
            <CloseInquiryDialog
                open={Boolean(closingTicket)}
                ticket={closingTicket}
                closeSound={closeSound}
                onClose={() => setClosingTicket(null)}
                onClosed={(ticket) => {
                    setSelectedTicket((current) => current?.ticketId === ticket.id ? null : current);
                    organization.refresh();
                }}
            />
            <ReopenInquiryDialog
                open={Boolean(reopeningTicket)}
                ticket={reopeningTicket}
                onClose={() => setReopeningTicket(null)}
                onReopened={(ticket) => {
                    setSelectedTicket((current) => (
                        current?.ticketId === ticket.id
                            ? null
                            : current
                    ));
                    setReopeningTicket(null);
                    organization.refresh();
                }}
            />
        </div>
        </OperationsActivityProvider>
    );
};

export default TicketListPage;
