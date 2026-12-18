import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Clock,
  Database,
  ExternalLink,
  Filter,
  GraduationCap,
  History,
  IndianRupee,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type {
  CollectionAttributionPolicy,
  StaffAssignmentHistoryItem,
  StaffDatePreset,
  StaffDirectoryEntry,
  StaffDirectoryResponse,
  StaffLeadBucketKey,
  StaffProfileResponse,
  StaffTargetConfig,
} from '../../types/crm';
import { formatDateOnly, formatDateTime } from '../../utils/validation';
import { getPriorityBadgeClass, todayIsoDate } from '../../utils/crmHelpers';
import { TargetFormModal } from '../../components/staff-profiles/TargetFormModal';
import { ReassignLeadModal } from '../../components/staff-profiles/ReassignLeadModal';

type PageTab = 'directory' | 'profile' | 'assign';
type FollowupSubTab = 'all' | 'today' | 'upcoming' | 'overdue' | 'completed' | 'missed';
type AssignQueueScope = 'unassigned' | 'active_pipeline' | 'all';

const DATE_PRESET_OPTIONS: Array<{ value: StaffDatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'this_week', label: 'This Week' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'custom', label: 'Custom Range' },
  { value: 'all_time', label: 'All Time' },
];

const SORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'most_leads', label: 'Most Leads Assigned' },
  { value: 'most_enrolments', label: 'Most Enrolments' },
  { value: 'highest_conversion', label: 'Highest Conversion %' },
  { value: 'highest_collection', label: 'Highest Collected Revenue' },
  { value: 'most_pending_followups', label: 'Most Pending Follow-ups' },
  { value: 'name_asc', label: 'Staff Name (A–Z)' },
];

const ATTRIBUTION_OPTIONS: Array<{ value: CollectionAttributionPolicy; label: string; hint: string }> = [
  {
    value: 'current_enrolment_counsellor',
    label: 'Current Enrolment Counsellor',
    hint: 'Credits collection & enrolments to the current counsellor on the enrolment.',
  },
  {
    value: 'original_enrolment_counsellor',
    label: 'Original Enrolment Counsellor',
    hint: 'Credits collection & enrolments to the first assigned counsellor of the lead.',
  },
  {
    value: 'payment_collector',
    label: 'Payment Collector',
    hint: 'Credits each verified payment directly to the staff member who collected it.',
  },
];

const BUCKET_META: Array<{ key: StaffLeadBucketKey; label: string }> = [
  { key: 'new_assigned', label: 'New Assigned' },
  { key: 'attempted', label: 'Attempted' },
  { key: 'followups', label: 'Follow-ups' },
  { key: 'enrolled', label: 'Enrolled' },
  { key: 'lost', label: 'Lost' },
  { key: 'junk', label: 'Junk' },
];

const FOLLOWUP_SUBTABS: Array<{ key: FollowupSubTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'today', label: 'Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'completed', label: 'Completed' },
  { key: 'missed', label: 'Missed' },
];

function formatInr(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function getInitials(name?: string | null): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getRoleBadgeClass(slug?: string | null): string {
  switch (slug) {
    case 'super_admin':
      return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-900';
    case 'admin':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900';
    case 'counsellor':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'admission_officer':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function getEnquiryStatusBadgeClass(status?: string | null): string {
  const low = String(status || '').toLowerCase();
  if (low === 'converted' || low === 'enrolled' || low === 'active' || low === 'completed') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
  }
  if (low === 'lost' || low === 'not interested' || low === 'cancelled') {
    return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900';
  }
  if (low === 'junk') {
    return 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
  if (low === 'new' || low === 'new - incomplete') {
    return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
}

export const MultiUserProfilePage: React.FC = () => {
  const { user, routeSearch, navigate, hasPermission, previewMode, toast } = useApp();
  const canViewModule = hasPermission('staff_profiles.view');
  const isReadOnly = user?.role_slug === 'management_readonly';
  const canAssign = canViewModule && hasPermission('enquiries.assign') && !isReadOnly;
  const canManageTargets = canViewModule && hasPermission('staff_profiles.targets') && !isReadOnly;

  const parseUrlState = useCallback(
    (searchStr: string) => {
      const sp = new URLSearchParams(searchStr);
      const reqTab = sp.get('tab');
      const reqStaffId = Number(sp.get('staff_id') || 0);
      const reqBucket = sp.get('bucket') as StaffLeadBucketKey | null;

      let resolvedTab: PageTab = 'directory';
      if (reqTab === 'profile' || reqStaffId > 0) resolvedTab = 'profile';
      else if (reqTab === 'assign' && canAssign) resolvedTab = 'assign';

      const validBuckets: StaffLeadBucketKey[] = ['new_assigned', 'attempted', 'followups', 'enrolled', 'lost', 'junk'];
      const resolvedBucket: StaffLeadBucketKey =
        reqBucket && validBuckets.includes(reqBucket) ? reqBucket : 'new_assigned';

      return {
        tab: resolvedTab,
        staffId: reqStaffId > 0 ? reqStaffId : null,
        bucket: resolvedBucket,
      };
    },
    [canAssign]
  );

  const initialUrl = useMemo(() => parseUrlState(routeSearch), [parseUrlState, routeSearch]);

  const [activeTab, setActiveTab] = useState<PageTab>(initialUrl.tab);
  const [selectedStaffId, setSelectedStaffId] = useState<number | null>(initialUrl.staffId);
  const [activeBucket, setActiveBucket] = useState<StaffLeadBucketKey>(initialUrl.bucket);
  const [followupSub, setFollowupSub] = useState<FollowupSubTab>('all');

  // Shared Date Range Filters
  const [datePreset, setDatePreset] = useState<StaffDatePreset>('this_month');
  const [customFrom, setCustomFrom] = useState<string>(() => `${todayIsoDate().slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState<string>(() => todayIsoDate());

  // Directory State
  const [dirSearch, setDirSearch] = useState('');
  const [dirRole, setDirRole] = useState('all');
  const [dirStatus, setDirStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [dirSort, setDirSort] = useState('most_leads');
  const [dirLoading, setDirLoading] = useState(false);
  const [dirData, setDirData] = useState<StaffDirectoryResponse | null>(null);

  // Profile State
  const [bucketSearch, setBucketSearch] = useState('');
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileData, setProfileData] = useState<StaffProfileResponse | null>(null);
  const bucketSectionRef = useRef<HTMLDivElement | null>(null);

  // Assignment Queue State
  const [assignScope, setAssignScope] = useState<AssignQueueScope>('unassigned');
  const [assignSearch, setAssignSearch] = useState('');
  const [assignLeads, setAssignLeads] = useState<any[]>([]);
  const [assignLoading, setAssignLoading] = useState(false);
  const [selectedEnquiryIds, setSelectedEnquiryIds] = useState<number[]>([]);
  const [bulkStaffId, setBulkStaffId] = useState('');
  const [bulkDate, setBulkDate] = useState(todayIsoDate());
  const [bulkRemarks, setBulkRemarks] = useState('');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  // Global Notice / Migration / Modals
  const [apiError, setApiError] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [editingTarget, setEditingTarget] = useState<StaffTargetConfig | null>(null);
  const [savingTarget, setSavingTarget] = useState(false);
  const [reassignLead, setReassignLead] = useState<{
    id: number;
    enquiry_code: string;
    full_name: string;
    status_name: string;
    current_owner_id?: number | null;
    current_owner_name?: string | null;
  } | null>(null);
  const [reassignSaving, setReassignSaving] = useState(false);

  // Sync URL query params when sidebar submenus are clicked
  useEffect(() => {
    const parsed = parseUrlState(routeSearch);
    setActiveTab(parsed.tab);
    if (parsed.staffId) {
      setSelectedStaffId(parsed.staffId);
    }
    if (new URLSearchParams(routeSearch).get('bucket')) {
      setActiveBucket(parsed.bucket);
    }
  }, [parseUrlState, routeSearch]);

  const switchTab = useCallback(
    (nextTab: PageTab, staffIdOverride?: number | null) => {
      setActiveTab(nextTab);
      const sp = new URLSearchParams();
      sp.set('tab', nextTab);
      const sid = staffIdOverride !== undefined ? staffIdOverride : selectedStaffId;
      if (nextTab === 'profile' && sid) {
        sp.set('staff_id', String(sid));
      }
      navigate(`/staff-profiles/?${sp.toString()}`, { replace: true });
    },
    [navigate, selectedStaffId]
  );

  const loadDirectory = useCallback(async () => {
    if (!canViewModule) return;
    setDirLoading(true);
    setApiError(null);
    try {
      const res = await api.getStaffProfilesDirectory({
        date_preset: datePreset,
        date_from: datePreset === 'custom' ? customFrom : undefined,
        date_to: datePreset === 'custom' ? customTo : undefined,
        role: dirRole,
        status: dirStatus,
        search: dirSearch.trim() || undefined,
        sort_by: dirSort,
      });
      const payload = res.data as StaffDirectoryResponse;
      setDirData(payload);

      if (!selectedStaffId && Array.isArray(payload.staff) && payload.staff.length > 0) {
        setSelectedStaffId(payload.staff[0].id);
      }
      if (!bulkStaffId && Array.isArray(payload.staff)) {
        const firstActive = payload.staff.find((s) => s.is_active);
        if (firstActive) setBulkStaffId(String(firstActive.id));
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load staff directory.';
      setApiError(msg);
    } finally {
      setDirLoading(false);
    }
  }, [bulkStaffId, canViewModule, customFrom, customTo, datePreset, dirRole, dirSearch, dirSort, dirStatus, selectedStaffId]);

  const loadProfile = useCallback(
    async (staffIdToLoad?: number | null) => {
      const targetId = staffIdToLoad ?? selectedStaffId;
      if (!canViewModule || !targetId) return;
      setProfileLoading(true);
      setApiError(null);
      try {
        const res = await api.getStaffProfileDetail({
          staff_id: targetId,
          date_preset: datePreset,
          date_from: datePreset === 'custom' ? customFrom : undefined,
          date_to: datePreset === 'custom' ? customTo : undefined,
          bucket: activeBucket,
          followup_sub: activeBucket === 'followups' ? followupSub : undefined,
          search: bucketSearch.trim() || undefined,
        });
        setProfileData(res.data as StaffProfileResponse);
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Failed to load staff workflow profile.';
        setApiError(msg);
      } finally {
        setProfileLoading(false);
      }
    },
    [activeBucket, bucketSearch, canViewModule, customFrom, customTo, datePreset, followupSub, selectedStaffId]
  );

  const loadAssignQueue = useCallback(async () => {
    if (!canViewModule || !canAssign) return;
    setAssignLoading(true);
    setApiError(null);
    try {
      const res = await api.listAssignableLeads({
        scope: assignScope,
        search: assignSearch.trim() || undefined,
        limit: 120,
      });
      setAssignLeads(Array.isArray(res.data?.items) ? res.data.items : []);
      setSelectedEnquiryIds([]);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load assignable leads.';
      setApiError(msg);
    } finally {
      setAssignLoading(false);
    }
  }, [assignScope, assignSearch, canAssign, canViewModule]);

  useEffect(() => {
    if (!canViewModule) return;
    loadDirectory();
  }, [canViewModule, loadDirectory]);

  useEffect(() => {
    if (!canViewModule) return;
    if (activeTab === 'profile' && selectedStaffId) {
      loadProfile(selectedStaffId);
    }
  }, [activeTab, canViewModule, loadProfile, selectedStaffId]);

  useEffect(() => {
    if (!canViewModule || !canAssign) return;
    if (activeTab === 'assign') {
      loadAssignQueue();
    }
  }, [activeTab, canAssign, canViewModule, loadAssignQueue]);

  const handleOpenStaffProfile = (staffId: number, initialBucket?: StaffLeadBucketKey) => {
    setSelectedStaffId(staffId);
    if (initialBucket) {
      setActiveBucket(initialBucket);
    }
    setBucketSearch('');
    switchTab('profile', staffId);
  };

  const handleAttributionChange = async (nextPolicy: CollectionAttributionPolicy) => {
    if (!canManageTargets) return;
    setSavingPolicy(true);
    try {
      await api.updateStaffAttributionPolicy(nextPolicy);
      toast('success', 'Attribution Policy Updated', 'Collection and enrolment attribution recalculated.');
      await Promise.all([loadDirectory(), selectedStaffId ? loadProfile(selectedStaffId) : Promise.resolve()]);
    } catch (err) {
      toast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Could not update policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveTarget = async (payload: Record<string, any>) => {
    setSavingTarget(true);
    try {
      await api.saveStaffTarget({ action: 'save_target', ...payload });
      toast('success', 'Target Saved', 'Optional staff target configuration saved.');
      setTargetModalOpen(false);
      setEditingTarget(null);
      await Promise.all([loadDirectory(), selectedStaffId ? loadProfile(selectedStaffId) : Promise.resolve()]);
    } catch (err) {
      toast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Could not save staff target.');
    } finally {
      setSavingTarget(false);
    }
  };

  const handleToggleTarget = async (target: StaffTargetConfig) => {
    try {
      await api.saveStaffTarget({
        action: 'toggle_target',
        id: target.id,
        is_enabled: !target.is_enabled,
      });
      toast('success', target.is_enabled ? 'Target Disabled' : 'Target Enabled');
      await Promise.all([loadDirectory(), selectedStaffId ? loadProfile(selectedStaffId) : Promise.resolve()]);
    } catch (err) {
      toast('error', 'Action Failed', err instanceof ApiError ? err.message : 'Could not update target status.');
    }
  };

  const handleDeleteTarget = async (targetId: number) => {
    try {
      await api.saveStaffTarget({ action: 'delete_target', id: targetId });
      toast('success', 'Target Deleted', 'Optional target removed.');
      await Promise.all([loadDirectory(), selectedStaffId ? loadProfile(selectedStaffId) : Promise.resolve()]);
    } catch (err) {
      toast('error', 'Delete Failed', err instanceof ApiError ? err.message : 'Could not remove target.');
    }
  };

  const handleConfirmReassign = async (payload: {
    enquiry_id: number;
    counsellor_id: number;
    assignment_date: string;
    remarks: string;
  }) => {
    setReassignSaving(true);
    try {
      const res = await api.assignStaffLeads(payload);
      toast('success', 'Ownership Updated', res.message || 'Lead assignment updated successfully.');
      setReassignLead(null);
      await Promise.all([
        loadDirectory(),
        selectedStaffId ? loadProfile(selectedStaffId) : Promise.resolve(),
        activeTab === 'assign' ? loadAssignQueue() : Promise.resolve(),
      ]);
    } catch (err) {
      toast('error', 'Assignment Failed', err instanceof ApiError ? err.message : 'Could not assign lead.');
    } finally {
      setReassignSaving(false);
    }
  };

  const handleBulkAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkStaffId || Number(bulkStaffId) <= 0) {
      toast('warning', 'Select Staff Member', 'Please choose an active staff member to assign leads to.');
      return;
    }
    if (selectedEnquiryIds.length === 0) {
      toast('warning', 'No Leads Selected', 'Select at least one enquiry from the queue below.');
      return;
    }
    setBulkSubmitting(true);
    try {
      const res = await api.assignStaffLeads({
        enquiry_ids: selectedEnquiryIds,
        counsellor_id: Number(bulkStaffId),
        assignment_date: bulkDate,
        remarks: bulkRemarks.trim(),
      });
      toast('success', 'Bulk Assignment Complete', res.message || 'Selected leads updated.');
      setBulkRemarks('');
      setSelectedEnquiryIds([]);
      await Promise.all([loadAssignQueue(), loadDirectory()]);
    } catch (err) {
      toast('error', 'Bulk Assignment Failed', err instanceof ApiError ? err.message : 'Unable to assign selected leads.');
    } finally {
      setBulkSubmitting(false);
    }
  };

  const jumpToBucket = (bucket: StaffLeadBucketKey, sub?: FollowupSubTab) => {
    setActiveBucket(bucket);
    if (sub) setFollowupSub(sub);
    bucketSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activeStaffDirectoryOptions = useMemo(() => {
    const list = dirData?.staff || [];
    return list
      .filter((s) => s.is_active)
      .map((s) => ({
        id: s.id,
        full_name: s.full_name,
        role_name: s.role_name,
        role_slug: s.role_slug,
      }));
  }, [dirData]);

  const migrationRequired = Boolean(dirData?.migration_required || profileData?.migration_required);

  // Strict Admin-Only Guard
  if (!canViewModule) {
    return (
      <AdminLayout title="Multi-User Profile" breadcrumb="Analytics & Administration / Restricted">
        <div className="mx-auto max-w-xl rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-xs dark:border-rose-900/60 dark:bg-slate-900">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Admin Access Required</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            The Multi-User Profile and Staff Performance workspace is restricted strictly to Super Admin and authorized Admin roles.
          </p>
          <button
            type="button"
            onClick={() => navigate('/dashboard/')}
            className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--crm-primary)] px-4 text-sm font-semibold text-white hover:opacity-95"
          >
            Return to Dashboard
          </button>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title="Multi-User Profile"
      breadcrumb="Analytics & Administration / Staff Lead Performance"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {canAssign && (
            <button
              type="button"
              onClick={() => switchTab('assign')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Assign Queue</span>
              {dirData?.team_summary?.unassigned_leads_all_time ? (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  {dirData.team_summary.unassigned_leads_all_time}
                </span>
              ) : null}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              loadDirectory();
              if (activeTab === 'profile' && selectedStaffId) loadProfile(selectedStaffId);
              if (activeTab === 'assign') loadAssignQueue();
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3.5 text-xs font-semibold text-white hover:opacity-95"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${dirLoading || profileLoading || assignLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Preview / Backend Error / Migration Banners */}
        {previewMode && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Live PHP & MariaDB Backend Required</p>
                <p className="mt-0.5 opacity-90">
                  Staff KPIs, verified payments, follow-up queues, and lead assignments query your live database API (`/api/staff-profiles/*`).
                </p>
              </div>
            </div>
          </div>
        )}

        {!previewMode && apiError && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Unable to Load Multi-User Profile Data</p>
                <p className="mt-0.5">{apiError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                loadDirectory();
                if (activeTab === 'profile' && selectedStaffId) loadProfile(selectedStaffId);
              }}
              className="shrink-0 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300"
            >
              Retry
            </button>
          </div>
        )}

        {migrationRequired && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <div className="flex items-start gap-2.5">
              <Database className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Database Migration Recommended (`v2026_12_18_0016`)</p>
                <p className="mt-0.5">
                  Run Database Diagnostics migrations to enable optional Staff Targets (`crm_staff_targets`) and enhanced reassignment audit columns.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/diagnostics/')}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700"
            >
              <span>Open Diagnostics</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Top Navigation Tabs + Global Date Range & Attribution Controls */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Primary View Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => switchTab('directory')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  activeTab === 'directory'
                    ? 'bg-[var(--crm-primary)] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span>Staff Directory & Compare</span>
              </button>

              <button
                type="button"
                onClick={() => switchTab('profile', selectedStaffId || dirData?.staff?.[0]?.id || null)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  activeTab === 'profile'
                    ? 'bg-[var(--crm-primary)] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>Staff Lead Workflow</span>
              </button>

              {canAssign && (
                <button
                  type="button"
                  onClick={() => switchTab('assign')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                    activeTab === 'assign'
                      ? 'bg-[var(--crm-primary)] text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Lead Assignment Queue</span>
                </button>
              )}
            </div>

            {/* Date Preset & Collection Attribution Controls */}
            {activeTab !== 'assign' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Period:</span>
                  <select
                    aria-label="Date range preset"
                    value={datePreset}
                    onChange={(e) => setDatePreset(e.target.value as StaffDatePreset)}
                    className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {DATE_PRESET_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {datePreset === 'custom' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="date"
                      aria-label="Custom start date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <span className="text-xs text-slate-400">to</span>
                    <input
                      type="date"
                      aria-label="Custom end date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Attribution:</span>
                  <select
                    aria-label="Collection attribution policy"
                    value={profileData?.attribution_policy || dirData?.attribution_policy || 'current_enrolment_counsellor'}
                    disabled={!canManageTargets || savingPolicy}
                    onChange={(e) => handleAttributionChange(e.target.value as CollectionAttributionPolicy)}
                    title={
                      ATTRIBUTION_OPTIONS.find(
                        (o) => o.value === (profileData?.attribution_policy || dirData?.attribution_policy)
                      )?.hint
                    }
                    className="min-h-[36px] max-w-[230px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 disabled:opacity-70 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {ATTRIBUTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* =================================================================== */}
        {/* TAB 1: STAFF DIRECTORY & COMPARISON DASHBOARD                      */}
        {/* =================================================================== */}
        {activeTab === 'directory' && (
          <div className="space-y-4">
            {/* Deduplicated Team Summary Cards */}
            {dirData?.team_summary && (
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <span>Eligible Staff</span>
                    <Users className="h-4 w-4 text-[var(--crm-primary)]" />
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
                    {dirData.team_summary.active_staff}
                    <span className="ml-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                      / {dirData.team_summary.total_staff}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Active lead handlers</div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <span>Deduplicated Leads</span>
                    <Sparkles className="h-4 w-4 text-sky-600" />
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
                    {dirData.team_summary.total_leads}
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Unassigned (all): {dirData.team_summary.unassigned_leads_all_time}</span>
                    {canAssign && dirData.team_summary.unassigned_leads_all_time > 0 && (
                      <button
                        type="button"
                        onClick={() => switchTab('assign')}
                        className="font-semibold text-[var(--crm-primary)] hover:underline"
                      >
                        Assign
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <span>Confirmed Enrolments</span>
                    <GraduationCap className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-emerald-700 dark:text-emerald-400">
                    {dirData.team_summary.enrolled_students}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Team conversion: <strong>{dirData.team_summary.team_conversion_rate}%</strong>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <span>Net Collected Revenue</span>
                    <IndianRupee className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
                    {formatInr(dirData.team_summary.total_collected)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Verified net of refunds</div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900 col-span-2 md:col-span-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <span>Total Outstanding</span>
                    <Clock className="h-4 w-4 text-amber-600" />
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-amber-700 dark:text-amber-400">
                    {formatInr(dirData.team_summary.total_outstanding)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Lost: {dirData.team_summary.lost_leads} • Junk: {dirData.team_summary.junk_leads}
                  </div>
                </div>
              </div>
            )}

            {/* Filters & Comparison Controls */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={dirSearch}
                    onChange={(e) => setDirSearch(e.target.value)}
                    placeholder="Search staff name, email, phone..."
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 shrink-0 text-slate-400" />
                  <select
                    aria-label="Filter by role"
                    value={dirRole}
                    onChange={(e) => setDirRole(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="all">All Eligible Roles</option>
                    {(dirData?.roles || []).map((r) => (
                      <option key={r.id} value={r.slug}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <select
                  aria-label="Filter by account status"
                  value={dirStatus}
                  onChange={(e) => setDirStatus(e.target.value as 'all' | 'active' | 'inactive')}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="all">All Staff (Active & Inactive)</option>
                  <option value="active">Active Only</option>
                  <option value="inactive">Inactive Only</option>
                </select>

                <select
                  aria-label="Sort staff comparison"
                  value={dirSort}
                  onChange={(e) => setDirSort(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      Sort: {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Staff Directory Table (Desktop) & Cards (Mobile/Tablet) */}
            <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Authorized Staff Performance & Comparison
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dirData?.date_range?.label || 'Current period'} • Click any staff row to inspect lead buckets, follow-ups, enrolments & collections.
                  </p>
                </div>
              </div>

              {dirLoading && !dirData ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  Loading authorized staff comparison metrics...
                </div>
              ) : !dirData?.staff || dirData.staff.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No staff users matched the current filters.
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Staff Member</th>
                          <th className="px-3 py-3 text-right">Assigned</th>
                          <th className="px-3 py-3 text-right">Attempted</th>
                          <th className="px-3 py-3 text-right">Follow-ups (Done / Pend / Overdue)</th>
                          <th className="px-3 py-3 text-right">Enrolled</th>
                          <th className="px-3 py-3 text-right">Conv %</th>
                          <th className="px-3 py-3 text-right">Net Collected</th>
                          <th className="px-3 py-3 text-right">Outstanding</th>
                          <th className="px-3 py-3">Target Status</th>
                          <th className="px-4 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {dirData.staff.map((s: StaffDirectoryEntry) => {
                          const targetPct =
                            s.target_achievement?.enrolment?.percent ??
                            s.target_achievement?.collection?.percent ??
                            s.target_achievement?.lead_assignment?.percent ??
                            null;
                          return (
                            <tr
                              key={s.id}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                            >
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-3">
                                  {s.avatar_url ? (
                                    <img
                                      src={s.avatar_url}
                                      alt={s.full_name}
                                      className="h-9 w-9 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                                    />
                                  ) : (
                                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white dark:bg-slate-700">
                                      {getInitials(s.full_name)}
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                                        {s.full_name}
                                      </span>
                                      <span
                                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getRoleBadgeClass(
                                          s.role_slug
                                        )}`}
                                      >
                                        {s.role_name}
                                      </span>
                                      {!s.is_active && (
                                        <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                          Inactive
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {s.email}
                                      {s.phone ? ` • ${s.phone}` : ''}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-3 text-right font-semibold text-slate-800 dark:text-slate-200">
                                {s.metrics.total_assigned_leads}
                                <div className="text-[10px] font-normal text-slate-400">
                                  New: {s.metrics.new_leads}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-right font-semibold text-slate-800 dark:text-slate-200">
                                {s.metrics.attempted_leads}
                              </td>
                              <td className="px-3 py-3 text-right">
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  {s.metrics.followups_completed}
                                </span>
                                <span className="mx-1 text-slate-400">/</span>
                                <span className="font-semibold text-slate-700 dark:text-slate-300">
                                  {s.metrics.followups_pending}
                                </span>
                                <span className="mx-1 text-slate-400">/</span>
                                <span
                                  className={`font-semibold ${
                                    s.metrics.overdue_followups > 0
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {s.metrics.overdue_followups}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right font-bold text-emerald-700 dark:text-emerald-400">
                                {s.metrics.enrolled_students}
                              </td>
                              <td className="px-3 py-3 text-right font-semibold text-slate-800 dark:text-slate-200">
                                {s.metrics.conversion_rate}%
                              </td>
                              <td className="px-3 py-3 text-right font-semibold text-slate-900 dark:text-white">
                                {formatInr(s.metrics.total_collected_amount)}
                              </td>
                              <td className="px-3 py-3 text-right font-medium text-amber-700 dark:text-amber-400">
                                {formatInr(s.metrics.outstanding_amount)}
                              </td>
                              <td className="px-3 py-3">
                                {s.target_achievement ? (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
                                    <Target className="h-3 w-3" />
                                    <span>
                                      {targetPct !== null ? `${targetPct}%` : 'Active'}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                    Not configured
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleOpenStaffProfile(s.id)}
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[var(--crm-primary)] px-3 text-xs font-semibold text-white hover:opacity-95"
                                >
                                  <span>View Profile</span>
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile / Tablet Responsive Cards */}
                  <div className="lg:hidden divide-y divide-slate-200 dark:divide-slate-800">
                    {dirData.staff.map((s) => (
                      <div key={s.id} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-slate-700">
                              {getInitials(s.full_name)}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-slate-900 dark:text-white truncate">
                                {s.full_name}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getRoleBadgeClass(
                                    s.role_slug
                                  )}`}
                                >
                                  {s.role_name}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    s.is_active
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                      : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  }`}
                                >
                                  {s.is_active ? 'Active' : 'Inactive'}
                                </span>
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleOpenStaffProfile(s.id)}
                            className="shrink-0 inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--crm-primary)] px-3 text-xs font-semibold text-white"
                          >
                            <span>View Profile</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-center text-xs dark:bg-slate-950">
                          <div>
                            <div className="text-[10px] text-slate-500">Assigned</div>
                            <div className="font-bold text-slate-900 dark:text-white">{s.metrics.total_assigned_leads}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Enrolled</div>
                            <div className="font-bold text-emerald-700 dark:text-emerald-400">{s.metrics.enrolled_students}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Conv %</div>
                            <div className="font-bold text-slate-900 dark:text-white">{s.metrics.conversion_rate}%</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Collected</div>
                            <div className="font-bold text-slate-900 dark:text-white">
                              {formatInr(s.metrics.total_collected_amount)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Overdue F/U</div>
                            <div
                              className={`font-bold ${
                                s.metrics.overdue_followups > 0 ? 'text-rose-600' : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {s.metrics.overdue_followups}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Outstanding</div>
                            <div className="font-bold text-amber-700 dark:text-amber-400">
                              {formatInr(s.metrics.outstanding_amount)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 2: INDIVIDUAL STAFF WORKFLOW, 12 KPIs, 6 BUCKETS & AUDIT       */}
        {/* =================================================================== */}
        {activeTab === 'profile' && (
          <div className="space-y-4">
            {/* Staff Switcher & Profile Summary Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                  {profileData?.staff?.avatar_url ? (
                    <img
                      src={profileData.staff.avatar_url}
                      alt={profileData.staff.full_name}
                      className="h-14 w-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--crm-primary)] text-base font-bold text-white shadow-xs">
                      {getInitials(profileData?.staff?.full_name)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                        {profileData?.staff?.full_name || 'Select a Staff Member'}
                      </h2>
                      {profileData?.staff && (
                        <>
                          <span
                            className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${getRoleBadgeClass(
                              profileData.staff.role_slug
                            )}`}
                          >
                            {profileData.staff.role_name}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                              profileData.staff.is_active
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {profileData.staff.is_active ? 'Active Account' : 'Inactive Account'}
                          </span>
                        </>
                      )}
                    </div>
                    {profileData?.staff && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3.5 w-3.5" />
                          {profileData.staff.email}
                        </span>
                        {profileData.staff.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3.5 w-3.5" />
                            {profileData.staff.phone}
                          </span>
                        )}
                        {profileData.staff.specialization && (
                          <span>Specialization: {profileData.staff.specialization}</span>
                        )}
                        <span>Last Login: {formatDateTime(profileData.staff.last_login_at)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Staff Switcher & Quick Admin Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Switch selected staff member"
                    value={selectedStaffId || ''}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      if (nextId > 0) handleOpenStaffProfile(nextId);
                    }}
                    className="min-h-[40px] min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {!(dirData?.staff && dirData.staff.length > 0) && (
                      <option value="">Select Staff Member</option>
                    )}
                    {(dirData?.staff || []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.role_name}){!s.is_active ? ' [Inactive]' : ''}
                      </option>
                    ))}
                  </select>

                  {canManageTargets && profileData?.staff && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTarget(null);
                        setTargetModalOpen(true);
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Set Target</span>
                    </button>
                  )}

                  {canAssign && (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedStaffId) setBulkStaffId(String(selectedStaffId));
                        switchTab('assign');
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3.5 text-xs font-semibold text-white hover:opacity-95"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Assign Leads</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {profileLoading && !profileData ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                Loading staff KPIs and lead buckets...
              </div>
            ) : profileData ? (
              <>
                {/* 12 Core Staff Performance KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">1. Assigned Leads</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {profileData.kpis.total_assigned_leads}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">{profileData.date_range.label}</div>
                  </div>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('new_assigned')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-sky-300 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">2. New / Uncontacted</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {profileData.kpis.new_leads}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">View New bucket →</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('attempted')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-blue-300 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">3. Attempted Leads</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {profileData.kpis.attempted_leads}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">Real contact activity →</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('followups', 'completed')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-emerald-300 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">4. Follow-ups Done</div>
                    <div className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-400">
                      {profileData.kpis.followups_completed}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">Completed in period →</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('followups', 'all')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-amber-300 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">5. Pending Follow-ups</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {profileData.kpis.followups_pending}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      Today: {profileData.kpis.today_followups ?? 0} • Upcoming: {profileData.kpis.upcoming_followups ?? 0}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('followups', 'overdue')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-rose-300 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">6. Overdue Follow-ups</div>
                    <div
                      className={`mt-1 text-xl font-bold ${
                        profileData.kpis.overdue_followups > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {profileData.kpis.overdue_followups}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">View overdue queue →</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('enrolled')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-emerald-300 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">7. Enrolled Students</div>
                    <div className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-400">
                      {profileData.kpis.enrolled_students}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      Pending apps: {profileData.kpis.pending_enrolments ?? 0}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('lost')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-rose-300 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">8. Lost Leads</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {profileData.kpis.lost_leads}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">Lost / Not Interested →</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToBucket('junk')}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs hover:border-slate-400 transition-colors dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">9. Junk Leads</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {profileData.kpis.junk_leads}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">Invalid / Spam →</div>
                  </button>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <span>10. Conversion Rate</span>
                      <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
                    </div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {profileData.kpis.conversion_rate}%
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      Base: {profileData.kpis.eligible_leads_denominator ?? profileData.kpis.total_assigned_leads} leads
                    </div>
                  </div>

                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 shadow-xs dark:border-emerald-900/60 dark:bg-emerald-950/20">
                    <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">11. Net Collected</div>
                    <div className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-400">
                      {formatInr(profileData.kpis.total_collected_amount)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
                      Verified payments − refunds
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 shadow-xs dark:border-amber-900/60 dark:bg-amber-950/20">
                    <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">12. Outstanding</div>
                    <div className="mt-1 text-xl font-bold text-amber-700 dark:text-amber-400">
                      {formatInr(profileData.kpis.outstanding_amount)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-amber-700/80 dark:text-amber-300/80">
                      Balance across confirmed fees
                    </div>
                  </div>
                </div>

                {/* Revenue Breakdown & Optional Staff Targets */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Revenue & Collection Breakdown */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          Collection & Fee Attribution Breakdown
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Policy: {ATTRIBUTION_OPTIONS.find((o) => o.value === profileData.attribution_policy)?.label}
                        </p>
                      </div>
                      <IndianRupee className="h-4 w-4 text-emerald-600 shrink-0" />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950">
                        <div className="text-[11px] text-slate-500">Gross Enrolment Value</div>
                        <div className="mt-0.5 font-bold text-slate-900 dark:text-white">
                          {formatInr(profileData.kpis.gross_enrolment_value)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950">
                        <div className="text-[11px] text-slate-500">Discounts Granted</div>
                        <div className="mt-0.5 font-bold text-rose-600 dark:text-rose-400">
                          -{formatInr(profileData.kpis.total_discount_granted)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950">
                        <div className="text-[11px] text-slate-500">Final Payable Total</div>
                        <div className="mt-0.5 font-bold text-slate-900 dark:text-white">
                          {formatInr(profileData.kpis.final_payable_total)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-emerald-50/70 p-2.5 dark:bg-emerald-950/30">
                        <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Advance Collected</div>
                        <div className="mt-0.5 font-bold text-emerald-700 dark:text-emerald-400">
                          {formatInr(profileData.kpis.advance_collected_amount)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-sky-50/70 p-2.5 dark:bg-sky-950/30">
                        <div className="text-[11px] text-sky-800 dark:text-sky-300">Subsequent Payments</div>
                        <div className="mt-0.5 font-bold text-sky-700 dark:text-sky-400">
                          {formatInr(profileData.kpis.subsequent_collected_amount)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-purple-50/70 p-2.5 dark:bg-purple-950/30">
                        <div className="text-[11px] text-purple-800 dark:text-purple-300">Processed Refunds</div>
                        <div className="mt-0.5 font-bold text-purple-700 dark:text-purple-400">
                          -{formatInr(profileData.kpis.total_refunded_amount)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Optional Staff Targets Card */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Target className="h-4 w-4 text-[var(--crm-primary)]" />
                          <span>Optional Performance Targets</span>
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Optional milestones — disabled or unset targets never trigger failure scores.
                        </p>
                      </div>
                      {canManageTargets && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTarget(null);
                            setTargetModalOpen(true);
                          }}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Target</span>
                        </button>
                      )}
                    </div>

                    {profileData.target_achievement ? (
                      <div className="space-y-2.5">
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Active Window: {profileData.target_achievement.period_label} ({formatDateOnly(profileData.target_achievement.start_date)} – {formatDateOnly(profileData.target_achievement.end_date)})
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {[
                            {
                              label: 'Lead Assignment',
                              m: profileData.target_achievement.lead_assignment,
                              fmt: (v: number) => String(v),
                            },
                            {
                              label: 'Confirmed Enrolments',
                              m: profileData.target_achievement.enrolment,
                              fmt: (v: number) => String(v),
                            },
                            {
                              label: 'Collection Revenue',
                              m: profileData.target_achievement.collection,
                              fmt: (v: number) => formatInr(v),
                            },
                            {
                              label: 'Follow-ups Completed',
                              m: profileData.target_achievement.followup_completion,
                              fmt: (v: number) => String(v),
                            },
                          ]
                            .filter((item) => item.m.target !== null && item.m.target > 0)
                            .map((item) => {
                              const pct = Math.min(100, item.m.percent || 0);
                              return (
                                <div key={item.label} className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950">
                                  <div className="flex items-center justify-between text-[11px] font-semibold">
                                    <span className="text-slate-600 dark:text-slate-300">{item.label}</span>
                                    <span className="text-[var(--crm-primary)] dark:text-blue-300">
                                      {item.m.percent}%
                                    </span>
                                  </div>
                                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                    <div
                                      className="h-full rounded-full bg-[var(--crm-primary)] transition-all"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                  <div className="mt-1 text-[10px] text-slate-500">
                                    Actual: <strong>{item.fmt(item.m.actual)}</strong> / Goal: {item.fmt(item.m.target || 0)}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                        No active optional target is enabled for this period — displaying actual verified performance metrics above.
                      </div>
                    )}

                    {/* Target Configuration List */}
                    {profileData.targets && profileData.targets.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          Configured Targets ({profileData.targets.length})
                        </div>
                        <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                          {profileData.targets.map((t) => (
                            <div
                              key={t.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                            >
                              <div className="min-w-0">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">{t.period_label}</span>
                                <span className="ml-2 text-[11px] text-slate-500">
                                  ({formatDateOnly(t.start_date)} – {formatDateOnly(t.end_date)})
                                </span>
                                <span
                                  className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    t.is_enabled
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                  }`}
                                >
                                  {t.is_enabled ? 'Enabled' : 'Disabled'}
                                </span>
                              </div>
                              {canManageTargets && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleTarget(t)}
                                    className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                                  >
                                    {t.is_enabled ? 'Disable' : 'Enable'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingTarget(t);
                                      setTargetModalOpen(true);
                                    }}
                                    className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Delete target"
                                    onClick={() => handleDeleteTarget(t.id)}
                                    className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* 6 Clickable Lead Buckets */}
                <div
                  ref={bucketSectionRef}
                  className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden"
                >
                  <div className="border-b border-slate-200 p-3.5 space-y-3 dark:border-slate-800">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {BUCKET_META.map((b) => {
                          const count = profileData.bucket_counts?.[b.key] ?? 0;
                          const isActive = activeBucket === b.key;
                          return (
                            <button
                              key={b.key}
                              type="button"
                              onClick={() => setActiveBucket(b.key)}
                              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                                isActive
                                  ? 'bg-[var(--crm-primary)] text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                              }`}
                            >
                              <span>{b.label}</span>
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                  isActive
                                    ? 'bg-white/20 text-white'
                                    : 'bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-200'
                                }`}
                              >
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="relative w-full md:w-64">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={bucketSearch}
                          onChange={(e) => setBucketSearch(e.target.value)}
                          placeholder="Filter inside bucket..."
                          className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    {/* Follow-ups Sub-Tabs */}
                    {activeBucket === 'followups' && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {FOLLOWUP_SUBTABS.map((st) => {
                          const subCnt = profileData.active_bucket?.sub_counts?.[st.key];
                          const isSubActive = followupSub === st.key;
                          return (
                            <button
                              key={st.key}
                              type="button"
                              onClick={() => setFollowupSub(st.key)}
                              className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                                isSubActive
                                  ? 'border-[var(--crm-primary)] bg-blue-50 text-[var(--crm-primary)] dark:bg-blue-950/50 dark:text-blue-300'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                              }`}
                            >
                              <span>{st.label}</span>
                              {subCnt !== undefined && <span className="opacity-75">({subCnt})</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Bucket Content */}
                  {profileLoading ? (
                    <div className="p-8 text-center text-xs text-slate-500">Refreshing bucket items...</div>
                  ) : !profileData.active_bucket?.items || profileData.active_bucket.items.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No records found in this bucket for the selected staff member and period.
                    </div>
                  ) : activeBucket === 'followups' ? (
                    <>
                      {/* Followups Table (Desktop) */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                            <tr>
                              <th className="px-4 py-2.5">Student / Lead</th>
                              <th className="px-3 py-2.5">Schedule</th>
                              <th className="px-3 py-2.5">Type & Priority</th>
                              <th className="px-3 py-2.5">Status</th>
                              <th className="px-3 py-2.5">Notes / Outcome</th>
                              <th className="px-4 py-2.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {profileData.active_bucket.items.map((fu: any) => (
                              <tr key={fu.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                                <td className="px-4 py-2.5">
                                  <div className="font-semibold text-slate-900 dark:text-white">{fu.full_name}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {fu.enquiry_code} • {fu.mobile_number}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="font-medium text-slate-800 dark:text-slate-200">
                                    {formatDateOnly(fu.scheduled_date)}
                                  </div>
                                  <div className="text-[11px] text-slate-500">{fu.scheduled_time || '—'}</div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className="font-medium text-slate-700 dark:text-slate-300">{fu.followup_type}</span>
                                  <div>
                                    <span
                                      className={`mt-0.5 inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getPriorityBadgeClass(
                                        fu.priority
                                      )}`}
                                    >
                                      {fu.priority || 'Medium'}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${getEnquiryStatusBadgeClass(
                                      fu.status
                                    )}`}
                                  >
                                    {fu.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 max-w-xs text-[11px] text-slate-600 dark:text-slate-300">
                                  {fu.outcome ? (
                                    <div>
                                      <strong>Outcome:</strong> {fu.outcome}
                                    </div>
                                  ) : null}
                                  {fu.notes ? <div className="line-clamp-2 text-slate-500">{fu.notes}</div> : '—'}
                                </td>
                                <td className="px-4 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/enquiries/${fu.enquiry_id}`)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                                  >
                                    <span>Open Lead</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Followups Mobile Cards */}
                      <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                        {profileData.active_bucket.items.map((fu: any) => (
                          <div key={fu.id} className="p-3.5 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-bold text-slate-900 dark:text-white">{fu.full_name}</div>
                                <div className="text-[11px] text-slate-500">
                                  {fu.enquiry_code} • {formatDateOnly(fu.scheduled_date)} {fu.scheduled_time || ''}
                                </div>
                              </div>
                              <span
                                className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getEnquiryStatusBadgeClass(
                                  fu.status
                                )}`}
                              >
                                {fu.status}
                              </span>
                            </div>
                            {(fu.outcome || fu.notes) && (
                              <p className="text-[11px] text-slate-600 dark:text-slate-300">{fu.outcome || fu.notes}</p>
                            )}
                            <button
                              type="button"
                              onClick={() => navigate(`/enquiries/${fu.enquiry_id}`)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--crm-primary)]"
                            >
                              <span>Open Lead</span>
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : activeBucket === 'enrolled' ? (
                    <>
                      {/* Enrolled Bucket Desktop Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                            <tr>
                              <th className="px-4 py-2.5">Student & Admission #</th>
                              <th className="px-3 py-2.5">Course & Date</th>
                              <th className="px-3 py-2.5">Status</th>
                              <th className="px-3 py-2.5 text-right">Final Payable</th>
                              <th className="px-3 py-2.5 text-right">Advance</th>
                              <th className="px-3 py-2.5 text-right">Net Collected</th>
                              <th className="px-3 py-2.5 text-right">Outstanding</th>
                              <th className="px-4 py-2.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {profileData.active_bucket.items.map((en: any) => (
                              <tr key={en.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                                <td className="px-4 py-2.5">
                                  <div className="font-semibold text-slate-900 dark:text-white">{en.full_name}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {en.admission_number} • {en.mobile_number}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="font-medium text-slate-800 dark:text-slate-200">{en.course_name}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {formatDateOnly(en.admission_date)} • {en.training_mode}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${getEnquiryStatusBadgeClass(
                                      en.enrolment_status
                                    )}`}
                                  >
                                    {en.enrolment_status}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-right font-semibold text-slate-800 dark:text-slate-200">
                                  {formatInr(en.final_payable)}
                                  {Number(en.discount_amount || 0) > 0 && (
                                    <div className="text-[10px] font-normal text-emerald-600">
                                      Disc: {formatInr(en.discount_amount)}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">
                                  {formatInr(en.advance_collected)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-bold text-emerald-700 dark:text-emerald-400">
                                  {formatInr(en.total_collected)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-semibold text-amber-700 dark:text-amber-400">
                                  {formatInr(en.outstanding_balance)}
                                </td>
                                <td className="px-4 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/enrolments/${en.id}`)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                                  >
                                    <span>Enrolment</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Enrolled Mobile Cards */}
                      <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                        {profileData.active_bucket.items.map((en: any) => (
                          <div key={en.id} className="p-3.5 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-bold text-slate-900 dark:text-white">{en.full_name}</div>
                                <div className="text-[11px] text-slate-500">
                                  {en.admission_number} • {en.course_name}
                                </div>
                              </div>
                              <span
                                className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getEnquiryStatusBadgeClass(
                                  en.enrolment_status
                                )}`}
                              >
                                {en.enrolment_status}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2 text-center dark:bg-slate-950">
                              <div>
                                <div className="text-[10px] text-slate-500">Payable</div>
                                <div className="font-bold">{formatInr(en.final_payable)}</div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500">Collected</div>
                                <div className="font-bold text-emerald-700">{formatInr(en.total_collected)}</div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500">Due</div>
                                <div className="font-bold text-amber-700">{formatInr(en.outstanding_balance)}</div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => navigate(`/enrolments/${en.id}`)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--crm-primary)]"
                            >
                              <span>Open Enrolment</span>
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Enquiry Buckets (new_assigned, attempted, lost, junk) Desktop Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                            <tr>
                              <th className="px-4 py-2.5">Lead / Student</th>
                              <th className="px-3 py-2.5">Courses & Source</th>
                              <th className="px-3 py-2.5">Status & Priority</th>
                              <th className="px-3 py-2.5">Latest Activity / Reason</th>
                              <th className="px-3 py-2.5">Assigned Date</th>
                              <th className="px-4 py-2.5 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {profileData.active_bucket.items.map((lead: any) => (
                              <tr key={lead.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                                <td className="px-4 py-2.5">
                                  <div className="font-semibold text-slate-900 dark:text-white">{lead.full_name}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {lead.enquiry_code} • {lead.mobile_number}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="font-medium text-slate-700 dark:text-slate-300 max-w-[200px] truncate">
                                    {lead.course_interests || 'General Enquiry'}
                                  </div>
                                  <div className="text-[11px] text-slate-500">{lead.source_name || 'Website'}</div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span
                                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getEnquiryStatusBadgeClass(
                                        lead.status_name
                                      )}`}
                                    >
                                      {lead.status_name}
                                    </span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getPriorityBadgeClass(
                                        lead.priority
                                      )}`}
                                    >
                                      {lead.priority || 'Medium'}
                                    </span>
                                  </div>
                                  {lead.assigned_counsellor_id && lead.assigned_counsellor_id !== profileData.staff.id && (
                                    <div className="mt-0.5 text-[10px] text-slate-500">
                                      Now owned by: {lead.assigned_counsellor_name}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 max-w-xs text-[11px] text-slate-600 dark:text-slate-300">
                                  {lead.lost_reason_name || lead.lost_reason_note ? (
                                    <div>
                                      <strong>Reason:</strong>{' '}
                                      {[lead.lost_reason_name, lead.lost_reason_note].filter(Boolean).join(' — ')}
                                    </div>
                                  ) : lead.last_staff_note ? (
                                    <div className="line-clamp-2">{lead.last_staff_note}</div>
                                  ) : lead.last_followup_outcome ? (
                                    <div className="line-clamp-2">Outcome: {lead.last_followup_outcome}</div>
                                  ) : (
                                    <span className="text-slate-400">No contact notes logged yet</span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-[11px] text-slate-500">
                                  {formatDateTime(lead.assigned_date)}
                                </td>
                                <td className="px-4 py-2.5 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    {canAssign && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setReassignLead({
                                            id: lead.id,
                                            enquiry_code: lead.enquiry_code,
                                            full_name: lead.full_name,
                                            status_name: lead.status_name,
                                            current_owner_id: lead.assigned_counsellor_id,
                                            current_owner_name: lead.assigned_counsellor_name,
                                          })
                                        }
                                        className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                                      >
                                        Reassign
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/enquiries/${lead.id}`)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                                    >
                                      <span>Open</span>
                                      <ExternalLink className="h-3 w-3" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Enquiry Buckets Mobile Cards */}
                      <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                        {profileData.active_bucket.items.map((lead: any) => (
                          <div key={lead.id} className="p-3.5 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-bold text-slate-900 dark:text-white">{lead.full_name}</div>
                                <div className="text-[11px] text-slate-500">
                                  {lead.enquiry_code} • {lead.mobile_number}
                                </div>
                              </div>
                              <span
                                className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getEnquiryStatusBadgeClass(
                                  lead.status_name
                                )}`}
                              >
                                {lead.status_name}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300">
                              {lead.course_interests || 'General Enquiry'}
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => navigate(`/enquiries/${lead.id}`)}
                                className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                              >
                                Open Lead
                              </button>
                              {canAssign && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReassignLead({
                                      id: lead.id,
                                      enquiry_code: lead.enquiry_code,
                                      full_name: lead.full_name,
                                      status_name: lead.status_name,
                                      current_owner_id: lead.assigned_counsellor_id,
                                      current_owner_name: lead.assigned_counsellor_name,
                                    })
                                  }
                                  className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                                >
                                  Reassign
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                {/* Assignment & Reassignment Audit History */}
                <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      <History className="h-4 w-4 text-[var(--crm-primary)]" />
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          Lead Assignment & Reassignment Audit Trail
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Tracks assignments received and leads transferred away while preserving historical activity records.
                        </p>
                      </div>
                    </div>
                  </div>

                  {!profileData.assignment_history || profileData.assignment_history.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      No assignment or reassignment history logged for this staff member yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                          <tr>
                            <th className="px-4 py-2.5">Lead</th>
                            <th className="px-3 py-2.5">Type</th>
                            <th className="px-3 py-2.5">Ownership Change</th>
                            <th className="px-3 py-2.5">Assigned By</th>
                            <th className="px-3 py-2.5">Remarks</th>
                            <th className="px-4 py-2.5 text-right">Date & Time</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {profileData.assignment_history.map((item: StaffAssignmentHistoryItem) => (
                            <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-2.5">
                                <button
                                  type="button"
                                  onClick={() => navigate(`/enquiries/${item.enquiry_id}`)}
                                  className="font-semibold text-[var(--crm-primary)] hover:underline text-left"
                                >
                                  {item.student_name}
                                </button>
                                <div className="text-[11px] text-slate-500">
                                  {item.enquiry_code} • {item.status_name}
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    item.assignment_type === 'reassign'
                                      ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                      : 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                                  }`}
                                >
                                  {item.assignment_type}
                                </span>
                              </td>
                              <td className="px-3 py-2.5">
                                <span className="text-slate-500">{item.previous_counsellor_name || 'Unassigned'}</span>
                                <span className="mx-1.5 text-slate-400">→</span>
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  {item.new_counsellor_name || 'Staff'}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                                {item.assigned_by_name || 'System'}
                              </td>
                              <td className="px-3 py-2.5 text-slate-500 max-w-xs truncate">{item.remarks || '—'}</td>
                              <td className="px-4 py-2.5 text-right text-[11px] text-slate-500">
                                {formatDateTime(item.assigned_at)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 3: BULK LEAD ASSIGNMENT & REASSIGNMENT QUEUE                    */}
        {/* =================================================================== */}
        {activeTab === 'assign' && canAssign && (
          <div className="space-y-4">
            <form
              onSubmit={handleBulkAssign}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Assign or Reassign Enquiries
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Select leads below and assign them to an active staff member. Existing status, follow-ups, notes, and collections are preserved.
                  </p>
                </div>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {selectedEnquiryIds.length} lead(s) selected
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Target Active Staff
                  </label>
                  <select
                    value={bulkStaffId}
                    onChange={(e) => setBulkStaffId(e.target.value)}
                    required
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">Select active staff member</option>
                    {activeStaffDirectoryOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.role_name})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Assignment Date
                  </label>
                  <input
                    type="date"
                    value={bulkDate}
                    onChange={(e) => setBulkDate(e.target.value)}
                    required
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    value={bulkRemarks}
                    onChange={(e) => setBulkRemarks(e.target.value)}
                    maxLength={255}
                    placeholder="Assignment note or handoff reason"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={bulkSubmitting || selectedEnquiryIds.length === 0}
                    className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-4 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
                  >
                    <UserCheck className="h-4 w-4" />
                    <span>{bulkSubmitting ? 'Assigning...' : 'Assign / Reassign Selected'}</span>
                  </button>
                </div>
              </div>
            </form>

            {/* Queue Filters & Table */}
            <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-200 p-3.5 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: 'unassigned', label: 'Unassigned Leads' },
                      { key: 'active_pipeline', label: 'Active Pipeline' },
                      { key: 'all', label: 'All Leads' },
                    ] as const
                  ).map((sc) => (
                    <button
                      key={sc.key}
                      type="button"
                      onClick={() => setAssignScope(sc.key)}
                      className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                        assignScope === sc.key
                          ? 'bg-[var(--crm-primary)] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={assignSearch}
                    onChange={(e) => setAssignSearch(e.target.value)}
                    placeholder="Search enquiry code, student, mobile..."
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              {assignLoading ? (
                <div className="p-8 text-center text-xs text-slate-500">Loading assignable leads...</div>
              ) : assignLeads.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No enquiries matched this queue filter.
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 w-10">
                            <input
                              type="checkbox"
                              aria-label="Select all leads"
                              checked={assignLeads.length > 0 && selectedEnquiryIds.length === assignLeads.length}
                              onChange={(e) =>
                                setSelectedEnquiryIds(e.target.checked ? assignLeads.map((l) => Number(l.id)) : [])
                              }
                              className="h-4 w-4 rounded border-slate-300"
                            />
                          </th>
                          <th className="px-3 py-2.5">Student & Code</th>
                          <th className="px-3 py-2.5">Courses & Source</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Current Owner</th>
                          <th className="px-3 py-2.5">Created</th>
                          <th className="px-4 py-2.5 text-right">Quick Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {assignLeads.map((lead) => {
                          const checked = selectedEnquiryIds.includes(Number(lead.id));
                          return (
                            <tr key={lead.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-2.5">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${lead.full_name}`}
                                  checked={checked}
                                  onChange={(e) => {
                                    const idNum = Number(lead.id);
                                    setSelectedEnquiryIds((prev) =>
                                      e.target.checked ? [...prev, idNum] : prev.filter((x) => x !== idNum)
                                    );
                                  }}
                                  className="h-4 w-4 rounded border-slate-300"
                                />
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-semibold text-slate-900 dark:text-white">{lead.full_name}</div>
                                <div className="text-[11px] text-slate-500">
                                  {lead.enquiry_code} • {lead.mobile_number}
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="max-w-[200px] truncate text-slate-700 dark:text-slate-300">
                                  {lead.course_interests || 'General Enquiry'}
                                </div>
                                <div className="text-[11px] text-slate-500">{lead.source_name || 'Website'}</div>
                              </td>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getEnquiryStatusBadgeClass(
                                    lead.status_name
                                  )}`}
                                >
                                  {lead.status_name}
                                </span>
                              </td>
                              <td className="px-3 py-2.5">
                                {lead.assigned_counsellor_name ? (
                                  <span className="font-medium text-slate-800 dark:text-slate-200">
                                    {lead.assigned_counsellor_name}
                                  </span>
                                ) : (
                                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                                    Unassigned
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-[11px] text-slate-500">
                                {formatDateTime(lead.created_at)}
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReassignLead({
                                      id: Number(lead.id),
                                      enquiry_code: lead.enquiry_code,
                                      full_name: lead.full_name,
                                      status_name: lead.status_name,
                                      current_owner_id: lead.assigned_counsellor_id,
                                      current_owner_name: lead.assigned_counsellor_name,
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                                >
                                  {lead.assigned_counsellor_id ? 'Reassign' : 'Assign'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile / Tablet Cards */}
                  <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                    {assignLeads.map((lead) => {
                      const checked = selectedEnquiryIds.includes(Number(lead.id));
                      return (
                        <div key={lead.id} className="p-3.5 space-y-2 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const idNum = Number(lead.id);
                                  setSelectedEnquiryIds((prev) =>
                                    e.target.checked ? [...prev, idNum] : prev.filter((x) => x !== idNum)
                                  );
                                }}
                                className="mt-0.5 h-4 w-4 rounded border-slate-300"
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 dark:text-white truncate">
                                  {lead.full_name}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {lead.enquiry_code} • {lead.mobile_number}
                                </div>
                              </div>
                            </label>
                            <span
                              className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${getEnquiryStatusBadgeClass(
                                lead.status_name
                              )}`}
                            >
                              {lead.status_name}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                            <span className="text-[11px] text-slate-500">
                              Owner: <strong>{lead.assigned_counsellor_name || 'Unassigned'}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setReassignLead({
                                  id: Number(lead.id),
                                  enquiry_code: lead.enquiry_code,
                                  full_name: lead.full_name,
                                  status_name: lead.status_name,
                                  current_owner_id: lead.assigned_counsellor_id,
                                  current_owner_name: lead.assigned_counsellor_name,
                                })
                              }
                              className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                            >
                              {lead.assigned_counsellor_id ? 'Reassign' : 'Assign'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      {profileData?.staff && (
        <TargetFormModal
          open={targetModalOpen}
          staffId={profileData.staff.id}
          staffName={profileData.staff.full_name}
          initialTarget={editingTarget}
          saving={savingTarget}
          onClose={() => {
            setTargetModalOpen(false);
            setEditingTarget(null);
          }}
          onSubmit={handleSaveTarget}
        />
      )}

      <ReassignLeadModal
        open={Boolean(reassignLead)}
        lead={reassignLead}
        staffOptions={profileData?.active_staff_options || activeStaffDirectoryOptions}
        saving={reassignSaving}
        onClose={() => setReassignLead(null)}
        onConfirm={handleConfirmReassign}
      />
    </AdminLayout>
  );
};
