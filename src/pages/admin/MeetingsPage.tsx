import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Mail,
  MessageCircle,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { EnquirySummary, MeetingItem, SessionItem } from '../../types/crm';
import {
  buildMailtoUrl,
  buildWhatsAppUrl,
  formatClockSeconds,
  formatDurationMinutes,
  interpolateTemplate,
  isSafeHttpUrl,
  todayIsoDate,
} from '../../utils/crmHelpers';

const MEETING_STATUS_OPTIONS: MeetingItem['status'][] = [
  'Scheduled',
  'Rescheduled',
  'In Progress',
  'Completed',
  'Cancelled',
];

function classifyMeetingLoadError(err: unknown): { message: string; isMigration: boolean } {
  if (err instanceof ApiError) {
    if (err.isPreviewMode) {
      return { message: err.message, isMigration: false };
    }
    if (err.status === 401) {
      return {
        message: 'Authentication required. Please sign in again to load meetings.',
        isMigration: false,
      };
    }
    if (err.status === 403) {
      return {
        message: err.message || 'Insufficient database or account permissions to view meetings.',
        isMigration: false,
      };
    }
    if (err.status === 503) {
      const msg = err.message || 'Unable to connect to the database.';
      const isMigration = /migration|table is unavailable/i.test(msg);
      return { message: msg, isMigration };
    }
    if (err.isBackendUnavailable || err.status === 0) {
      return {
        message: 'Unable to connect to the database or backend API server.',
        isMigration: false,
      };
    }
    return {
      message: err.message || 'Server error while retrieving meetings.',
      isMigration: false,
    };
  }
  return {
    message: err instanceof Error && err.message ? err.message : 'Server error while retrieving meetings.',
    isMigration: false,
  };
}

export const MeetingsPage: React.FC = () => {
  const { navigate, toast } = useApp();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [meetings, setMeetings] = useState<MeetingItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [activeSession, setActiveSession] = useState<SessionItem | null>(null);
  const [learnerSummaries, setLearnerSummaries] = useState<any[]>([]);
  const [counsellorStats, setCounsellorStats] = useState<any[]>([]);
  const [defaults, setDefaults] = useState<{ default_meet_url: string; default_meet_message: string }>({
    default_meet_url: '',
    default_meet_message: '',
  });

  // Search & filters
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  const [leads, setLeads] = useState<EnquirySummary[]>([]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Schedule / Edit Meeting Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingLeadFallback, setEditingLeadFallback] = useState<{ id: number; label: string } | null>(null);
  const [formEnquiryId, setFormEnquiryId] = useState('');
  const [formTitle, setFormTitle] = useState('Counselling Google Meet');
  const [formDate, setFormDate] = useState(todayIsoDate());
  const [formTime, setFormTime] = useState('11:00');
  const [formDuration, setFormDuration] = useState(30);
  const [formStatus, setFormStatus] = useState<MeetingItem['status']>('Scheduled');
  const [formMeetUrl, setFormMeetUrl] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Open / View Meeting Detail Modal
  const [detailMeeting, setDetailMeeting] = useState<MeetingItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Delete Confirmation
  const [deleteTarget, setDeleteTarget] = useState<MeetingItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // End Live Session Modal
  const [endModalOpen, setEndModalOpen] = useState(false);
  const [endOutcome, setEndOutcome] = useState('Interested');
  const [endNotes, setEndNotes] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listMeetings({
        status: statusFilter !== 'all' ? statusFilter : undefined,
        date: dateFilter || undefined,
        search: debouncedSearch || undefined,
      });
      setMigrationRequired(Boolean(res.data?.migration_required));
      setMeetings(res.data?.meetings || []);
      setSessions(res.data?.sessions || []);
      setActiveSession(res.data?.active_session || null);
      setLearnerSummaries(res.data?.learner_summaries || []);
      setCounsellorStats(res.data?.counsellor_stats || []);
      if (res.data?.defaults) {
        setDefaults(res.data.defaults);
      }
    } catch (err: unknown) {
      const classified = classifyMeetingLoadError(err);
      setMigrationRequired(classified.isMigration);
      setLoadError(classified.message);
      setMeetings([]);
      toast('error', 'Failed to Load Meetings', classified.message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, dateFilter, debouncedSearch, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    api.listEnquiries({ page: 1, per_page: 100 })
      .then((r) => setLeads(r.data?.items || []))
      .catch(() => {});
  }, []);

  // Ticking live timer when a session is active
  useEffect(() => {
    if (!activeSession?.started_at) {
      setElapsedSeconds(0);
      return;
    }
    const startMs = new Date(activeSession.started_at.replace(' ', 'T')).getTime();
    const tick = () => {
      const diff = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
      setElapsedSeconds(Number.isFinite(diff) ? diff : 0);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeSession]);

  const openScheduleModal = (meeting?: MeetingItem) => {
    if (meeting) {
      setEditingId(meeting.id);
      setFormEnquiryId(String(meeting.enquiry_id));
      setEditingLeadFallback({
        id: meeting.enquiry_id,
        label: `${meeting.learner_name} (${meeting.enquiry_code || `#${meeting.enquiry_id}`}${meeting.learner_phone ? ` · ${meeting.learner_phone}` : ''})`,
      });
      setFormTitle(meeting.title);
      setFormDate(meeting.meeting_date);
      setFormTime(meeting.meeting_time?.slice(0, 5) || '11:00');
      setFormDuration(meeting.duration_minutes || 30);
      setFormStatus(meeting.status || 'Scheduled');
      setFormMeetUrl(meeting.meet_url || defaults.default_meet_url || '');
      setFormNotes(meeting.notes || '');
    } else {
      setEditingId(null);
      setEditingLeadFallback(null);
      setFormEnquiryId(leads[0] ? String(leads[0].id) : '');
      setFormTitle('Counselling Google Meet');
      setFormDate(dateFilter || todayIsoDate());
      setFormTime('11:00');
      setFormDuration(30);
      setFormStatus('Scheduled');
      setFormMeetUrl(defaults.default_meet_url || '');
      setFormNotes('');
    }
    setModalOpen(true);
  };

  const handleOpenMeetingDetail = async (meeting: MeetingItem) => {
    setDetailMeeting(meeting);
    setDetailLoading(true);
    try {
      const res = await api.listMeetings({ id: meeting.id });
      if (res.data?.meeting) {
        setDetailMeeting(res.data.meeting);
      }
    } catch {
      // Keep the row snapshot already shown in modal
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSaveMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formEnquiryId) {
      toast('error', 'Learner Required', 'Select an enquiry to schedule a meeting.');
      return;
    }
    setSaving(true);
    try {
      await api.saveMeeting({
        id: editingId || undefined,
        enquiry_id: Number(formEnquiryId),
        title: formTitle,
        meeting_date: formDate,
        meeting_time: formTime,
        duration_minutes: formDuration,
        status: formStatus,
        meet_url: formMeetUrl,
        notes: formNotes,
      });
      toast('success', editingId ? 'Meeting Updated' : 'Meeting Scheduled', 'Google Meet saved to database.');
      setModalOpen(false);
      await loadData();
    } catch (err: any) {
      toast('error', 'Save Failed', err?.message || 'Unable to save meeting.');
    } finally {
      setSaving(false);
    }
  };

  const handleMeetingAction = async (
    id: number,
    action: 'confirm' | 'cancel' | 'complete' | 'delete' | 'update_status',
    status?: MeetingItem['status']
  ) => {
    try {
      const res = await api.saveMeeting({ id, action, status });
      toast('success', 'Meeting Updated', res.message || `Meeting updated.`);
      if (detailMeeting && detailMeeting.id === id) {
        if (action === 'delete') {
          setDetailMeeting(null);
        } else {
          setDetailMeeting((prev) =>
            prev
              ? {
                  ...prev,
                  status: (res.data?.status as MeetingItem['status']) || status || (action === 'cancel' ? 'Cancelled' : action === 'complete' ? 'Completed' : prev.status),
                  confirmed_at: action === 'confirm' ? res.data?.confirmed_at || prev.confirmed_at : prev.confirmed_at,
                }
              : null
          );
        }
      }
      await loadData();
    } catch (err: any) {
      toast('error', 'Action Failed', err?.message || 'Unable to update meeting.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await handleMeetingAction(deleteTarget.id, 'delete');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleStartSession = async (enquiryId: number, meetingId?: number) => {
    try {
      await api.sessionAction({ action: 'start', enquiry_id: enquiryId, meeting_id: meetingId });
      toast('success', 'Live Session Started', 'Session timer is now running and saved on the server.');
      await loadData();
    } catch (err: any) {
      toast('error', 'Start Failed', err?.message || 'Unable to start live session.');
    }
  };

  const handleEndSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    try {
      const res = await api.sessionAction({
        action: 'end',
        session_id: activeSession.id,
        outcome: endOutcome,
        notes: endNotes,
      });
      toast(
        'success',
        'Session Completed',
        `Logged ${res.data?.duration_minutes ?? 0} minute(s) for ${activeSession.learner_name || 'learner'}.`
      );
      setEndModalOpen(false);
      setEndNotes('');
      await loadData();
    } catch (err: any) {
      toast('error', 'End Session Failed', err?.message || 'Unable to stop live session.');
    }
  };

  const copyMeetLink = async (url?: string | null) => {
    if (!url) {
      toast('warning', 'No Meet URL', 'Add a Google Meet URL on this meeting or in Templates & Rules defaults.');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('success', 'Link Copied', 'Google Meet URL copied to clipboard.');
    } catch {
      toast('info', 'Copy Link', url);
    }
  };

  const buildMeetShareMessage = (m: MeetingItem) => {
    const tpl =
      defaults.default_meet_message ||
      'Hi {Learner Name}, kindly join the Google Meet link for {Course Name} on {Date} at {Time}:\n{Meeting Link}';
    return interpolateTemplate(tpl, {
      learnerName: m.learner_name,
      courseName: m.course_name || m.title,
      date: m.meeting_date,
      time: m.meeting_time?.slice(0, 5),
      meetingLink: m.meet_url || defaults.default_meet_url || '(link to follow)',
      enquiryCode: m.enquiry_code,
    });
  };

  const logWhatsAppShare = (m: MeetingItem) => {
    const msg = buildMeetShareMessage(m);
    api.logCommunication({
      enquiry_id: m.enquiry_id,
      channel: 'WhatsApp',
      recipient: m.learner_phone || '',
      message: msg,
      action_status: 'Triggered',
    }).catch(() => {});
  };

  const hasActiveFilters = statusFilter !== 'all' || dateFilter !== '' || debouncedSearch !== '';
  const clearFilters = () => {
    setStatusFilter('all');
    setDateFilter('');
    setSearchInput('');
    setDebouncedSearch('');
  };

  const upcomingCount = meetings.filter((m) => m.status === 'Scheduled' || m.status === 'Rescheduled').length;
  const completedCount = meetings.filter((m) => m.status === 'Completed').length;
  const totalMinutes = sessions.reduce((acc, s) => acc + Number(s.duration_minutes || 0), 0);
  const avgMinutes = sessions.length > 0 ? Math.round((totalMinutes / sessions.length) * 10) / 10 : 0;

  const selectedLeadMissingFromList =
    editingLeadFallback !== null && !leads.some((l) => l.id === editingLeadFallback.id);

  return (
    <AdminLayout
      title="Google Meets & Live Sessions"
      breadcrumb="Meets & Sessions"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => openScheduleModal()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            <Plus className="h-4 w-4" />
            Schedule Google Meet
          </button>
        </div>
      }
    >
      {migrationRequired && (
        <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <strong>Meetings Table Unavailable (v2026_12_15_0006):</strong> Run the confirmed additive migration in Database Diagnostics to activate Google Meets & Live Session persistence.
          </div>
          <button
            type="button"
            onClick={() => navigate('/diagnostics/')}
            className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white"
          >
            Open Diagnostics
          </button>
        </div>
      )}

      {loadError && !migrationRequired && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
            <div>
              <span className="font-semibold">Failed to Load Meetings:</span> {loadError}
            </div>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
          >
            Retry
          </button>
        </div>
      )}

      {/* Active Live Session Banner */}
      {activeSession && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border-2 border-emerald-500 bg-emerald-50 p-4 shadow-sm dark:bg-emerald-950/40">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
              <Clock className="h-5 w-5" />
            </span>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                Live Session In Progress
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-white">
                {activeSession.learner_name || `Enquiry #${activeSession.enquiry_id}`}{' '}
                {activeSession.course_name ? `· ${activeSession.course_name}` : ''}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Started at {activeSession.started_at} · Elapsed:{' '}
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                  {formatClockSeconds(elapsedSeconds)}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEndModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            End & Save Session
          </button>
        </div>
      )}

      {/* KPI Row */}
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Scheduled Meets</div>
          <div className="mt-1 text-2xl font-bold text-purple-600">{upcomingCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Completed Meets</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600">{completedCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Total Live Sessions</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">{sessions.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Total / Avg Duration</div>
          <div className="mt-1 text-2xl font-bold text-blue-600">
            {formatDurationMinutes(totalMinutes)} <span className="text-xs font-normal text-slate-500">(avg {avgMinutes}m)</span>
          </div>
        </div>
      </div>

      {/* Scheduled Meetings Table */}
      <div className="mb-6 rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Video className="h-4 w-4 text-purple-600" />
              Google Meetings Schedule
            </h2>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative w-full sm:w-auto">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search learner, phone, code, title..."
                  className="w-full sm:w-56 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Filter meetings by date"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setDateFilter(todayIsoDate())}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                    dateFilter === todayIsoDate()
                      ? 'border-[var(--crm-primary)] bg-blue-50 text-[var(--crm-primary)] dark:bg-blue-950/40'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  Today
                </button>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {['all', ...MEETING_STATUS_OPTIONS].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  statusFilter === st
                    ? 'bg-[var(--crm-primary)] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {st === 'all' ? 'All' : st}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800/60">
              <tr>
                <th className="px-4 py-3">Learner &amp; Meeting</th>
                <th className="px-4 py-3">Date &amp; Time (IST)</th>
                <th className="px-4 py-3">Meet Link</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Loading meetings...
                  </td>
                </tr>
              ) : loadError ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-red-600 dark:text-red-400">
                    {loadError}
                  </td>
                </tr>
              ) : meetings.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    {hasActiveFilters
                      ? 'No meetings found matching the selected search or filters.'
                      : 'No meetings found. Click "Schedule Google Meet" to book one.'}
                  </td>
                </tr>
              ) : (
                meetings.map((m) => {
                  const waMsg = buildMeetShareMessage(m);
                  const waUrl = buildWhatsAppUrl(m.learner_phone, waMsg);
                  const mailUrl = buildMailtoUrl(
                    m.learner_email,
                    `Google Meet Invitation: ${m.title} (${m.meeting_date})`,
                    waMsg
                  );
                  return (
                    <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigate(`/enquiries/${m.enquiry_id}`)}
                            className="font-bold text-slate-900 hover:text-[var(--crm-primary)] dark:text-white text-left"
                          >
                            {m.learner_name}
                          </button>
                          {m.lead_status && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {m.lead_status}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleOpenMeetingDetail(m)}
                          className="mt-0.5 text-left text-slate-600 hover:text-[var(--crm-primary)] hover:underline dark:text-slate-300"
                        >
                          {m.title}
                        </button>
                        <div className="text-[11px] text-slate-400">
                          {m.enquiry_code || `#${m.enquiry_id}`}
                          {m.learner_phone ? ` · ${m.learner_phone}` : ''}
                          {m.course_name ? ` · ${m.course_name}` : ''}
                          {m.counsellor_name ? ` · ${m.counsellor_name}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{m.meeting_date}</div>
                        <div className="text-slate-500">
                          {m.meeting_time?.slice(0, 5)} · {m.duration_minutes}m
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          {m.meet_url && isSafeHttpUrl(m.meet_url) ? (
                            <a
                              href={m.meet_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded bg-purple-50 px-2 py-1 text-[11px] font-semibold text-purple-700 hover:bg-purple-100 dark:bg-purple-950/50 dark:text-purple-200"
                            >
                              <ExternalLink className="h-3 w-3" /> Join
                            </a>
                          ) : (
                            <span className="text-slate-400">No URL</span>
                          )}
                          {m.meet_url && (
                            <button
                              type="button"
                              onClick={() => copyMeetLink(m.meet_url)}
                              title="Copy Meet Link"
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Status for ${m.title}`}
                          value={m.status}
                          onChange={(e) =>
                            handleMeetingAction(m.id, 'update_status', e.target.value as MeetingItem['status'])
                          }
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {MEETING_STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        {m.confirmed_at && (
                          <div className="mt-0.5 text-[10px] font-semibold text-emerald-600">Confirmed</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenMeetingDetail(m)}
                            title="Open meeting details"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                          >
                            <Eye className="h-3 w-3" /> Open
                          </button>
                          {!activeSession && (m.status === 'Scheduled' || m.status === 'Rescheduled') && (
                            <button
                              type="button"
                              onClick={() => handleStartSession(m.enquiry_id, m.id)}
                              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              <Play className="h-3 w-3" /> Start
                            </button>
                          )}
                          {m.learner_phone && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => logWhatsAppShare(m)}
                              title="Share Meet invite on WhatsApp"
                              className="inline-flex items-center gap-1 rounded bg-green-50 px-2 py-1 text-[11px] font-semibold text-green-700 hover:bg-green-100 dark:bg-green-950/40 dark:text-green-300"
                            >
                              <MessageCircle className="h-3 w-3" /> WA
                            </a>
                          )}
                          {m.learner_email && (
                            <a
                              href={mailUrl}
                              title="Prepare email invite"
                              className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300"
                            >
                              <Mail className="h-3 w-3" /> Email
                            </a>
                          )}
                          {!m.confirmed_at && m.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => handleMeetingAction(m.id, 'confirm')}
                              title="Mark Confirmed"
                              className="rounded p-1 text-emerald-600 hover:bg-emerald-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openScheduleModal(m)}
                            className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                          >
                            Edit
                          </button>
                          {m.status !== 'Cancelled' && m.status !== 'Completed' && (
                            <button
                              type="button"
                              onClick={() => handleMeetingAction(m.id, 'cancel')}
                              className="rounded border border-amber-200 px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-50"
                            >
                              Cancel
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(m)}
                            title="Delete meeting"
                            className="rounded p-1 text-red-500 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Per-Learner Session History + Counsellor Session Report */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="h-4 w-4 text-blue-600" />
            Learners with Sessions ({learnerSummaries.length})
          </h3>
          {learnerSummaries.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No completed live sessions recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {learnerSummaries.map((ls) => (
                <div
                  key={ls.enquiry_id}
                  onClick={() => navigate(`/enquiries/${ls.enquiry_id}`)}
                  className="cursor-pointer flex items-center justify-between rounded-lg border border-slate-200 p-2.5 text-xs hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{ls.full_name || ls.learner_name}</div>
                    <div className="text-slate-500">
                      {ls.enquiry_code} {ls.last_session_at ? `· Last: ${ls.last_session_at}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-blue-600">{ls.session_count} sessions</div>
                    <div className="text-slate-500">{formatDurationMinutes(Number(ls.total_minutes || 0))} total</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Clock className="h-4 w-4 text-emerald-600" />
            Counsellor Session Duration Report
          </h3>
          {counsellorStats.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Counsellor session metrics will appear after sessions complete.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <tr>
                    <th className="py-2 pr-3">Counsellor</th>
                    <th className="py-2 px-2 text-right">Sessions</th>
                    <th className="py-2 px-2 text-right">Total</th>
                    <th className="py-2 pl-2 text-right">Avg</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {counsellorStats.map((cs, idx) => (
                    <tr key={idx}>
                      <td className="py-2 pr-3 font-semibold">{cs.counsellor_name || cs.counsellor || 'Unassigned'}</td>
                      <td className="py-2 px-2 text-right">{cs.session_count}</td>
                      <td className="py-2 px-2 text-right whitespace-nowrap">{formatDurationMinutes(Number(cs.total_minutes || 0))}</td>
                      <td className="py-2 pl-2 text-right">{Math.round(Number(cs.avg_minutes ?? cs.average_minutes ?? 0))}m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Open / View Meeting Detail Modal */}
      {detailMeeting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-purple-600">
                  Meeting #{detailMeeting.id} · {detailMeeting.status}
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{detailMeeting.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailMeeting(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                aria-label="Close meeting details"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {detailLoading && (
              <div className="text-xs text-slate-400">Refreshing latest meeting &amp; learner details...</div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/40">
              <div>
                <div className="text-slate-400">Learner</div>
                <div className="font-bold text-slate-900 dark:text-white">{detailMeeting.learner_name}</div>
                <div className="text-slate-500">{detailMeeting.enquiry_code || `Enquiry #${detailMeeting.enquiry_id}`}</div>
              </div>
              <div>
                <div className="text-slate-400">Contact &amp; Stage</div>
                <div className="text-slate-800 dark:text-slate-200">{detailMeeting.learner_phone || 'No mobile'}</div>
                <div className="text-slate-500 truncate">{detailMeeting.learner_email || 'No email'}</div>
                {detailMeeting.lead_status && (
                  <div className="mt-0.5 text-[11px] font-semibold text-blue-600">{detailMeeting.lead_status}</div>
                )}
              </div>
              <div>
                <div className="text-slate-400">Schedule (IST)</div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {detailMeeting.meeting_date} at {detailMeeting.meeting_time?.slice(0, 5)}
                </div>
                <div className="text-slate-500">Duration: {detailMeeting.duration_minutes} mins</div>
              </div>
              <div>
                <div className="text-slate-400">Counsellor &amp; Course</div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {detailMeeting.counsellor_name || 'Unassigned'}
                </div>
                <div className="text-slate-500">{detailMeeting.course_name || detailMeeting.preferred_training_mode || 'General Counselling'}</div>
              </div>
            </div>

            {detailMeeting.meet_url && isSafeHttpUrl(detailMeeting.meet_url) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-purple-200 bg-purple-50/60 px-3 py-2 text-xs dark:border-purple-900/60 dark:bg-purple-950/30">
                <span className="min-w-0 flex-1 break-all font-mono text-purple-800 dark:text-purple-200">{detailMeeting.meet_url}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyMeetLink(detailMeeting.meet_url)}
                    className="rounded bg-white px-2 py-1 font-medium text-slate-700 shadow-sm dark:bg-slate-800 dark:text-slate-200"
                  >
                    Copy
                  </button>
                  <a
                    href={detailMeeting.meet_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded bg-purple-600 px-2.5 py-1 font-semibold text-white hover:bg-purple-700"
                  >
                    Join Meet
                  </a>
                </div>
              </div>
            )}

            {detailMeeting.notes && (
              <div className="text-xs">
                <div className="font-semibold text-slate-500 mb-1">Notes</div>
                <p className="rounded-lg border border-slate-200 p-2.5 text-slate-700 dark:border-slate-800 dark:text-slate-300 whitespace-pre-wrap">
                  {detailMeeting.notes}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const eid = detailMeeting.enquiry_id;
                  setDetailMeeting(null);
                  navigate(`/enquiries/${eid}`);
                }}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                View Full Enquiry Profile
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {detailMeeting.status !== 'Cancelled' && detailMeeting.status !== 'Completed' && (
                  <button
                    type="button"
                    onClick={() => handleMeetingAction(detailMeeting.id, 'cancel')}
                    className="rounded-lg border border-amber-200 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-50"
                  >
                    Cancel Meet
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const target = detailMeeting;
                    setDetailMeeting(null);
                    openScheduleModal(target);
                  }}
                  className="rounded-lg bg-[var(--crm-primary)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90"
                >
                  Edit / Reschedule
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Schedule / Edit Meeting Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <form
            onSubmit={handleSaveMeeting}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingId ? 'Edit / Reschedule Google Meet' : 'Schedule Google Meet'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-xs text-slate-500">
                Cancel
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Learner Enquiry *</label>
              <select
                value={formEnquiryId}
                onChange={(e) => setFormEnquiryId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                {selectedLeadMissingFromList && editingLeadFallback && (
                  <option value={editingLeadFallback.id}>{editingLeadFallback.label}</option>
                )}
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.full_name} ({l.enquiry_code} · {l.mobile_number})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Meeting Title *</label>
              <input
                type="text"
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Time</label>
                <input
                  type="time"
                  required
                  value={formTime}
                  onChange={(e) => setFormTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Minutes</label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={formDuration}
                  onChange={(e) => setFormDuration(Number(e.target.value) || 30)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>
            {editingId !== null && (
              <div>
                <label className="block text-xs font-semibold mb-1">Status</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as MeetingItem['status'])}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                >
                  {MEETING_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">
                Google Meet URL (paste Meet link; manual fallback supported)
              </label>
              <input
                type="url"
                value={formMeetUrl}
                onChange={(e) => setFormMeetUrl(e.target.value)}
                placeholder="https://meet.google.com/abc-defg-hij"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Notes</label>
              <textarea
                rows={2}
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[var(--crm-primary)] px-4 py-2 text-xs font-semibold text-white"
              >
                {saving ? 'Saving...' : editingId ? 'Update Meet' : 'Schedule Meet'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* End Live Session Modal */}
      {endModalOpen && activeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <form
            onSubmit={handleEndSession}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">End Live Session</h3>
            <p className="text-xs text-slate-500">
              Learner: <strong>{activeSession.learner_name}</strong> · Elapsed:{' '}
              <span className="font-mono font-bold">{formatClockSeconds(elapsedSeconds)}</span>
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">Session Outcome</label>
              <select
                value={endOutcome}
                onChange={(e) => setEndOutcome(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="Interested">Interested</option>
                <option value="Follow-up Needed">Follow-up Needed</option>
                <option value="Ready to Enroll">Ready to Enroll</option>
                <option value="Demo Completed">Demo Completed</option>
                <option value="Not Interested">Not Interested</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Session Notes</label>
              <textarea
                rows={3}
                value={endNotes}
                onChange={(e) => setEndNotes(e.target.value)}
                placeholder="Key discussion points, fee quoted, next step..."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEndModalOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold"
              >
                Keep Running
              </button>
              <button
                type="submit"
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Stop & Save Duration
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Google Meet?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}" for ${deleteTarget.learner_name}? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Meeting"
        danger
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </AdminLayout>
  );
};
