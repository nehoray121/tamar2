import React from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { approvedRouteLocation, VIEW_PATHS } from './routing/tamarNavigation.js';
import DashboardPage from '../pages/DashboardPage/DashboardPage.jsx';
import ExternalInquiriesPage from '../pages/ExternalInquiriesPage/ExternalInquiriesPage.jsx';
import HierarchyPage from '../pages/HierarchyPage/HierarchyPage.jsx';
import InquiryHistoryPage from '../pages/InquiryHistoryPage/InquiryHistoryPage.jsx';
import MyTasksPage from '../pages/MyTasksPage/MyTasksPage.jsx';
import NewInquiryPage from '../pages/NewInquiryPage/NewInquiryPage.jsx';
import OpenInquiriesPage from '../pages/OpenInquiriesPage/OpenInquiriesPage.jsx';
import IntakeRequestsPage from '../pages/IntakeRequestsPage/IntakeRequestsPage.jsx';
import SettingsPage from '../pages/SettingsPage/SettingsPage.jsx';
import SuperAdminPage from '../pages/SuperAdminPage/SuperAdminPage.jsx';
import UserManagementPage from '../pages/UserManagementPage/UserManagementPage.jsx';
import AccessRequestsPage from '../pages/AccessRequestsPage/AccessRequestsPage.jsx';

const ForbiddenState = ({ title = 'אין הרשאה', message }) => (
    <div
        className="inquiry-page-surface flex h-full items-center justify-center p-6"
        dir="rtl"
    >
        <section
            role="alert"
            className="max-w-lg rounded-2xl border border-red-300/40 bg-red-500/10 p-6 text-center"
        >
            <h1 className="text-xl font-black text-[var(--color-text-primary)]">
                {title}
            </h1>
            <p className="mt-2 text-sm font-semibold text-[var(--color-text-secondary)]">
                {message}
            </p>
        </section>
    </div>
);

const ApprovedView = ({
    currentView,
    intakeAvailability,
    isSuperAdmin,
    canManageUsers,
    canManageSettings,
    onOpenEnvModal,
    onOpenUserManagement,
    onOpenAccessRequests,
    onOpenLearning,
    onRoomSelect,
    dashboardModeControl,
    guidedStep,
    guideRoom
}) => {
    switch (currentView) {
        case 'super_admin':
            return (isSuperAdmin || canManageUsers)
                ? <SuperAdminPage isSuperAdmin={isSuperAdmin} guidedTab={guidedStep?.tab} guidedScope={guidedStep && guideRoom ? {roomId:guideRoom.id,environmentId:guideRoom.environmentId,subEnvironmentId:guideRoom.subEnvironmentId} : null} />
                : (
                    <ForbiddenState
                        message="מרכז השליטה זמין למנהלים בלבד."
                    />
                );

        case 'access_requests':
            return <AccessRequestsPage />;

        case 'hierarchy':
            return (
                <HierarchyPage
                    onOpenEnvModal={onOpenEnvModal}
                    onOpenUserManagement={onOpenUserManagement}
                    onOpenAccessRequests={onOpenAccessRequests}
                    onOpenLearning={onOpenLearning}
                    guidedLevel={guidedStep?.tab}
                    onRoomSelect={onRoomSelect}
                />
            );

        case 'dashboard':
            return <DashboardPage modeControl={dashboardModeControl} guidedTab={guidedStep?.tab} />;

        case 'new_complaint':
            return <NewInquiryPage key={guidedStep ? 'guided' : 'working'} guidedStep={guidedStep} />;

        case 'my_tasks':
            return <MyTasksPage />;

        case 'open_complaints':
            return <OpenInquiriesPage />;

        case 'intake_requests':
            return intakeAvailability?.enabled ? <IntakeRequestsPage />
                : <p role="status" className="p-4">{intakeAvailability?.status === 'loading' ? 'בודק זמינות בחדר…' : 'התצוגה הזו אינה זמינה בחדר הנבחר.'}</p>;

        case 'history':
            return <InquiryHistoryPage />;

        case 'external':
            return <ExternalInquiriesPage />;

        case 'settings':
            return canManageSettings
                ? <SettingsPage guidedTab={guidedStep?.tab} />
                : (
                    <ForbiddenState
                        message="משתמש חדר רגיל אינו רשאי לשנות את הגדרות החדר."
                    />
                );

        case 'user_management':
            return canManageUsers
                ? <UserManagementPage />
                : (
                    <ForbiddenState
                        message="ניהול משתמשים זמין לבעלי תפקיד ניהולי בלבד."
                    />
                );

        default:
            return <DashboardPage />;
    }
};

// Render only the route approved by the existing server and draft guards.
export default function AppRoutes(props) {
    const location = useLocation();
    const approvedLocation = props.guidedStep ? { pathname: VIEW_PATHS[props.currentView], search: '', hash: '' }
        : approvedRouteLocation(props.currentView, location);
    return <Routes location={approvedLocation}>
        {Object.entries(VIEW_PATHS).map(([view, path]) => <Route key={view}
            path={view === 'super_admin' ? '/super-admin/*' : path}
            element={<ApprovedView {...props} currentView={view} />} />)}
        <Route path="*" element={<ApprovedView {...props} currentView="hierarchy" />} />
    </Routes>;
}
