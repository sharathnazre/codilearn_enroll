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
import { ArrowRight, RefreshCw } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { DashboardCharts, DashboardStats } from '../../types/crm';
import { formatDateOnly, formatDateTime } from '../../utils/validation';

const CHART_COLORS = ['#1d4ed8', '#0284c7', '#0d9488', '#d97706', '#6366f1', '#dc2626'];

export const DashboardPage: React.FC = () => {
  const { navigate } = useApp();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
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
  } | null>(null);
  const [fuTab, setFuTab] = useState<'today' | 'overdue' | 'upcoming'>('today');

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
    { label: 'Contacted', value: stats?.status_contacted ?? 0 },
    { label: 'Interested', value: stats?.status_interested ?? 0 },
    { label: 'Follow-up Required', value: stats?.status_followup_required ?? 0 },
    { label: 'Counselling Scheduled', value: stats?.status_counselling_scheduled ?? 0 },
    { label: 'Converted', value: stats?.status_converted ?? 0 },
    { label: 'Not Interested', value: stats?.status_not_interested ?? 0 },
    { label: 'Lost', value: stats?.status_lost ?? 0 },
  ];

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
      {/* Date Range Filter Bar */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              Clear Dates
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => navigate('/admin/enquiries')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)] whitespace-nowrap shrink-0"
        >
          Manage Enquiries
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {error && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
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
              {loading ? '—' : kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Pipeline Status Strip */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
          Pipeline Breakdown by Status
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {statusBreakdown.map((st) => (
            <div key={st.label} className="border-r border-slate-100 pr-3 last:border-r-0 dark:border-slate-800">
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{st.label}</div>
              <div className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900 dark:text-white">
                {loading ? '—' : st.value}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Charts Row 1 */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Enquiry Growth Trend</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Daily total enquiries vs. completed submissions
          </p>
          <div className="mt-4 h-64">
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

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Student vs Professional</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Audience distribution</p>
          <div className="mt-4 h-64">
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
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Course-Wise Enquiries</h2>
          <div className="mt-4 h-64">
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

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Source-Wise Enquiries</h2>
          <div className="mt-4 h-64">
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
              <div className="py-8 text-center text-xs text-slate-400">
                No {fuTab} follow-ups scheduled.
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
    </AdminLayout>
  );
};
