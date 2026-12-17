import React, { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  GraduationCap,
  Plus,
  RefreshCw,
  Video,
  Wallet,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { DashboardCharts, DashboardStats } from '../../types/crm';
import { formatDateOnly, formatDateTime } from '../../utils/validation';
import { formatDurationMinutes, isSafeHttpUrl, todayIsoDate } from '../../utils/crmHelpers';

const CHART_COLORS = ['#1d4ed8', '#0284c7', '#0d9488', '#d97706', '#6366f1', '#dc2626'];

export const DashboardPage: React.FC = () => {
  const { navigate, toast, hasPermission } = useApp();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [activePreset, setActivePreset] = useState<'today' | 'week' | 'month' | 'year' | 'all' | 'custom'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [charts, setCharts] = useState<DashboardCharts | null>(null);
  const [recent, setRecent] = useState<{
    recent_enquiries: any[];
    followups_today: any[];
    followups_overdue: any[];
    followups_upcoming: any[];
    recent_activity: any[];
    upcoming_meetings_list?: any[];
    pending_tasks_list?: any[];
    retention_watch_list?: any[];
  } | null>(null);
  const [fuTab, setFuTab] = useState<'today' | 'overdue' | 'upcoming'>('today');

  const applyDatePreset = (preset: 'today' | 'week' | 'month' | 'year' | 'all') => {
    setActivePreset(preset);
    const today = todayIsoDate();
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    if (preset === 'today') {
      setDateFrom(today);
      setDateTo(today);
      return;
    }
    const now = new Date();
    if (preset === 'week') {
      const d = new Date(now);
      d.setDate(now.getDate() - 6);
      setDateFrom(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
      setDateTo(today);
      return;
    }
    if (preset === 'month') {
      setDateFrom(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`);
      setDateTo(today);
      return;
    }
    setDateFrom(`${now.getFullYear()}-01-01`);
    setDateTo(today);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const query = { date_from: dateFrom || undefined, date_to: dateTo || undefined };
    try {
      const [sRes, cRes, rRes] = await Promise.all([
        api.getDashboardStats(query),
        api.getDashboardCharts(query),
        api.getDashboardRecent(),
      ]);
      setStats(sRes.data);
      setCharts(cRes.data);
      setRecent(rRes.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load dashboard metrics from MySQL.');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const primaryKpis = [
    { label: 'Total Enquiries', value: stats?.total ?? 0 },
    { label: "Today's Enquiries", value: stats?.today ?? 0 },
    { label: 'This Week', value: stats?.this_week ?? 0 },
    { label: 'This Month', value: stats?.this_month ?? 0 },
    { label: 'Complete', value: stats?.complete_count ?? 0 },
    { label: 'Incomplete (Autosaved)', value: stats?.incomplete_count ?? 0 },
    { label: 'Converted Admissions', value: stats?.status_converted ?? 0 },
    { label: 'Conversion Rate', value: `${stats?.conversion_rate ?? 0}%` },
  ];

  const statusBreakdown = [
    { label: 'New', value: stats?.status_new ?? 0 },
    { label: 'Prospect', value: stats?.status_prospect ?? 0 },
    { label: 'Callback', value: stats?.status_callback ?? 0 },
    { label: 'Contacted', value: stats?.status_contacted ?? 0 },
    { label: 'Interested', value: stats?.status_interested ?? 0 },
    { label: 'Follow-up Req.', value: stats?.status_followup_required ?? 0 },
    { label: 'Counselling', value: stats?.status_counselling_scheduled ?? 0 },
    { label: 'Converted', value: stats?.status_converted ?? 0 },
    { label: 'Not Interested', value: stats?.status_not_interested ?? 0 },
    { label: 'Lost', value: stats?.status_lost ?? 0 },
  ];

  const handleQuickConfirmMeeting = async (meetingId: number) => {
    try {
      await api.saveMeeting({ id: meetingId, action: 'confirm' });
      toast('success', 'Meeting Confirmed');
      loadAll();
    } catch (err: any) {
      toast('error', 'Confirm Failed', err?.message || 'Unable to confirm meeting.');
    }
  };

  const activeFollowups =
    fuTab === 'today'
      ? recent?.followups_today || []
      : fuTab === 'overdue'
      ? recent?.followups_overdue || []
      : recent?.followups_upcoming || [];

  return (
    <AdminLayout
      title="Admissions Dashboard"
      breadcrumb="Overview"
      actions={
        <button
          type="button"
          onClick={loadAll}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
      {/* Quick Actions Bar */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => navigate('/enquiries/?new=1')}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)] transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          New Enquiry
        </button>
        <button
          type="button"
          onClick={() => navigate('/meetings/')}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Video className="h-3.5 w-3.5 text-purple-600" />
          Schedule Meet
        </button>
        <button
          type="button"
          onClick={() => navigate('/tasks/')}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <CheckSquare className="h-3.5 w-3.5 text-emerald-600" />
          Add Task
        </button>
        <button
          type="button"
          onClick={() => navigate('/followups/')}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <CalendarClock className="h-3.5 w-3.5 text-blue-600" />
          Follow-ups
          {!loading && (stats?.followups_overdue ?? 0) > 0 && (
            <span className="ml-1 font-mono-tabular text-red-600 dark:text-red-400">
              ({stats?.followups_overdue} overdue)
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => navigate('/calendar/')}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <CalendarDays className="h-3.5 w-3.5 text-sky-600" />
          Calendar
        </button>
        {hasPermission('enrolments.create') && (
          <button
            type="button"
            onClick={() => navigate('/enrolments/?new=1')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <GraduationCap className="h-3.5 w-3.5 text-emerald-600" />
            New Enrolment
          </button>
        )}
        {(hasPermission('fees.view') || hasPermission('fees.collect')) && (
          <button
            type="button"
            onClick={() => navigate('/fees/')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Wallet className="h-3.5 w-3.5 text-indigo-600" />
            Fee Management
          </button>
        )}
      </div>

      {/* Date Range Filter Bar + Presets */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Date range presets">
            {([
              { id: 'today', label: 'Today' },
              { id: 'week', label: '7 Days' },
              { id: 'month', label: 'This Month' },
              { id: 'year', label: 'This Year' },
              { id: 'all', label: 'All Time' },
            ] as const).map((p) => {
              const isSelected = activePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => applyDatePreset(p.id)}
                  className={`min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'border-[var(--crm-primary)] bg-[var(--crm-primary)] text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="flex-1 min-w-[130px] sm:flex-initial">
            <label htmlFor="dash-from" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              From Date
            </label>
            <input
              id="dash-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setActivePreset('custom');
                setDateFrom(e.target.value);
              }}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          <div className="flex-1 min-w-[130px] sm:flex-initial">
            <label htmlFor="dash-to" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              To Date
            </label>
            <input
              id="dash-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setActivePreset('custom');
                setDateTo(e.target.value);
              }}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/enquiries/')}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
        >
          Manage All Enquiries
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {error && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Overdue Attention Banner */}
      {!loading && ((stats?.followups_overdue ?? 0) > 0 || (stats?.overdue_tasks ?? 0) > 0) && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
          <div className="flex items-center gap-2.5 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <span>
              Action needed:{' '}
              {(stats?.followups_overdue ?? 0) > 0 && (
                <strong className="font-mono-tabular">{stats?.followups_overdue} overdue follow-up{stats?.followups_overdue === 1 ? '' : 's'}</strong>
              )}
              {(stats?.followups_overdue ?? 0) > 0 && (stats?.overdue_tasks ?? 0) > 0 ? ' · ' : ''}
              {(stats?.overdue_tasks ?? 0) > 0 && (
                <strong className="font-mono-tabular">{stats?.overdue_tasks} overdue task{stats?.overdue_tasks === 1 ? '' : 's'}</strong>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(stats?.followups_overdue ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFuTab('overdue');
                  navigate('/followups/');
                }}
                className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
              >
                Review Overdue Follow-ups
              </button>
            )}
            {(stats?.overdue_tasks ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => navigate('/tasks/')}
                className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
              >
                Open Overdue Tasks
              </button>
            )}
          </div>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {primaryKpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</div>
            <div className="mt-2 font-mono-tabular text-2xl font-bold text-slate-900 dark:text-white">
              {loading ? (
                <span className="inline-block h-7 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              ) : (
                kpi.value
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Operations KPI Strip (Meetings, Sessions, Tasks, Retention) */}
      <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <button
          type="button"
          onClick={() => navigate('/meetings/')}
          className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-purple-300 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Upcoming Meets</div>
          <div className="mt-1 font-mono-tabular text-xl font-bold text-purple-600 dark:text-purple-400">
            {loading ? <span className="inline-block h-6 w-12 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /> : stats?.upcoming_meetings ?? 0}
          </div>
        </button>
        <button
          type="button"
          onClick={() => navigate('/meetings/')}
          className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Completed Meets</div>
          <div className="mt-1 font-mono-tabular text-xl font-bold text-emerald-600 dark:text-emerald-400">
            {loading ? <span className="inline-block h-6 w-12 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /> : stats?.completed_meetings ?? 0}
          </div>
        </button>
        <button
          type="button"
          onClick={() => navigate('/meetings/')}
          className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Live Sessions</div>
          <div className="mt-1 font-mono-tabular text-xl font-bold text-blue-600 dark:text-blue-400">
            {loading ? (
              <span className="inline-block h-6 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            ) : (
              `${stats?.sessions_count ?? 0} (${formatDurationMinutes(stats?.sessions_total_minutes ?? 0)})`
            )}
          </div>
        </button>
        <button
          type="button"
          onClick={() => navigate('/tasks/')}
          className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Pending Tasks</div>
          <div className="mt-1 font-mono-tabular text-xl font-bold text-amber-600 dark:text-amber-400">
            {loading ? (
              <span className="inline-block h-6 w-12 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            ) : (
              <>
                {stats?.pending_tasks ?? 0}
                {(stats?.overdue_tasks ?? 0) > 0 && (
                  <span className="ml-1.5 text-xs font-semibold text-red-600 dark:text-red-400">
                    ({stats?.overdue_tasks} overdue)
                  </span>
                )}
              </>
            )}
          </div>
        </button>
        <button
          type="button"
          onClick={() => navigate('/templates/')}
          className="col-span-2 rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-red-300 lg:col-span-1 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Retention Watch (OFF)</div>
          <div className="mt-1 font-mono-tabular text-xl font-bold text-red-600 dark:text-red-400">
            {loading ? <span className="inline-block h-6 w-12 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /> : stats?.approaching_retention_count ?? 0}
          </div>
        </button>
      </div>

      {/* RBAC-Scoped Enrolments & Fee Snapshot */}
      {!loading &&
        ((stats?.enrolments_total !== null && stats?.enrolments_total !== undefined) ||
          (stats?.fees_outstanding !== null && stats?.fees_outstanding !== undefined)) && (
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {stats?.enrolments_total !== null && stats?.enrolments_total !== undefined && (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/enrolments/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Total Enrolments</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-slate-900 dark:text-white">
                    {stats.enrolments_total}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/enrolments/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Active Students</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-emerald-600 dark:text-emerald-400">
                    {stats.enrolments_active ?? 0}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/enrolments/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Completed Students</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-sky-600 dark:text-sky-400">
                    {stats.enrolments_completed ?? 0}
                  </div>
                </button>
              </>
            )}
            {stats?.fees_outstanding !== null && stats?.fees_outstanding !== undefined && (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/fees/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Fees Collected (Month)</div>
                  <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    ₹{Number(stats.fees_collected_month || 0).toLocaleString('en-IN')}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/fees/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Outstanding Fees</div>
                  <div className="mt-1 font-mono-tabular text-lg font-bold text-amber-600 dark:text-amber-400">
                    ₹{Number(stats.fees_outstanding || 0).toLocaleString('en-IN')}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/fees/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-red-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Overdue Fee Accounts</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-red-600 dark:text-red-400">
                    {stats.fees_overdue_accounts ?? 0}
                  </div>
                </button>
              </>
            )}
          </div>
        )}

      {/* RBAC-Scoped Coupons & Referrals Snapshot */}
      {!loading &&
        ((stats?.coupons_active !== null && stats?.coupons_active !== undefined) ||
          (stats?.referral_enquiries_total !== null && stats?.referral_enquiries_total !== undefined)) && (
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {stats?.coupons_active !== null && stats?.coupons_active !== undefined && (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/coupons/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Active Coupons</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-slate-900 dark:text-white">
                    {stats.coupons_active}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/coupons/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Pending Offer Acceptance</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-amber-600 dark:text-amber-400">
                    {stats.offers_pending_acceptance ?? 0}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/coupons/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Redeemed Offers</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-emerald-600 dark:text-emerald-400">
                    {stats.offers_redeemed ?? 0}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/coupons/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Coupon Discounts</div>
                  <div className="mt-1 font-mono-tabular text-lg font-bold text-[var(--crm-primary)]">
                    ₹{Number(stats.coupon_discount_total || 0).toLocaleString('en-IN')}
                  </div>
                </button>
              </>
            )}
            {stats?.referral_enquiries_total !== null && stats?.referral_enquiries_total !== undefined && (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/coupons/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Referral Enquiries</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-sky-600 dark:text-sky-400">
                    {stats.referral_enquiries_total}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/coupons/')}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">Referral Confirmed</div>
                  <div className="mt-1 font-mono-tabular text-xl font-bold text-emerald-600 dark:text-emerald-400">
                    {stats.referral_confirmed_total ?? 0}
                  </div>
                </button>
              </>
            )}
          </div>
        )}

      {/* Pipeline Status Strip */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
          Pipeline Breakdown by Status
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 lg:grid-cols-10">
          {statusBreakdown.map((st) => (
            <div key={st.label} className="border-r border-slate-100 pr-2 last:border-r-0 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{st.label}</div>
              <div className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900 dark:text-white">
                {loading ? <span className="inline-block h-5 w-8 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /> : st.value}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Charts Row 1 */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Enquiry Growth Trend</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Daily total enquiries vs. completed submissions
          </p>
          <div className="mt-4 h-64 min-w-0">
            {charts?.growth && charts.growth.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={charts.growth}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="total" name="Total" stroke="#1d4ed8" fill="#dbeafe" />
                  <Area type="monotone" dataKey="complete_count" name="Complete" stroke="#16a34a" fill="#dcfce7" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                No enquiry trend records for the selected range yet.
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Student vs Professional</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Audience distribution</p>
          <div className="mt-4 h-64 min-w-0">
            {charts?.by_profile && charts.by_profile.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={charts.by_profile}
                    dataKey="count"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={80}
                    label
                  >
                    {charts.by_profile.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                No profile data yet.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Charts Row 2 */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Course-Wise Enquiries</h2>
          <div className="mt-4 h-64 min-w-0">
            {charts?.by_course && charts.by_course.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.by_course} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis dataKey="name" type="category" width={120} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Enquiries" fill="#1d4ed8" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                No course interest metrics yet.
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Source-Wise Enquiries</h2>
          <div className="mt-4 h-64 min-w-0">
            {charts?.by_source && charts.by_source.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.by_source}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Leads" fill="#0284c7" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                No lead source metrics yet.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Counsellor Performance + Follow-Up Widget */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Counsellor Performance</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 font-medium">Counsellor</th>
                  <th className="py-2 text-right font-medium">Assigned</th>
                  <th className="py-2 text-right font-medium">Converted</th>
                  <th className="py-2 text-right font-medium">Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(charts?.counsellor_performance || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-xs text-slate-400">
                      No counsellor assignment records yet.
                    </td>
                  </tr>
                ) : (
                  charts!.counsellor_performance.map((row) => (
                    <tr key={row.counsellor}>
                      <td className="py-2.5 font-medium text-slate-900 dark:text-white">{row.counsellor}</td>
                      <td className="py-2.5 text-right font-mono-tabular">{row.assigned_count}</td>
                      <td className="py-2.5 text-right font-mono-tabular text-emerald-600 dark:text-emerald-400">
                        {row.converted_count}
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular">{row.conversion_rate}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Follow-up Queue</h2>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(['today', 'overdue', 'upcoming'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFuTab(tab)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                    fuTab === tab
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {tab} (
                  {tab === 'today'
                    ? stats?.followups_today ?? 0
                    : tab === 'overdue'
                    ? stats?.followups_overdue ?? 0
                    : stats?.followups_upcoming ?? 0}
                  )
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {activeFollowups.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400">No {fuTab} follow-ups scheduled.</p>
                <button
                  type="button"
                  onClick={() => navigate('/followups/')}
                  className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Schedule Follow-up
                </button>
              </div>
            ) : (
              activeFollowups.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/enquiries/${f.enquiry_id}`)}
                      className="text-sm font-medium text-slate-900 hover:text-[var(--crm-primary)] dark:text-white truncate block"
                    >
                      {f.full_name} · <span className="font-mono-tabular text-xs text-slate-500">{f.enquiry_code}</span>
                    </button>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {formatDateOnly(f.scheduled_date)} {f.scheduled_time || ''} · {f.followup_type} · {f.notes || 'No notes'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/admin/followups')}
                    className="text-xs font-medium text-[var(--crm-primary)] hover:underline whitespace-nowrap shrink-0"
                  >
                    Open
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent Enquiries & Activity */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Enquiries</h2>
            <button
              type="button"
              onClick={() => navigate('/admin/enquiries')}
              className="text-xs font-medium text-[var(--crm-primary)] hover:underline"
            >
              View All
            </button>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 font-medium">Reference</th>
                  <th className="py-2 font-medium">Student</th>
                  <th className="py-2 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(recent?.recent_enquiries || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-xs text-slate-400">
                      No enquiries recorded yet.
                    </td>
                  </tr>
                ) : (
                  recent!.recent_enquiries.map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-2.5 font-mono-tabular text-xs font-medium text-[var(--crm-primary)]">
                        <button type="button" onClick={() => navigate(`/admin/enquiries/${e.id}`)} className="hover:underline">
                          {e.enquiry_code}
                        </button>
                      </td>
                      <td className="py-2.5">
                        <div className="font-medium text-slate-900 dark:text-white">{e.full_name}</div>
                        <div className="text-xs text-slate-500 font-mono-tabular">{e.mobile_number}</div>
                      </td>
                      <td className="py-2.5 text-xs text-slate-600 dark:text-slate-300">
                        {e.status_name} · {e.completion_status}
                      </td>
                      <td className="py-2.5 text-right text-xs text-slate-500 font-mono-tabular">
                        {formatDateTime(e.created_at)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Latest Activity</h2>
          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {(recent?.recent_activity || []).length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">No activity recorded yet.</div>
            ) : (
              recent!.recent_activity.map((act) => (
                <div key={act.id} className="py-2.5">
                  <p className="text-xs text-slate-800 dark:text-slate-200">{act.description}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {act.admin_name || 'Public Visitor'} · {formatDateTime(act.created_at)}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Upcoming Meetings, Pending Tasks & Retention Watch */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Video className="h-4 w-4 text-purple-600" /> Upcoming Google Meets
            </h2>
            <button type="button" onClick={() => navigate('/meetings/')} className="text-xs font-medium text-[var(--crm-primary)] hover:underline">
              View All
            </button>
          </div>
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {(recent?.upcoming_meetings_list || []).length === 0 ? (
              <div className="py-6 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400">No upcoming meetings scheduled.</p>
                <button
                  type="button"
                  onClick={() => navigate('/meetings/')}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Schedule Meet
                </button>
              </div>
            ) : (
              (recent?.upcoming_meetings_list || []).map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate(`/enquiries/${m.enquiry_id}`)}
                      className="font-semibold text-slate-900 hover:text-[var(--crm-primary)] dark:text-white truncate block"
                    >
                      {m.learner_name}
                    </button>
                    <p className="text-slate-500 truncate">{m.meeting_date} · {String(m.meeting_time || '').slice(0, 5)}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {m.meet_url && isSafeHttpUrl(m.meet_url) && (
                      <a href={m.meet_url} target="_blank" rel="noopener noreferrer" aria-label="Join Google Meet" className="rounded bg-purple-50 px-2 py-1 text-[11px] font-semibold text-purple-700 dark:bg-purple-950/40 dark:text-purple-300">
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {!m.confirmed_at && (
                      <button
                        type="button"
                        onClick={() => handleQuickConfirmMeeting(m.id)}
                        title="Confirm meeting"
                        aria-label="Confirm meeting"
                        className="rounded p-1 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <CheckSquare className="h-4 w-4 text-emerald-600" /> Pending Tasks
            </h2>
            <button type="button" onClick={() => navigate('/tasks/')} className="text-xs font-medium text-[var(--crm-primary)] hover:underline">
              View All
            </button>
          </div>
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {(recent?.pending_tasks_list || []).length === 0 ? (
              <div className="py-6 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400">No pending tasks or reminders.</p>
                <button
                  type="button"
                  onClick={() => navigate('/tasks/')}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Add Task
                </button>
              </div>
            ) : (
              (recent?.pending_tasks_list || []).map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">{t.title}</div>
                    <p className="text-slate-500 truncate">Due {t.due_date} · {t.priority} {t.learner_name ? `· ${t.learner_name}` : ''}</p>
                  </div>
                  <button type="button" onClick={() => navigate('/tasks/')} className="text-[11px] font-semibold text-[var(--crm-primary)] shrink-0">
                    Open
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-600" /> Retention Watch (OFF)
            </h2>
            <button type="button" onClick={() => navigate('/templates/')} className="text-xs font-medium text-[var(--crm-primary)] hover:underline">
              Review Queue
            </button>
          </div>
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {(recent?.retention_watch_list || []).length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">All active prospects have Retention ON.</p>
            ) : (
              (recent?.retention_watch_list || []).map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate(`/enquiries/${r.id}`)}
                      className="font-semibold text-slate-900 hover:text-[var(--crm-primary)] dark:text-white truncate block"
                    >
                      {r.full_name}
                    </button>
                    <p className="text-slate-500 truncate">{r.status_name} · {r.mobile_number}</p>
                  </div>
                  <span className="rounded bg-amber-50 px-2 py-0.5 font-semibold text-amber-700 shrink-0 dark:bg-amber-950/40 dark:text-amber-300">
                    {r.days_elapsed ?? 0}d off
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
};
