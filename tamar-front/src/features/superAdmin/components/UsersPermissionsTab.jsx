import React, { useEffect, useRef, useState } from 'react';
import { AdminDate, CompactTable, Drawer, KpiStrip, StatusBadge, SuperAdminCard } from './SuperAdminPrimitives.jsx';
import { useUserManagement } from '../../users/hooks/useUserManagement.js';
import { useUserManagementCapabilities } from '../../users/hooks/useUserManagementCapabilities.js';
import { CreateUserPanel, PermissionHierarchy, UserDetailPanel } from '../../../pages/UserManagementPage/UserManagementPage.jsx';
import { runSettingsGuardedTransition } from '../../settings/services/settingsNavigationGuard.js';

const PAGE_SIZE = 5;

const UsersPermissionsTab = ({ data, onRefresh, scope = {} }) => {
    const [query, setQuery] = useState('');
    const [roleFilter, setRoleFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState('all');
    const api = useUserManagement({ limit: PAGE_SIZE, primaryRole: roleFilter, status: statusFilter === 'all' ? 'ALL' : statusFilter.toUpperCase(),
        environmentId: scope.environmentId, subEnvironmentId: scope.subEnvironmentId, roomId: scope.roomId });
    const capabilities = useUserManagementCapabilities(api.options);
    const [drawerItem, setDrawerItem] = useState(null);
    const [drawerBusy, setDrawerBusy] = useState(false);
    const createButtonRef = useRef(null);
    useEffect(() => { setDrawerItem(null); setDrawerBusy(false); }, [scope.environmentId, scope.subEnvironmentId, scope.roomId]);
    const normalizedQuery = query;
    const previousQuery = useRef('');
    useEffect(() => {
        if (previousQuery.current === normalizedQuery) return undefined;
        const timer = window.setTimeout(() => {
            previousQuery.current = normalizedQuery;
            void api.search(normalizedQuery);
        }, 250);
        return () => window.clearTimeout(timer);
    }, [normalizedQuery]);

    const pageCount = Math.max(1, api.pagination.totalPages);
    const safePage = api.pagination.page - 1;
    const pageRows = api.loadedSearch === normalizedQuery ? api.users : [];

    const rows = pageRows.map((user) => ({
        id: user.id,
        raw: user,
        cells: [
            user.name,
            user.personalNumberMasked || 'לא זמין',
            user.primaryScope?.roleLabel || user.primaryRole || '-',
            <PermissionHierarchy scope={user.primaryScope} options={api.options} />,
            user.status === 'active' ? 'פעיל' : 'לא פעיל',
            <AdminDate value={user.lastLoginAt} />,
            '-'
        ]
    }));

    const managedUser = drawerItem?.id === api.selectedUserId ? api.selectedUser : null;

    const refreshAfter = async (operation) => {
        const result = await operation;
        onRefresh?.();
        return result;
    };

    const managementApi = {
        ...api,
        createUser: (...args) => refreshAfter(api.createUser(...args)),
        addRoomMembershipByPersonalNumber: (...args) => refreshAfter(api.addRoomMembershipByPersonalNumber(...args)),
        updateUserProfile: (...args) => refreshAfter(api.updateUserProfile(...args)),
        updatePrimary: (...args) => refreshAfter(api.updatePrimary(...args)),
        addAssignment: (...args) => refreshAfter(api.addAssignment(...args)),
        removeAssignment: (...args) => refreshAfter(api.removeAssignment(...args)),
        deleteUser: (...args) => refreshAfter(api.deleteUser(...args))
    };

    return (
        <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
            <KpiStrip
                items={data.users.kpis.map((item) => ({
                    ...item,
                    id: item.title,
                    subtitle: 'בטווח הבחירה',
                    icon: item.tone === 'danger'
                        ? 'alertTriangle'
                        : 'users'
                }))}
            />

            <SuperAdminCard className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] p-3">
                    <div className="flex min-w-0 flex-wrap gap-2">
                        <input type="text" dir="auto"
                            value={query}
                            onChange={(event) => {
                                setQuery(event.target.value);
                            }}
                            className="inquiry-input-surface h-9 w-52 max-w-full rounded-lg px-3 text-[12px] font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]"
                            aria-label="חיפוש משתמש"
                            placeholder="חיפוש משתמש..."
                        />

                        <select
                            aria-label="סינון לפי תפקיד"
                            value={roleFilter}
                            onChange={(event) => {
                                setRoleFilter(event.target.value);
                            }}
                            className="inquiry-input-surface h-9 max-w-full rounded-lg px-3 text-[12px] font-bold"
                        >
                            <option value="all">כל התפקידים</option>
                            {capabilities.allowedRoles.map((role) => (
                                <option key={role.id} value={role.id}>
                                    {role.label}
                                </option>
                            ))}
                        </select>

                        <select
                            aria-label="סינון לפי סטטוס"
                            value={statusFilter}
                            onChange={(event) => {
                                setStatusFilter(event.target.value);
                            }}
                            className="inquiry-input-surface h-9 max-w-full rounded-lg px-3 text-[12px] font-bold"
                        >
                            <option value="all">כל הסטטוסים</option>
                            <option value="active">פעיל</option>
                            <option value="inactive">לא פעיל</option>
                        </select>
                    </div>

                    {capabilities.canCreateUsers && (
                        <button
                            type="button"
                            ref={createButtonRef}
                            onClick={() => setDrawerItem({ mode: 'create' })}
                            className="h-9 rounded-lg bg-[var(--color-primary)] px-3 text-[12px] font-black text-[var(--color-on-primary)]"
                        >
                            הוספת משתמש +
                        </button>
                    )}
                </div>

                {api.error && (
                    <div role="alert" className="m-3 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-bold text-red-700">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{api.error}</span>
                        <button
                            type="button"
                            onClick={api.retry}
                            className="rounded-lg border border-red-200 px-3 py-1"
                        >
                            ניסיון נוסף
                        </button>
                    </div>
                )}

                {api.status === 'loading' ? (
                    <div role="status" className="flex min-h-0 flex-1 items-center justify-center p-3 text-center text-[13px] font-bold text-[var(--color-text-muted)]">
                        טוען משתמשים והרשאות…
                    </div>
                ) : (
                    <div className="min-h-0 flex-1 p-3">
                        <CompactTable
                            label="רשימת משתמשים והרשאות"
                            dateColumn={5}
                            columns={[
                                'משתמש',
                                'מזהה',
                                'תפקיד ראשי',
                                'תחום ארגוני',
                                'סטטוס',
                                'פעילות אחרונה',
                                'חריגות'
                            ]}
                            rows={rows}
                            onRowClick={(row) => {
                                api.selectUser(row.raw.id);
                                setDrawerItem({ mode: 'manage', id: row.raw.id, name: row.raw.name });
                            }}
                        />
                    </div>
                )}

                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] px-3 py-2 text-[12px] font-bold text-[var(--color-text-muted)]">
                    <span>עמוד {safePage + 1} מתוך {pageCount} · {api.pagination.totalItems} משתמשים</span>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            className="inquiry-control h-8 rounded-lg px-3"
                            disabled={safePage === 0}
                            onClick={() => api.goToPage(api.page - 1)}
                        >
                            הקודם
                        </button>
                        <button
                            type="button"
                            className="inquiry-control h-8 rounded-lg px-3"
                            disabled={safePage >= pageCount - 1}
                            onClick={() => api.goToPage(api.page + 1)}
                        >
                            הבא
                        </button>
                    </div>
                </div>
            </SuperAdminCard>

            <Drawer
                title={
                    drawerItem?.mode === 'create'
                        ? 'יצירת משתמש חדש'
                        : managedUser?.name
                            || drawerItem?.name
                            || 'ניהול משתמש'
                }
                subtitle={
                    drawerItem?.mode === 'create'
                        ? 'יצירת משתמש לפי ההרשאות והתחומים שהשרת מתיר למנהל המחובר.'
                        : 'עריכת פרטי המשתמש והשיוך בהתאם לסמכות המנהל המחובר.'
                }
                item={drawerItem}
                closeDisabled={drawerBusy}
                returnFocusRef={createButtonRef}
                onClose={() => { if (!drawerBusy) runSettingsGuardedTransition(() => { setDrawerItem(null); api.selectUser(null); }); }}
                widthClassName="max-w-[760px]"
            >
                {drawerItem?.mode === 'create' ? (
                    <CreateUserPanel
                        initialId={query}
                        managementApi={managementApi}
                        onSubmittingChange={setDrawerBusy}
                        onCancel={() => setDrawerItem(null)}
                        onCreated={(user) => setDrawerItem({
                            mode: 'manage',
                            id: user.id,
                            name: user.name
                        })}
                    />
                ) : managedUser ? (
                    <UserDetailPanel
                        draftScope={scope}
                        key={managedUser.id}
                        user={managedUser}
                        api={managementApi}
                        onBusyChange={setDrawerBusy}
                        onDeleted={() => setDrawerItem(null)}
                        roleOptions={capabilities.allowedRoles}
                        compact
                    />
                ) : drawerItem?.id && api.detailError ? (
                    <div role="alert" className="space-y-3 text-[13px] font-semibold leading-6 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
                        <StatusBadge severity="warning">
                            המשתמש אינו זמין לעריכה
                        </StatusBadge>
                        <p>
                            {api.detailError}
                        </p>
                        <button
                            type="button"
                            onClick={api.retryDetail}
                            className="inquiry-control h-9 rounded-lg px-3"
                        >
                            רענן משתמשים
                        </button>
                    </div>
                ) : drawerItem?.id ? <p role="status">טוען פרטי משתמש…</p> : null}
            </Drawer>
        </div>
    );
};

export default UsersPermissionsTab;
