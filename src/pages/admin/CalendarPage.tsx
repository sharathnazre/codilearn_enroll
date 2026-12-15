import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Plus,
  RefreshCw,
  Video,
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

  const icsUrl = api.buildCalendarIcsUrl({
    date_from: range.from,
    date_to: range.to,
    type: typeFilter,
    status: statusFilter,
    counsellor_id: counsellorFilter || undefined,
  });

  const badgeStyle = (source: CalendarEvent['source_type']) => {
    if (source === 'meeting') return 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-200 dark:border-purple-800';
    if (source === 'task') return 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800';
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
          <span className="hidden sm:inline text-xs text-slate-500">
            {range.from} to {range.to} (IST)
          </span>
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
                <p className="py-10 text-center text-sm text-slate-500">
                  No follow-ups, meetings, or tasks scheduled for {anchorDate}. Pick a free slot on the right to book quickly.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {(eventsByDate[anchorDate] || []).map((ev) => (
                    <div
                      key={ev.uid}
                      onClick={() => setSelectedEvent(ev)}
                      className={`cursor-pointer rounded-lg border p-3 transition hover:shadow-sm ${badgeStyle(ev.source_type)}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold">{ev.time?.slice(0, 5)}</span>
                          <span className="text-sm font-semibold">{ev.title}</span>
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase bg-white/60 dark:bg-black/20">
                            {ev.source_type}
                          </span>
                        </div>
                        <span className="text-xs font-medium">{ev.status} · {ev.duration_minutes}m</span>
                      </div>
                      {(ev.learner_name || ev.counsellor_name) && (
                        <div className="mt-1 text-xs opacity-85">
                          {ev.learner_name ? `Learner: ${ev.learner_name}` : ''}{' '}
                          {ev.counsellor_name ? `· Counsellor: ${ev.counsellor_name}` : ''}
                        </div>
                      )}
                    </div>
                  ))}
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
                        {dayEvents.slice(0, 4).map((ev) => (
                          <button
                            key={ev.uid}
                            type="button"
                            onClick={() => setSelectedEvent(ev)}
                            className={`block w-full truncate rounded border px-1.5 py-1 text-left text-[11px] font-medium ${badgeStyle(ev.source_type)}`}
                            title={`${ev.time?.slice(0, 5)} ${ev.title}`}
                          >
                            <span className="font-mono">{ev.time?.slice(0, 5)}</span> {ev.title}
                          </button>
                        ))}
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
            </div>
            <p className="mt-3 text-[11px] text-slate-500">
              Use <strong>Export .ICS</strong> to import these events with reminder alarms into Google Calendar, Apple Calendar, or Outlook.
            </p>
          </div>
        </div>
      </div>

      {/* Event Details Modal */}
      {selectedEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {selectedEvent.source_type} · {selectedEvent.status}
                </span>
                <h3 className="mt-0.5 text-base font-bold text-slate-900 dark:text-white">{selectedEvent.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Close
              </button>
            </div>
            <div className="mt-4 space-y-2 text-sm text-slate-700 dark:text-slate-300">
              <div>
                <strong>Date & Time:</strong> {selectedEvent.date} at {selectedEvent.time?.slice(0, 5)} ({selectedEvent.duration_minutes} mins)
              </div>
              {selectedEvent.learner_name && (
                <div>
                  <strong>Learner:</strong> {selectedEvent.learner_name}{' '}
                  {selectedEvent.enquiry_code ? `(${selectedEvent.enquiry_code})` : ''}
                </div>
              )}
              {selectedEvent.counsellor_name && (
                <div>
                  <strong>Counsellor:</strong> {selectedEvent.counsellor_name}
                </div>
              )}
              {selectedEvent.notes && (
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-slate-800">
                  {selectedEvent.notes}
                </div>
              )}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {selectedEvent.enquiry_id && (
                <button
                  type="button"
                  onClick={() => {
                    const eid = selectedEvent.enquiry_id;
                    setSelectedEvent(null);
                    navigate(`/enquiries/${eid}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3 py-2 text-xs font-semibold text-white"
                >
                  Open Enquiry
                </button>
              )}
              {selectedEvent.meet_url && isSafeHttpUrl(selectedEvent.meet_url) && (
                <a
                  href={selectedEvent.meet_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-800 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-200"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Join Google Meet
                </a>
              )}
              {selectedEvent.source_type === 'meeting' && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEvent(null);
                    navigate('/meetings/');
                  }}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  Manage in Meets
                </button>
              )}
            </div>
          </div>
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
