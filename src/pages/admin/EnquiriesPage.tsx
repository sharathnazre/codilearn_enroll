import React, { useCallback, useEffect, useState } from 'react';
import {
  Columns3,
  CopyCheck,
  Download,
  Eye,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { EnquirySource, EnquiryStatus, EnquirySummary } from '../../types/crm';
import { DEFAULT_CATEGORIES, formatDateTime, isValidIndianMobile } from '../../utils/validation';
import { buildMailtoUrl, buildWhatsAppUrl, getPriorityBadgeClass } from '../../utils/crmHelpers';

const ALL_COLUMNS = [
  { key: 'enquiry_code', label: 'Enquiry ID' },
  { key: 'full_name', label: 'Name' },
  { key: 'mobile_number', label: 'Mobile' },
  { key: 'email', label: 'Email' },
  { key: 'priority', label: 'Priority' },
  { key: 'lead_score', label: 'Score' },
  { key: 'retention_keep_active', label: 'Retention' },
  { key: 'profile_type', label: 'Profile Type' },
  { key: 'course_interests', label: 'Course Interests' },
  { key: 'source_name', label: 'Source' },
  { key: 'created_at', label: 'Date' },
  { key: 'counsellor_name', label: 'Counsellor' },
  { key: 'status_name', label: 'Status' },
  { key: 'completion_status', label: 'Completion' },
];

export const EnquiriesPage: React.FC = () => {
  const { navigate, hasPermission, toast } = useApp();
  const [items, setItems] = useState<EnquirySummary[]>([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, per_page: 20, total_pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statuses, setStatuses] = useState<EnquiryStatus[]>([]);
  const [sources, setSources] = useState<EnquirySource[]>([]);
  const [counsellors, setCounsellors] = useState<any[]>([]);

  // Filters & Quick Stage Tabs
  const [quickTab, setQuickTab] = useState<string>('all');
  const [stageCounts, setStageCounts] = useState<Record<string, number>>({});
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [completionFilter, setCompletionFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [profileFilter, setProfileFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [retentionFilter, setRetentionFilter] = useState('');
  const [followupBucketFilter, setFollowupBucketFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [counsellorFilter, setCounsellorFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [debouncedCourse, setDebouncedCourse] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [page, setPage] = useState(1);

  const [visibleCols, setVisibleCols] = useState<string[]>([
    'enquiry_code',
    'full_name',
    'mobile_number',
    'priority',
    'lead_score',
    'retention_keep_active',
    'course_interests',
    'source_name',
    'created_at',
    'counsellor_name',
    'status_name',
  ]);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkStatusVal, setBulkStatusVal] = useState('');
  const [bulkCounsellorVal, setBulkCounsellorVal] = useState('');
  const [bulkPriorityVal, setBulkPriorityVal] = useState('');
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);
  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [dupGroups, setDupGroups] = useState<any[]>([]);
  const [dupLoading, setDupLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<EnquirySummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Manual enquiry creation modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newLead, setNewLead] = useState({
    full_name: '',
    mobile_number: '',
    email: '',
    profile_type: 'Student' as 'Student' | 'Working Professional',
    priority: 'Medium' as 'High' | 'Medium' | 'Low',
    source_name: 'Direct Walk-in',
    preferred_training_mode: 'Hybrid',
    preferred_location: '',
    interests: [] as string[],
    additional_message: '',
  });

  useEffect(() => {
    Promise.all([
      api.listStatuses().catch(() => null),
      api.listUsers(true).catch(() => null),
    ]).then(([stRes, uRes]) => {
      if (stRes?.data) {
        setStatuses(stRes.data.statuses || []);
        setSources(stRes.data.sources || []);
      }
      if (uRes?.data) {
        setCounsellors(uRes.data.users || []);
      }
    });
  }, []);

  // Debounce free-text search & course filter to prevent redundant API requests on every keystroke
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedCourse(courseFilter.trim());
    }, 300);
    return () => window.clearTimeout(t);
  }, [courseFilter]);

  // Auto-open quick enquiry creation modal when navigated via ?new=1
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('new') === '1' && hasPermission('enquiries.create')) {
      setCreateOpen(true);
      params.delete('new');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, [hasPermission]);

  // Escape key closes open modals / menus
  useEffect(() => {
    if (!createOpen && !dupModalOpen && !colMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCreateOpen(false);
        setDupModalOpen(false);
        setColMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createOpen, dupModalOpen, colMenuOpen]);

  const loadEnquiries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listEnquiries({
        page,
        per_page: 20,
        search: debouncedSearch || undefined,
        status: statusFilter || undefined,
        completion: completionFilter || undefined,
        source: sourceFilter || undefined,
        profile_type: profileFilter || undefined,
        priority: priorityFilter || undefined,
        retention: retentionFilter || undefined,
        followup_bucket: followupBucketFilter || undefined,
        show_deleted: showDeleted ? 1 : undefined,
        counsellor_id: counsellorFilter || undefined,
        course: debouncedCourse || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      setItems(res.data.items || []);
      if (res.data.counts) setStageCounts(res.data.counts);
      setPagination(res.data.pagination || { total: 0, page: 1, per_page: 20, total_pages: 1 });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load enquiries.');
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, statusFilter, completionFilter, sourceFilter, profileFilter, priorityFilter, retentionFilter, followupBucketFilter, showDeleted, counsellorFilter, debouncedCourse, dateFrom, dateTo, sortBy, sortDir]);

  useEffect(() => {
    loadEnquiries();
  }, [loadEnquiries]);

  const resetAllFilters = () => {
    setQuickTab('all');
    setSearch('');
    setDebouncedSearch('');
    setStatusFilter('');
    setCompletionFilter('');
    setSourceFilter('');
    setProfileFilter('');
    setPriorityFilter('');
    setRetentionFilter('');
    setFollowupBucketFilter('');
    setShowDeleted(false);
    setCounsellorFilter('');
    setCourseFilter('');
    setDebouncedCourse('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const applyQuickTab = (tabKey: string) => {
    setQuickTab(tabKey);
    setPage(1);
    setSelectedIds([]);
    setFollowupBucketFilter('');
    setShowDeleted(false);
    if (tabKey === 'all') setStatusFilter('');
    else if (tabKey === 'overdue') {
      setStatusFilter('');
      setFollowupBucketFilter('overdue');
    } else if (tabKey === 'archived') {
      setStatusFilter('');
      setShowDeleted(true);
    } else {
      setStatusFilter(tabKey);
    }
  };

  const handleBulkAction = async (
    action: 'status' | 'assign' | 'priority' | 'retention' | 'delete' | 'restore',
    extra: Record<string, any> = {}
  ) => {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await api.bulkEnquiries({ action, ids: selectedIds, ...extra });
      toast('success', 'Bulk Action Completed', res.message || `Updated ${selectedIds.length} lead(s).`);
      setSelectedIds([]);
      setBulkDeleteConfirm(false);
      loadEnquiries();
    } catch (err: any) {
      toast('error', 'Bulk Action Failed', err?.message || 'Unable to execute bulk action.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleToggleRetention = async (item: EnquirySummary) => {
    const nextKeep = !(Number(item.retention_keep_active ?? 1) === 1);
    try {
      await api.bulkEnquiries({ action: 'retention', ids: [item.id], retention_keep_active: nextKeep });
      toast('success', 'Retention Updated', `${item.full_name}: Retention ${nextKeep ? 'ON' : 'OFF (Countdown active)'}`);
      loadEnquiries();
    } catch (err: any) {
      toast('error', 'Update Failed', err?.message || 'Unable to toggle retention.');
    }
  };

  const handleFindDuplicates = async () => {
    setDupModalOpen(true);
    setDupLoading(true);
    try {
      const res = await api.bulkEnquiries({ action: 'find_duplicates' });
      setDupGroups(res.data?.groups || []);
    } catch (err: any) {
      toast('error', 'Duplicate Scan Failed', err?.message || 'Unable to scan duplicates.');
    } finally {
      setDupLoading(false);
    }
  };

  const handleQuickStatus = async (id: number, statusName: string) => {
    try {
      await api.changeEnquiryStatus(id, statusName);
      toast('success', 'Status Updated', `Enquiry status changed to ${statusName}`);
      loadEnquiries();
    } catch (err) {
      toast('error', 'Update Failed', err instanceof Error ? err.message : 'Error updating status');
    }
  };

  const handleQuickAssign = async (enquiryId: number, counsellorId: number) => {
    try {
      await api.assignCounsellor(enquiryId, counsellorId);
      toast('success', 'Counsellor Assigned');
      loadEnquiries();
    } catch (err) {
      toast('error', 'Assignment Failed', err instanceof Error ? err.message : 'Error assigning counsellor');
    }
  };

  const handleQuickPriority = async (enquiryId: number, priority: 'High' | 'Medium' | 'Low') => {
    try {
      await api.bulkEnquiries({ action: 'priority', ids: [enquiryId], priority });
      toast('success', 'Priority Updated', `Lead priority set to ${priority}`);
      loadEnquiries();
    } catch (err) {
      toast('error', 'Update Failed', err instanceof Error ? err.message : 'Error updating priority');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteEnquiry(deleteTarget.id);
      toast('success', 'Enquiry Deleted', `${deleteTarget.enquiry_code} has been archived.`);
      setDeleteTarget(null);
      loadEnquiries();
    } catch (err) {
      toast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete enquiry');
    } finally {
      setDeleting(false);
    }
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newLead.full_name.trim().length < 2 || !isValidIndianMobile(newLead.mobile_number)) {
      toast('error', 'Validation Error', 'Enter valid full name and 10-digit Indian mobile number.');
      return;
    }
    setCreating(true);
    try {
      const res = await api.createEnquiry({ ...newLead, admin_created: true });
      toast('success', 'Enquiry Created', `Reference: ${res.data.enquiry_code}`);
      setCreateOpen(false);
      setNewLead({
        full_name: '',
        mobile_number: '',
        email: '',
        profile_type: 'Student',
        priority: 'Medium',
        source_name: 'Direct Walk-in',
        preferred_training_mode: 'Hybrid',
        preferred_location: '',
        interests: [],
        additional_message: '',
      });
      loadEnquiries();
    } catch (err) {
      toast('error', 'Creation Failed', err instanceof Error ? err.message : 'Unable to create enquiry');
    } finally {
      setCreating(false);
    }
  };

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds(checked ? items.map((i) => i.id) : []);
  };

  const exportUrl = (fmt: 'csv' | 'pdf' | 'xlsx') =>
    api.buildExportUrl(fmt, {
      ids: selectedIds.length > 0 ? selectedIds.join(',') : undefined,
      status: statusFilter || undefined,
      completion: completionFilter || undefined,
      source: sourceFilter || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    });

  return (
    <AdminLayout
      title="Enquiry Management"
      breadcrumb="Enquiries"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleFindDuplicates}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <CopyCheck className="h-3.5 w-3.5" />
            Duplicates
          </button>
          {hasPermission('reports.export') && (
            <a
              href={exportUrl('csv')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
          )}
          {hasPermission('enquiries.create') && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)] whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Enquiry
            </button>
          )}
        </div>
      }
    >
      {/* Quick Pipeline Stage Tabs */}
      <div className="mb-4 flex flex-wrap gap-1.5">
        {[
          { key: 'all', label: 'All Active', count: stageCounts.all },
          { key: 'Prospect', label: 'Prospects', count: stageCounts.prospect },
          { key: 'Callback', label: 'Callback', count: stageCounts.callback },
          { key: 'Interested', label: 'Interested', count: stageCounts.interested },
          { key: 'Follow-up Required', label: 'Follow-up Req.', count: stageCounts.followup_required },
          { key: 'overdue', label: 'Overdue Follow-ups', count: stageCounts.overdue },
          { key: 'Converted', label: 'Converted', count: stageCounts.converted },
          { key: 'Lost', label: 'Lost', count: stageCounts.lost },
          ...(hasPermission('enquiries.delete') ? [{ key: 'archived', label: 'Archived', count: stageCounts.archived }] : []),
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => applyQuickTab(t.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              quickTab === t.key
                ? 'bg-[var(--crm-primary)] text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {t.label} {t.count !== undefined ? `(${t.count})` : ''}
          </button>
        ))}
      </div>
      {/* Filters Toolbar */}
      <div className="mb-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search ID, name, mobile, email..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="">All Statuses</option>
            {statuses.map((st) => (
              <option key={st.id} value={st.name}>
                {st.name}
              </option>
            ))}
          </select>

          <select
            value={completionFilter}
            onChange={(e) => {
              setCompletionFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="">Complete &amp; Partial</option>
            <option value="Complete">Complete Only</option>
            <option value="Partial">Incomplete (Autosaved)</option>
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="">All Sources</option>
            {sources.map((src) => (
              <option key={src.id} value={src.name}>
                {src.name}
              </option>
            ))}
          </select>

          <select
            value={profileFilter}
            onChange={(e) => {
              setProfileFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="">All Profiles</option>
            <option value="Student">Student</option>
            <option value="Working Professional">Working Professional</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
            <input
              type="text"
              value={courseFilter}
              onChange={(e) => {
                setCourseFilter(e.target.value);
                setPage(1);
              }}
              placeholder="Filter course..."
              className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <select
              value={counsellorFilter}
              onChange={(e) => {
                setCounsellorFilter(e.target.value);
                setPage(1);
              }}
              className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="">All Counsellors</option>
              {counsellors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
            <select
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setPage(1);
              }}
              className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">All Priorities</option>
              <option value="High">High Priority</option>
              <option value="Medium">Medium Priority</option>
              <option value="Low">Low Priority</option>
            </select>
            <select
              value={retentionFilter}
              onChange={(e) => {
                setRetentionFilter(e.target.value);
                setPage(1);
              }}
              className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Retention: All</option>
              <option value="on">Retention ON</option>
              <option value="off">Retention OFF (Countdown)</option>
            </select>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              aria-label="From Date"
              className="flex-1 min-w-[130px] sm:flex-initial rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              aria-label="To Date"
              className="flex-1 min-w-[130px] sm:flex-initial rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setColMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              <Columns3 className="h-3.5 w-3.5" />
              Columns
            </button>
            {colMenuOpen && (
              <div className="absolute right-0 top-full z-20 mt-1.5 w-52 rounded-lg border border-slate-200 bg-white p-2.5 shadow-lg dark:border-slate-800 dark:bg-slate-900">
                {ALL_COLUMNS.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 py-1 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={visibleCols.includes(c.key)}
                      onChange={(e) => {
                        setVisibleCols((prev) =>
                          e.target.checked ? [...prev, c.key] : prev.filter((k) => k !== c.key)
                        );
                      }}
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/90 px-4 py-3 text-xs dark:border-blue-900 dark:bg-blue-950/40">
          <div className="font-bold text-blue-900 dark:text-blue-200">
            {selectedIds.length} lead(s) selected
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!showDeleted ? (
              <>
                <select
                  value={bulkStatusVal}
                  onChange={(e) => setBulkStatusVal(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="">Set Status...</option>
                  {statuses.map((st) => (
                    <option key={st.id} value={st.name}>{st.name}</option>
                  ))}
                </select>
                {bulkStatusVal && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkAction('status', { status_name: bulkStatusVal })}
                    className="rounded-lg bg-[var(--crm-primary)] px-2.5 py-1 font-semibold text-white"
                  >
                    Apply
                  </button>
                )}

                {hasPermission('enquiries.assign') && (
                  <>
                    <select
                      value={bulkCounsellorVal}
                      onChange={(e) => setBulkCounsellorVal(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="">Assign Counsellor...</option>
                      {counsellors.map((c) => (
                        <option key={c.id} value={c.id}>{c.full_name}</option>
                      ))}
                    </select>
                    {bulkCounsellorVal && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => handleBulkAction('assign', { counsellor_id: Number(bulkCounsellorVal) })}
                        className="rounded-lg bg-[var(--crm-primary)] px-2.5 py-1 font-semibold text-white"
                      >
                        Assign
                      </button>
                    )}
                  </>
                )}

                <select
                  value={bulkPriorityVal}
                  onChange={(e) => setBulkPriorityVal(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="">Set Priority...</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
                {bulkPriorityVal && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkAction('priority', { priority: bulkPriorityVal })}
                    className="rounded-lg bg-[var(--crm-primary)] px-2.5 py-1 font-semibold text-white"
                  >
                    Apply
                  </button>
                )}

                {hasPermission('enquiries.delete') && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setBulkDeleteConfirm(true)}
                    className="rounded-lg bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700"
                  >
                    Archive ({selectedIds.length})
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('restore')}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Restore Selected ({selectedIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Data Container: Mobile Cards (md:hidden) + Desktop Table (hidden md:block) */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Mobile Responsive Lead Cards */}
        <div className="divide-y divide-slate-200 md:hidden dark:divide-slate-800">
          {loading ? (
            <div className="space-y-3 p-4">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="space-y-2 rounded-lg border border-slate-100 p-3 dark:border-slate-800">
                  <div className="h-4 w-40 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-28 animate-pulse rounded bg-slate-100 dark:bg-slate-800/80" />
                  <div className="h-8 w-full animate-pulse rounded bg-slate-100 dark:bg-slate-800/80" />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">No matching enquiries found.</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Reset Filters
                </button>
                {hasPermission('enquiries.create') && (
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="rounded-lg bg-[var(--crm-btn-bg)] px-3 py-2 text-xs font-semibold text-white"
                  >
                    + Add Enquiry
                  </button>
                )}
              </div>
            </div>
          ) : (
            items.map((item) => (
              <div key={item.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(item.id)}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id)
                        )
                      }
                      aria-label={`Select ${item.full_name}`}
                      className="mt-1 h-4 w-4 shrink-0"
                    />
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => navigate(`/enquiries/${item.id}`)}
                        className="text-left text-sm font-semibold text-slate-900 hover:text-[var(--crm-primary)] dark:text-white truncate block max-w-full"
                      >
                        {item.full_name}
                      </button>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {item.enquiry_code} · {item.mobile_number}
                      </p>
                    </div>
                  </div>
                  <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold ${getPriorityBadgeClass(item.priority)}`}>
                    {item.priority || 'Medium'}
                  </span>
                </div>

                <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                  <p className="truncate">
                    {item.course_interests || 'No course selected'} · {item.source_name}
                  </p>
                  <p className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                    Score {item.lead_score ?? 0} · {formatDateTime(item.created_at)}
                    {Number(item.duplicate_count || 0) > 0 ? ` · ${item.duplicate_count} dup` : ''}
                  </p>
                </div>

                {/* Inline Status & Priority Controls */}
                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label={`Status for ${item.full_name}`}
                    value={item.status_name}
                    onChange={(e) => handleQuickStatus(item.id, e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {statuses.map((st) => (
                      <option key={st.id} value={st.name}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`Priority for ${item.full_name}`}
                    value={item.priority || 'Medium'}
                    onChange={(e) => handleQuickPriority(item.id, e.target.value as 'High' | 'Medium' | 'Low')}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="High">Priority: High</option>
                    <option value="Medium">Priority: Medium</option>
                    <option value="Low">Priority: Low</option>
                  </select>
                </div>

                {/* Touch-Friendly Action Row */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => navigate(`/enquiries/${item.id}`)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    View History
                  </button>
                  <a
                    href={buildWhatsAppUrl(item.whatsapp_number || item.mobile_number, `Hi ${item.full_name},`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`WhatsApp ${item.full_name}`}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-green-200 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-950/40 dark:text-green-300"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </a>
                  <a
                    href={`tel:+91${item.mobile_number}`}
                    aria-label={`Call ${item.full_name}`}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
                  >
                    <Phone className="h-4 w-4" />
                  </a>
                  {item.email && (
                    <a
                      href={buildMailtoUrl(item.email, `Regarding your course enquiry (${item.enquiry_code})`, `Hi ${item.full_name},\n\n`)}
                      aria-label={`Email ${item.full_name}`}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"
                    >
                      <Mail className="h-4 w-4" />
                    </a>
                  )}
                  {showDeleted ? (
                    <button
                      type="button"
                      onClick={() => api.bulkEnquiries({ action: 'restore', ids: [item.id] }).then(() => { toast('success', 'Restored'); loadEnquiries(); })}
                      aria-label={`Restore ${item.full_name}`}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  ) : (
                    hasPermission('enquiries.delete') && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        aria-label={`Archive ${item.full_name}`}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Data Table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={items.length > 0 && selectedIds.length === items.length}
                    onChange={(e) => toggleSelectAll(e.target.checked)}
                    aria-label="Select all enquiries on page"
                  />
                </th>
                {ALL_COLUMNS.filter((c) => visibleCols.includes(c.key)).map((col) => (
                  <th key={col.key} className="px-3 py-3 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        if (sortBy === col.key) setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
                        else {
                          setSortBy(col.key);
                          setSortDir('DESC');
                        }
                      }}
                      className="hover:text-slate-900 dark:hover:text-white"
                    >
                      {col.label}
                    </button>
                  </th>
                ))}
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx}>
                    <td colSpan={visibleCols.length + 2} className="px-4 py-3">
                      <div className="h-5 w-full animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                    </td>
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 2} className="px-4 py-12 text-center">
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      No matching enquiries found. Adjust your filters or add a new enquiry.
                    </p>
                    <div className="mt-3 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        Reset Filters
                      </button>
                      {hasPermission('enquiries.create') && (
                        <button
                          type="button"
                          onClick={() => setCreateOpen(true)}
                          className="rounded-lg bg-[var(--crm-btn-bg)] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          + Add Enquiry
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(item.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id)
                          )
                        }
                        aria-label={`Select ${item.full_name}`}
                      />
                    </td>
                    {visibleCols.includes('enquiry_code') && (
                      <td className="px-3 py-3 font-mono-tabular text-xs font-semibold text-[var(--crm-primary)] whitespace-nowrap">
                        <button type="button" onClick={() => navigate(`/enquiries/${item.id}`)} className="hover:underline">
                          {item.enquiry_code}
                        </button>
                      </td>
                    )}
                    {visibleCols.includes('full_name') && (
                      <td className="px-3 py-3 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => navigate(`/enquiries/${item.id}`)}
                          className="hover:text-[var(--crm-primary)] text-left"
                        >
                          {item.full_name}
                        </button>
                        {Number(item.duplicate_count || 0) > 0 && (
                          <span className="ml-1.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            {item.duplicate_count} dup
                          </span>
                        )}
                      </td>
                    )}
                    {visibleCols.includes('mobile_number') && (
                      <td className="px-3 py-3 font-mono-tabular text-xs whitespace-nowrap">{item.mobile_number}</td>
                    )}
                    {visibleCols.includes('email') && (
                      <td className="px-3 py-3 text-xs text-slate-600 dark:text-slate-400">{item.email || '—'}</td>
                    )}
                    {visibleCols.includes('priority') && (
                      <td className="px-3 py-3 text-xs whitespace-nowrap">
                        <select
                          aria-label={`Priority for ${item.full_name}`}
                          value={item.priority || 'Medium'}
                          onChange={(e) => handleQuickPriority(item.id, e.target.value as 'High' | 'Medium' | 'Low')}
                          className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${getPriorityBadgeClass(item.priority)}`}
                        >
                          <option value="High">High</option>
                          <option value="Medium">Medium</option>
                          <option value="Low">Low</option>
                        </select>
                      </td>
                    )}
                    {visibleCols.includes('lead_score') && (
                      <td className="px-3 py-3 font-mono-tabular text-xs font-bold whitespace-nowrap">
                        <span className={Number(item.lead_score || 0) >= 60 ? 'text-emerald-600' : 'text-slate-600 dark:text-slate-300'}>
                          {item.lead_score ?? 0}
                        </span>
                      </td>
                    )}
                    {visibleCols.includes('retention_keep_active') && (
                      <td className="px-3 py-3 text-xs whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleRetention(item)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            Number(item.retention_keep_active ?? 1) === 1
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {Number(item.retention_keep_active ?? 1) === 1 ? 'ON' : 'OFF'}
                        </button>
                      </td>
                    )}
                    {visibleCols.includes('profile_type') && (
                      <td className="px-3 py-3 text-xs whitespace-nowrap">{item.profile_type}</td>
                    )}
                    {visibleCols.includes('course_interests') && (
                      <td className="px-3 py-3 text-xs max-w-[200px] truncate" title={item.course_interests || ''}>
                        {item.course_interests || '—'}
                      </td>
                    )}
                    {visibleCols.includes('source_name') && (
                      <td className="px-3 py-3 text-xs whitespace-nowrap">{item.source_name}</td>
                    )}
                    {visibleCols.includes('created_at') && (
                      <td className="px-3 py-3 font-mono-tabular text-xs text-slate-500 whitespace-nowrap">
                        {formatDateTime(item.created_at)}
                      </td>
                    )}
                    {visibleCols.includes('counsellor_name') && (
                      <td className="px-3 py-3 text-xs whitespace-nowrap">
                        {hasPermission('enquiries.assign') ? (
                          <select
                            aria-label={`Assign counsellor for ${item.full_name}`}
                            value={item.assigned_counsellor_id || ''}
                            onChange={(e) => {
                              if (e.target.value) handleQuickAssign(item.id, Number(e.target.value));
                            }}
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="">Unassigned</option>
                            {counsellors.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.full_name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          item.counsellor_name || 'Unassigned'
                        )}
                      </td>
                    )}
                    {visibleCols.includes('status_name') && (
                      <td className="px-3 py-3 text-xs whitespace-nowrap">
                        <select
                          aria-label={`Status for ${item.full_name}`}
                          value={item.status_name}
                          onChange={(e) => handleQuickStatus(item.id, e.target.value)}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                        >
                          {statuses.map((st) => (
                            <option key={st.id} value={st.name}>
                              {st.name}
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                    {visibleCols.includes('completion_status') && (
                      <td className="px-3 py-3 text-xs whitespace-nowrap">
                        <span
                          className={
                            item.completion_status === 'Complete'
                              ? 'font-medium text-emerald-700 dark:text-emerald-400'
                              : 'font-medium text-amber-700 dark:text-amber-400'
                          }
                        >
                          {item.completion_status}
                        </span>
                      </td>
                    )}
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <a
                          href={buildWhatsAppUrl(item.whatsapp_number || item.mobile_number, `Hi ${item.full_name},`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="WhatsApp Chat"
                          aria-label={`WhatsApp ${item.full_name}`}
                          className="rounded p-1.5 text-green-600 hover:bg-green-50 dark:hover:bg-green-950/40"
                        >
                          <MessageCircle className="h-4 w-4" />
                        </a>
                        <a
                          href={`tel:+91${item.mobile_number}`}
                          title="Call Learner"
                          aria-label={`Call ${item.full_name}`}
                          className="rounded p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                        >
                          <Phone className="h-4 w-4" />
                        </a>
                        {item.email && (
                          <a
                            href={buildMailtoUrl(item.email, `Regarding your course enquiry (${item.enquiry_code})`, `Hi ${item.full_name},\n\n`)}
                            title="Email Learner"
                            aria-label={`Email ${item.full_name}`}
                            className="rounded p-1.5 text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                          >
                            <Mail className="h-4 w-4" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => navigate(`/enquiries/${item.id}`)}
                          title="View Details & History"
                          aria-label={`View details for ${item.full_name}`}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {showDeleted ? (
                          <button
                            type="button"
                            onClick={() => api.bulkEnquiries({ action: 'restore', ids: [item.id] }).then(() => { toast('success', 'Restored'); loadEnquiries(); })}
                            title="Restore Enquiry"
                            aria-label={`Restore ${item.full_name}`}
                            className="rounded p-1.5 text-emerald-600 hover:bg-emerald-50"
                          >
                            <RotateCcw className="h-4 w-4" />
                          </button>
                        ) : (
                          hasPermission('enquiries.delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              title="Archive Enquiry"
                              aria-label={`Archive ${item.full_name}`}
                              className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span className="font-mono-tabular">
            Showing {items.length} of {pagination.total} enquiries · Page {pagination.page} of{' '}
            {Math.max(1, pagination.total_pages)}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-200 px-3 py-1 disabled:opacity-40 dark:border-slate-700"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= pagination.total_pages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded border border-slate-200 px-3 py-1 disabled:opacity-40 dark:border-slate-700"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Create Manual Enquiry Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Create Manual Enquiry</h2>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateManual} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Full Name *</label>
                  <input
                    required
                    value={newLead.full_name}
                    onChange={(e) => setNewLead({ ...newLead, full_name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Mobile (10-digit India) *</label>
                  <input
                    required
                    value={newLead.mobile_number}
                    onChange={(e) => setNewLead({ ...newLead, mobile_number: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Email</label>
                  <input
                    type="email"
                    value={newLead.email}
                    onChange={(e) => setNewLead({ ...newLead, email: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Source</label>
                  <select
                    value={newLead.source_name}
                    onChange={(e) => setNewLead({ ...newLead, source_name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {['Direct Walk-in', 'Phone Call', 'WhatsApp', 'Referral', 'Website', 'Instagram', 'Facebook', 'Google Ads', 'Google Search', 'Other'].map(
                      (s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Course Interests</label>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-800">
                  {DEFAULT_CATEGORIES.map((cat) => {
                    const active = newLead.interests.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() =>
                          setNewLead((prev) => ({
                            ...prev,
                            interests: active
                              ? prev.interests.filter((i) => i !== cat)
                              : [...prev.interests, cat],
                          }))
                        }
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-[var(--crm-primary)] text-white'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Notes / Message</label>
                <textarea
                  rows={2}
                  value={newLead.additional_message}
                  onChange={(e) => setNewLead({ ...newLead, additional_message: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {creating ? 'Saving...' : 'Save Enquiry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Archive Enquiry"
        description={`Archive enquiry ${deleteTarget?.enquiry_code} (${deleteTarget?.full_name})? This soft-deletes the record from active views while preserving audit logs.`}
        confirmLabel="Archive Enquiry"
        danger
        loading={deleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={bulkDeleteConfirm}
        title="Archive Selected Enquiries"
        description={`Soft-delete ${selectedIds.length} selected enquiry record(s)? They can be restored from the Archived tab at any time.`}
        confirmLabel="Archive Selected"
        danger
        loading={bulkBusy}
        onConfirm={() => handleBulkAction('delete')}
        onCancel={() => setBulkDeleteConfirm(false)}
      />

      {/* Duplicate Leads Scanner Modal */}
      {dupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Duplicate Leads Detection</h2>
                <p className="text-xs text-slate-500">Groups sharing the same mobile number. Review before archiving duplicates.</p>
              </div>
              <button type="button" onClick={() => setDupModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            {dupLoading ? (
              <div className="py-8 text-center text-sm text-slate-500">Scanning database for duplicate phone numbers...</div>
            ) : dupGroups.length === 0 ? (
              <div className="py-8 text-center text-sm text-emerald-600 font-medium">No duplicate mobile numbers found!</div>
            ) : (
              <div className="space-y-3">
                {dupGroups.map((g, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <div className="mb-2 flex items-center justify-between text-xs font-bold">
                      <span className="font-mono">{g.mobile_number}</span>
                      <span className="text-amber-600">{g.duplicate_count} records</span>
                    </div>
                    <div className="space-y-1.5">
                      {(g.records || []).map((rec: any) => (
                        <div key={rec.id} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5 rounded">
                          <div>
                            <span className="font-semibold">{rec.full_name}</span> ({rec.enquiry_code}) · {rec.status_name}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setDupModalOpen(false);
                              navigate(`/enquiries/${rec.id}`);
                            }}
                            className="font-semibold text-[var(--crm-primary)] hover:underline"
                          >
                            Open
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
