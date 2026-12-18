import React, { Suspense, lazy, useEffect } from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getDashboardPath, getLoginPath, stripBasePath } from './services/api';
import { applyFavicon, buildRouteTitle, resolveBranding } from './utils/branding';
import { PublicEnquiryPage } from './pages/PublicEnquiryPage';
import { AdminLoginPage } from './pages/AdminLoginPage';

const DashboardPage = lazy(() =>
  import('./pages/admin/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const EnquiriesPage = lazy(() =>
  import('./pages/admin/EnquiriesPage').then((m) => ({ default: m.EnquiriesPage }))
);
const EnquiryDetailPage = lazy(() =>
  import('./pages/admin/EnquiryDetailPage').then((m) => ({ default: m.EnquiryDetailPage }))
);
const FollowupsPage = lazy(() =>
  import('./pages/admin/FollowupsPage').then((m) => ({ default: m.FollowupsPage }))
);
const CalendarPage = lazy(() =>
  import('./pages/admin/CalendarPage').then((m) => ({ default: m.CalendarPage }))
);
const MeetingsPage = lazy(() =>
  import('./pages/admin/MeetingsPage').then((m) => ({ default: m.MeetingsPage }))
);
const TasksPage = lazy(() =>
  import('./pages/admin/TasksPage').then((m) => ({ default: m.TasksPage }))
);
const TemplatesPage = lazy(() =>
  import('./pages/admin/TemplatesPage').then((m) => ({ default: m.TemplatesPage }))
);
const CoursesPage = lazy(() =>
  import('./pages/admin/CoursesPage').then((m) => ({ default: m.CoursesPage }))
);
const ReportsImportPage = lazy(() =>
  import('./pages/admin/ReportsImportPage').then((m) => ({ default: m.ReportsImportPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/admin/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const DiagnosticsPage = lazy(() =>
  import('./pages/admin/DiagnosticsPage').then((m) => ({ default: m.DiagnosticsPage }))
);
const EnrolmentsPage = lazy(() =>
  import('./pages/admin/EnrolmentsPage').then((m) => ({ default: m.EnrolmentsPage }))
);
const StudentProfilePage = lazy(() =>
  import('./pages/admin/StudentProfilePage').then((m) => ({ default: m.StudentProfilePage }))
);
const FeesPage = lazy(() =>
  import('./pages/admin/FeesPage').then((m) => ({ default: m.FeesPage }))
);
const CouponsReferralsPage = lazy(() =>
  import('./pages/admin/CouponsReferralsPage').then((m) => ({ default: m.CouponsReferralsPage }))
);
const MultiUserProfilePage = lazy(() =>
  import('./pages/admin/MultiUserProfilePage').then((m) => ({ default: m.MultiUserProfilePage }))
);
const StudentRegistrationPage = lazy(() =>
  import('./pages/StudentRegistrationPage').then((m) => ({ default: m.StudentRegistrationPage }))
);

const RouteLoadingFallback: React.FC = () => (
  <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-sm font-medium text-slate-600 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
      <span
        aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-[var(--crm-primary)] dark:border-slate-700"
      />
      <span>Loading workspace module…</span>
    </div>
  </div>
);

const PROTECTED_SHORT_PREFIXES = [
  '/dashboard',
  '/enquiries',
  '/enrolments',
  '/fees',
  '/coupons',
  '/followups',
  '/calendar',
  '/meetings',
  '/tasks',
  '/templates',
  '/courses',
  '/counsellors',
  '/reports',
  '/staff-profiles',
  '/settings',
  '/diagnostics',
];

function isProtectedShortRoute(route: string): boolean {
  return PROTECTED_SHORT_PREFIXES.some((prefix) => route === prefix || route.startsWith(`${prefix}/`));
}

const RouterView: React.FC = () => {
  const { route, navigate, user, authLoading, publicBundle } = useApp();
  const loginPath = getLoginPath();
  const dashboardPath = getDashboardPath();
  const normalizedLoginRoute = stripBasePath(loginPath);

  useEffect(() => {
    const resolved = resolveBranding(publicBundle);
    document.title = buildRouteTitle(route, resolved, normalizedLoginRoute);
    applyFavicon(resolved.faviconUrl);
  }, [normalizedLoginRoute, publicBundle, route]);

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
    if (user) {
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <DashboardPage />
        </Suspense>
      );
    }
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
    const enrolmentDetailMatch = route.match(/^\/(?:admin\/)?enrolments\/(\d+)$/);
    let content: React.ReactNode = <DashboardPage />;
    if (detailMatch) {
      content = <EnquiryDetailPage enquiryId={Number(detailMatch[1])} />;
    } else if (enrolmentDetailMatch) {
      content = <StudentProfilePage enrolmentId={Number(enrolmentDetailMatch[1])} />;
    } else if (route === '/admin/enrolments' || route === '/enrolments') {
      content = <EnrolmentsPage />;
    } else if (route === '/admin/fees' || route === '/fees') {
      content = <FeesPage />;
    } else if (route === '/admin/coupons' || route === '/coupons') {
      content = <CouponsReferralsPage />;
    } else if (route === '/admin/enquiries' || route === '/enquiries') {
      content = <EnquiriesPage />;
    } else if (route === '/admin/followups' || route === '/followups') {
      content = <FollowupsPage />;
    } else if (route === '/admin/calendar' || route === '/calendar') {
      content = <CalendarPage />;
    } else if (route === '/admin/meetings' || route === '/meetings') {
      content = <MeetingsPage />;
    } else if (route === '/admin/tasks' || route === '/tasks') {
      content = <TasksPage />;
    } else if (route === '/admin/templates' || route === '/templates') {
      content = <TemplatesPage />;
    } else if (route === '/admin/courses' || route === '/courses') {
      content = <CoursesPage />;
    } else if (route === '/admin/counsellors' || route === '/counsellors') {
      content = <SettingsPage initialTab="users" />;
    } else if (route === '/admin/reports' || route === '/reports') {
      content = <ReportsImportPage />;
    } else if (route === '/admin/staff-profiles' || route === '/staff-profiles') {
      content = <MultiUserProfilePage />;
    } else if (route === '/admin/settings' || route === '/settings') {
      content = <SettingsPage />;
    } else if (route === '/admin/diagnostics' || route === '/diagnostics') {
      content = <DiagnosticsPage />;
    }

    return <Suspense fallback={<RouteLoadingFallback />}>{content}</Suspense>;
  }

  const studentPortalMatch = route.match(/^\/student-registration(?:\/([^/]+))?\/?$/);
  if (studentPortalMatch) {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <StudentRegistrationPage token={studentPortalMatch[1] ? decodeURIComponent(studentPortalMatch[1]) : ''} />
      </Suspense>
    );
  }

  const referralOfferMatch = route.match(/^\/admission-offer\/([^/]+)\/?$/);
  if (referralOfferMatch) {
    return <PublicEnquiryPage referralCode={decodeURIComponent(referralOfferMatch[1])} />;
  }

  if (route === '/admission-application' || route.startsWith('/admission-application/')) {
    const tokenParam =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('token') || '' : '';
    return <PublicEnquiryPage applicationToken={tokenParam} />;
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
