import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { ThemeProvider } from '../../tamar-front/src/features/theme/ThemeContext.jsx';
import { configureAccessTokenProvider } from '../../tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js';
import SuperAdminPage from '../../tamar-front/src/pages/SuperAdminPage/SuperAdminPage.jsx';
import AppDialogViewport from '../../tamar-front/src/components/common/AppDialogViewport.jsx';
import '../../tamar-front/src/styles.css';
import '../../tamar-front/src/responsiveTypography.css';

configureAccessTokenProvider(async () => 'synthetic-super-admin-ui');
createRoot(document.getElementById('root')).render(
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ThemeProvider><div style={{ height: '100dvh' }}><SuperAdminPage /><AppDialogViewport /></div></ThemeProvider>
    </HashRouter>
);
