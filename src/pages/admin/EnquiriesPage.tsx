import React, { useCallback, useEffect, useState } from 'react';
import { Columns3, Download, Eye, Plus, Search, Trash2, X } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { EnquirySource, EnquiryStatus, EnquirySummary } from '../../types/crm';
import { DEFAULT_CATEGORIES, formatDateTime, isValidIndianMobile } from '../../utils/validation';

const ALL_COLUMNS = [
  { key: 'enquiry_code', label: 'Enquiry ID' },
  { key: 'full_name', label: 'Name' },
  { key: 'mobile_number', label: 'Mobile' },
  { key: 'email', label: 'Email' },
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

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [completionFilter, setCompletionFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [profileFilter, setProfileFilter] = useState('');
  const [counsellorFilter, setCounsellorFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [page, setPage] = useState(1);

  const [visibleCols, setVisibleCols] = useState<string[]>(ALL_COLUMNS.map((c) => c.key));
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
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

  const loadEnquiries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listEnquiries({
        page,
        per_page: 20,
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        completion: completionFilter || undefined,
        source: sourceFilter || undefined,
        profile_type: profileFilter || undefined,
        counsellor_id: counsellorFilter || undefined,
        course: courseFilter.trim() || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      setItems(res.data.items || []);
      setPagination(res.data.pagination || { total: 0, page: 1, per_page: 20, total_pages: 1 });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load enquiries.');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, completionFilter, sourceFilter, profileFilter, counsellorFilter, courseFilter, dateFrom, dateTo, sortBy, sortDir]);

  useEffect(() => {
    loadEnquiries();
  }, [loadEnquiries]);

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
        <div className="flex items-center gap-2">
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
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={courseFilter}
              onChange={(e) => {
                setCourseFilter(e.target.value);
                setPage(1);
              }}
              placeholder="Filter course..."
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <select
              value={counsellorFilter}
              onChange={(e) => {
                setCounsellorFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="">All Counsellors</option>
              {counsellors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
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

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Data Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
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
                <tr>
                  <td colSpan={visibleCols.length + 2} className="px-4 py-10 text-center text-sm text-slate-400">
                    Loading enquiries from Hostinger MySQL...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 2} className="px-4 py-10 text-center text-sm text-slate-400">
                    No matching enquiries found. Adjust your filters or add a new enquiry.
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
                      />
                    </td>
                    {visibleCols.includes('enquiry_code') && (
                      <td className="px-3 py-3 font-mono-tabular text-xs font-semibold text-[var(--crm-primary)] whitespace-nowrap">
                        <button type="button" onClick={() => navigate(`/admin/enquiries/${item.id}`)} className="hover:underline">
                          {item.enquiry_code}
                        </button>
                      </td>
                    )}
                    {visibleCols.includes('full_name') && (
                      <td className="px-3 py-3 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {item.full_name}
                      </td>
                    )}
                    {visibleCols.includes('mobile_number') && (
                      <td className="px-3 py-3 font-mono-tabular text-xs whitespace-nowrap">{item.mobile_number}</td>
                    )}
                    {visibleCols.includes('email') && (
                      <td className="px-3 py-3 text-xs text-slate-600 dark:text-slate-400">{item.email || '—'}</td>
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
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/enquiries/${item.id}`)}
                          title="View Details"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {hasPermission('enquiries.delete') && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            title="Delete Enquiry"
                            className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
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
        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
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
        title="Delete Enquiry"
        description={`Archive enquiry ${deleteTarget?.enquiry_code} (${deleteTarget?.full_name})? This soft-deletes the record from active views while preserving audit logs.`}
        confirmLabel="Archive Enquiry"
        danger
        loading={deleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />
    </AdminLayout>
  );
};
