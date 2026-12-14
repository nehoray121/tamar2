import { authenticatedHttpClient, acceptWindowsSession, getWindowsSessionToken } from '../../tickets/boards/api/authenticatedHttpClient.js';
import { getApiBaseUrl } from '../../../config/runtimeConfiguration.js';

const isLoopback = hostname => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

const allowsSharePointCompatibility = state => state.authenticationMode === 'sharepoint_personal_number'
    && typeof window !== 'undefined' && isLoopback(window.location.hostname)
    && isLoopback(new URL(getApiBaseUrl()).hostname);

export const emptyOrganizationHierarchy = () => ({
    systems: [],
    environments: [],
    subEnvironments: [],
    rooms: []
});

const idOf = (value) => String(value?.id || value?._id || value || '');
const idSet = (values = []) => new Set(values.map(idOf).filter(Boolean));
const isAllowed = (access, allowed, value) => Boolean(access.global || allowed.has(idOf(value)));

const normalizeEntity = (entity, lineage = {}) => ({
    id: idOf(entity),
    backendId: idOf(entity),
    key: entity?.key || '',
    name: entity?.name || '',
    isActive: true,
    ...lineage
});

export const createRuntimeOrganizationApi = (request = authenticatedHttpClient, { timeoutMs = 15000 } = {}) => {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new TypeError('Authentication deadline must be positive');
    const requestOptions = async (params, signal) => {
        const search = new URLSearchParams(
            Object.entries(params || {}).filter(([, value]) => Boolean(value))
        );
        const response = await request(
            `/api/access-request-options${search.size ? `?${search.toString()}` : ''}`,
            { signal, notifyOnError: false }
        );
        return response.data || {};
    };

    const loadContext = async ({ signal, personalNumber, sharePointProof, requireVerifiedIdentity, windowsAuthentication, onAccessDecision } = {}) => {
        const authOptions = {
            signal,
            notifyOnError: false,
            ...(windowsAuthentication ? { method: 'POST' }
                : personalNumber === undefined ? {} : { method: 'POST', body: { personalNumber } })
        };
        let authentication;
        const previousToken = windowsAuthentication && getWindowsSessionToken();
        try {
            const authenticate = () => previousToken
                ? request('/api/auth/renew', { ...authOptions, rawBody: previousToken, headers: { 'Content-Type': 'text/plain' } })
                : request('/api/auth/me', authOptions);
            const locks = windowsAuthentication && globalThis.navigator?.locks;
            authentication = locks
                ? await locks.request('tamar:windows-session', signal ? { signal } : {}, authenticate)
                : await authenticate();
        } catch (error) {
            if (windowsAuthentication || sharePointProof == null || !requireVerifiedIdentity
                || !['SHAREPOINT_SESSION_REQUIRED', 'ACCOUNT_SESSION_REVOKED', 'IDENTITY_PERSONAL_NUMBER_MISMATCH'].includes(error.code)
                || typeof window === 'undefined' || window.location.origin !== getApiBaseUrl()) throw error;
            authentication = await request('/api/auth/sharepoint/exchange', {
                ...authOptions, body: { personalNumber, proof: sharePointProof }
            });
        }
        const { accessToken, ...authState } = authentication.data || {};
        const verifiedSession = windowsAuthentication && authState.authenticationMode === 'verified_personal_number';
        if (windowsAuthentication && !verifiedSession && (authState.authenticationMode !== 'windows' || previousToken || accessToken)) {
            throw Object.assign(new Error('Windows identity was not verified'), { code: 'WINDOWS_AUTHENTICATION_REQUIRED', status: 401 });
        }
        if (requireVerifiedIdentity && authState.identityAssurance === 'client-asserted'
            && !allowsSharePointCompatibility(authState)) {
            throw Object.assign(new Error('Organizational identity was not verified'), { code: 'AUTHENTICATION_REQUIRED', status: 401 });
        }
        if (!['AUTHORIZED', 'ACCESS_REQUIRED', 'ACCESS_REQUEST_PENDING'].includes(authState.status)) {
            throw Object.assign(new Error('Invalid access decision'), { code: 'API_INVALID_RESPONSE' });
        }
        signal?.throwIfAborted();
        if (verifiedSession) acceptWindowsSession({ ...authState, accessToken }, previousToken);
        onAccessDecision?.(authState);

        if (authState.status !== 'AUTHORIZED') {
            return { authState, hierarchy: emptyOrganizationHierarchy() };
        }

        const access = authState.effectiveAccess || {};
        const allowedSystems = idSet(access.systemIds);
        const allowedEnvironments = idSet(access.environmentIds);
        const allowedSubEnvironments = idSet(access.subEnvironmentIds);
        const allowedRooms = idSet(access.roomIds);
        const rootOptions = await requestOptions({}, signal);
        const systems = (rootOptions.systems || [])
            .filter((system) => allowedSystems.has(idOf(system)))
            .map((system) => normalizeEntity(system));

        const environmentGroups = await Promise.all(systems.map(async (system) => {
            const options = await requestOptions({ systemId: system.id }, signal);
            return (options.environments || [])
                .filter((environment) => isAllowed(access, allowedEnvironments, environment))
                .map((environment) => normalizeEntity(environment, { systemId: system.id, ou: typeof environment.ou === 'string' ? environment.ou : null }));
        }));
        const environments = environmentGroups.flat();

        const subEnvironmentGroups = await Promise.all(environments.map(async (environment) => {
            const options = await requestOptions({
                systemId: environment.systemId,
                environmentId: environment.id
            }, signal);
            return (options.subEnvironments || [])
                .filter((subEnvironment) => isAllowed(access, allowedSubEnvironments, subEnvironment))
                .map((subEnvironment) => normalizeEntity(subEnvironment, {
                    systemId: environment.systemId,
                    environmentId: environment.id
                }));
        }));
        const subEnvironments = subEnvironmentGroups.flat();

        const roomGroups = await Promise.all(subEnvironments.map(async (subEnvironment) => {
            const options = await requestOptions({
                systemId: subEnvironment.systemId,
                environmentId: subEnvironment.environmentId,
                subEnvironmentId: subEnvironment.id
            }, signal);
            return (options.rooms || [])
                .filter((room) => isAllowed(access, allowedRooms, room))
                .map((room) => normalizeEntity(room, {
                    systemId: subEnvironment.systemId,
                    environmentId: subEnvironment.environmentId,
                    subEnvironmentId: subEnvironment.id
                }));
        }));
        const rooms = roomGroups.flat();

        return {
            authState,
            hierarchy: {
                systems,
                environments,
                subEnvironments,
                rooms
            }
        };
    };

    return async ({ signal, personalNumber, sharePointProof, requireVerifiedIdentity, windowsAuthentication, onAccessDecision } = {}) => {
        const controller = new AbortController();
        let timer, cancel;
        const aborted = () => signal?.reason || Object.assign(new Error('Authentication request aborted'), { name: 'AbortError' });
        if (signal?.aborted) throw aborted();
        const boundary = new Promise((_resolve, reject) => {
            cancel = () => { reject(aborted()); controller.abort(); };
            signal?.addEventListener('abort', cancel, { once: true });
            timer = setTimeout(() => {
                reject(Object.assign(new Error('Authentication request timed out'), { code: 'AUTH_REQUEST_TIMEOUT' }));
                controller.abort();
            }, timeoutMs);
        });
        try {
            // This includes token acquisition, response body and hierarchy.
            // A host provider that never settles cannot leave the gate loading.
            return await Promise.race([boundary, loadContext({ signal: controller.signal, personalNumber, sharePointProof, requireVerifiedIdentity, windowsAuthentication, onAccessDecision: decision => {
                if (!controller.signal.aborted) onAccessDecision?.(decision);
            } })]);
        } catch (error) {
            controller.abort();
            throw error;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
        }
    };
};

export const loadRuntimeOrganizationContext = createRuntimeOrganizationApi();
