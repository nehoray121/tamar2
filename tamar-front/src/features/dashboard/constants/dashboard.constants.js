export const WORKLOAD_BUSY_OPEN_TICKETS_THRESHOLD = 5;
export const isWorkloadBusy = assignedOpenCount => Number(assignedOpenCount || 0) > WORKLOAD_BUSY_OPEN_TICKETS_THRESHOLD;

export const DASHBOARD_KPI_STORAGE_KEY = 'tamar-dashboard-kpi-layout';
export const DEFAULT_DASHBOARD_KPI_IDS = ['open', 'overdue', 'urgent', 'unassigned', 'averageTime', 'recentlyHandled'];
export const DASHBOARD_KPI_AVAILABLE_IDS = [...DEFAULT_DASHBOARD_KPI_IDS, 'total', 'closed', 'openedToday', 'closureRate', 'unassignedRate', 'overdueRate', 'urgentRate', 'assignedOpen'];
export const DONUT_CATEGORIES_PER_PAGE = 6;
export const DONUT_INQUIRIES_PER_PAGE = 3;
