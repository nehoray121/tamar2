import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import { userManagementService } from '../services/userManagementService.js';
import { subscribeUserManagementRealtime } from '../../tickets/boards/realtime/boardSocket.js';
import { useSessionStore } from '../../../store/session.store.js';

const PAGE_LIMIT = 100;

const emptyOptions = Object.freeze({
    roles: [],
    systems: [],
    environments: [],
    subEnvironments: [],
    rooms: [],
    permissions: {
        canCreateUsers: false,
        canManageMemberships: false,
        canEditUserProfile: false,
        canSetUserActive: false,
        canDeleteUsers: false,
        roomManagerOnly: false,
        fieldLocks: {}
    }
});

const emptyPagination = Object.freeze({
    page: 1,
    limit: PAGE_LIMIT,
    totalItems: 0,
    totalPages: 0,
    hasNext: false,
    hasPrevious: false
});

const sameMembership = (
    membership,
    payload
) => (
    membership?.role === payload.role
    && String(membership?.scopeId)
        === String(payload.scope?.scopeId)
);

export const useUserManagement = ({ limit = PAGE_LIMIT, primaryRole = 'all', status: statusFilter = 'ALL',
    environmentId, subEnvironmentId, roomId } = {}) => {
    const sessionContext = useSessionStore((state) => JSON.stringify([
        state.authStatus, state.currentUser?.id || state.currentUser?.subject,
        state.selectedEnvironment?.id, state.selectedRoom?.id,
        state.memberships, state.capabilities
    ]));
    const contextKey = JSON.stringify([sessionContext, environmentId || '', subEnvironmentId || '', roomId || '']);
    const contextRef = useRef(contextKey);
    contextRef.current = contextKey;
    const assertCurrentContext = useCallback(() => {
        if (contextRef.current !== contextKey) {
            throw Object.assign(new Error('ההתחברות או תחום ההרשאה השתנו. יש לפתוח את המשתמש מחדש.'), { code: 'USER_CONTEXT_CHANGED' });
        }
    }, [contextKey]);
    const [users, setUsers] = useState([]);
    const [options, setOptions] = useState(emptyOptions);
    const [query, setQuery] = useState('');
    const [appliedSearch, setAppliedSearch] = useState('');
    const [loadedSearch, setLoadedSearch] = useState('');
    const [loadedContext, setLoadedContext] = useState(null);
    const [searched, setSearched] = useState(false);
    const [page, setPage] = useState(1);
    const [pagination, setPagination] = useState(emptyPagination);
    const [status, setStatus] = useState('loading');
    const [error, setError] = useState('');
    const requestSequence = useRef(0);
    const optionsLoaded = useRef(false);
    const [selectedUserId, setSelectedUserId] = useState(null);
    const [selectedUser, setSelectedUser] = useState(null);
    const [detailError, setDetailError] = useState('');
    const [detailRevision, setDetailRevision] = useState(0);
    const detailSequence = useRef(0);
    const selectedIdRef = useRef(null);
    selectedIdRef.current = selectedUserId;
    const filterKey = `${contextKey}|${primaryRole}|${statusFilter}`;
    const previousFilters = useRef(filterKey);
    const requestedPage = previousFilters.current === filterKey ? page : 1;

    useEffect(() => {
        optionsLoaded.current = false;
        setOptions(emptyOptions);
        setUsers([]);
        setLoadedContext(null);
        setPagination(emptyPagination);
        setSelectedUserId(null);
        setSelectedUser(null);
        setDetailError('');
        setPage(1);
        return () => { requestSequence.current += 1; detailSequence.current += 1; };
    }, [contextKey]);

    useEffect(() => {
        previousFilters.current = filterKey;
        setPage(1);
    }, [filterKey]);

    const load = useCallback(async ({
        search = appliedSearch,
        requestedPage: nextPage = requestedPage,
        signal
    } = {}) => {
        const sequence = ++requestSequence.current;

        setStatus((current) => (
            current === 'ready' ? 'refreshing' : 'loading'
        ));
        setError('');

        try {
            const [result, nextOptions] = await Promise.all([
                userManagementService.list({
                    search,
                    status: statusFilter,
                    primaryRole,
                    environmentId,
                    subEnvironmentId,
                    roomId,
                    page: nextPage,
                    limit
                }, { signal }),
                optionsLoaded.current
                    ? Promise.resolve(null)
                    : userManagementService.options({ signal })
            ]);

            if (sequence !== requestSequence.current || contextRef.current !== contextKey) return;

            const lastPage = Math.max(1, result.pagination?.totalPages || 1);
            if (nextPage > lastPage) { setPage(lastPage); return; }

            setUsers(result.items);
            setLoadedContext(contextKey);
            setLoadedSearch(search);
            setPagination(
                result.pagination || {
                    ...emptyPagination,
                    page: nextPage,
                    limit
                }
            );

            if (nextOptions) {
                setOptions(nextOptions);
                optionsLoaded.current = true;
            }

            setStatus('ready');
            setDetailRevision((revision) => revision + 1);
        } catch (loadError) {
            if (
                loadError?.name === 'AbortError'
                || sequence !== requestSequence.current || contextRef.current !== contextKey
            ) return;

            setError(loadError?.message || 'לא ניתן לטעון משתמשים.');
            setStatus('error');
            if ([401, 403].includes(loadError?.status)) {
                detailSequence.current += 1;
                setUsers([]);
                setOptions(emptyOptions);
                setSelectedUser(null);
                setDetailError(loadError.message);
            }
        }
    }, [appliedSearch, requestedPage, primaryRole, statusFilter, limit, contextKey, environmentId, subEnvironmentId, roomId]);

    useEffect(() => {
        const controller = new AbortController();

        load({
            requestedPage,
            signal: controller.signal
        });

        return () => { requestSequence.current += 1; controller.abort(); };
    }, [load, requestedPage]);

    useEffect(() => subscribeUserManagementRealtime({
        onInvalidate: () => {
            optionsLoaded.current = false;
            setDetailRevision((revision) => revision + 1);
            load({ requestedPage });
        }
    }), [load, requestedPage]);

    useEffect(() => {
        if (!selectedUserId) return undefined;
        const sequence = ++detailSequence.current;
        const controller = new AbortController();
        userManagementService.getManagedUser(selectedUserId, { signal: controller.signal }).then((user) => {
            if (sequence !== detailSequence.current || contextRef.current !== contextKey) return;
            setSelectedUser(user);
            setDetailError('');
        }).catch((failure) => {
            if (failure?.name === 'AbortError' || sequence !== detailSequence.current || contextRef.current !== contextKey) return;
            if ([401, 403, 404].includes(failure?.status)) setSelectedUser(null);
            setDetailError(failure?.message || 'לא ניתן לטעון את פרטי המשתמש.');
        });
        return () => { detailSequence.current += 1; controller.abort(); };
    }, [selectedUserId, detailRevision, contextKey]);

    const selectUser = (userId, user = users.find((item) => item.id === userId)) => {
        detailSequence.current += 1;
        setSelectedUserId(userId);
        setSelectedUser(user || null);
        setDetailError('');
    };

    const replaceUser = useCallback((user) => {
        assertCurrentContext();
        if (!user?.id) return;

        // A list requested before this confirmed write must not replace its result.
        requestSequence.current += 1;
        setStatus('ready');
        setError('');
        detailSequence.current += 1;
        if (selectedIdRef.current === user.id) setSelectedUser(user);

        if (environmentId || subEnvironmentId || roomId || appliedSearch || primaryRole !== 'all' || statusFilter !== 'ALL') {
            // Mutation/detail DTOs include every authorized membership. Only the
            // list endpoint can reapply this selection, search and primary role.
            // Keep the editable detail while replacing the filtered page.
            setUsers([]);
            setPagination(emptyPagination);
            setStatus('loading');
            void load();
            return;
        }

        setUsers((current) => {
            const exists = current.some((item) => item.id === user.id);

            if (!exists) return current;

            return current.map((item) => (
                item.id === user.id ? user : item
            ));
        });
    }, [assertCurrentContext, environmentId, subEnvironmentId, roomId, appliedSearch, primaryRole, statusFilter, load]);

    const refreshUser = useCallback(async (userId) => {
        const user = await userManagementService.getManagedUser(userId);
        replaceUser(user);
        return user;
    }, [replaceUser]);

    const openManagedUser = (user) => {
        replaceUser(user);
        selectUser(user.id, user);
        void load();
        return user;
    };

    const createUser = async (payload) => openManagedUser(await userManagementService.createManagedUser(payload));

    const addRoomMembershipByPersonalNumber = async (payload) => (
        openManagedUser(await userManagementService.addRoomMembershipByPersonalNumber(payload))
    );

    const addAssignment = async (userId, payload) => {
        const user = await userManagementService.addManagementAssignment(
            userId,
            payload
        );
        replaceUser(user);
        return user;
    };

    const removeAssignment = async (userId, membershipId) => {
        const result = await userManagementService.removeManagementAssignment(
            userId,
            membershipId
        );

        if (result?.noLongerVisible) {
            assertCurrentContext();
            detailSequence.current += 1;
            if (selectedIdRef.current === userId) setSelectedUser(null);
            setUsers((current) => current.filter(
                (user) => user.id !== userId
            ));
            setPagination((current) => ({
                ...current,
                totalItems: Math.max(0, current.totalItems - 1),
                totalPages: Math.max(
                    1,
                    Math.ceil(
                        Math.max(0, current.totalItems - 1)
                        / limit
                    )
                )
            }));
            return result;
        }

        replaceUser(result);
        return result;
    };

    const updatePrimary = async (userId, payload) => {
        const current = (selectedUser?.id === userId ? selectedUser : null) || users.find((user) => user.id === userId)
            || await refreshUser(userId);

        if (!current) {
            throw new Error('המשתמש לא נמצא.');
        }

        if (sameMembership(current.primaryScope, payload)) {
            return current;
        }

        if (
            current.primaryRole === 'SUPER_ADMIN'
            && payload.role !== 'SUPER_ADMIN'
        ) {
            throw new Error(
                'שינוי הרשאת מנהל־על דורש מסלול מנהלי מוגן ואינו זמין מהטופס הרגיל.'
            );
        }

        const existingTarget = (current.memberships || []).find(
            (membership) => sameMembership(membership, payload)
        );

        let afterAdd = current;
        let addedMembership = null;

        if (!existingTarget) {
            afterAdd = await userManagementService.addManagementAssignment(
                userId,
                payload
            );

            addedMembership = (afterAdd.memberships || []).find(
                (membership) => (
                    sameMembership(membership, payload)
                    && !(current.memberships || []).some(
                        (existing) => existing.id === membership.id
                    )
                )
            );
        }

        try {
            if (
                current.primaryScope?.id
                && current.primaryRole !== 'SUPER_ADMIN'
            ) {
                assertCurrentContext();
                afterAdd = await userManagementService
                    .removeManagementAssignment(
                        userId,
                        current.primaryScope.id
                    );
            } else if (existingTarget) {
                afterAdd = await refreshUser(userId);
            }
        } catch (removeError) {
            if (addedMembership?.id) {
                try {
                    assertCurrentContext();
                    await userManagementService.removeManagementAssignment(
                        userId,
                        addedMembership.id
                    );
                } catch {
                    // Best-effort rollback. Preserve original server error.
                }
            }

            throw removeError;
        }

        replaceUser(afterAdd);
        return afterAdd;
    };

    const updateUserProfile = async (userId, updates, version) => {
        const current = (selectedUser?.id === userId ? selectedUser : null) || users.find((user) => user.id === userId)
            || await refreshUser(userId);

        if (!current) {
            throw new Error('המשתמש לא נמצא.');
        }

        const updated = await userManagementService.updateUser(
            { ...current, version: version ?? current.version },
            updates
        );

        replaceUser(updated);
        return updated;
    };

    const deleteUser = async (userId, confirmationToken) => {
        const result = await userManagementService.deleteManagedUser(userId, confirmationToken);
        assertCurrentContext();
        // Only a committed, confirmed deletion may remove the canonical record locally.
        requestSequence.current += 1;
        detailSequence.current += 1;
        if (selectedIdRef.current === result.userId) selectUser(null);
        setUsers((current) => current.filter((user) => user.id !== result.userId));
        setPagination((current) => ({
            ...current,
            totalItems: Math.max(0, current.totalItems - 1),
            totalPages: Math.ceil(Math.max(0, current.totalItems - 1) / limit)
        }));
        setError('');
        setStatus('ready');
        return result;
    };

    const search = async (input = query) => {
        requestSequence.current += 1;
        const nextSearch = typeof input === 'string' ? input : query;

        setSearched(Boolean(nextSearch));

        if (page !== 1) {
            setPage(1);
        }

        if (appliedSearch !== nextSearch) {
            setAppliedSearch(nextSearch);
            return;
        }

        await load({
            search: nextSearch,
            requestedPage: 1
        });
    };

    const goToPage = (nextPage) => {
        const totalPages = Math.max(
            1,
            pagination.totalPages || 1
        );

        setPage(
            Math.min(
                totalPages,
                Math.max(1, nextPage)
            )
        );
    };

    const filteredUsers = useMemo(() => loadedContext === contextKey ? users : [], [users, loadedContext, contextKey]);

    return {
        users: filteredUsers,
        selectedUserId,
        selectedUser: loadedContext === contextKey ? selectedUser : null,
        selectUser,
        detailError,
        retryDetail: () => setDetailRevision((revision) => revision + 1),
        filteredUsers,
        options,
        query,
        loadedSearch,
        setQuery,
        searched,
        search,
        status,
        error,
        retry: () => load({ requestedPage: page }),
        refresh: () => load({ requestedPage: page }),
        refreshUser,
        page,
        pagination: loadedContext === contextKey ? pagination : emptyPagination,
        goToPage,
        createUser,
        addRoomMembershipByPersonalNumber,
        updateUserProfile,
        updatePrimary,
        addAssignment,
        updateAssignment: async () => {},
        removeAssignment,
        deletionPreview: (userId) => userManagementService.deletionPreview(userId),
        deleteUser
    };
};
