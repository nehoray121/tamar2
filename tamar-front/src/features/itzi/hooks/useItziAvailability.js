import { useEffect, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { itziApi } from '../api/itziApi.js';
import { subscribeItziRealtime } from '../../tickets/boards/realtime/boardSocket.js';

export const useItziAvailability = () => {
    const room = useSessionStore(state => state.selectedRoom);
    const authStatus = useSessionStore(state => state.authStatus);
    const roomId = String(room?.backendId || room?.id || '');
    // The availability endpoint is manager-only. Avoid probing it on each
    // realtime invalidation for an ordinary room member.
    const manager = useSessionStore(state => Boolean(!Array.isArray(state.memberships) || state.capabilities?.manageSystem ||
        state.memberships?.some(m => m.role === 'SUPER_ADMIN' ||
            (m.role === 'ROOM_MANAGER' && String(m.roomId || m.scopeId) === roomId) ||
            (m.role === 'ENVIRONMENT_ADMIN' && (!room?.environmentId || String(m.environmentId || m.scopeId) === String(room.environmentId))) ||
            (m.role === 'SYSTEM_ADMIN' && (!room?.subEnvironmentId || String(m.subEnvironmentId || m.scopeId) === String(room.subEnvironmentId))))));
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState({ roomId: '', status: 'idle', enabled: false, pendingCount: null, error: null });
    useEffect(() => {
        const eligible = manager && authStatus === 'authenticated' && /^[a-f0-9]{24}$/i.test(roomId);
        setState({ roomId, status: eligible ? 'loading' : 'idle', enabled: false, pendingCount: null, error: null });
        if (!eligible) return undefined;
        let disposed = false, knownUnavailable = false;
        let controller;
        const refresh = async () => {
            controller?.abort();
            controller = new AbortController();
            const signal = controller.signal;
            try {
                const response = await itziApi.getAvailability({ roomId, signal });
                if (disposed || signal.aborted) return;
                knownUnavailable = response.data.enabled !== true;
                setState({ roomId, ...response.data, status: 'ready', lastVerified: true, error: null });
            } catch (error) {
                if (disposed || signal.aborted) return;
                const authorityLost = [401, 403, 404].includes(error.status) || error.code === 'AUTH_TOKEN_UNAVAILABLE';
                if (authorityLost) knownUnavailable = true;
                setState(previous => ({ ...previous, roomId, status: 'error', pendingCount: null, error,
                    ...(authorityLost ? { enabled: false, lastVerified: false } : {}) }));
            }
        };
        refresh();
        const unsubscribe = subscribeItziRealtime({ roomId, pollWhenDisconnected: false, onInvalidate: refresh });
        const timer = setInterval(() => { if (!knownUnavailable && document.visibilityState !== 'hidden') refresh(); }, 30000);
        return () => { disposed = true; controller?.abort(); clearInterval(timer); unsubscribe(); };
    }, [roomId, authStatus, revision, manager]);
    return { ...(state.roomId === roomId ? state : { status: 'loading', enabled: false, pendingCount: null, error: null }), retry: () => setRevision(value => value + 1) };
};
