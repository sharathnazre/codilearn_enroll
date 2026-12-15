import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Plus,
  RefreshCw,
  Save,
  Video,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api } from '../../services/api';
import type { CalendarEvent, EnquirySummary } from '../../types/crm';
import { isSafeHttpUrl, todayIsoDate } from '../../utils/crmHelpers';

type CalView = 'day' | 'week' | 'month';

function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function nowTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function isEventOverdue(ev: CalendarEvent): boolean {
  if (ev.status === 'Completed' || ev.status === 'Cancelled') return false;
  const today = todayIsoDate();
  if (ev.date < today) return true;
  if (ev.date === today && ev.time) {
    return ev.time.slice(0, 5) < nowTimeHHMM();
  }
  return false;
}

function getDateRange(anchor: string, view: CalView): { from: string; to: string; days: string[] } {
  const [y, m, d] = anchor.split('-').map(Number);
  const base = new Date(y, m - 1, d);
  if (view === 'day') {
    return { from: anchor, to: anchor, days: [anchor] };
  }
  if (view === 'week') {
    const dayOfWeek = base.getDay(); // 0 Sun .. 6 Sat
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = addDays(anchor, mondayOffset);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    return { from: days[0], to: days[6], days };
  }
  const firstOfMonth = new Date(y, m - 1, 1);
  const lastOfMonth = new Date(y, m, 0);
  const startOffset = firstOfMonth.getDay() === 0 ? -6 : 1 - firstOfMonth.getDay();
  const startDate = new Date(y, m - 1, 1 + startOffset);
  const endOffset = lastOfMonth.getDay() === 0 ? 0 : 7 - lastOfMonth.getDay();
  const endDate = new Date(y, m, endOffset);
  const days: string[] = [];
  const cur = new Date(startDate);
  while (cur <= endDate) {
    days.push(
      `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`
    );
    cur.setDate(cur.getDate() + 1);
  }
  return { from: days[0], to: days[days.length - 1], days };
}

export const CalendarPage: React.FC = () => {
  const { navigate, toast, hasPermission } = useApp();
  const [view, setView] = useState<CalView>('week');
  const [anchorDate, setAnchorDate] = useState<string>(todayIsoDate());
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [counsellorFilter, setCounsellorFilter] = useState<string>('');
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [freeSlots, setFreeSlots] = useState<Array<{ start: string; end: string; duration_minutes: number }>>([]);
  const [counsellors, setCounsellors] = useState<any[]>([]);
  const [recentLeads, setRecentLeads] = useState<EnquirySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);

  // Inline Event Edit / Reschedule state
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('11:00');
  const [editDuration, setEditDuration] = useState(30);
  const [editStatus, setEditStatus] = useState('Pending');
  const [editMeetUrl, setEditMeetUrl] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Quick Create Modal ('meeting' | 'task' | null)
  const [quickMode, setQuickMode] = useState<'meeting' | 'task' | null>(null);
  const [quickEnquiryId, setQuickEnquiryId] = useState<string>('');
  const [quickTitle, setQuickTitle] = useState('');
  const [quickDate, setQuickDate] = useState(todayIsoDate());
  const [quickTime, setQuickTime] = useState('11:00');
  const [quickDuration, setQuickDuration] = useState(30);
  const [quickMeetUrl, setQuickMeetUrl] = useState('');
  const [quickNotes, setQuickNotes] = useState('');
  const [savingQuick, setSavingQuick] = useState(false);

  const range = useMemo(() => getDateRange(anchorDate, view), [anchorDate, view]);

  const openEventModal = (ev: CalendarEvent) => {
    setSelectedEvent(ev);
    setEditTitle(ev.title || '');
    setEditDate(ev.date || todayIsoDate());
    setEditTime(ev.time ? ev.time.slice(0, 5) : '11:00');
    setEditDuration(ev.duration_minutes || 30);
    setEditStatus(ev.status || 'Pending');
    setEditMeetUrl(ev.meet_url || '');
    setEditNotes(ev.notes || '');
  };

  useEffect(() => {
    if (!selectedEvent && !quickMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedEvent(null);
        setQuickMode(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedEvent, quickMode]);

  const loadCalendar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getCalendarEvents({
        date_from: range.from,
        date_to: range.to,
        day: anchorDate,
        type: typeFilter,
        status: statusFilter,
        counsellor_id: counsellorFilter || undefined,
      });
      setEvents(res.data?.events || []);
      setFreeSlots(res.data?.free_slots || []);
    } catch (err: any) {
      toast('error', 'Calendar Load Failed', err?.message || 'Unable to fetch schedule.');
    } finally {
      setLoading(false);
    }
  }, [anchorDate, counsellorFilter, range.from, range.to, statusFilter, toast, typeFilter]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  useEffect(() => {
    Promise.all([
      hasPermission('enquiries.view') ? api.listUsers(true).catch(() => ({ data: { users: [] } })) : Promise.resolve({ data: { users: [] } }),
      api.listEnquiries({ page: 1, per_page: 50 }).catch(() => ({ data: { items: [] } })),
    ]).then(([uRes, eRes]) => {
      setCounsellors(uRes.data?.users || []);
      setRecentLeads(eRes.data?.items || []);
    });
  }, [hasPermission]);

  const shiftRange = (dir: -1 | 1) => {
    if (view === 'day') setAnchorDate(addDays(anchorDate, dir));
    else if (view === 'week') setAnchorDate(addDays(anchorDate, dir * 7));
    else {
      const [y, m] = anchorDate.split('-').map(Number);
      const next = new Date(y, m - 1 + dir, 1);
      setAnchorDate(
        `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`
      );
    }
  };

  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {};
    for (const ev of events) {
      if (!map[ev.date]) map[ev.date] = [];
      map[ev.date].push(ev);
    }
    return map;
  }, [events]);

  const openQuickCreate = (mode: 'meeting' | 'task', presetDate?: string, presetTime?: string) => {
    setQuickMode(mode);
    setQuickDate(presetDate || anchorDate);
    setQuickTime(presetTime || '11:00');
    setQuickDuration(30);
    setQuickTitle('');
    setQuickMeetUrl('');
    setQuickNotes('');
    setQuickEnquiryId(recentLeads[0] ? String(recentLeads[0].id) : '');
  };

  const handleSaveQuick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickMode) return;
    setSavingQuick(true);
    try {
      if (quickMode === 'meeting') {
        if (!quickEnquiryId) {
          toast('error', 'Select Learner', 'Choose an enquiry to schedule a Google Meet.');
          setSavingQuick(false);
          return;
        }
        await api.saveMeeting({
          enquiry_id: Number(quickEnquiryId),
          title: quickTitle || 'Counselling Google Meet',
          meeting_date: quickDate,
          meeting_time: quickTime,
          duration_minutes: quickDuration,
          meet_url: quickMeetUrl,
          notes: quickNotes,
        });
        toast('success', 'Meeting Scheduled', 'Google Meet added to your calendar.');
      } else {
        await api.saveTask({
          enquiry_id: quickEnquiryId ? Number(quickEnquiryId) : null,
          task_type: 'Task',
          title: quickTitle || 'Follow-up Task',
          due_date: quickDate,
          due_time: quickTime,
          duration_minutes: quickDuration,
          priority: 'Medium',
          notes: quickNotes,
        });
        toast('success', 'Task Added', 'Task saved to calendar.');
      }
      setQuickMode(null);
      loadCalendar();
    } catch (err: any) {
      toast('error', 'Save Failed', err?.message || 'Unable to save calendar event.');
    } finally {
      setSavingQuick(false);
    }
  };

  const overdueCount = useMemo(() => events.filter((ev) => isEventOverdue(ev)).length, [events]);

  const handleSaveEventEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent || savingEdit) return;
    setSavingEdit(true);
    try {
      const dateChanged = editDate !== selectedEvent.date || editTime !== (selectedEvent.time || '').slice(0, 5);
      if (selectedEvent.source_type === 'followup') {
        const nextStatus = dateChanged && editStatus === 'Pending' ? 'Rescheduled' : editStatus;
        await api.updateFollowup({
          id: selectedEvent.source_id,
          scheduled_date: editDate,
          scheduled_time: editTime,
          status: nextStatus,
          notes: editNotes,
        });
      } else if (selectedEvent.source_type === 'meeting') {
        const nextStatus = dateChanged && editStatus === 'Scheduled' ? 'Rescheduled' : editStatus;
        await api.saveMeeting({
          id: selectedEvent.source_id,
          enquiry_id: selectedEvent.enquiry_id,
          title: editTitle.trim() || selectedEvent.title,
          meeting_date: editDate,
          meeting_time: editTime,
          duration_minutes: editDuration,
          meet_url: editMeetUrl,
          status: nextStatus,
          notes: editNotes,
        });
      } else {
        const nextStatus = dateChanged && editStatus === 'Pending' ? 'Rescheduled' : editStatus;
        await api.saveTask({
          id: selectedEvent.source_id,
          enquiry_id: selectedEvent.enquiry_id || null,
          title: editTitle.trim() || selectedEvent.title,
          due_date: editDate,
          due_time: editTime,
          duration_minutes: editDuration,
          priority: selectedEvent.priority || 'Medium',
          status: nextStatus,
          notes: editNotes,
        });
      }
      toast('success', 'Schedule Updated', 'Calendar event has been updated.');
      setSelectedEvent(null);
      loadCalendar();
    } catch (err: any) {
      toast('error', 'Update Failed', err?.message || 'Unable to update calendar event.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleMarkEventCompleted = async () => {
    if (!selectedEvent || savingEdit) return;
    setSavingEdit(true);
    try {
      if (selectedEvent.source_type === 'followup') {
        await api.completeFollowup(selectedEvent.source_id, editNotes || 'Completed from calendar');
      } else if (selectedEvent.source_type === 'meeting') {
        await api.saveMeeting({
          id: selectedEvent.source_id,
          enquiry_id: selectedEvent.enquiry_id,
          title: editTitle.trim() || selectedEvent.title,
          meeting_date: editDate,
          meeting_time: editTime,
          duration_minutes: editDuration,
          meet_url: editMeetUrl,
          status: 'Completed',
          notes: editNotes,
        });
      } else {
        await api.saveTask({
          id: selectedEvent.source_id,
          action: 'complete',
          notes: editNotes,
        });
      }
      toast('success', 'Marked Completed', `${selectedEvent.title} is now completed.`);
      setSelectedEvent(null);
      loadCalendar();
    } catch (err: any) {
      toast('error', 'Action Failed', err?.message || 'Unable to mark event completed.');
    } finally {
      setSavingEdit(false);
    }
  };

  const icsUrl = api.buildCalendarIcsUrl({
    date_from: range.from,
    date_to: range.to,
    type: typeFilter,
    status: statusFilter,
    counsellor_id: counsellorFilter || undefined,
  });

  const badgeStyle = (ev: CalendarEvent) => {
    if (isEventOverdue(ev)) {
      return 'bg-red-50 text-red-900 border-red-300 dark:bg-red-950/50 dark:text-red-200 dark:border-red-800';
    }
    if (ev.source_type === 'meeting') return 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-200 dark:border-purple-800';
    if (ev.source_type === 'task') return 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800';
    return 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800';
  };

  return (
    <AdminLayout
      title="CRM Calendar & Scheduling"
      breadcrumb="Calendar"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openQuickCreate('meeting')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
          >
            <Video className="h-3.5 w-3.5" />
            Schedule Meet
          </button>
          <button
            type="button"
            onClick={() => openQuickCreate('task')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Task
          </button>
          <a
            href={icsUrl}
            download
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            Export .ICS
          </a>
        </div>
      }
    >
      {/* Toolbar & Filters */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shiftRange(-1)}
            aria-label="Previous period"
            className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setAnchorDate(todayIsoDate())}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => shiftRange(1)}
            aria-label="Next period"
            className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <input
            type="date"
            value={anchorDate}
            onChange={(e) => e.target.value && setAnchorDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <span className="hidden sm:inline font-mono-tabular text-xs text-slate-500">
            {range.from} to {range.to} (IST)
          </span>
          {overdueCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span className="font-mono-tabular">{overdueCount}</span> Overdue
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
            {(['day', 'week', 'month'] as CalView[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded-md px-3 py-1 text-xs font-semibold capitalize ${
                  view === v
                    ? 'bg-[var(--crm-primary)] text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                {v}
              </button>
            ))}
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="all">All Event Types</option>
            <option value="followup">Follow-ups</option>
            <option value="meeting">Google Meets</option>
            <option value="task">Tasks & Reminders</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="all">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Scheduled">Scheduled</option>
            <option value="Completed">Completed</option>
            <option value="Rescheduled">Rescheduled</option>
            <option value="Cancelled">Cancelled</option>
          </select>

          {counsellors.length > 0 && (
            <select
              value={counsellorFilter}
              onChange={(e) => setCounsellorFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">All Counsellors</option>
              {counsellors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={loadCalendar}
            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            title="Refresh"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main Grid + Free Slots Sidebar */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-4">
        <div className="xl:col-span-3">
          {view === 'day' ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <CalendarIcon className="h-4 w-4 text-[var(--crm-primary)]" />
                  Schedule for {anchorDate} ({(eventsByDate[anchorDate] || []).length} events)
                </h2>
                <button
                  type="button"
                  onClick={() => openQuickCreate('meeting', anchorDate)}
                  className="text-xs font-semibold text-[var(--crm-primary)] hover:underline"
                >
                  + Schedule on this day
                </button>
              </div>
              {(eventsByDate[anchorDate] || []).length === 0 ? (
                <div className="py-10 text-center">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No follow-ups, meetings, or tasks scheduled for {anchorDate}.
                  </p>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => openQuickCreate('meeting', anchorDate)}
                      className="rounded-lg bg-[var(--crm-primary)] px-3 py-2 text-xs font-semibold text-white"
                    >
                      + Schedule Meet
                    </button>
                    <button
                      type="button"
                      onClick={() => openQuickCreate('task', anchorDate)}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                    >
                      + Add Task
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(eventsByDate[anchorDate] || []).map((ev) => {
                    const overdue = isEventOverdue(ev);
                    return (
                      <button
                        key={ev.uid}
                        type="button"
                        onClick={() => openEventModal(ev)}
                        className={`block w-full text-left cursor-pointer rounded-lg border p-3 transition hover:shadow-sm ${badgeStyle(ev)}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-tabular text-xs font-bold">{ev.time?.slice(0, 5)}</span>
                            <span className="text-sm font-semibold">{ev.title}</span>
                            <span className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase bg-white/70 dark:bg-black/25">
                              {ev.source_type}
                            </span>
                            {overdue && (
                              <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                Overdue
                              </span>
                            )}
                          </div>
                          <span className="text-xs font-medium">{ev.status} · {ev.duration_minutes}m</span>
                        </div>
                        {(ev.learner_name || ev.counsellor_name) && (
                          <div className="mt-1 text-xs opacity-85">
                            {ev.learner_name ? `Learner: ${ev.learner_name}` : ''}{' '}
                            {ev.counsellor_name ? `· Counsellor: ${ev.counsellor_name}` : ''}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="grid min-w-[720px] grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                  <div key={d} className="py-2.5">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid min-w-[720px] grid-cols-7 divide-x divide-y divide-slate-200 dark:divide-slate-800">
                {range.days.map((day) => {
                  const dayEvents = eventsByDate[day] || [];
                  const isToday = day === todayIsoDate();
                  const isSelected = day === anchorDate;
                  return (
                    <div
                      key={day}
                      className={`min-h-[120px] p-2 ${
                        isSelected ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setAnchorDate(day)}
                          className={`rounded-md px-1.5 py-0.5 text-xs font-bold ${
                            isToday
                              ? 'bg-[var(--crm-primary)] text-white'
                              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                          }`}
                        >
                          {day.slice(8)}
                        </button>
                        <button
                          type="button"
                          onClick={() => openQuickCreate('meeting', day)}
                          title={`Schedule on ${day}`}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        >
                          <CalendarPlus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="space-y-1">
                        {dayEvents.slice(0, 4).map((ev) => {
                          const overdue = isEventOverdue(ev);
                          return (
                            <button
                              key={ev.uid}
                              type="button"
                              onClick={() => openEventModal(ev)}
                              className={`block w-full truncate rounded border px-1.5 py-1 text-left text-[11px] font-medium ${badgeStyle(ev)}`}
                              title={`${overdue ? '[OVERDUE] ' : ''}${ev.time?.slice(0, 5)} ${ev.title}`}
                            >
                              {overdue && <span className="mr-1 font-bold text-red-700 dark:text-red-300">!</span>}
                              <span className="font-mono-tabular">{ev.time?.slice(0, 5)}</span> {ev.title}
                            </button>
                          );
                        })}
                        {dayEvents.length > 4 && (
                          <button
                            type="button"
                            onClick={() => {
                              setAnchorDate(day);
                              setView('day');
                            }}
                            className="w-full text-left text-[11px] font-semibold text-[var(--crm-primary)] hover:underline"
                          >
                            +{dayEvents.length - 4} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Free Slots & Legend Sidebar */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="h-4 w-4 text-emerald-600" />
              Free 30+ min Slots ({anchorDate})
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Working window: 09:00 – 21:00 IST. Click a slot to schedule a Meet.
            </p>
            <div className="mt-3 space-y-2">
              {freeSlots.length === 0 ? (
                <p className="text-xs text-slate-500">No open 30+ minute slots found on {anchorDate}.</p>
              ) : (
                freeSlots.map((slot, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => openQuickCreate('meeting', anchorDate, slot.start)}
                    className="flex w-full items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
                  >
                    <span>
                      {slot.start} – {slot.end}
                    </span>
                    <span>{slot.duration_minutes}m free</span>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Legend</h3>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded bg-blue-500" /> Follow-ups
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded bg-purple-500" /> Google Meets
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded bg-emerald-500" /> Tasks & Reminders
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded bg-red-600" /> Overdue Event
              </div>
            </div>
            <p className="mt-3 text-[11px] text-slate-500">
              Click any calendar item to view details, reschedule date/time, or mark it completed directly.
            </p>
          </div>
        </div>
      </div>

      {/* Inline View / Edit / Reschedule Event Modal */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit calendar event"
        >
          <form
            onSubmit={handleSaveEventEdit}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {selectedEvent.source_type} · {selectedEvent.status}
                  </span>
                  {isEventOverdue(selectedEvent) && (
                    <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                      <AlertTriangle className="h-2.5 w-2.5" />
                      Overdue
                    </span>
                  )}
                </div>
                <h3 className="mt-0.5 text-base font-bold text-slate-900 dark:text-white truncate">
                  {selectedEvent.title}
                </h3>
                {(selectedEvent.learner_name || selectedEvent.counsellor_name) && (
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {selectedEvent.learner_name ? `${selectedEvent.learner_name}` : ''}
                    {selectedEvent.enquiry_code ? ` (${selectedEvent.enquiry_code})` : ''}
                    {selectedEvent.counsellor_name ? ` · ${selectedEvent.counsellor_name}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                aria-label="Close event modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedEvent.source_type !== 'followup' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Date *
                </label>
                <input
                  type="date"
                  required
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Time *
                </label>
                <input
                  type="time"
                  required
                  value={editTime}
                  onChange={(e) => setEditTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Status
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  {selectedEvent.source_type === 'meeting' ? (
                    <>
                      <option value="Scheduled">Scheduled</option>
                      <option value="Rescheduled">Rescheduled</option>
                      <option value="Completed">Completed</option>
                      <option value="No Show">No Show</option>
                      <option value="Cancelled">Cancelled</option>
                    </>
                  ) : (
                    <>
                      <option value="Pending">Pending</option>
                      {selectedEvent.source_type === 'task' && <option value="In Progress">In Progress</option>}
                      <option value="Rescheduled">Rescheduled</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                    </>
                  )}
                </select>
              </div>
            </div>

            {/* Quick Reschedule Chips */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Quick reschedule:</span>
              <button
                type="button"
                onClick={() => setEditDate(addDays(todayIsoDate(), 1))}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Tomorrow
              </button>
              <button
                type="button"
                onClick={() => setEditDate(addDays(editDate || todayIsoDate(), 1))}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                +1 Day
              </button>
              <button
                type="button"
                onClick={() => setEditDate(addDays(editDate || todayIsoDate(), 3))}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                +3 Days
              </button>
              <button
                type="button"
                onClick={() => setEditDate(addDays(editDate || todayIsoDate(), 7))}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                +1 Week
              </button>
            </div>

            {selectedEvent.source_type !== 'followup' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Duration (mins)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={editDuration}
                    onChange={(e) => setEditDuration(Number(e.target.value) || 30)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                {selectedEvent.source_type === 'meeting' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Google Meet URL
                    </label>
                    <input
                      type="url"
                      value={editMeetUrl}
                      onChange={(e) => setEditMeetUrl(e.target.value)}
                      placeholder="https://meet.google.com/..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Notes / Outcome
              </label>
              <textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Add call notes, meeting agenda, or reschedule reason..."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                {selectedEvent.enquiry_id && (
                  <button
                    type="button"
                    onClick={() => {
                      const eid = selectedEvent.enquiry_id;
                      setSelectedEvent(null);
                      navigate(`/enquiries/${eid}`);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Open Enquiry
                  </button>
                )}
                {editMeetUrl && isSafeHttpUrl(editMeetUrl) && (
                  <a
                    href={editMeetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-800 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-200"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Join Meet
                  </a>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedEvent.status !== 'Completed' && (
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={handleMarkEventCompleted}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Mark Done
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-4 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Quick Schedule Meeting / Add Task Modal */}
      {quickMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleSaveQuick}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {quickMode === 'meeting' ? 'Schedule Google Meet' : 'Add Task / Reminder'}
              </h3>
              <button
                type="button"
                onClick={() => setQuickMode(null)}
                className="text-xs text-slate-500 hover:underline"
              >
                Cancel
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {quickMode === 'meeting' ? 'Select Learner Enquiry *' : 'Link Enquiry (Optional)'}
              </label>
              <select
                value={quickEnquiryId}
                onChange={(e) => setQuickEnquiryId(e.target.value)}
                required={quickMode === 'meeting'}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                {quickMode === 'task' && <option value="">— No linked enquiry —</option>}
                {recentLeads.map((lead) => (
                  <option key={lead.id} value={lead.id}>
                    {lead.full_name} ({lead.enquiry_code} · {lead.mobile_number})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Title *</label>
              <input
                type="text"
                required
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                placeholder={quickMode === 'meeting' ? 'Course Counselling Meet' : 'Send revised fee quote'}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={quickDate}
                  onChange={(e) => setQuickDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Time</label>
                <input
                  type="time"
                  required
                  value={quickTime}
                  onChange={(e) => setQuickTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Duration (m)</label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={quickDuration}
                  onChange={(e) => setQuickDuration(Number(e.target.value) || 30)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>
            {quickMode === 'meeting' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Google Meet URL (optional — falls back to default Meet link)
                </label>
                <input
                  type="url"
                  value={quickMeetUrl}
                  onChange={(e) => setQuickMeetUrl(e.target.value)}
                  placeholder="https://meet.google.com/xxx-yyyy-zzz"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Notes</label>
              <textarea
                rows={2}
                value={quickNotes}
                onChange={(e) => setQuickNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setQuickMode(null)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingQuick}
                className="rounded-lg bg-[var(--crm-primary)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {savingQuick ? 'Saving...' : 'Save Event'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
};
