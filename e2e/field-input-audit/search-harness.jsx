import React from 'react';
import { createRoot } from 'react-dom/client';
import UserManagementPage from '../../src/pages/UserManagementPage/UserManagementPage.jsx';
import UsersPermissionsTab from '../../src/features/superAdmin/components/UsersPermissionsTab.jsx';
import '../../src/styles.css';
const admin = new URLSearchParams(location.search).has('admin');
createRoot(document.getElementById('root')).render(<div style={{ height: '100vh' }}>{admin ? <UsersPermissionsTab data={{ users: { kpis: [] } }} /> : <UserManagementPage />}</div>);
