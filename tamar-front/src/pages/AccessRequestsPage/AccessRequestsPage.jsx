import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/common/Icon.jsx';
import { accessRequestsApi } from '../../features/accessRequests/api/accessRequestsApi.js';
import { ROLE_KEYS, roleLabels } from '../../features/users/constants/userRoles.js';
import { subscribeAccessRequestRealtime } from '../../features/tickets/boards/realtime/boardSocket.js';
import { useSessionStore } from '../../store/session.store.js';

const statusLabels = Object.freeze({
    PENDING: 'ממתינה לאישור',
    APPROVED: 'אושרה',
    APPROVED_WITH_CHANGES: 'אושרה בשינויים',
    REJECTED: 'נדחתה',
    CANCELLED: 'בוטלה'
});
const requestableRoles = [ROLE_KEYS.ROOM_USER, ROLE_KEYS.ROOM_MANAGER, ROLE_KEYS.SYSTEM_ADMIN];
const emptyOptions = Object.freeze({ systems: [], environments: [], subEnvironments: [], rooms: [] });
const selectClass = 'inquiry-input-surface h-11 w-full rounded-xl px-3 text-sm font-bold';
const reviewPageSize = 50;

const RequestState = ({ status }) => (
    <span className={`rounded-lg px-2.5 py-1 text-xs font-black ${
        status === 'PENDING'
            ? 'border border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : status.startsWith('APPROVED')
                ? 'border border-emerald-400/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border border-slate-400/25 bg-slate-500/10 text-[var(--color-text-secondary)]'
    }`}>{statusLabels[status] || status}</span>
);

const RequestSummary = ({ request }) => (
    <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm text-[var(--color-text-primary)]">{roleLabels[request.requestedRole] || request.requestedRole}</strong>
            <RequestState status={request.status} />
        </div>
        <p className="mt-1 text-xs font-semibold text-[var(--color-text-secondary)]">
            {request.requester?.displayName ? `${request.requester.displayName} · ` : ''}
            נוצרה ב־{new Date(request.createdAt).toLocaleString('he-IL')}
        </p>
        {request.reason && <p className="mt-2 text-sm text-[var(--color-text-secondary)]">{request.reason}</p>}
    </div>
);

const AccessRequestsPage = () => {
    const hasRoomAccess = useSessionStore(state => state.organizationHierarchy.rooms.length > 0);
    const memberships = useSessionStore((state) => state.memberships);
    const capabilities = useSessionStore((state) => state.capabilities);
    const navigate = useSessionStore((state) => state.navigate);
    const initializeRuntimeContext = useSessionStore((state) => state.initializeRuntimeContext);
    const [options, setOptions] = useState(emptyOptions);
    const [mine, setMine] = useState([]);
    const [reviewable, setReviewable] = useState([]);
    const [reviewPage, setReviewPage] = useState(1);
    const [reviewTotal, setReviewTotal] = useState(0);
    const [listStatus, setListStatus] = useState('loading');
    const [role, setRole] = useState(ROLE_KEYS.ROOM_USER);
    const [selection, setSelection] = useState({ systemId: '', environmentId: '', subEnvironmentId: '', roomId: '' });
    const [reason, setReason] = useState('');
    const [status, setStatus] = useState('loading');
    const [optionsLoading, setOptionsLoading] = useState(false);
    const [optionsError, setOptionsError] = useState('');
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const mounted = useRef(false);
    const listRequest = useRef({ generation: 0, controller: null });
    const optionsRequest = useRef({ generation: 0, controller: null, pending: false, level: 'root', scope: {} });

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            listRequest.current.generation += 1;
            listRequest.current.controller?.abort();
            optionsRequest.current.generation += 1;
            optionsRequest.current.controller?.abort();
        };
    }, []);

    const loadLists = useCallback(async () => {
        if (!mounted.current) return;
        listRequest.current.controller?.abort();
        const controller = new AbortController();
        const generation = ++listRequest.current.generation;
        listRequest.current.controller = controller;
        const isCurrent = () => mounted.current && !controller.signal.aborted
            && generation === listRequest.current.generation;
        setListStatus('loading');
        setError('');
        try {
            const [myResponse, reviewResponse] = await Promise.all([
                accessRequestsApi.listMine({ signal: controller.signal }),
                capabilities.reviewAccessRequests
                    ? accessRequestsApi.listReviewable({ status: 'PENDING', page: reviewPage, limit: reviewPageSize }, { signal: controller.signal })
                    : Promise.resolve({ data: { items: [], total: 0 } })
            ]);
            if (!isCurrent()) return;
            const total = reviewResponse.data?.total || 0;
            const lastPage = Math.max(1, Math.ceil(total / reviewPageSize));
            setMine(myResponse.data || []);
            setReviewTotal(total);
            if (reviewPage > lastPage) {
                setReviewable([]);
                setReviewPage(lastPage);
                return;
            }
            setReviewable(reviewResponse.data?.items || []);
            setListStatus('ready');
        } catch (loadError) {
            if (!isCurrent() || loadError?.name === 'AbortError') return;
            // A denied refresh must not leave formerly reviewable data visible.
            setMine([]);
            setReviewable([]);
            setReviewTotal(0);
            setError(loadError?.message || 'לא ניתן לטעון את בקשות הגישה.');
            setListStatus('error');
        }
    }, [capabilities.reviewAccessRequests, memberships, reviewPage]);

    useEffect(() => {
        loadLists();
        return () => {
            listRequest.current.generation += 1;
            listRequest.current.controller?.abort();
        };
    }, [loadLists]);

    useEffect(() => subscribeAccessRequestRealtime({
        onInvalidate: () => loadLists(),
        onPermissionsUpdated: () => initializeRuntimeContext({ force: true, preserveAuthenticatedView: true })
            .catch((refreshError) => {
                if (!mounted.current) return;
                listRequest.current.generation += 1;
                listRequest.current.controller?.abort();
                setReviewable([]);
                setReviewTotal(0);
                setListStatus('error');
                setError(refreshError?.message || 'לא ניתן לרענן את ההרשאות.');
            })
    }), [initializeRuntimeContext, loadLists]);
    const loadScopeOptions = useCallback(async (level = 'root', scope = {}) => {
        if (!mounted.current) return;
        optionsRequest.current.controller?.abort();
        const controller = new AbortController();
        const generation = optionsRequest.current.generation + 1;
        optionsRequest.current = { generation, controller, pending: true, level, scope };
        const isCurrent = () => mounted.current && !controller.signal.aborted
            && optionsRequest.current.generation === generation;
        setOptionsLoading(true);
        setOptionsError('');
        if (level === 'root') setStatus('loading');
        // Clear dependent IDs immediately: the previous Room must never be
        // submitted while a different parent selection is still being loaded.
        setSelection({ systemId: scope.systemId || '', environmentId: scope.environmentId || '', subEnvironmentId: scope.subEnvironmentId || '', roomId: '' });
        setOptions((current) => ({
            systems: level === 'root' ? [] : current.systems,
            environments: ['root', 'system'].includes(level) ? [] : current.environments,
            subEnvironments: level === 'subEnvironment' ? current.subEnvironments : [],
            rooms: []
        }));
        try {
            const next = {};
            let { systemId = '', environmentId = '', subEnvironmentId = '' } = scope;
            const readOptions = async (params) => (await accessRequestsApi.options(params, { signal: controller.signal })).data || emptyOptions;
            if (level === 'root') {
                next.systems = (await readOptions({})).systems || [];
                if (!isCurrent()) return;
                systemId = next.systems[0]?.id || '';
            }
            if (['root', 'system'].includes(level)) {
                next.environments = systemId ? (await readOptions({ systemId })).environments || [] : [];
                if (!isCurrent()) return;
                environmentId = next.environments[0]?.id || '';
            }
            if (level !== 'subEnvironment') {
                next.subEnvironments = environmentId ? (await readOptions({ systemId, environmentId })).subEnvironments || [] : [];
                if (!isCurrent()) return;
                subEnvironmentId = next.subEnvironments[0]?.id || '';
            }
            next.rooms = subEnvironmentId ? (await readOptions({ systemId, environmentId, subEnvironmentId })).rooms || [] : [];
            if (!isCurrent()) return;
            setOptions((current) => ({ ...current, ...next }));
            setSelection({ systemId, environmentId, subEnvironmentId, roomId: next.rooms[0]?.id || '' });
            setStatus('ready');
        } catch (loadError) {
            if (!isCurrent() || loadError?.name === 'AbortError') return;
            setOptionsError(loadError?.message || 'לא ניתן לטעון את המבנה הארגוני.');
            setStatus('error');
        } finally {
            if (isCurrent()) {
                optionsRequest.current.pending = false;
                setOptionsLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        loadScopeOptions();
        return () => {
            optionsRequest.current.generation += 1;
            optionsRequest.current.controller?.abort();
        };
    }, [loadScopeOptions]);

    const selectSystem = (systemId) => loadScopeOptions('system', { systemId });
    const selectEnvironment = (environmentId) => loadScopeOptions('environment', { systemId: selection.systemId, environmentId });
    const selectSubEnvironment = (subEnvironmentId) => loadScopeOptions('subEnvironment', { systemId: selection.systemId, environmentId: selection.environmentId, subEnvironmentId });

    const selectedScope = useMemo(() => {
        if (role === ROLE_KEYS.SYSTEM_ADMIN) {
            return { requestedScopeType: 'SUB_ENVIRONMENT', requestedScopeId: selection.subEnvironmentId, roomId: undefined };
        }
        return { requestedScopeType: 'ROOM', requestedScopeId: selection.roomId, roomId: selection.roomId };
    }, [role, selection]);

    const submitRequest = async (event) => {
        event.preventDefault();
        if (!mounted.current || submitting || optionsRequest.current.pending || status !== 'ready') return;
        if (!selectedScope.requestedScopeId) {
            setError('יש לבחור תחום ארגוני תקין.');
            return;
        }
        setSubmitting(true);
        setError('');
        try {
            await accessRequestsApi.create({
                requestType: memberships.length ? 'ADDITIONAL_ACCESS' : 'INITIAL_ACCESS',
                requestedRole: role,
                requestedScopeType: selectedScope.requestedScopeType,
                requestedScopeId: selectedScope.requestedScopeId,
                systemId: selection.systemId,
                environmentId: selection.environmentId,
                subEnvironmentId: selection.subEnvironmentId,
                roomId: selectedScope.roomId,
                reason: reason.trim() || undefined
            });
            if (!mounted.current) return;
            setReason('');
            await loadLists();
            if (mounted.current) await initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
        } catch (submitError) {
            if (mounted.current) setError(submitError?.message || 'לא ניתן לשלוח את בקשת הגישה.');
        } finally {
            if (mounted.current) setSubmitting(false);
        }
    };

    const decide = async (request, action) => {
        setSubmitting(true);
        setError('');
        try {
            if (action === 'approve') {
                await accessRequestsApi.approve(request.id, {
                    approvedRole: request.requestedRole,
                    approvedScopeType: request.requestedScopeType,
                    approvedScopeId: request.requestedScopeId,
                    systemId: request.systemId,
                    environmentId: request.environmentId,
                    subEnvironmentId: request.subEnvironmentId,
                    roomId: request.roomId || undefined,
                    reviewComment: ''
                });
            } else {
                await accessRequestsApi.reject(request.id, '');
            }
            await loadLists();
        } catch (decisionError) {
            setError(decisionError?.message || 'לא ניתן לעדכן את הבקשה.');
        } finally {
            setSubmitting(false);
        }
    };

    const cancelRequest = async (requestId) => {
        if (submitting) return;
        setSubmitting(true);
        setError('');
        try {
            await accessRequestsApi.cancel(requestId);
            await loadLists();
        } catch (cancelError) {
            if (mounted.current) setError(cancelError?.message || 'לא ניתן לבטל את בקשת הגישה.');
        } finally {
            if (mounted.current) setSubmitting(false);
        }
    };

    if (status === 'loading') {
        return <div className="inquiry-page-surface flex h-full items-center justify-center font-bold text-[var(--color-text-secondary)]" dir="rtl">טוען בקשות גישה…</div>;
    }

    return (
        <div className="inquiry-page-surface h-full overflow-y-auto p-5" dir="rtl">
            <div className="mx-auto max-w-5xl space-y-4">
                <header>
                    {memberships.length > 0 && (
                        <button type="button" onClick={() => navigate('hierarchy')} className="inquiry-control mb-3 rounded-xl px-3 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)]">חזרה לבחירת חדרים</button>
                    )}
                    <h1 className="text-2xl font-black text-[var(--color-text-primary)]">{hasRoomAccess ? 'ניהול בקשות גישה' : 'בקשת גישה לחדר'}</h1>
                    <p className="mt-1 text-sm font-semibold text-[var(--color-text-secondary)]">הבקשות, התפקידים והתחומים נטענים ממערכת ההרשאות הארגונית.</p>
                </header>

                {error && <div role="alert" className="rounded-xl border border-red-400/25 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-600 dark:text-red-300">
                    {error}
                    {listStatus === 'error' && <button type="button" onClick={() => loadLists()} className="ms-3 rounded-lg border px-3 py-2">ניסיון נוסף</button>}
                </div>}

                {!hasRoomAccess && <>
                <section className="rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4 shadow-[var(--shadow-card)]">
                    <h2 className="mb-3 text-lg font-black text-[var(--color-text-primary)]">בקשת הרשאה חדשה</h2>
                    {optionsError && <div role="alert" className="mb-3 text-sm font-bold text-red-600 dark:text-red-300">
                        {optionsError}
                        <button type="button" disabled={optionsLoading} onClick={() => loadScopeOptions(optionsRequest.current.level, optionsRequest.current.scope)} className="ms-3 rounded-lg border px-3 py-2">ניסיון נוסף</button>
                    </div>}
                    {optionsLoading && <p role="status" className="mb-3 text-sm font-semibold">טוען תחומים ארגוניים…</p>}
                    <form onSubmit={submitRequest} className="space-y-3">
                        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                            <label className="text-xs font-black text-[var(--color-text-secondary)]">תפקיד
                                <select value={role} disabled={submitting} onChange={(event) => setRole(event.target.value)} className={`${selectClass} mt-1`}>
                                    {requestableRoles.map((item) => <option key={item} value={item}>{roleLabels[item]}</option>)}
                                </select>
                            </label>
                            <label className="text-xs font-black text-[var(--color-text-secondary)]">מערכת
                                <select value={selection.systemId} disabled={submitting || !options.systems.length} onChange={(event) => selectSystem(event.target.value)} className={`${selectClass} mt-1`}>
                                    {options.systems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                </select>
                            </label>
                            <label className="text-xs font-black text-[var(--color-text-secondary)]">סביבה
                                <select value={selection.environmentId} disabled={submitting || !options.environments.length} onChange={(event) => selectEnvironment(event.target.value)} className={`${selectClass} mt-1`}>
                                    {options.environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                </select>
                            </label>
                            <label className="text-xs font-black text-[var(--color-text-secondary)]">תת־סביבה
                                <select value={selection.subEnvironmentId} disabled={submitting || !options.subEnvironments.length} onChange={(event) => selectSubEnvironment(event.target.value)} className={`${selectClass} mt-1`}>
                                    {options.subEnvironments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                </select>
                            </label>
                            {role !== ROLE_KEYS.SYSTEM_ADMIN && (
                                <label className="text-xs font-black text-[var(--color-text-secondary)]">חדר
                                    <select value={selection.roomId} disabled={submitting || optionsLoading || !options.rooms.length} onChange={(event) => setSelection((current) => ({ ...current, roomId: event.target.value }))} className={`${selectClass} mt-1`}>
                                        {options.rooms.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                    </select>
                                </label>
                            )}
                        </div>
                        <label className="block text-xs font-black text-[var(--color-text-secondary)]">סיבת הבקשה (אופציונלי)
                            <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} className="inquiry-input-surface mt-1 min-h-20 w-full rounded-xl p-3 text-sm font-semibold" />
                        </label>
                        <button type="submit" disabled={submitting || optionsLoading || status !== 'ready' || !selectedScope.requestedScopeId} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--color-primary)] px-5 text-sm font-black text-[var(--color-on-primary)] disabled:opacity-50">
                            <Icon name="send" className="h-4 w-4" />שליחת בקשה
                        </button>
                    </form>
                </section>

                <section className="rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4 shadow-[var(--shadow-card)]">
                    <h2 className="mb-3 text-lg font-black text-[var(--color-text-primary)]">הבקשות שלי</h2>
                    {!mine.length && <p className="rounded-xl bg-[var(--color-surface-muted)] p-4 text-sm font-semibold text-[var(--color-text-secondary)]">טרם נשלחו בקשות גישה.</p>}
                    <div className="space-y-2">
                        {mine.map((request) => (
                            <article key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] p-3">
                                <RequestSummary request={request} />
                                {request.status === 'PENDING' && (
                                    <button type="button" disabled={submitting} onClick={() => cancelRequest(request.id)} className="rounded-lg border border-red-400/25 px-3 py-2 text-xs font-black text-red-600 dark:text-red-300">ביטול בקשה</button>
                                )}
                            </article>
                        ))}
                    </div>
                </section>

                </>}
                {capabilities.reviewAccessRequests && (
                    <section className="rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4 shadow-[var(--shadow-card)]">
                        <h2 className="mb-3 text-lg font-black text-[var(--color-text-primary)]">בקשות הממתינות לבדיקתי{listStatus === 'ready' ? ` (${reviewTotal})` : ''}</h2>
                        {listStatus === 'loading' && <p role="status" className="p-4 text-sm font-semibold">טוען בקשות לבדיקה…</p>}
                        {listStatus === 'ready' && !reviewable.length && <p className="rounded-xl bg-[var(--color-surface-muted)] p-4 text-sm font-semibold text-[var(--color-text-secondary)]">אין בקשות הממתינות לאישור בתחום הרשאתך.</p>}
                        <div className="space-y-2">
                            {listStatus === 'ready' && reviewable.map((request) => (
                                <article key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] p-3">
                                    <RequestSummary request={request} />
                                    <div className="flex gap-2">
                                        <button type="button" disabled={submitting} onClick={() => decide(request, 'reject')} className="rounded-lg border border-red-400/25 px-3 py-2 text-xs font-black text-red-600 dark:text-red-300">דחייה</button>
                                        <button type="button" disabled={submitting} onClick={() => decide(request, 'approve')} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-black text-white">אישור</button>
                                    </div>
                                </article>
                            ))}
                        </div>
                        {reviewTotal > reviewPageSize && (
                            <nav aria-label="עימוד בקשות לבדיקה" className="mt-3 flex items-center justify-between gap-3 text-sm font-bold">
                                <button type="button" disabled={submitting || listStatus !== 'ready' || reviewPage === 1} onClick={() => setReviewPage((page) => page - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-50">הקודם</button>
                                <span>עמוד {reviewPage} מתוך {Math.max(1, Math.ceil(reviewTotal / reviewPageSize))}</span>
                                <button type="button" disabled={submitting || listStatus !== 'ready' || reviewPage * reviewPageSize >= reviewTotal} onClick={() => setReviewPage((page) => page + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-50">הבא</button>
                            </nav>
                        )}
                    </section>
                )}
            </div>
        </div>
    );
};

export default AccessRequestsPage;
