import React from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { PublicEnquiryPage } from './pages/PublicEnquiryPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { DashboardPage } from './pages/admin/DashboardPage';
import { EnquiriesPage } from './pages/admin/EnquiriesPage';
import { EnquiryDetailPage } from './pages/admin/EnquiryDetailPage';
import { FollowupsPage } from './pages/admin/FollowupsPage';
import { CoursesPage } from './pages/admin/CoursesPage';
import { ReportsImportPage } from './pages/admin/ReportsImportPage';
import { SettingsPage } from './pages/admin/SettingsPage';
import { DiagnosticsPage } from './pages/admin/DiagnosticsPage';

const RouterView: React.FC = () => {
  const { route, user, authLoading } = useApp();

  if (route === '/admin/login') {
    if (user) return <DashboardPage />;
    return <AdminLoginPage />;
  }

  if (route === '/admin' || route.startsWith('/admin/')) {
    if (authLoading) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
          Verifying administrator session...
        </div>
      );
    }
    if (!user) {
      return <AdminLoginPage />;
    }

    const detailMatch = route.match(/^\/admin\/enquiries\/(\d+)$/);
    if (detailMatch) {
      return <EnquiryDetailPage enquiryId={Number(detailMatch[1])} />;
    }
    if (route === '/admin/enquiries') return <EnquiriesPage />;
    if (route === '/admin/followups') return <FollowupsPage />;
    if (route === '/admin/courses') return <CoursesPage />;
    if (route === '/admin/reports') return <ReportsImportPage />;
    if (route === '/admin/settings') return <SettingsPage />;
    if (route === '/admin/diagnostics') return <DiagnosticsPage />;
    return <DashboardPage />;
  }

  return <PublicEnquiryPage />;
};

export default function App() {
  return (
    <AppProvider>
      <RouterView />
    </AppProvider>
  );
}
