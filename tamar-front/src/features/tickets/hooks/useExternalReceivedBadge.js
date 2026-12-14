import { useEffect, useState } from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import { ticketBoardsApi } from '../boards/api/ticketBoardsApi.js';
import { BOARD_TYPES } from '../boards/domain/boardTypes.js';
import {
    subscribeBoardRealtime
} from '../boards/realtime/boardSocket.js';

const objectIdPattern = /^[0-9a-f]{24}$/iu;

export const useExternalReceivedBadge = () => {
    const selectedRoom = useSessionStore((state) => state.selectedRoom);
    const authStatus = useSessionStore((state) => state.authStatus);
    const actorId = useSessionStore((state) => state.currentUser?.id);
    const candidate = String(
        selectedRoom?.backendId || selectedRoom?.id || ''
    );
    const roomId = objectIdPattern.test(candidate) ? candidate : '';
    const [count, setCount] = useState(0);
    useEffect(() => {
        setCount(0);
        if (authStatus !== 'authenticated' || !roomId) return undefined;
        const controller = new AbortController();
        const { signal } = controller;
        let running = false;
        let refreshPending = false;

        async function load() {
            if (signal.aborted) return;
            if (running) {
                refreshPending = true;
                return;
            }
            running = true;
            refreshPending = false;
            try {
                const entries = await Promise.allSettled([
                    ticketBoardsApi.getBoardItems({
                        roomId,
                        boardType: BOARD_TYPES.EXTERNAL_RECEIVED,
                        query: {
                            page: 1,
                            limit: 1,
                            externalState: 'PENDING'
                        },
                        signal
                    }),
                    ticketBoardsApi.getBoardItems({
                        roomId,
                        boardType: BOARD_TYPES.EXTERNAL_RECEIVED,
                        query: {
                            page: 1,
                            limit: 1,
                            externalState: 'PROCESSING'
                        },
                        signal
                    })
                ]);

                if (signal.aborted) return;
                const rejected = entries.find(entry => entry.status === 'rejected');
                if (rejected) throw rejected.reason;
                const [pending, processing] = entries.map(entry => entry.value);
                setCount(
                    (Number(pending.data?.pagination?.totalItems) || 0)
                    + (Number(processing.data?.pagination?.totalItems) || 0)
                );
            } catch (error) {
                if ([401, 403, 404].includes(error?.status)
                    && !signal.aborted) {
                    setCount(0);
                }
            } finally {
                running = false;
                if (refreshPending && !signal.aborted) void load();
            }
        }
        void load();
        const unsubscribe = subscribeBoardRealtime({
            roomId,
            boardType: BOARD_TYPES.EXTERNAL_RECEIVED,
            onInvalidate: load
        });
        return () => {
            controller.abort();
            unsubscribe?.();
        };
    }, [actorId, authStatus, roomId]);

    return count;
};
