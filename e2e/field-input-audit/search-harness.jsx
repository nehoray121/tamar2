import React from 'react';
import { createRoot } from 'react-dom/client';
import UserManagementPage from '../../tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx';
import UsersPermissionsTab from '../../tamar-front/src/features/superAdmin/components/UsersPermissionsTab.jsx';
import '../../tamar-front/src/features/auth/local/localDevelopmentAuth.js';
import '../../tamar-front/src/styles.css';
const admin = new URLSearchParams(location.search).has('admin');
createRoot(document.getElementById('root')).render(<div style={{ height: '100vh' }}>{admin ? <UsersPermissionsTab data={{ users: { kpis: [] } }} /> : <UserManagementPage />}</div>);
