import React, { useEffect } from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getDashboardPath, getLoginPath, stripBasePath } from './services/api';
import { PublicEnquiryPage } from './pages/PublicEnquiryPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { DashboardPage } from './pages/admin/DashboardPage';
import { EnquiriesPage } from './pages/admin/EnquiriesPage';
import { EnquiryDetailPage } from './pages/admin/EnquiryDetailPage';
import { FollowupsPage } from './pages/admin/FollowupsPage';
import { CalendarPage } from './pages/admin/CalendarPage';
import { MeetingsPage } from './pages/admin/MeetingsPage';
import { TasksPage } from './pages/admin/TasksPage';
import { TemplatesPage } from './pages/admin/TemplatesPage';
import { CoursesPage } from './pages/admin/CoursesPage';
import { ReportsImportPage } from './pages/admin/ReportsImportPage';
import { SettingsPage } from './pages/admin/SettingsPage';
import { DiagnosticsPage } from './pages/admin/DiagnosticsPage';

const PROTECTED_SHORT_PREFIXES = [
  '/dashboard',
  '/enquiries',
  '/followups',
  '/calendar',
  '/meetings',
  '/tasks',
  '/templates',
  '/courses',
  '/counsellors',
  '/reports',
  '/settings',
  '/diagnostics',
];

function isProtectedShortRoute(route: string): boolean {
  return PROTECTED_SHORT_PREFIXES.some((prefix) => route === prefix || route.startsWith(`${prefix}/`));
}

const RouterView: React.FC = () => {
  const { route, navigate, user, authLoading } = useApp();
  const loginPath = getLoginPath();
  const dashboardPath = getDashboardPath();
  const normalizedLoginRoute = stripBasePath(loginPath);

  const isLoginRoute =
    route === normalizedLoginRoute ||
    route === '/login' ||
    route === '/login.php' ||
    route === '/admin/login';
  const isAdminRoute =
    !isLoginRoute && (route === '/admin' || route.startsWith('/admin/') || isProtectedShortRoute(route));

  useEffect(() => {
    if (authLoading) return;

    // Redirect already-authenticated users away from login to /dashboard/
    if (isLoginRoute && user) {
      navigate(dashboardPath, { replace: true });
      return;
    }

    // Normalize legacy /admin/login URL to canonical /login/
    if (route === '/admin/login' && !user) {
      navigate(loginPath, { replace: true });
      return;
    }

    // Redirect logged-out users attempting to open any protected page to /login/
    if (isAdminRoute && !user) {
      navigate(loginPath, { replace: true });
      return;
    }

    // Normalize bare /admin to /dashboard/
    if (user && route === '/admin') {
      navigate(dashboardPath, { replace: true });
    }
  }, [authLoading, dashboardPath, isAdminRoute, isLoginRoute, loginPath, navigate, route, user]);

  if (isLoginRoute) {
    if (authLoading) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
          Verifying administrator session...
        </div>
      );
    }
    if (user) return <DashboardPage />;
    return <AdminLoginPage />;
  }

  if (isAdminRoute) {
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

    const detailMatch = route.match(/^\/(?:admin\/)?enquiries\/(\d+)$/);
    if (detailMatch) {
      return <EnquiryDetailPage enquiryId={Number(detailMatch[1])} />;
    }
    if (route === '/admin/enquiries' || route === '/enquiries') return <EnquiriesPage />;
    if (route === '/admin/followups' || route === '/followups') return <FollowupsPage />;
    if (route === '/admin/calendar' || route === '/calendar') return <CalendarPage />;
    if (route === '/admin/meetings' || route === '/meetings') return <MeetingsPage />;
    if (route === '/admin/tasks' || route === '/tasks') return <TasksPage />;
    if (route === '/admin/templates' || route === '/templates') return <TemplatesPage />;
    if (route === '/admin/courses' || route === '/courses') return <CoursesPage />;
    if (route === '/admin/counsellors' || route === '/counsellors') return <SettingsPage initialTab="users" />;
    if (route === '/admin/reports' || route === '/reports') return <ReportsImportPage />;
    if (route === '/admin/settings' || route === '/settings') return <SettingsPage />;
    if (route === '/admin/diagnostics' || route === '/diagnostics') return <DiagnosticsPage />;
    return <DashboardPage />;
  }

  return <PublicEnquiryPage />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <RouterView />
      </AppProvider>
    </ErrorBoundary>
  );
}
