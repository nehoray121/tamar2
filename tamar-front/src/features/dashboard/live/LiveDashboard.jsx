import React from 'react';
import { useSessionStore } from '../../../store/session.store.js';
import LiveBoard from './LiveBoard.jsx';
import { useLiveBoardData } from './useLiveBoardData.js';

function RoomLiveDashboard({ room, scopeKey, availability, modeControl, rooms, apiDown }) {
    const state = useLiveBoardData({ room, scopeKey, availability, rooms });
    return <LiveBoard {...state} apiDown={apiDown} modeControl={modeControl} onFullscreen={() => document.querySelector('.tamar-live-dashboard-main > .tamar-live-board-frame')?.requestFullscreen?.().catch(() => {})} />;
}

export default function LiveDashboard({ availability, modeControl, apiDown }) {
    const room = useSessionStore(state => state.selectedRoom);
    const userId = useSessionStore(state => state.currentUser?.id);
    const environmentId = useSessionStore(state => state.selectedEnvironment?.id);
    const memberships = useSessionStore(state => state.memberships);
    const capabilities = useSessionStore(state => state.capabilities);
    const rooms = useSessionStore(state => state.organizationHierarchy.rooms);
    // Token renewal returns fresh objects even when the authorized scope is identical.
    const scopeKey = JSON.stringify([userId, environmentId, room?.backendId || room?.id, memberships, capabilities]);
    return <RoomLiveDashboard key={scopeKey} room={room} scopeKey={scopeKey} availability={availability} modeControl={modeControl} rooms={rooms} apiDown={apiDown} />;
}
