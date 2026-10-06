import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import { userManagementService } from '../services/userManagementService.js';
import { normalizePersonalNumberSearch } from '../../../utils/personalNumberSearch.js';
import { subscribeUserManagementRealtime } from '../../tickets/boards/realtime/boardSocket.js';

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

export const useUserManagement = () => {
    const [users, setUsers] = useState([]);
    const [options, setOptions] = useState(emptyOptions);
    const [query, setQuery] = useState('');
    const [appliedSearch, setAppliedSearch] = useState('');
    const [loadedSearch, setLoadedSearch] = useState('');
    const [searched, setSearched] = useState(false);
    const [page, setPage] = useState(1);
    const [pagination, setPagination] = useState(emptyPagination);
    const [status, setStatus] = useState('loading');
    const [error, setError] = useState('');
    const requestSequence = useRef(0);
    const optionsLoaded = useRef(false);

    const load = useCallback(async ({
        search = appliedSearch,
        requestedPage = page,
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
                    search: normalizePersonalNumberSearch(search.trim(), { mixed: true }),
                    status: 'ALL',
                    page: requestedPage,
                    limit: PAGE_LIMIT
                }, { signal }),
                optionsLoaded.current
                    ? Promise.resolve(null)
                    : userManagementService.options({ signal })
            ]);

            if (sequence !== requestSequence.current) return;

            setUsers(result.items);
            setLoadedSearch(normalizePersonalNumberSearch(search.trim(), { mixed: true }));
            setPagination(
                result.pagination || {
                    ...emptyPagination,
                    page: requestedPage
                }
            );

            if (nextOptions) {
                setOptions(nextOptions);
                optionsLoaded.current = true;
            }

            setStatus('ready');
        } catch (loadError) {
            if (
                loadError?.name === 'AbortError'
                || sequence !== requestSequence.current
            ) return;

            setError(loadError?.message || 'לא ניתן לטעון משתמשים.');
            setStatus('error');
        }
    }, [appliedSearch, page]);

    useEffect(() => {
        const controller = new AbortController();

        load({
            requestedPage: page,
            signal: controller.signal
        });

        return () => controller.abort();
    }, [load, page]);

    useEffect(() => subscribeUserManagementRealtime({
        onInvalidate: () => load({ requestedPage: page })
    }), [load, page]);

    const replaceUser = useCallback((user) => {
        if (!user?.id) return;

        // A list requested before this confirmed write must not replace its result.
        requestSequence.current += 1;
        setStatus('ready');
        setError('');

        setUsers((current) => {
            const exists = current.some((item) => item.id === user.id);

            if (!exists) {
                return [user, ...current];
            }

            return current.map((item) => (
                item.id === user.id ? user : item
            ));
        });
    }, []);

    const refreshUser = useCallback(async (userId) => {
        const user = await userManagementService.getManagedUser(userId);
        replaceUser(user);
        return user;
    }, [replaceUser]);

    const createUser = async (payload) => {
        const user = await userManagementService.createManagedUser(payload);

        replaceUser(user);

        setPagination((current) => ({
            ...current,
            totalItems: current.totalItems + 1,
            totalPages: Math.max(
                1,
                Math.ceil((current.totalItems + 1) / PAGE_LIMIT)
            )
        }));

        return user;
    };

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
                        / PAGE_LIMIT
                    )
                )
            }));
            return result;
        }

        replaceUser(result);
        return result;
    };

    const updatePrimary = async (userId, payload) => {
        const current = users.find((user) => user.id === userId)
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

    const updateUserProfile = async (userId, updates) => {
        const current = users.find((user) => user.id === userId)
            || await refreshUser(userId);

        if (!current) {
            throw new Error('המשתמש לא נמצא.');
        }

        const updated = await userManagementService.updateUser(
            current,
            updates
        );

        replaceUser(updated);
        return updated;
    };

    const deleteUser = async (userId, confirmationToken) => {
        const result = await userManagementService.deleteManagedUser(userId, confirmationToken);
        // Only a committed, confirmed deletion may remove the canonical record locally.
        requestSequence.current += 1;
        setUsers((current) => current.filter((user) => user.id !== result.userId));
        setPagination((current) => ({
            ...current,
            totalItems: Math.max(0, current.totalItems - 1),
            totalPages: Math.ceil(Math.max(0, current.totalItems - 1) / PAGE_LIMIT)
        }));
        setError('');
        setStatus('ready');
        return result;
    };

    const search = async (input = query) => {
        const nextSearch = normalizePersonalNumberSearch((typeof input === 'string' ? input : query).trim(), { mixed: true });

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

    const filteredUsers = useMemo(() => users, [users]);

    return {
        users,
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
        pagination,
        goToPage,
        createUser,
        updateUserProfile,
        updatePrimary,
        addAssignment,
        updateAssignment: async () => {},
        removeAssignment,
        deletionPreview: (userId) => userManagementService.deletionPreview(userId),
        deleteUser
    };
};
