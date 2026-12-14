import { SlaSummary, SlaDrilldown } from '../../features/sla/SlaDashboard.jsx';
import { timePhrase } from '../../features/sla/slaPresentation.js';
import React, { useState } from 'react';
import DashboardHeader from '../../features/dashboard/components/DashboardHeader.jsx';
import DashboardErrorBoundary from '../../features/dashboard/components/DashboardErrorBoundary.jsx';
import DashboardInquiryModal from '../../features/dashboard/components/DashboardInquiryModal.jsx';
import DashboardKpiInquiryModal from '../../features/dashboard/components/DashboardKpiInquiryModal.jsx';
import TicketModal from '../TicketListPage/TicketModal.jsx';
import DashboardWorkloadModal from '../../features/dashboard/components/DashboardWorkloadModal.jsx';
import DashboardKpiGrid from '../../features/dashboard/components/DashboardKpiGrid.jsx';
import ImmediateTreatmentPanel from '../../features/dashboard/components/ImmediateTreatmentPanel.jsx';
import KpiEditorModal from '../../features/dashboard/components/KpiEditorModal.jsx';
import PeriodicTrendCard from '../../features/dashboard/components/PeriodicTrendCard.jsx';
import UrgencyBreakdownCard from '../../features/dashboard/components/UrgencyBreakdownCard.jsx';
import WorkloadPanel from '../../features/dashboard/components/WorkloadPanel.jsx';
import { useDashboardData } from '../../features/dashboard/hooks/useDashboardData.js';
import { useDashboardTicketPrefetch } from '../../features/tickets/hooks/useDashboardTicketPrefetch.js';
import { useDashboardKpis } from '../../features/dashboard/hooks/useDashboardKpis.js';
import { useExpandedDashboardPanel } from '../../features/dashboard/hooks/useExpandedDashboardPanel.js';
import { getUrgencyCategoryId, getUrgencyCategoryInquiries, useUrgencySelection } from '../../features/dashboard/hooks/useUrgencySelection.js';
import { useDashboardExport } from '../../features/dashboard/hooks/useDashboardExport.js';
import {
    buildDashboardWorkloadPeople,
    queueDashboardListTarget
} from '../../features/dashboard/utils/dashboardDrilldown.js';
import { useSessionStore } from '../../store/session.store.js';
import './dashboardResponsive.css';
import './dashboardDistributionToolbar.css';

const DashboardPage = ({ modeControl, guidedTab }) => {
    const dashboard = useDashboardData();
    const roomId = useSessionStore(state => state.selectedRoom?.backendId || state.selectedRoom?.id);
    const userId = useSessionStore(state => state.currentUser?.id);
    const [kpiSelection, setKpiSelection] = useState(null);
    const [metricTicket, setMetricTicket] = useState(null);
    const [slaSelection, setSlaSelection] = useState(null);
    const [distributionChartType, setDistributionChartType] = useState('doughnut');
    const navigate = useSessionStore((state) => state.navigate);
    const {
        data,
        status,
        error,
        retry,
        filters,
        setFilters,
        filteredBarData,
        groupedBarData,
        categoryOptions,
        sortOptions,
        selectedCategoryField,
        hasActiveFilters
    } = dashboard;
    useDashboardTicketPrefetch({ ready: !guidedTab && dashboard.isCurrent && status === 'ready',
        roomId, limit: dashboard.ticketPageSize, access: data.access });

    React.useEffect(() => {
        setKpiSelection(null); setSlaSelection(null); setMetricTicket(null);
        setModalConfig(current => ({ ...current, isOpen: false }));
    }, [roomId, filters.source]);
    const inquiries = data.inquiries || [];
    const [modalConfig, setModalConfig] = useState({
        isOpen: false,
        title: '',
        subtitle: '',
        filteredData: []
    });
    const [modalSearch, setModalSearch] = useState('');
    const [isWorkloadModalOpen, setIsWorkloadModalOpen] = useState(false);
    const {
        expandedSection: userExpandedSection,
        fullSectionExpansion: userFullSectionExpansion,
        toggleExpandedSection
    } = useExpandedDashboardPanel();
    const expandedSection = guidedTab === 'period' ? 'barChart' : userExpandedSection;
    const fullSectionExpansion = guidedTab === 'period' || userFullSectionExpansion;

    const donutSource = hasActiveFilters ? filteredBarData : inquiries;

    const donutDistributionGroups = React.useMemo(
        () => (
            filters.category === 'period'
                ? null
                : (groupedBarData || [])
                    .filter(
                        (group) =>
                            Number(group?.total || 0) > 0
                    )
                    .map((group, index) => ({
                        ...group,
                        label: String(
                            group?.label || 'ללא ערך'
                        ),
                        rawLabel: String(
                            group?.label || 'ללא ערך'
                        ),
                        value: Number(group?.total || 0),
                        items: Array.isArray(group?.items)
                            ? group.items
                            : [],
                        priorityLevel: index
                    }))
        ),
        [filters.category, groupedBarData]
    );

    const donutCategoryOptions = React.useMemo(
        () => (categoryOptions || []).map(
            (option) => (
                option.value === 'period'
                    ? {
                        ...option,
                        label: 'רמת דחיפות'
                    }
                    : option
            )
        ),
        [categoryOptions]
    );
    const now = React.useMemo(() => new Date(data.evaluatedAt || Date.now()), [data.evaluatedAt]);
    const totalInquiries = data.metrics.total || 0;

    const {
        exportGroups: distributionExportGroups,
        priorityData,
        donutCategories,
        visibleDonutCategories,
        hasHiddenDonutCategories,
        hiddenDonutCategoryCount,
        hiddenDonutInquiryCount,
        totalDonutCategoryCount,
        totalDonutInquiries,
        visibleDonutCategoryCards,
        selectedDonutCategory,
        visibleSelectedDonutInquiries,
        donutCategoryPage,
        setDonutCategoryPage,
        totalDonutCategoryPages,
        donutInquiryPage,
        setDonutInquiryPage,
        totalDonutInquiryPages,
        selectDonutCategory,
        formatDonutInquiryAge
    } = useUrgencySelection({
        donutSource,
        prioritySource: data.priorityData,
        distributionGroups: donutDistributionGroups,
        expandedSection,
        now
    });
    const { exportWorkbook, ...exportState } = useDashboardExport({ dashboard, distributionGroups: distributionExportGroups });

    const canManageKpis = Boolean(dashboard.isCurrent && data.access?.isActive && data.access?.managedRoomIds?.includes(String(roomId)));
    React.useEffect(() => {
        setKpiSelection(null); setMetricTicket(null); setModalConfig({ isOpen: false, filteredData: [] }); setSlaSelection(null);
    }, [roomId, userId, filters.dateFrom, filters.dateTo, filters.slaStatus]);

    const {
        isKpiEditorOpen,
        selectedKpis,
        draftKpiIds,
        kpiDefinitions,
        undoState,
        openKpiEditor,
        closeKpiEditor,
        handleDraftAddKpi,
        handleDraftRemoveKpi,
        handleDraftMoveKpi,
        handleSaveKpiLayout,
        removeSelectedKpi,
        restoreRemovedKpi,
        dismissUndo,
        saving: kpiSaving, error: kpiError, ready: kpiReady, retry: retryKpis
    } = useDashboardKpis({ metrics: data.metrics, roomId, userId, canManage: canManageKpis });

    const workloadRows = data.workload || [];
    const workloadPeople = React.useMemo(
        () => buildDashboardWorkloadPeople(workloadRows, inquiries, { authoritative: true }),
        [workloadRows, inquiries]
    );

    const urgentQueueItems = React.useMemo(
        () => (data.attention || []).map((item) => {
            const createdAt = new Date(
                item.createdAt || `${item.date}T12:00:00`
            );
            const hoursOpen = Math.max(
                1,
                Math.round((now - createdAt) / 3600000)
            );

            return {
                ...item,
                durationLabel: timePhrase(item.sla) || (hoursOpen < 24
                    ? `${hoursOpen} שעות`
                    : `${Math.max(1, Math.floor(hoursOpen / 24))} ימים`),
                assigneeLabel: item.assignee || 'ללא שיוך'
            };
        }),
        [data.attention, now]
    );

    const closeModal = () => {
        setModalSearch('');
        setModalConfig({
            isOpen: false,
            title: '',
            subtitle: '',
            filteredData: []
        });
    };

    const openInquiryModal = ({
        title,
        subtitle,
        items,
        itemLabel = 'פניות'
    }) => {
        setModalSearch('');
        setModalConfig({
            isOpen: true,
            title,
            subtitle,
            itemLabel,
            filteredData: Array.isArray(items) ? items : []
        });
    };

    const handleKpiTitleClick = (kpi) => {
        if (!dashboard.isCurrent) return;
        setKpiSelection({ ...kpi, evaluatedAt: data.evaluatedAt,
            scope: { roomId, dateFrom: filters.dateFrom, dateTo: filters.dateTo, slaStatus: filters.slaStatus, source: filters.source } });
    };

    const handleNavigateToListItem = (item) => {
        const target = queueDashboardListTarget(item);
        if (!target) return;

        closeModal();
        setKpiSelection(null);
        setSlaSelection(null);
        setIsWorkloadModalOpen(false);
        navigate(target.viewId);
    };

    const openBucket = (item, category) => {
        setKpiSelection({ id:'total', title:item.label, evaluatedAt:data.evaluatedAt,
            scope:{roomId,dateFrom:filters.dateFrom,dateTo:filters.dateTo,slaStatus:filters.slaStatus,source:filters.source,
                grouping:filters.grouping, groupField:category, bucket:item.key ?? item.sortKey ?? item.label} });
    };
    const handleDonutClick = (segment) => {
        if(data.paged)return openBucket(segment,filters.category==='period'?'priority':filters.category);
        if (expandedSection === 'donut') {
            selectDonutCategory(getUrgencyCategoryId(segment));
            return;
        }

        const filtered = getUrgencyCategoryInquiries(segment, donutSource);

        setModalSearch('');
        setModalConfig({
            isOpen: true,
            title: `פניות לפי דחיפות: ${segment.label}`,
            subtitle: `${filtered.length} פניות נמצאו בחתך שנבחר`,
            filteredData: filtered
        });
    };

    const handleBarClick = (barData) => {
        if(data.paged)return openBucket(barData,filters.category==='period'?undefined:filters.category);
        setModalSearch('');
        setModalConfig({
            isOpen: true,
            title: `פניות לתקופה: ${barData.label}`,
            subtitle: `${barData.total} פניות לפי הסינון הנוכחי`,
            filteredData: barData.items
        });
    };

    const handleUrgentInspect = (item) => {
        setModalSearch('');
        setModalConfig({
            isOpen: true,
            title: `פנייה לטיפול: ${item.id}`,
            subtitle: `${item.status === 'closed' ? 'נסגרה על ידי' : 'נפתחה על ידי'}: ${(item.status === 'closed' ? item.closedByName : item.requester) || 'פרטי המבצע לא נשמרו'} · ${item.priority}`,
            filteredData: [item]
        });
    };

    if (status === 'loading' || status === 'idle') {
        return (
            <div dir="rtl" className="dashboard-gate-v4b">
                <div className="tamar-dashboard-gate-mode">{modeControl}</div>
                <span className="dashboard-spinner-v4b" aria-hidden="true" />
                <span>טוען נתוני לוח בקרה...</span>
            </div>
        );
    }

    if (status === 'error') {
        return (
            <div dir="rtl" className="dashboard-gate-v4b">
                <div className="tamar-dashboard-gate-mode">{modeControl}</div>
                <section role="alert" className="dashboard-error-v4b">
                    <h2>לא ניתן לטעון את לוח הבקרה</h2>
                    <p>{error}</p>
                    <button
                        type="button"
                        onClick={retry}
                        className="tamar-ui-btn tamar-ui-btn--primary"
                    >
                        נסה שוב
                    </button>
                </section>
            </div>
        );
    }

    const renderTrendCard = () => (
        <PeriodicTrendCard
            {...exportState}
            onExport={() => exportWorkbook('column')}
            expandedSection={expandedSection}
            filteredBarData={filteredBarData}
            groupedBarData={groupedBarData}
            referenceDate={now}
            filters={filters}
            setFilters={setFilters}
            categoryOptions={categoryOptions}
            selectedCategoryField={selectedCategoryField}
            sortOptions={sortOptions}
            handleBarClick={handleBarClick}
            toggleExpandedSection={toggleExpandedSection}
        />
    );

    const renderUrgencyCard = () => (
        <UrgencyBreakdownCard
            {...exportState}
            onExport={() => exportWorkbook(distributionChartType)}
            chartType={distributionChartType}
            onChartTypeChange={setDistributionChartType}
            expandedSection={expandedSection}
            priorityData={priorityData}
            visibleDonutCategories={visibleDonutCategories}
            hasHiddenDonutCategories={hasHiddenDonutCategories}
            hiddenDonutCategoryCount={hiddenDonutCategoryCount}
            hiddenDonutInquiryCount={hiddenDonutInquiryCount}
            totalDonutCategoryCount={totalDonutCategoryCount}
            totalDonutInquiries={totalDonutInquiries}
            visibleDonutCategoryCards={visibleDonutCategoryCards}
            donutCategories={donutCategories}
            selectedDonutCategory={selectedDonutCategory}
            visibleSelectedDonutInquiries={visibleSelectedDonutInquiries}
            donutCategoryPage={donutCategoryPage}
            setDonutCategoryPage={setDonutCategoryPage}
            totalDonutCategoryPages={totalDonutCategoryPages}
            donutInquiryPage={donutInquiryPage}
            setDonutInquiryPage={setDonutInquiryPage}
            totalDonutInquiryPages={totalDonutInquiryPages}
            selectDonutCategory={selectDonutCategory}
            handleDonutClick={handleDonutClick}
            handleUrgentInspect={handleUrgentInspect}
            formatDonutInquiryAge={formatDonutInquiryAge}
            filters={filters}
            setFilters={setFilters}
            categoryOptions={donutCategoryOptions}
            selectedCategoryField={selectedCategoryField}
            toggleExpandedSection={toggleExpandedSection}
        />
    );

    const renderWorkloadCard = () => (
        <WorkloadPanel
            rows={workloadPeople}
            expanded={expandedSection === 'workload'}
            onToggle={() => toggleExpandedSection('workload')}
            onTitleClick={() => setIsWorkloadModalOpen(true)}
        />
    );

    const renderAttentionCard = () => (
        <ImmediateTreatmentPanel
            items={urgentQueueItems}
            total={data.attentionTotal || 0}
            onShowAll={() => setSlaSelection('attention')}
            expanded={expandedSection === 'urgentQueue'}
            onToggle={() => toggleExpandedSection('urgentQueue')}
            onInspect={handleUrgentInspect}
        />
    );

    const isBarColumnExpanded = expandedSection === 'barChart'
        || expandedSection === 'urgentQueue';
    const isDonutColumnExpanded = expandedSection === 'donut'
        || expandedSection === 'workload';
    const isPrimaryExpanded = fullSectionExpansion;

    const renderBarColumn = () => {
        if (expandedSection === 'barChart') {
            return renderTrendCard();
        }

        if (expandedSection === 'urgentQueue') {
            return renderAttentionCard();
        }

        return (
            <>
                <div className="dashboard-column-v4e__cell">
                    {renderTrendCard()}
                </div>
                <div className="dashboard-column-v4e__cell">
                    {renderAttentionCard()}
                </div>
            </>
        );
    };

    const renderDonutColumn = () => {
        if (expandedSection === 'donut') {
            return renderUrgencyCard();
        }

        if (expandedSection === 'workload') {
            return renderWorkloadCard();
        }

        return (
            <>
                <div className="dashboard-column-v4e__cell">
                    {renderUrgencyCard()}
                </div>
                <div className="dashboard-column-v4e__cell">
                    {renderWorkloadCard()}
                </div>
            </>
        );
    };

    return (
        <div dir="rtl" className="dashboard-page-v4b dashboard-responsive" aria-busy={status === 'refreshing'}>
            {slaSelection && <SlaDrilldown key={slaSelection} selection={slaSelection} scope={{ roomId, dateFrom: filters.dateFrom, dateTo: filters.dateTo, slaStatus: filters.slaStatus, source: filters.source }} onClose={() => setSlaSelection(null)} onSelect={handleNavigateToListItem} />}
            {isPrimaryExpanded ? (
                <div className="dashboard-primary-expanded-v4j-header">
                    <DashboardHeader
                        modeControl={modeControl}
                        expanded={Boolean(expandedSection)}
                        sourceControlVisible={isPrimaryExpanded}
                        sourceEligible={dashboard.sourceEligible}
                        source={filters.source}
                        onSourceChange={source => setFilters(current => ({ ...current, source }))}
                        totalInquiries={totalInquiries}
                        onEdit={openKpiEditor}
                        canManage={canManageKpis && kpiReady && !kpiSaving}
                        onCreateInquiry={() => navigate('new_complaint')}
                    />
                    <SlaSummary summary={data.sla} value={filters.slaStatus} onFilter={value => setFilters(current => ({ ...current, slaStatus: value }))} onInspect={setSlaSelection} compact={Boolean(expandedSection)} />

                    <main className="dashboard-primary-expanded-v4f">
                    {expandedSection === 'barChart'
                        ? renderTrendCard()
                        : renderUrgencyCard()}
                    </main>
                </div>
            ) : (
                <>
                    <DashboardHeader
                        modeControl={modeControl}
                        expanded={Boolean(expandedSection)}
                        sourceControlVisible={isPrimaryExpanded}
                        sourceEligible={dashboard.sourceEligible}
                        source={filters.source}
                        onSourceChange={source => setFilters(current => ({ ...current, source }))}
                        totalInquiries={totalInquiries}
                        onEdit={openKpiEditor}
                        canManage={canManageKpis && kpiReady && !kpiSaving}
                        onCreateInquiry={() => navigate('new_complaint')}
                    />
                    <SlaSummary summary={data.sla} value={filters.slaStatus} onFilter={value => setFilters(current => ({ ...current, slaStatus: value }))} onInspect={setSlaSelection} compact={Boolean(expandedSection)} />

                    <main className="dashboard-main-v4b">
                        <DashboardKpiGrid
                            fullSectionExpansion={fullSectionExpansion}
                            selectedKpis={dashboard.sourceEligible ? [...selectedKpis, {
                                id: 'appInquiries', title: 'פניות מהאפליקציה', value: data.metrics.appInquiries || 0,
                                subtitle: filters.source === 'TAMAR' ? 'לא כלולות בסינון תמר הנוכחי' : 'נוצרו ב־IT-Zi / Operations', icon: 'layers'
                            }] : selectedKpis}
                            onEdit={openKpiEditor}
                            canManage={canManageKpis && kpiReady && !kpiSaving}
                            onRemove={removeSelectedKpi}
                            onKpiTitleClick={handleKpiTitleClick}
                        />

                        <div data-learning-anchor="dashboard-content" className="dashboard-stage-v4b">
                            <div className="dashboard-columns-v4e">
                                <div
                                    className={`dashboard-column-v4e dashboard-column-v4e--bar ${
                                        isBarColumnExpanded
                                            ? 'dashboard-column-v4e--expanded'
                                            : ''
                                    }`}
                                >
                                    {renderBarColumn()}
                                </div>

                                <div
                                    className={`dashboard-column-v4e dashboard-column-v4e--donut ${
                                        isDonutColumnExpanded
                                            ? 'dashboard-column-v4e--expanded'
                                            : ''
                                    }`}
                                >
                                    {renderDonutColumn()}
                                </div>
                            </div>
                        </div>
                    </main>
                </>
            )}

            {kpiError && <div role="alert">{kpiError}<button type="button" onClick={retryKpis}>נסה שוב</button></div>}
            {kpiSelection && <DashboardKpiInquiryModal key={`${roomId}:${kpiSelection.id}`} selection={kpiSelection} onClose={() => setKpiSelection(null)} onSelectItem={item => {
                setKpiSelection(null);
                setMetricTicket({ ...item, displayId: item.id, roomId, boardType: item.status === 'closed' ? 'CLOSED' : 'OPEN' });
            }} />}
            {metricTicket && <TicketModal ticket={metricTicket} viewType={metricTicket.status === 'closed' ? 'history' : 'open'}
                onClose={() => setMetricTicket(null)} onUpdated={retry} onTransferred={() => { setMetricTicket(null); retry(); }} />}
            <DashboardInquiryModal
                modalConfig={modalConfig}
                searchValue={modalSearch}
                onSearchChange={setModalSearch}
                onClose={closeModal}
                onSelectItem={handleNavigateToListItem}
            />

            <DashboardWorkloadModal
                isOpen={isWorkloadModalOpen}
                people={workloadPeople}
                onClose={() => setIsWorkloadModalOpen(false)}
                onSelectTask={handleNavigateToListItem}
            />

            <KpiEditorModal
                isOpen={isKpiEditorOpen}
                onClose={closeKpiEditor}
                selectedIds={draftKpiIds}
                kpiDefinitions={kpiDefinitions}
                onMove={handleDraftMoveKpi}
                onAdd={handleDraftAddKpi}
                onRemove={handleDraftRemoveKpi}
                onSave={handleSaveKpiLayout}
                saving={kpiSaving}
                error={kpiError}
            />

            {canManageKpis && undoState && (
                <div className="dashboard-undo-layer-v4b">
                    <div className="dashboard-undo-v4b">
                        <span>הכרטיס הוסר מהדשבורד</span>
                        <button
                            type="button"
                            onClick={restoreRemovedKpi}
                            className="tamar-ui-btn tamar-ui-btn--sm tamar-ui-btn--secondary"
                        >
                            בטל
                        </button>
                        <button
                            type="button"
                            onClick={dismissUndo}
                            className="tamar-ui-btn tamar-ui-btn--sm tamar-ui-btn--ghost"
                        >
                            סגור
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default function GuardedDashboardPage(props) {
    const userId = useSessionStore(state => state.currentUser?.id);
    const roomId = useSessionStore(state => state.selectedRoom?.id);
    return <DashboardErrorBoundary key={`${userId}:${roomId}`}><DashboardPage {...props} /></DashboardErrorBoundary>;
}
