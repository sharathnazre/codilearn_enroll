import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  Database,
  ExternalLink,
  FileSpreadsheet,
  GraduationCap,
  Inbox,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
  Ticket,
  Users,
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

interface SubNavItem {
  id: string;
  label: string;
  path: string;
  show: boolean;
  isMatch: (route: string, searchParams: URLSearchParams) => boolean;
}

interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: React.FC<{ className?: string }>;
  show: boolean;
  children?: SubNavItem[];
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const SIDEBAR_COLLAPSE_KEY = 'crm_sidebar_collapsed';

function matchRoutePrefix(route: string, path: string, dashboardPath: string): boolean {
  const clean = stripBasePath(path.split('?')[0]);
  const dashClean = stripBasePath(dashboardPath);
  if (clean === dashClean) {
    return route === dashClean || route === '/admin' || route === '/admin/dashboard' || route === '/dashboard';
  }
  const shortPath = clean.replace(/^\/admin/, '');
  const adminPath = `/admin${shortPath}`;
  return (
    route === shortPath ||
    route.startsWith(`${shortPath}/`) ||
    route === adminPath ||
    route.startsWith(`${adminPath}/`)
  );
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({ title, breadcrumb, actions, children }) => {
  const { route, routeSearch, navigate, user, setUser, darkMode, toggleDarkMode, hasPermission, toast, publicBundle } =
    useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const dashboardPath = getDashboardPath();
  const isReadOnly = user?.role_slug === 'management_readonly';
  const searchParams = useMemo(() => new URLSearchParams(routeSearch), [routeSearch]);

  const defaultFeeTab = hasPermission('fees.view') || hasPermission('fees.reports') ? 'accounts' : 'structures';
  const canViewCoupons =
    hasPermission('coupons.view') ||
    hasPermission('coupons.manage') ||
    hasPermission('coupons.create') ||
    hasPermission('coupons.assign');
  const canViewReferrals =
    hasPermission('referrals.view') ||
    hasPermission('referrals.manage') ||
    hasPermission('referrals.reports') ||
    hasPermission('coupons.view');
  const canViewCouponReports =
    hasPermission('coupons.reports') ||
    hasPermission('referrals.reports') ||
    hasPermission('reports.view') ||
    hasPermission('coupons.view');
  const defaultCouponTab = canViewCoupons ? 'coupons' : canViewReferrals ? 'referrals' : 'reports';

  const navGroups: NavGroup[] = useMemo(() => {
    const groups: NavGroup[] = [
      {
        id: 'dashboard',
        label: 'Dashboard',
        items: [
          {
            id: 'dashboard',
            label: 'Dashboard',
            path: dashboardPath,
            icon: BarChart3,
            show: true,
          },
        ],
      },
      {
        id: 'admissions',
        label: 'Admissions',
        items: [
          {
            id: 'enquiries',
            label: 'Enquiries',
            path: '/enquiries/',
            icon: Inbox,
            show: hasPermission('enquiries.view') || hasPermission('enquiries.view_assigned'),
          },
          {
            id: 'enrolments',
            label: 'Student Enrolment',
            path: '/enrolments/',
            icon: GraduationCap,
            show: hasPermission('enrolments.view') || hasPermission('enrolments.view_assigned'),
          },
          {
            id: 'courses',
            label: 'Courses & Statuses',
            path: '/courses/',
            icon: BookOpen,
            show: hasPermission('courses.manage') || hasPermission('statuses.manage'),
          },
        ],
      },
      {
        id: 'finance',
        label: 'Finance & Offers',
        items: [
          {
            id: 'fees',
            label: 'Fee Management',
            path: '/fees/',
            icon: Wallet,
            show:
              hasPermission('fees.view') ||
              hasPermission('fees.configure') ||
              hasPermission('fees.collect') ||
              hasPermission('fees.reports') ||
              hasPermission('fees.discounts') ||
              hasPermission('fees.refunds'),
            children: [
              {
                id: 'fees-accounts',
                label: 'Fee Accounts & Balances',
                path: '/fees/?tab=accounts',
                show: hasPermission('fees.view') || hasPermission('fees.reports'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/fees/', dashboardPath) && (q.get('tab') || defaultFeeTab) === 'accounts',
              },
              {
                id: 'fees-dues',
                label: 'Installments & Overdue',
                path: '/fees/?tab=dues',
                show: hasPermission('fees.view') || hasPermission('fees.reports'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/fees/', dashboardPath) && q.get('tab') === 'dues',
              },
              {
                id: 'fees-adjustments',
                label: 'Discounts & Refunds',
                path: '/fees/?tab=adjustments',
                show: hasPermission('fees.view') || hasPermission('fees.discounts') || hasPermission('fees.refunds'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/fees/', dashboardPath) && q.get('tab') === 'adjustments',
              },
              {
                id: 'fees-structures',
                label: 'Course Fee Setup',
                path: '/fees/?tab=structures',
                show: hasPermission('fees.configure') || hasPermission('fees.view'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/fees/', dashboardPath) && (q.get('tab') || defaultFeeTab) === 'structures',
              },
            ].filter((c) => c.show),
          },
          {
            id: 'coupons',
            label: 'Coupons & Referrals',
            path: '/coupons/',
            icon: Ticket,
            show: canViewCoupons || canViewReferrals || canViewCouponReports,
            children: [
              {
                id: 'coupons-manage',
                label: 'Coupon Management',
                path: '/coupons/?tab=coupons',
                show: canViewCoupons,
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/coupons/', dashboardPath) &&
                  (q.get('tab') || defaultCouponTab) === 'coupons' &&
                  q.get('action') !== 'create' &&
                  q.get('action') !== 'assign',
              },
              {
                id: 'coupons-create',
                label: 'Create Coupon',
                path: '/coupons/?tab=coupons&action=create',
                show: hasPermission('coupons.create') && !isReadOnly,
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/coupons/', dashboardPath) && q.get('action') === 'create',
              },
              {
                id: 'coupons-assign',
                label: 'Assign Coupon',
                path: '/coupons/?tab=coupons&action=assign',
                show: hasPermission('coupons.assign') && !isReadOnly,
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/coupons/', dashboardPath) && q.get('action') === 'assign',
              },
              {
                id: 'coupons-referrals',
                label: 'Referral Management',
                path: '/coupons/?tab=referrals',
                show: canViewReferrals,
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/coupons/', dashboardPath) && (q.get('tab') || defaultCouponTab) === 'referrals',
              },
              {
                id: 'coupons-reports',
                label: 'Analytics & Audit',
                path: '/coupons/?tab=reports',
                show: canViewCouponReports,
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/coupons/', dashboardPath) && (q.get('tab') || defaultCouponTab) === 'reports',
              },
            ].filter((c) => c.show),
          },
        ],
      },
      {
        id: 'communication',
        label: 'Communication & Activities',
        items: [
          {
            id: 'followups',
            label: 'Follow-ups',
            path: '/followups/',
            icon: CalendarClock,
            show: hasPermission('followups.manage'),
          },
          {
            id: 'calendar',
            label: 'Calendar',
            path: '/calendar/',
            icon: CalendarDays,
            show:
              hasPermission('calendar.manage') ||
              hasPermission('enquiries.view') ||
              hasPermission('enquiries.view_assigned'),
          },
          {
            id: 'meetings',
            label: 'Meets & Sessions',
            path: '/meetings/',
            icon: Video,
            show: hasPermission('meetings.manage') || hasPermission('calendar.manage'),
          },
          {
            id: 'tasks',
            label: 'Tasks & Reminders',
            path: '/tasks/',
            icon: CheckSquare,
            show: hasPermission('tasks.manage') || hasPermission('calendar.manage'),
          },
          {
            id: 'templates',
            label: 'Templates & Rules',
            path: '/templates/',
            icon: MessageSquareText,
            show: hasPermission('templates.manage'),
          },
        ],
      },
      {
        id: 'admin',
        label: 'Analytics & Administration',
        items: [
          {
            id: 'reports',
            label: 'Reports & Import',
            path: '/reports/',
            icon: FileSpreadsheet,
            show: hasPermission('reports.export') || hasPermission('reports.import') || hasPermission('reports.view'),
            children: [
              {
                id: 'reports-analytics',
                label: 'Live Analytics',
                path: '/reports/?tab=analytics',
                show: hasPermission('reports.view') || hasPermission('reports.export') || hasPermission('reports.import'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/reports/', dashboardPath) && (q.get('tab') || 'analytics') === 'analytics',
              },
              {
                id: 'reports-exports',
                label: 'Multi-Entity Exports',
                path: '/reports/?tab=exports',
                show: hasPermission('reports.export') || hasPermission('reports.view'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/reports/', dashboardPath) && q.get('tab') === 'exports',
              },
              {
                id: 'reports-import',
                label: 'Excel / CSV Import',
                path: '/reports/?tab=import',
                show: hasPermission('reports.import'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/reports/', dashboardPath) && q.get('tab') === 'import',
              },
            ].filter((c) => c.show),
          },
          {
            id: 'staff_profiles',
            label: 'Multi-User Profile',
            path: '/staff-profiles/',
            icon: Users,
            show: hasPermission('staff_profiles.view'),
            children: [
              {
                id: 'staff-profiles-directory',
                label: 'Staff Directory & Compare',
                path: '/staff-profiles/?tab=directory',
                show: hasPermission('staff_profiles.view'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/staff-profiles/', dashboardPath) && (q.get('tab') || 'directory') === 'directory',
              },
              {
                id: 'staff-profiles-profile',
                label: 'Staff Lead Workflow',
                path: '/staff-profiles/?tab=profile',
                show: hasPermission('staff_profiles.view'),
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/staff-profiles/', dashboardPath) && q.get('tab') === 'profile',
              },
              {
                id: 'staff-profiles-assign',
                label: 'Lead Assignment Queue',
                path: '/staff-profiles/?tab=assign',
                show: hasPermission('staff_profiles.view') && hasPermission('enquiries.assign') && !isReadOnly,
                isMatch: (r: string, q: URLSearchParams) =>
                  matchRoutePrefix(r, '/staff-profiles/', dashboardPath) && q.get('tab') === 'assign',
              },
            ].filter((c) => c.show),
          },
          {
            id: 'settings',
            label: 'Settings',
            path: '/settings/',
            icon: Settings,
            show: hasPermission('settings.manage') || hasPermission('branding.manage') || hasPermission('users.manage'),
          },
          {
            id: 'diagnostics',
            label: 'Database Diagnostics',
            path: '/diagnostics/',
            icon: Database,
            show: hasPermission('diagnostics.view'),
          },
        ],
      },
    ];

    return groups
      .map((g) => ({ ...g, items: g.items.filter((i) => i.show) }))
      .filter((g) => g.items.length > 0);
  }, [
    canViewCouponReports,
    canViewCoupons,
    canViewReferrals,
    dashboardPath,
    defaultCouponTab,
    defaultFeeTab,
    hasPermission,
    isReadOnly,
  ]);

  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    if (matchRoutePrefix(route, '/fees/', dashboardPath)) init.fees = true;
    if (matchRoutePrefix(route, '/coupons/', dashboardPath)) init.coupons = true;
    if (matchRoutePrefix(route, '/reports/', dashboardPath)) init.reports = true;
    if (matchRoutePrefix(route, '/staff-profiles/', dashboardPath)) init.staff_profiles = true;
    return init;
  });

  // Automatically expand the submenu containing the active route
  useEffect(() => {
    const updates: Record<string, boolean> = {};
    if (matchRoutePrefix(route, '/fees/', dashboardPath)) updates.fees = true;
    if (matchRoutePrefix(route, '/coupons/', dashboardPath)) updates.coupons = true;
    if (matchRoutePrefix(route, '/reports/', dashboardPath)) updates.reports = true;
    if (matchRoutePrefix(route, '/staff-profiles/', dashboardPath)) updates.staff_profiles = true;
    if (Object.keys(updates).length > 0) {
      setExpandedMenus((prev) => ({ ...prev, ...updates }));
    }
  }, [route, dashboardPath]);

  // Escape key & body scroll lock for mobile drawer
  useEffect(() => {
    if (!sidebarOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sidebarOpen]);

  const toggleDesktopCollapse = () => {
    setDesktopCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  };

  const handleNavigate = (path: string) => {
    navigate(path);
    setSidebarOpen(false);
  };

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

  return (
    <div className="min-h-screen flex overflow-x-clip bg-slate-50 text-slate-800 dark:bg-slate-950 dark:text-slate-200">
      {/* Mobile / Tablet Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar Navigation (Mobile Drawer + Collapsible Desktop Sticky Rail) */}
      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-slate-200 bg-white transition-[transform,width] duration-200 ease-out dark:border-slate-800 dark:bg-slate-900 lg:sticky lg:top-0 lg:h-[100dvh] lg:shrink-0 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } ${desktopCollapsed ? 'w-[84vw] max-w-[288px] lg:w-[72px]' : 'w-[84vw] max-w-[288px] lg:w-64'}`}
      >
        {/* Brand & Sidebar Collapse Controls */}
        <div
          className={`flex h-16 shrink-0 items-center border-b border-slate-200 dark:border-slate-800 ${
            desktopCollapsed ? 'justify-between px-4 lg:justify-center lg:px-2' : 'justify-between px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => handleNavigate(dashboardPath)}
            title={branding.crmName}
            className={`flex min-w-0 items-center text-left focus:outline-none ${
              desktopCollapsed ? 'lg:justify-center' : 'flex-1'
            }`}
          >
            <BrandMark branding={branding} variant="sidebar" collapsed={desktopCollapsed && !sidebarOpen} />
          </button>

          {/* Desktop collapse toggle */}
          {!desktopCollapsed && (
            <button
              type="button"
              onClick={toggleDesktopCollapse}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="hidden lg:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}

          {/* Mobile close drawer button */}
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Desktop expand button row when collapsed */}
        {desktopCollapsed && (
          <div className="hidden lg:flex justify-center border-b border-slate-100 py-2 dark:border-slate-800/70">
            <button
              type="button"
              onClick={toggleDesktopCollapse}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="flex h-8 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Grouped Navigation Menu */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {navGroups.map((group, groupIdx) => {
            const isExpandedRail = !desktopCollapsed || sidebarOpen;
            return (
              <div key={group.id} className="space-y-1">
                {groupIdx > 0 && !isExpandedRail && (
                  <div className="mx-2 my-2 border-t border-slate-200 dark:border-slate-800" aria-hidden="true" />
                )}
                {isExpandedRail && (
                  <div className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {group.label}
                  </div>
                )}

                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = matchRoutePrefix(route, item.path, dashboardPath);
                    const hasChildren = Boolean(item.children && item.children.length > 0);
                    const isOpen = Boolean(expandedMenus[item.id]);

                    if (hasChildren && item.children) {
                      return (
                        <div key={item.id} className="space-y-0.5">
                          <button
                            type="button"
                            aria-expanded={isExpandedRail ? isOpen : undefined}
                            title={!isExpandedRail ? item.label : undefined}
                            onClick={() => {
                              if (!isExpandedRail) {
                                handleNavigate(item.path);
                                return;
                              }
                              setExpandedMenus((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                            }}
                            className={`flex min-h-[44px] lg:min-h-[38px] w-full items-center rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                              isExpandedRail ? 'justify-between gap-2.5' : 'justify-center px-0'
                            } ${
                              active
                                ? 'bg-blue-50/90 text-[var(--crm-primary)] dark:bg-blue-950/40 dark:text-blue-300'
                                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                            }`}
                          >
                            <span className={`flex min-w-0 items-center ${isExpandedRail ? 'gap-2.5' : ''}`}>
                              <Icon className="h-4 w-4 shrink-0" />
                              {isExpandedRail && <span className="truncate">{item.label}</span>}
                            </span>
                            {isExpandedRail && (
                              <ChevronDown
                                className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-200 ${
                                  isOpen ? 'rotate-180' : ''
                                }`}
                              />
                            )}
                          </button>

                          {/* CSS Accordion Submenu */}
                          {isExpandedRail && (
                            <div
                              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                                isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                              }`}
                            >
                              <div className="overflow-hidden">
                                <div className="ml-4 mt-0.5 space-y-0.5 border-l border-slate-200 pl-2.5 py-0.5 dark:border-slate-800">
                                  {item.children.map((sub) => {
                                    const subActive = sub.isMatch(route, searchParams);
                                    return (
                                      <button
                                        key={sub.id}
                                        type="button"
                                        aria-current={subActive ? 'page' : undefined}
                                        onClick={() => handleNavigate(sub.path)}
                                        className={`flex min-h-[40px] lg:min-h-[34px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                                          subActive
                                            ? 'bg-blue-50 text-[var(--crm-primary)] font-semibold dark:bg-blue-950/50 dark:text-blue-300'
                                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                                        }`}
                                      >
                                        <span
                                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                            subActive ? 'bg-[var(--crm-primary)]' : 'bg-slate-300 dark:bg-slate-600'
                                          }`}
                                        />
                                        <span className="truncate">{sub.label}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }

                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        title={!isExpandedRail ? item.label : undefined}
                        onClick={() => handleNavigate(item.path)}
                        className={`flex min-h-[44px] lg:min-h-[38px] w-full items-center rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                          isExpandedRail ? 'gap-2.5' : 'justify-center px-0'
                        } ${
                          active
                            ? 'bg-blue-50 text-[var(--crm-primary)] font-semibold dark:bg-blue-950/40 dark:text-blue-300'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {isExpandedRail && <span className="truncate">{item.label}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Bottom Public Portal Link + Signed-in User */}
        <div
          className={`shrink-0 border-t border-slate-200 dark:border-slate-800 space-y-2.5 ${
            desktopCollapsed && !sidebarOpen ? 'p-2.5' : 'p-3.5'
          }`}
        >
          <button
            type="button"
            title="Public Enquiry Form"
            onClick={() => handleNavigate('/')}
            className={`flex min-h-[40px] w-full items-center rounded-lg border border-slate-200 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800 ${
              desktopCollapsed && !sidebarOpen ? 'justify-center px-0' : 'justify-between px-3 py-2'
            }`}
          >
            {(!desktopCollapsed || sidebarOpen) && <span className="truncate">Public Enquiry Form</span>}
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </button>

          {user && (
            <div
              className={`flex items-center pt-0.5 ${
                desktopCollapsed && !sidebarOpen ? 'justify-center' : 'justify-between gap-2'
              }`}
            >
              {(!desktopCollapsed || sidebarOpen) && (
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{user.full_name}</p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">{user.role_name}</p>
                </div>
              )}
              <button
                type="button"
                onClick={handleLogout}
                title={`Sign Out (${user.full_name})`}
                aria-label="Sign Out"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-3 py-2 sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              aria-expanded={sidebarOpen}
              className="flex h-11 w-11 lg:h-10 lg:w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 lg:hidden dark:border-slate-700 dark:text-slate-300"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                {branding.crmName} {breadcrumb ? `/ ${breadcrumb}` : `/ ${title}`}
              </div>
              <h1 className="truncate text-sm sm:text-base font-bold text-slate-900 dark:text-white">{title}</h1>
            </div>
            <button
              type="button"
              onClick={toggleDarkMode}
              aria-label="Toggle light or dark theme"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 sm:hidden dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>

          <div className={`flex items-center gap-2 min-w-0 ${actions ? 'w-full sm:w-auto justify-start sm:justify-end flex-wrap' : 'shrink-0'}`}>
            {actions && <div className="flex flex-wrap items-center gap-2 min-w-0">{actions}</div>}
            <button
              type="button"
              onClick={toggleDarkMode}
              aria-label="Toggle light or dark theme"
              className="hidden sm:flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 p-3 sm:p-5 lg:p-8">{children}</main>
      </div>
    </div>
  );
};
