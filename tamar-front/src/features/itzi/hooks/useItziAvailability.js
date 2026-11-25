import { useEffect, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { itziApi } from '../api/itziApi.js';
import { subscribeItziRealtime } from '../../tickets/boards/realtime/boardSocket.js';

export const useItziAvailability = () => {
    const room = useSessionStore(state => state.selectedRoom);
    const authStatus = useSessionStore(state => state.authStatus);
    const roomId = String(room?.backendId || room?.id || '');
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState({ roomId: '', status: 'idle', enabled: false, pendingCount: null, error: null });
    useEffect(() => {
        const eligible = authStatus === 'authenticated' && /^[a-f0-9]{24}$/i.test(roomId);
        setState({ roomId, status: eligible ? 'loading' : 'idle', enabled: false, pendingCount: null, error: null });
        if (!eligible) return undefined;
        let disposed = false;
        let controller;
        const refresh = async () => {
            controller?.abort();
            controller = new AbortController();
            const signal = controller.signal;
            try {
                const response = await itziApi.getAvailability({ roomId, signal });
                if (!disposed && !signal.aborted) setState({ roomId, ...response.data, status: 'ready', lastVerified: true, error: null });
            } catch (error) {
                if (disposed || signal.aborted) return;
                setState(previous => ({ ...previous, roomId, status: 'error', pendingCount: null, error,
                    ...([401, 403, 404].includes(error.status) || error.code === 'AUTH_TOKEN_UNAVAILABLE' ? { enabled: false, lastVerified: false } : {}) }));
            }
        };
        refresh();
        const unsubscribe = subscribeItziRealtime({ roomId, onInvalidate: refresh });
        const timer = setInterval(() => { if (document.visibilityState !== 'hidden') refresh(); }, 30000);
        return () => { disposed = true; controller?.abort(); clearInterval(timer); unsubscribe(); };
    }, [roomId, authStatus, revision]);
    return { ...(state.roomId === roomId ? state : { status: 'loading', enabled: false, pendingCount: null, error: null }), retry: () => setRevision(value => value + 1) };
};
