import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  Database,
  ExternalLink,
  FileSpreadsheet,
  GraduationCap,
  Inbox,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  Settings,
  Sun,
  Ticket,
  Video,
  Wallet,
  X,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { api, getDashboardPath, getLoginPath, stripBasePath } from '../services/api';
import { resolveBranding } from '../utils/branding';
import { BrandMark } from '../components/BrandMark';

interface AdminLayoutProps {
  title: string;
  breadcrumb?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({ title, breadcrumb, actions, children }) => {
  const { route, navigate, user, setUser, darkMode, toggleDarkMode, hasPermission, toast, publicBundle } = useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const dashboardPath = getDashboardPath();

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  const navItems = [
    { path: dashboardPath, label: 'Dashboard', icon: BarChart3, show: true },
    { path: '/enquiries/', label: 'Enquiries', icon: Inbox, show: hasPermission('enquiries.view') || hasPermission('enquiries.view_assigned') },
    { path: '/enrolments/', label: 'Student Enrolment', icon: GraduationCap, show: hasPermission('enrolments.view') || hasPermission('enrolments.view_assigned') },
    { path: '/fees/', label: 'Fee Management', icon: Wallet, show: hasPermission('fees.view') || hasPermission('fees.configure') || hasPermission('fees.collect') || hasPermission('fees.reports') },
    { path: '/coupons/', label: 'Coupons & Referrals', icon: Ticket, show: hasPermission('coupons.view') || hasPermission('coupons.assign') || hasPermission('coupons.manage') || hasPermission('referrals.view') || hasPermission('referrals.manage') },
    { path: '/followups/', label: 'Follow-ups', icon: CalendarClock, show: hasPermission('followups.manage') },
    { path: '/calendar/', label: 'Calendar', icon: CalendarDays, show: hasPermission('calendar.manage') || hasPermission('enquiries.view') || hasPermission('enquiries.view_assigned') },
    { path: '/meetings/', label: 'Meets & Sessions', icon: Video, show: hasPermission('meetings.manage') || hasPermission('calendar.manage') },
    { path: '/tasks/', label: 'Tasks & Reminders', icon: CheckSquare, show: hasPermission('tasks.manage') || hasPermission('calendar.manage') },
    { path: '/templates/', label: 'Templates & Rules', icon: MessageSquareText, show: hasPermission('templates.manage') },
    { path: '/courses/', label: 'Courses & Statuses', icon: BookOpen, show: hasPermission('courses.manage') || hasPermission('statuses.manage') },
    { path: '/reports/', label: 'Reports & Import', icon: FileSpreadsheet, show: hasPermission('reports.export') || hasPermission('reports.import') || hasPermission('reports.view') },
    { path: '/settings/', label: 'Settings', icon: Settings, show: hasPermission('settings.manage') || hasPermission('branding.manage') || hasPermission('users.manage') },
    { path: '/diagnostics/', label: 'Database Diagnostics', icon: Database, show: hasPermission('diagnostics.view') },
  ].filter((i) => i.show);

  const handleLogout = async () => {
    let redirectTarget = getLoginPath();
    try {
      const res = await api.logout();
      if (res?.data?.redirect_path) {
        redirectTarget = res.data.redirect_path;
      }
    } catch {
      // Clear local session state regardless
    }
    setUser(null);
    toast('info', 'Signed Out', 'Your administrator session has ended.');
    navigate(redirectTarget, { replace: true });
  };

  const branding = resolveBranding(publicBundle);

  const isActive = (path: string) => {
    const clean = stripBasePath(path);
    const dashClean = stripBasePath(dashboardPath);
    if (clean === dashClean) return route === dashClean || route === '/admin' || route === '/admin/dashboard' || route === '/dashboard';
    const shortPath = clean.replace(/^\/admin/, '');
    const adminPath = `/admin${shortPath}`;
    return (
      route === shortPath ||
      route.startsWith(`${shortPath}/`) ||
      route === adminPath ||
      route.startsWith(`${adminPath}/`)
    );
  };

  return (
    <div className="min-h-screen flex overflow-x-hidden bg-slate-50 text-slate-800 dark:bg-slate-950 dark:text-slate-200">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0 dark:border-slate-800 dark:bg-slate-900 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              navigate(dashboardPath);
              setSidebarOpen(false);
            }}
            className="flex min-w-0 flex-1 items-center text-left focus:outline-none"
          >
            <BrandMark branding={branding} variant="sidebar" />
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <button
                key={item.path}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  navigate(item.path);
                  setSidebarOpen(false);
                }}
                className={`flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-blue-50 text-[var(--crm-primary)] dark:bg-blue-950/40 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 dark:border-slate-800 space-y-3">
          <button
            type="button"
            onClick={() => {
              navigate('/');
              setSidebarOpen(false);
            }}
            className="flex min-h-[40px] w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>Public Enquiry Form</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </button>

          {user && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{user.full_name}</p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">{user.role_name}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign Out"
                aria-label="Sign Out"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              aria-expanded={sidebarOpen}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 lg:hidden dark:border-slate-700 dark:text-slate-300"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {branding.crmName} {breadcrumb ? `/ ${breadcrumb}` : `/ ${title}`}
              </div>
              <h1 className="text-base font-bold text-slate-900 dark:text-white truncate">{title}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {actions}
            <button
              type="button"
              onClick={toggleDarkMode}
              aria-label="Toggle light or dark theme"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
};
