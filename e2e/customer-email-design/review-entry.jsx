// Browser test entry only. The actual SettingsPage and API client run unchanged.
import React from 'react';
import { createRoot } from 'react-dom/client';
import SettingsPage from '../../tamar-front/src/pages/SettingsPage/SettingsPage.jsx';
import { useSessionStore } from '../../tamar-front/src/store/session.store.js';
import { configureAccessTokenProvider } from '../../tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js';

const { roomId } = window.__EMAIL_REVIEW__;
configureAccessTokenProvider(() => window.__EMAIL_REVIEW__.token);
useSessionStore.setState({ selectedRoom: { id: roomId, backendId: roomId, name: 'חדר הדגמה' } });
createRoot(document.getElementById('root')).render(<SettingsPage />);
