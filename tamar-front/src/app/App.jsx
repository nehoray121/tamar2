import React from 'react';
import AppProviders from './AppProviders.jsx';
import AppShell from '../components/layout/AppShell.jsx';
import GlobalToastViewport from '../features/notifications/GlobalToastViewport.jsx';
import { useSessionStore } from '../store/session.store.js';

function App() {
    const userId = useSessionStore(state => state.currentUser?.id);
    return (
        <AppProviders>
            <AppShell />
            <GlobalToastViewport key={userId ?? 'unauthorized'} />
        </AppProviders>
    );
}

export default App;
