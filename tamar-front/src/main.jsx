import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import HashNavigationBridge from './app/routing/HashNavigationBridge.jsx';
import App from './App.jsx';
import './styles.css';
import './responsiveTypography.css';
import './features/inquiries/components/timePicker.css';
import './features/inquiries/components/checkboxNotes.css';
import './features/settings/components/checkboxNotesSettings.css';

createRoot(document.getElementById('root')).render(
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <HashNavigationBridge />
        <App />
    </HashRouter>
);
