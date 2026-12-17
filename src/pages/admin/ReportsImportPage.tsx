import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import { parseCsvText, formatDateTime } from '../../utils/validation';
import { formatDurationMinutes } from '../../utils/crmHelpers';
import { parseXlsxArrayBuffer } from '../../utils/xlsxParser';
import type { AnalyticsReport } from '../../types/crm';

const TARGET_FIELDS = [
  { key: 'full_name', label: 'Full Name (Required)' },
  { key: 'mobile_number', label: 'Mobile Number (Required)' },
  { key: 'whatsapp_number', label: 'WhatsApp Number' },
  { key: 'email', label: 'Email Address' },
  { key: 'profile_type', label: 'Profile Type (Student / Working Professional)' },
  { key: 'course_interests', label: 'Course Interests (Comma-separated)' },
  { key: 'source_name', label: 'Enquiry Source' },
  { key: 'status_name', label: 'Lead Status (New / Prospect / Callback / etc.)' },
  { key: 'priority', label: 'Priority (High / Medium / Low)' },
  { key: 'preferred_training_mode', label: 'Training Mode' },
  { key: 'preferred_location', label: 'Preferred Location' },
  { key: 'followup_date', label: 'Next Follow-up Date (YYYY-MM-DD)' },
  { key: 'followup_time', label: 'Next Follow-up Time (HH:MM)' },
  { key: 'notes', label: 'Initial Counselling Note' },
  { key: 'additional_message', label: 'Additional Message' },
];

export const ReportsImportPage: React.FC = () => {
  const { hasPermission, navigate, routeSearch, toast } = useApp();
  const canViewExports = hasPermission('reports.export') || hasPermission('reports.view');
  const canViewImport = hasPermission('reports.import');
  const resolveReportTab = useCallback(
    (searchStr: string): 'analytics' | 'exports' | 'import' => {
      const requested = new URLSearchParams(searchStr).get('tab');
      if (requested === 'exports' && canViewExports) return 'exports';
      if (requested === 'import' && canViewImport) return 'import';
      return 'analytics';
    },
    [canViewExports, canViewImport]
  );

  const [activeTab, setActiveTab] = useState<'analytics' | 'exports' | 'import'>(() => resolveReportTab(routeSearch));

  useEffect(() => {
    setActiveTab(resolveReportTab(routeSearch));
  }, [resolveReportTab, routeSearch]);

  // Shared Date Range & Export Filters
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [completionFilter, setCompletionFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');

  // Analytics state
  const [analytics, setAnalytics] = useState<AnalyticsReport | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Excel / CSV Import state
  const [filename, setFilename] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'update' | 'create'>('skip');
  const [previewing, setPreviewing] = useState(false);
  const [previewData, setPreviewData] = useState<{
    dry_run: boolean;
    total: number;
    valid_count: number;
    duplicate_count: number;
    invalid_count: number;
    preview_rows: any[];
    errors: Array<{ row: number; name?: string; mobile?: string; error: string }>;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    total: number;
    imported: number;
    skipped: number;
    failed: number;
    errors: Array<{ row: number; error: string }>;
  } | null>(null);

  const loadAnalytics = useCallback(async () => {
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const res = await api.getAnalyticsReport({
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      });
      setAnalytics(res.data);
    } catch (err) {
      setAnalyticsError(err instanceof ApiError ? err.message : 'Unable to load analytics report.');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const autoGuessMapping = (headers: string[]) => {
    const autoMap: Record<string, string> = {};
    headers.forEach((h) => {
      const low = h.toLowerCase();
      if ((low.includes('name') || low.includes('learner') || low.includes('student')) && !autoMap.full_name) autoMap.full_name = h;
      else if ((low.includes('mobile') || low.includes('phone') || low.includes('contact')) && !autoMap.mobile_number) autoMap.mobile_number = h;
      else if (low.includes('whatsapp') && !autoMap.whatsapp_number) autoMap.whatsapp_number = h;
      else if (low.includes('email') && !autoMap.email) autoMap.email = h;
      else if (low.includes('profile') && !autoMap.profile_type) autoMap.profile_type = h;
      else if (low.includes('course') && !autoMap.course_interests) autoMap.course_interests = h;
      else if (low.includes('source') && !autoMap.source_name) autoMap.source_name = h;
      else if ((low.includes('status') || low.includes('stage')) && !autoMap.status_name) autoMap.status_name = h;
      else if (low.includes('priority') && !autoMap.priority) autoMap.priority = h;
      else if (low.includes('mode') && !autoMap.preferred_training_mode) autoMap.preferred_training_mode = h;
      else if (low.includes('location') && !autoMap.preferred_location) autoMap.preferred_location = h;
      else if (low.includes('follow') && low.includes('date') && !autoMap.followup_date) autoMap.followup_date = h;
      else if (low.includes('follow') && low.includes('time') && !autoMap.followup_time) autoMap.followup_time = h;
      else if (low.includes('note') && !autoMap.notes) autoMap.notes = h;
      else if (low.includes('message') && !autoMap.additional_message) autoMap.additional_message = h;
    });
    return autoMap;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFilename(file.name);
    setImportResult(null);
    setPreviewData(null);

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'xls') {
      toast('warning', 'Legacy .xls Format', 'Please re-save legacy .xls workbooks as .xlsx or .csv before uploading.');
      return;
    }
    if (ext === 'xlsx') {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = await parseXlsxArrayBuffer(reader.result as ArrayBuffer);
          setCsvHeaders(parsed.headers);
          setCsvRows(parsed.rows);
          setColumnMap(autoGuessMapping(parsed.headers));
        } catch (err) {
          toast('error', 'Excel Parse Error', err instanceof Error ? err.message : 'Unable to parse the uploaded .xlsx workbook.');
        }
      };
      reader.readAsArrayBuffer(file);
      return;
    }

    // Fallback: CSV text parsing
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const parsed = parseCsvText(text);
      setCsvHeaders(parsed.headers);
      setCsvRows(parsed.rows);
      setColumnMap(autoGuessMapping(parsed.headers));
    };
    reader.readAsText(file);
  };

  const buildMappedRows = () =>
    csvRows.map((row) => {
      const obj: Record<string, string> = {};
      TARGET_FIELDS.forEach((tf) => {
        const csvHeader = columnMap[tf.key];
        if (!csvHeader) return;
        const idx = csvHeaders.indexOf(csvHeader);
        if (idx >= 0) obj[tf.key] = row[idx] || '';
      });
      return obj;
    });

  const handleDryRunPreview = async () => {
    if (!columnMap.full_name || !columnMap.mobile_number) {
      toast('error', 'Mapping Required', 'Map at least Full Name and Mobile Number columns first.');
      return;
    }
    setPreviewing(true);
    setImportResult(null);
    try {
      const res = await api.previewImportRows({
        filename: filename || 'enquiries.xlsx',
        rows: buildMappedRows(),
      });
      setPreviewData(res.data);
      toast('info', 'Dry-Run Validation Complete', `${res.data.valid_count} valid, ${res.data.duplicate_count} duplicates, ${res.data.invalid_count} invalid.`);
    } catch (err) {
      toast('error', 'Preview Failed', err instanceof ApiError ? err.message : 'Unable to validate rows.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleRunImport = async () => {
    if (!previewData) {
      toast('warning', 'Validate First', 'Run the Dry-Run Validation & Duplicate Preview before confirming import.');
      return;
    }
    setImporting(true);
    try {
      const res = await api.importCsvRows({
        filename: filename || 'enquiries.xlsx',
        duplicate_strategy: duplicateStrategy,
        rows: buildMappedRows(),
      });
      setImportResult(res.data);
      toast('success', 'Import Complete', res.message);
      loadAnalytics();
    } catch (err) {
      toast('error', 'Import Failed', err instanceof ApiError ? err.message : 'Unable to import records');
    } finally {
      setImporting(false);
    }
  };

  const buildUrl = (fmt: 'csv' | 'pdf' | 'xlsx') =>
    api.buildExportUrl(fmt, {
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      status: statusFilter || undefined,
      completion: completionFilter || undefined,
      source: sourceFilter || undefined,
    });

  const buildEntityUrl = (entity: 'followups' | 'meetings' | 'sessions' | 'tasks' | 'counsellors') =>
    api.buildEntityExportUrl(entity, {
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    });

  return (
    <AdminLayout title="Analytics, Reports & Excel/CSV Import" breadcrumb="Reports">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-full sm:w-fit max-w-full dark:bg-slate-800">
          {([
            { id: 'analytics', label: 'Live Analytics', show: true },
            { id: 'exports', label: 'Multi-Entity Exports', show: canViewExports },
            { id: 'import', label: 'Excel / CSV Import', show: canViewImport },
          ] as const)
            .filter((t) => t.show)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  navigate(`/reports/?tab=${t.id}`, { replace: true });
                }}
                className={`rounded-md px-3.5 py-2 sm:py-1.5 text-xs font-medium transition-colors ${
                  activeTab === t.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {t.label}
              </button>
            ))}
        </div>

        <div className="flex w-full sm:w-auto flex-wrap items-center gap-2 text-xs">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="From Date"
            className="flex-1 sm:flex-initial min-w-[130px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="To Date"
            className="flex-1 sm:flex-initial min-w-[130px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
          />
          <button
            type="button"
            onClick={loadAnalytics}
            disabled={analyticsLoading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${analyticsLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* TAB 1: LIVE ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          {analyticsError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {analyticsError}
            </div>
          )}

          {analytics && (
            <>
              {/* Operational KPI Row */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Admissions &amp; Fee Quoted</div>
                  <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {analytics.admissions.total_admissions}
                  </div>
                  <div className="mt-1 text-xs font-mono-tabular text-emerald-600">
                    ₹{Number(analytics.admissions.total_fee_quoted || 0).toLocaleString('en-IN')} quoted
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Follow-ups Performance</div>
                  <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {analytics.followups.completed} / {analytics.followups.total}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Overdue: <span className="font-semibold text-red-600">{analytics.followups.overdue}</span> · Today: {analytics.followups.due_today}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Google Meets &amp; Live Sessions</div>
                  <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {analytics.meetings.completed} / {analytics.meetings.total}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {analytics.sessions.total_sessions} sessions · {formatDurationMinutes(analytics.sessions.total_minutes)} total (avg {analytics.sessions.avg_minutes}m)
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Tasks Completion</div>
                  <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {analytics.tasks.completed} / {analytics.tasks.total}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Pending: {analytics.tasks.pending} · Overdue: <span className="font-semibold text-red-600">{analytics.tasks.overdue}</span>
                  </div>
                </div>
              </div>

              {/* Enrolments & Financial Collection Analytics (RBAC-Scoped) */}
              {(analytics.enrolments || analytics.fees) && (
                <div className="space-y-4">
                  {analytics.enrolments && (
                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Student Enrolments Breakdown</h3>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Total Enrolments</div>
                          <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">{analytics.enrolments.total}</div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Active Students</div>
                          <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-600">{analytics.enrolments.active}</div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Completed</div>
                          <div className="mt-1 font-mono-tabular text-lg font-bold text-sky-600">{analytics.enrolments.completed}</div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Cancelled / Dropped</div>
                          <div className="mt-1 font-mono-tabular text-lg font-bold text-red-600">{analytics.enrolments.cancelled}</div>
                        </div>
                      </div>
                    </div>
                  )}

                  {analytics.fees && (
                    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Fee Collections &amp; Outstanding Summary</h3>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Net Expected</div>
                          <div className="mt-1 font-mono-tabular text-base font-bold text-slate-900 dark:text-white">
                            ₹{Number(analytics.fees.total_expected || 0).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Net Collected</div>
                          <div className="mt-1 font-mono-tabular text-base font-bold text-emerald-600">
                            ₹{Number(analytics.fees.net_collected || 0).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Collected This Month</div>
                          <div className="mt-1 font-mono-tabular text-base font-bold text-blue-600">
                            ₹{Number(analytics.fees.month_collections || 0).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Total Outstanding</div>
                          <div className="mt-1 font-mono-tabular text-base font-bold text-amber-600">
                            ₹{Number(analytics.fees.total_outstanding || 0).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Overdue Amount</div>
                          <div className="mt-1 font-mono-tabular text-base font-bold text-red-600">
                            ₹{Number(analytics.fees.overdue_amount || 0).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                          <div className="text-slate-500">Total Refunded</div>
                          <div className="mt-1 font-mono-tabular text-base font-bold text-slate-600 dark:text-slate-300">
                            ₹{Number(analytics.fees.total_refunded || 0).toLocaleString('en-IN')}
                          </div>
                        </div>
                      </div>

                      {analytics.fees.course_collections && analytics.fees.course_collections.length > 0 && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                                <th className="py-2 font-medium">Course</th>
                                <th className="py-2 text-right font-medium">Accounts</th>
                                <th className="py-2 text-right font-medium">Expected</th>
                                <th className="py-2 text-right font-medium">Collected</th>
                                <th className="py-2 text-right font-medium">Balance</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {analytics.fees.course_collections.map((fc) => (
                                <tr key={fc.course}>
                                  <td className="py-2 font-medium text-slate-900 dark:text-white">{fc.course}</td>
                                  <td className="py-2 text-right font-mono-tabular">{fc.accounts}</td>
                                  <td className="py-2 text-right font-mono-tabular">₹{Number(fc.expected_total || 0).toLocaleString('en-IN')}</td>
                                  <td className="py-2 text-right font-mono-tabular text-emerald-600">₹{Number(fc.net_collected || 0).toLocaleString('en-IN')}</td>
                                  <td className="py-2 text-right font-mono-tabular text-amber-600">₹{Number(fc.outstanding_total || 0).toLocaleString('en-IN')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {(analytics.coupons || analytics.referrals) && (
                    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Coupons, Scholarship Offers &amp; Referral Attribution
                      </h3>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6 text-xs">
                        {analytics.coupons && (
                          <>
                            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                              <div className="text-slate-500">Offers Assigned</div>
                              <div className="mt-1 font-mono-tabular text-base font-bold text-slate-900 dark:text-white">
                                {analytics.coupons.total_assigned}
                              </div>
                            </div>
                            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                              <div className="text-slate-500">Redeemed</div>
                              <div className="mt-1 font-mono-tabular text-base font-bold text-emerald-600">
                                {analytics.coupons.redeemed}
                              </div>
                            </div>
                            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                              <div className="text-slate-500">Discounts Redeemed</div>
                              <div className="mt-1 font-mono-tabular text-base font-bold text-amber-600">
                                ₹{Number(analytics.coupons.redeemed_discount_value || 0).toLocaleString('en-IN')}
                              </div>
                            </div>
                            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                              <div className="text-slate-500">Revenue With Offers</div>
                              <div className="mt-1 font-mono-tabular text-base font-bold text-[var(--crm-primary)]">
                                ₹{Number(analytics.coupons.revenue_with_coupons || 0).toLocaleString('en-IN')}
                              </div>
                            </div>
                          </>
                        )}
                        {analytics.referrals && (
                          <>
                            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                              <div className="text-slate-500">Referral Attributed</div>
                              <div className="mt-1 font-mono-tabular text-base font-bold text-sky-600">
                                {analytics.referrals.total_attributed}
                              </div>
                            </div>
                            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                              <div className="text-slate-500">Referral Confirmed</div>
                              <div className="mt-1 font-mono-tabular text-base font-bold text-emerald-600">
                                {analytics.referrals.confirmed_enrolments}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Charts Row */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-4">
                    <BarChart3 className="h-4 w-4 text-[var(--crm-primary)]" /> Pipeline Stage Distribution
                  </h3>
                  <div className="h-64 min-w-0 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.pipeline}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="stage" tick={{ fontSize: 10 }} interval={0} angle={-20} textAnchor="end" height={55} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Lost Reasons Analysis</h3>
                  {analytics.lost_reasons.length === 0 ? (
                    <p className="py-12 text-center text-xs text-slate-400">No lost leads recorded in this period.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {analytics.lost_reasons.map((lr) => (
                        <div key={lr.reason} className="flex items-center justify-between text-xs">
                          <span className="text-slate-700 dark:text-slate-300 truncate pr-2">{lr.reason}</span>
                          <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">{lr.count}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <h4 className="mt-6 text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Priority Breakdown</h4>
                  <div className="grid grid-cols-3 gap-2">
                    {analytics.priority_breakdown.map((p) => (
                      <div key={p.priority} className="rounded-lg border border-slate-200 p-2.5 text-center dark:border-slate-800">
                        <div className="text-[11px] text-slate-500">{p.priority}</div>
                        <div className="font-mono-tabular text-base font-bold text-slate-900 dark:text-white">{p.count}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Counsellor Performance & Session Duration */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Counsellor Performance &amp; Workload</h3>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                        <th className="py-2 font-medium">Counsellor</th>
                        <th className="py-2 text-right font-medium">Assigned</th>
                        <th className="py-2 text-right font-medium">Active</th>
                        <th className="py-2 text-right font-medium">Converted</th>
                        <th className="py-2 text-right font-medium">Lost</th>
                        <th className="py-2 text-right font-medium">Conv %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {analytics.by_counsellor.map((c) => {
                        const rate = c.total_assigned > 0 ? Math.round((c.converted / c.total_assigned) * 100) : 0;
                        return (
                          <tr key={c.counsellor_id}>
                            <td className="py-2 font-medium text-slate-900 dark:text-white">{c.counsellor}</td>
                            <td className="py-2 text-right font-mono-tabular">{c.total_assigned}</td>
                            <td className="py-2 text-right font-mono-tabular">{c.active_pipeline}</td>
                            <td className="py-2 text-right font-mono-tabular text-emerald-600 font-semibold">{c.converted}</td>
                            <td className="py-2 text-right font-mono-tabular text-red-600">{c.lost}</td>
                            <td className="py-2 text-right font-mono-tabular font-semibold">{rate}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Counsellor Session Duration</h3>
                  {analytics.sessions.by_counsellor.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-400">No live counselling sessions recorded yet.</p>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                          <th className="py-2 font-medium">Counsellor</th>
                          <th className="py-2 text-right font-medium">Sessions</th>
                          <th className="py-2 text-right font-medium">Total</th>
                          <th className="py-2 text-right font-medium">Avg</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {analytics.sessions.by_counsellor.map((s) => (
                          <tr key={s.counsellor}>
                            <td className="py-2 font-medium text-slate-900 dark:text-white">{s.counsellor}</td>
                            <td className="py-2 text-right font-mono-tabular">{s.session_count}</td>
                            <td className="py-2 text-right font-mono-tabular">{formatDurationMinutes(s.total_minutes)}</td>
                            <td className="py-2 text-right font-mono-tabular">{s.avg_minutes}m</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* Course-wise & Source-wise Tables */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Course-Wise Enquiries &amp; Conversions</h3>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                        <th className="py-2 font-medium">Course</th>
                        <th className="py-2 text-right font-medium">Leads</th>
                        <th className="py-2 text-right font-medium">Converted</th>
                        <th className="py-2 text-right font-medium">Lost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {analytics.by_course.slice(0, 15).map((c) => (
                        <tr key={c.course}>
                          <td className="py-2 font-medium text-slate-900 dark:text-white">{c.course}</td>
                          <td className="py-2 text-right font-mono-tabular">{c.total}</td>
                          <td className="py-2 text-right font-mono-tabular text-emerald-600">{c.converted}</td>
                          <td className="py-2 text-right font-mono-tabular text-red-600">{c.lost}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Source-Wise Conversion</h3>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                        <th className="py-2 font-medium">Source</th>
                        <th className="py-2 text-right font-medium">Leads</th>
                        <th className="py-2 text-right font-medium">Converted</th>
                        <th className="py-2 text-right font-medium">Conv %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {analytics.by_source.map((s) => (
                        <tr key={s.source}>
                          <td className="py-2 font-medium text-slate-900 dark:text-white">{s.source}</td>
                          <td className="py-2 text-right font-mono-tabular">{s.total}</td>
                          <td className="py-2 text-right font-mono-tabular text-emerald-600">{s.converted}</td>
                          <td className="py-2 text-right font-mono-tabular">
                            {s.total > 0 ? Math.round((s.converted / s.total) * 100) : 0}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: MULTI-ENTITY EXPORTS */}
      {activeTab === 'exports' && (
        <div className="space-y-6">
          {hasPermission('reports.export') ? (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Export Filtered Enquiry Reports</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Generate live MariaDB reports in UTF-8 CSV, branded PDF (Dompdf), or multi-sheet Excel XLSX (PhpSpreadsheet).
                </p>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div>
                    <label className="block text-xs font-medium mb-1">From Date</label>
                    <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">To Date</label>
                    <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Status</label>
                    <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                      <option value="">All Statuses</option>
                      {['New', 'Prospect', 'Callback', 'Contacted', 'Interested', 'Follow-up Required', 'Counselling Scheduled', 'Converted', 'Not Interested', 'Lost', 'New - Incomplete'].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Completion</label>
                    <select value={completionFilter} onChange={(e) => setCompletionFilter(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                      <option value="">All</option>
                      <option value="Complete">Complete</option>
                      <option value="Partial">Incomplete</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Source</label>
                    <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                      <option value="">All Sources</option>
                      {['Website', 'Instagram', 'Facebook', 'WhatsApp', 'Google Ads', 'Google Search', 'Referral', 'Direct Walk-in', 'Phone Call', 'Other'].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <a
                    href={buildUrl('csv')}
                    className="inline-flex items-center gap-2 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
                  >
                    <Download className="h-4 w-4" />
                    Download Enquiries CSV
                  </a>
                  <a
                    href={buildUrl('xlsx')}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    Download Enquiries Excel (.xlsx)
                  </a>
                  <a
                    href={buildUrl('pdf')}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <FileText className="h-4 w-4 text-red-600" />
                    Download Branded PDF
                  </a>
                </div>
              </div>

              {/* Multi-Entity Operational CSV Exports */}
              <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Multi-Entity CRM Exports (CSV)</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Download dedicated operational reports filtered by the selected From/To Date range above.
                </p>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {([
                    { entity: 'followups', label: 'Follow-ups Log' },
                    { entity: 'meetings', label: 'Google Meets Log' },
                    { entity: 'sessions', label: 'Live Sessions & Duration' },
                    { entity: 'tasks', label: 'Tasks & Reminders' },
                    { entity: 'counsellors', label: 'Counsellor Summary' },
                  ] as const).map((item) => (
                    <a
                      key={item.entity}
                      href={buildEntityUrl(item.entity)}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>{item.label}</span>
                      <Download className="h-4 w-4 text-[var(--crm-primary)] shrink-0" />
                    </a>
                  ))}
                  {(hasPermission('enrolments.view') || hasPermission('enrolments.view_assigned')) && (
                    <a
                      href={api.buildEnrolmentsCsvUrl({ date_from: dateFrom || undefined, date_to: dateTo || undefined })}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>Student Enrolments CSV</span>
                      <Download className="h-4 w-4 text-emerald-600 shrink-0" />
                    </a>
                  )}
                  {(hasPermission('fees.reports') || hasPermission('fees.view')) && (
                    <a
                      href={api.buildFeesCsvUrl({ date_from: dateFrom || undefined, date_to: dateTo || undefined })}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>Student Fees &amp; Balances CSV</span>
                      <Download className="h-4 w-4 text-indigo-600 shrink-0" />
                    </a>
                  )}
                  {(hasPermission('coupons.reports') || hasPermission('coupons.view')) && (
                    <a
                      href={api.buildCouponReportsCsvUrl('assignments', { date_from: dateFrom || undefined, date_to: dateTo || undefined })}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>Coupon Assignments CSV</span>
                      <Download className="h-4 w-4 text-amber-600 shrink-0" />
                    </a>
                  )}
                  {(hasPermission('referrals.reports') || hasPermission('referrals.view')) && (
                    <a
                      href={api.buildCouponReportsCsvUrl('referrals', { date_from: dateFrom || undefined, date_to: dateTo || undefined })}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>Referral Attributions CSV</span>
                      <Download className="h-4 w-4 text-sky-600 shrink-0" />
                    </a>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              You do not have permission to export reports.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: EXCEL / CSV IMPORT WITH DRY-RUN PREVIEW */}
      {activeTab === 'import' && (
        <div className="space-y-6">
          {hasPermission('reports.import') ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Import Enquiries via Excel (.xlsx / .xls) or CSV</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Upload a spreadsheet, map columns to CRM fields, run a non-destructive Dry-Run Validation &amp; Duplicate Preview, and explicitly confirm before writing to Hostinger MariaDB.
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-4">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
                  <Upload className="h-4 w-4 text-[var(--crm-primary)]" />
                  <span>{filename || 'Choose Excel (.xlsx, .xls) or CSV (.csv)'}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>

                {csvRows.length > 0 && (
                  <span className="font-mono-tabular text-xs text-slate-500">
                    {csvRows.length} data rows detected · {csvHeaders.length} columns
                  </span>
                )}
              </div>

              {csvHeaders.length > 0 && (
                <div className="mt-6 space-y-5">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">1. Map Spreadsheet Columns</h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {TARGET_FIELDS.map((tf) => (
                        <div key={tf.key}>
                          <label className="block text-xs font-medium mb-1">{tf.label}</label>
                          <select
                            value={columnMap[tf.key] || ''}
                            onChange={(e) => {
                              setColumnMap({ ...columnMap, [tf.key]: e.target.value });
                              setPreviewData(null);
                            }}
                            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="">-- Ignore --</option>
                            {csvHeaders.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Step 2: Dry-Run Validation */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">2. Dry-Run Validation &amp; Duplicate Check</h3>
                      <p className="text-xs text-slate-500">
                        Checks every row against existing MariaDB mobile numbers and validation rules without writing to the database.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={previewing}
                      onClick={handleDryRunPreview}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <ShieldCheck className="h-4 w-4 text-[var(--crm-primary)]" />
                      {previewing ? 'Validating...' : `Run Dry-Run Preview (${csvRows.length} rows)`}
                    </button>
                  </div>

                  {previewData && (
                    <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
                          <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-4 w-4" /> Valid New Leads
                          </div>
                          <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-800 dark:text-emerald-200">
                            {previewData.valid_count}
                          </div>
                        </div>
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/40">
                          <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="h-4 w-4" /> Existing Duplicates
                          </div>
                          <div className="mt-1 font-mono-tabular text-lg font-bold text-amber-800 dark:text-amber-200">
                            {previewData.duplicate_count}
                          </div>
                        </div>
                        <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/40">
                          <div className="font-semibold text-red-700 dark:text-red-300">Invalid Rows (Will Fail)</div>
                          <div className="mt-1 font-mono-tabular text-lg font-bold text-red-800 dark:text-red-200">
                            {previewData.invalid_count}
                          </div>
                        </div>
                      </div>

                      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                              <th className="px-3 py-2 font-medium">Row</th>
                              <th className="px-3 py-2 font-medium">Name</th>
                              <th className="px-3 py-2 font-medium">Mobile</th>
                              <th className="px-3 py-2 font-medium">Status / Priority</th>
                              <th className="px-3 py-2 font-medium">Check Result</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {previewData.preview_rows.map((pr) => (
                              <tr key={pr.row}>
                                <td className="px-3 py-2 font-mono-tabular">#{pr.row}</td>
                                <td className="px-3 py-2 font-medium">{pr.full_name || '—'}</td>
                                <td className="px-3 py-2 font-mono-tabular">{pr.mobile_number || '—'}</td>
                                <td className="px-3 py-2">{pr.status_name} · {pr.priority}</td>
                                <td className="px-3 py-2">
                                  {pr.state === 'valid' && <span className="text-emerald-600 font-semibold">Valid</span>}
                                  {pr.state === 'duplicate' && (
                                    <span className="text-amber-600 font-semibold">Duplicate ({pr.existing_code})</span>
                                  )}
                                  {pr.state === 'invalid' && (
                                    <span className="text-red-600 font-semibold">{pr.error}</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {previewData.errors.length > 0 && (
                        <div className="rounded-lg border border-red-200 bg-white p-3 text-xs dark:border-red-900 dark:bg-slate-900">
                          <div className="font-semibold text-red-700 dark:text-red-400 mb-1">
                            Invalid Record Report ({previewData.errors.length} rows)
                          </div>
                          <ul className="max-h-36 overflow-y-auto space-y-1 text-red-600 dark:text-red-400">
                            {previewData.errors.map((er, i) => (
                              <li key={i}>
                                Row #{er.row} ({er.name || 'Unnamed'} / {er.mobile || 'No mobile'}): {er.error}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Step 3: Explicit Confirm & Import */}
                      <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                        <div>
                          <label className="block text-xs font-medium mb-1">Duplicate Mobile Number Handling</label>
                          <select
                            value={duplicateStrategy}
                            onChange={(e) => setDuplicateStrategy(e.target.value as any)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="skip">Skip existing mobile numbers (Safe Default — never overwrites)</option>
                            <option value="update">Update existing enquiry record with mapped fields</option>
                            <option value="create">Create separate new enquiry record anyway</option>
                          </select>
                        </div>

                        <button
                          type="button"
                          disabled={importing}
                          onClick={handleRunImport}
                          className="rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          {importing ? 'Importing into MariaDB...' : `Confirm & Import ${previewData.total} Rows`}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {importResult && (
                <div className="mt-6 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Import Committed: {importResult.imported} Imported · {importResult.skipped} Skipped · {importResult.failed} Failed
                  </div>
                  {importResult.errors.length > 0 && (
                    <ul className="mt-2 max-h-40 overflow-y-auto space-y-1 text-red-700 dark:text-red-400">
                      {importResult.errors.map((er, idx) => (
                        <li key={idx}>Row {er.row}: {er.error}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              You do not have permission to import leads.
            </div>
          )}

          {/* Import History Table */}
          {analytics && analytics.import_history && analytics.import_history.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white mb-3">
                <History className="h-4 w-4 text-[var(--crm-primary)]" /> Recent Import History
              </h3>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                    <th className="py-2 font-medium">File</th>
                    <th className="py-2 font-medium">Duplicate Rule</th>
                    <th className="py-2 text-right font-medium">Total</th>
                    <th className="py-2 text-right font-medium">Imported</th>
                    <th className="py-2 text-right font-medium">Skipped</th>
                    <th className="py-2 text-right font-medium">Failed</th>
                    <th className="py-2 text-right font-medium">Imported By / Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {analytics.import_history.map((h) => (
                    <tr key={h.id}>
                      <td className="py-2 font-medium text-slate-900 dark:text-white">{h.filename}</td>
                      <td className="py-2 capitalize">{h.duplicate_strategy}</td>
                      <td className="py-2 text-right font-mono-tabular">{h.total_rows}</td>
                      <td className="py-2 text-right font-mono-tabular text-emerald-600 font-semibold">{h.imported_rows}</td>
                      <td className="py-2 text-right font-mono-tabular text-amber-600">{h.skipped_rows}</td>
                      <td className="py-2 text-right font-mono-tabular text-red-600">{h.failed_rows}</td>
                      <td className="py-2 text-right text-slate-500">
                        {h.imported_by_name || 'Admin'} · {formatDateTime(h.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </AdminLayout>
  );
};
