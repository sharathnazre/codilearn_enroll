import React from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CheckCircle2,
  Clock,
  ExternalLink,
  ListTodo,
  PhoneCall,
  Plus,
  RotateCcw,
  User,
  Video,
  XCircle,
} from 'lucide-react';
import type { CalendarEvent } from '../../types/crm';
import { isSafeHttpUrl, todayIsoDate } from '../../utils/crmHelpers';
import {
  formatCalendarDateHeading,
  formatTimeRange,
  isCalendarEventOverdue,
  splitAllDayAndTimedEvents,
  type SelectedDateSummary,
} from '../../utils/calendarHelpers';

interface SelectedDateSchedulePanelProps {
  selectedDate: string;
  rawDayEventsCount: number;
  filteredDayEvents: CalendarEvent[];
  summary: SelectedDateSummary;
  loading: boolean;
  typeFilter: string;
  statusFilter: string;
  counsellorFilter: string;
  counsellors: Array<{ id: number; full_name: string }>;
  canScheduleMeet: boolean;
  canAddTask: boolean;
  canAddFollowup: boolean;
  busyEventUid: string | null;
  onTypeFilterChange: (val: string) => void;
  onStatusFilterChange: (val: string) => void;
  onCounsellorFilterChange: (val: string) => void;
  onResetFilters: () => void;
  onQuickCreate: (mode: 'meeting' | 'task' | 'followup', presetDate: string, presetTime?: string) => void;
  onOpenEvent: (ev: CalendarEvent) => void;
  onQuickComplete: (ev: CalendarEvent) => void;
  onCancelMeeting: (ev: CalendarEvent) => void;
  onOpenProfile: (enquiryId: number) => void;
}

function getEventCardClasses(ev: CalendarEvent, overdue: boolean): string {
  if (overdue) {
    return 'border-red-200 bg-red-50/40 dark:border-red-900/70 dark:bg-red-950/20';
  }
  if (ev.source_type === 'meeting') {
    return 'border-purple-200 bg-purple-50/35 dark:border-purple-900/70 dark:bg-purple-950/20';
  }
  if (ev.source_type === 'task') {
    return 'border-emerald-200 bg-emerald-50/35 dark:border-emerald-900/70 dark:bg-emerald-950/20';
  }
  return 'border-blue-200 bg-blue-50/35 dark:border-blue-900/70 dark:bg-blue-950/20';
}

function getDotClass(ev: CalendarEvent, overdue: boolean): string {
  if (overdue) return 'bg-red-600';
  if (ev.source_type === 'meeting') return 'bg-purple-600';
  if (ev.source_type === 'task') return 'bg-emerald-600';
  return 'bg-blue-600';
}

function getCategoryLabel(ev: CalendarEvent): string {
  if (ev.source_type === 'meeting') return 'Google Meet';
  if (ev.source_type === 'task') return ev.task_type === 'Reminder' ? 'Reminder' : 'Task';
  return ev.followup_type ? `Follow-up · ${ev.followup_type}` : 'Follow-up';
}

function getStatusTextClass(ev: CalendarEvent, overdue: boolean): string {
  if (overdue) return 'text-red-700 dark:text-red-300';
  if (ev.status === 'Completed') return 'text-emerald-700 dark:text-emerald-300';
  if (ev.status === 'Cancelled') return 'text-slate-500 dark:text-slate-400 line-through';
  if (ev.status === 'Rescheduled') return 'text-amber-700 dark:text-amber-300';
  if (ev.display_status === 'Confirmed') return 'text-purple-700 dark:text-purple-300';
  return 'text-slate-700 dark:text-slate-200';
}

export const SelectedDateSchedulePanel: React.FC<SelectedDateSchedulePanelProps> = ({
  selectedDate,
  rawDayEventsCount,
  filteredDayEvents,
  summary,
  loading,
  typeFilter,
  statusFilter,
  counsellorFilter,
  counsellors,
  canScheduleMeet,
  canAddTask,
  canAddFollowup,
  busyEventUid,
  onTypeFilterChange,
  onStatusFilterChange,
  onCounsellorFilterChange,
  onResetFilters,
  onQuickCreate,
  onOpenEvent,
  onQuickComplete,
  onCancelMeeting,
  onOpenProfile,
}) => {
  const today = todayIsoDate();
  const isToday = selectedDate === today;
  const { allDay, timed } = splitAllDayAndTimedEvents(filteredDayEvents);
  const hasFilters = typeFilter !== 'all' || statusFilter !== 'all' || counsellorFilter !== '';

  const renderEventRow = (ev: CalendarEvent) => {
    const overdue = isCalendarEventOverdue(ev);
    const isBusy = busyEventUid === ev.uid;
    const isTerminal = ev.status === 'Completed' || ev.status === 'Cancelled';
    const hasMeetUrl = ev.source_type === 'meeting' && ev.meet_url && isSafeHttpUrl(ev.meet_url);

    return (
      <div
        key={ev.uid}
        className={`rounded-lg border p-3.5 transition-colors ${getEventCardClasses(ev, overdue)}`}
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          {/* Left: Time + Content */}
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
            <div className="flex w-full items-center justify-between gap-2 sm:block sm:w-24 sm:shrink-0 sm:pt-0.5">
              <div className="flex items-center gap-1.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${getDotClass(ev, overdue)}`} />
                <span className="font-mono-tabular text-xs font-bold text-slate-900 dark:text-white">
                  {ev.time ? ev.time.slice(0, 5) : 'All Day'}
                </span>
              </div>
              <div className="sm:mt-0.5 sm:pl-3.5 font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                {ev.time
                  ? `${formatTimeRange(ev).split('–')[1]?.trim() || ''} (${ev.duration_minutes}m)`
                  : 'Unscheduled'}
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {getCategoryLabel(ev)}
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className={`text-xs font-semibold ${getStatusTextClass(ev, overdue)}`}>
                  {overdue ? 'Overdue' : ev.display_status || ev.status}
                </span>
                {ev.priority && ev.source_type !== 'meeting' && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span
                      className={`text-[11px] font-semibold ${
                        ev.priority === 'High'
                          ? 'text-red-600 dark:text-red-400'
                          : ev.priority === 'Low'
                            ? 'text-slate-500 dark:text-slate-400'
                            : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {ev.priority} Priority
                    </span>
                  </>
                )}
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenEvent(ev)}
                  className="text-left text-sm font-bold text-slate-900 hover:text-[var(--crm-primary)] dark:text-white"
                >
                  {ev.title}
                </button>
                {overdue && (
                  <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                    <AlertTriangle className="h-2.5 w-2.5" />
                    Overdue
                  </span>
                )}
              </div>

              {/* Clean unboxed metadata strip */}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                {ev.learner_name && (
                  <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-100">
                    <User className="h-3 w-3 text-slate-400" />
                    {ev.enquiry_id ? (
                      <button
                        type="button"
                        onClick={() => onOpenProfile(ev.enquiry_id!)}
                        className="hover:text-[var(--crm-primary)] hover:underline"
                      >
                        {ev.learner_name}
                      </button>
                    ) : (
                      ev.learner_name
                    )}
                    {ev.enquiry_code && (
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        ({ev.enquiry_code})
                      </span>
                    )}
                  </span>
                )}
                {ev.learner_phone && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono-tabular">{ev.learner_phone}</span>
                  </>
                )}
                {ev.course_name && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span>{ev.course_name}</span>
                  </>
                )}
                {ev.counsellor_name && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span>Assigned: {ev.counsellor_name}</span>
                  </>
                )}
              </div>

              {ev.notes && (
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                  {ev.notes}
                </p>
              )}
              {ev.outcome && (
                <p className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  Outcome: {ev.outcome}
                </p>
              )}
            </div>
          </div>

          {/* Right: Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0 lg:justify-end">
            {hasMeetUrl && (
              <a
                href={ev.meet_url!}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md bg-purple-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-700"
              >
                <ExternalLink className="h-3 w-3" />
                Join Meet
              </a>
            )}
            {ev.enquiry_id && (
              <button
                type="button"
                onClick={() => onOpenProfile(ev.enquiry_id!)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Open Profile
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenEvent(ev)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {ev.source_type === 'meeting' ? 'Details / Reschedule' : 'Edit / Reschedule'}
            </button>
            {!isTerminal && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onQuickComplete(ev)}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isBusy ? 'Saving...' : 'Complete'}
              </button>
            )}
            {ev.source_type === 'meeting' && !isTerminal && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCancelMeeting(ev)}
                className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <XCircle className="h-3.5 w-3.5" />
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      id="selected-date-schedule"
      aria-label="Selected Date Daily Schedule and Events"
      className="mt-6 rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4 dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-[var(--crm-primary)]" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Selected Date – Daily Schedule &amp; Events
            </h2>
          </div>
          <p className="mt-0.5 font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
            {formatCalendarDateHeading(selectedDate)} ({selectedDate} · IST)
            {isToday ? ' · Today' : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canScheduleMeet && (
            <button
              type="button"
              onClick={() => onQuickCreate('meeting', selectedDate)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 whitespace-nowrap"
            >
              <Video className="h-3.5 w-3.5" />
              Schedule Meet
            </button>
          )}
          {canAddTask && (
            <button
              type="button"
              onClick={() => onQuickCreate('task', selectedDate)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Task
            </button>
          )}
          {canAddFollowup && (
            <button
              type="button"
              onClick={() => onQuickCreate('followup', selectedDate)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300 whitespace-nowrap"
            >
              <PhoneCall className="h-3.5 w-3.5" />
              Add Follow-up
            </button>
          )}
        </div>
      </div>

      {/* Selected Date Summary Metrics Strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 border-b border-slate-200 sm:grid-cols-4 lg:grid-cols-7 lg:divide-y-0 lg:divide-x dark:divide-slate-800 dark:border-slate-800">
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Events</div>
          <div className="mt-0.5 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">
            {summary.total}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-purple-600 dark:text-purple-400">Meetings</div>
          <div className="mt-0.5 font-mono-tabular text-lg font-bold text-purple-700 dark:text-purple-300">
            {summary.meetings}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-blue-600 dark:text-blue-400">Follow-ups</div>
          <div className="mt-0.5 font-mono-tabular text-lg font-bold text-blue-700 dark:text-blue-300">
            {summary.followups}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">Tasks</div>
          <div className="mt-0.5 font-mono-tabular text-lg font-bold text-emerald-700 dark:text-emerald-300">
            {summary.tasks}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Completed</div>
          <div className="mt-0.5 font-mono-tabular text-lg font-bold text-emerald-600 dark:text-emerald-400">
            {summary.completed}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pending</div>
          <div className="mt-0.5 font-mono-tabular text-lg font-bold text-slate-800 dark:text-slate-100">
            {summary.pending}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-red-600 dark:text-red-400">Overdue</div>
          <div className="mt-0.5 font-mono-tabular text-lg font-bold text-red-600 dark:text-red-400">
            {summary.overdue}
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5 dark:border-slate-800 dark:bg-slate-950/40">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            {[
              { key: 'all', label: 'All Events' },
              { key: 'followup', label: 'Follow-ups' },
              { key: 'meeting', label: 'Meetings' },
              { key: 'task', label: 'Tasks' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onTypeFilterChange(item.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  typeFilter === item.key
                    ? 'bg-[var(--crm-primary)] text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            {[
              { key: 'all', label: 'All Statuses' },
              { key: 'Pending', label: 'Pending' },
              { key: 'Completed', label: 'Completed' },
              { key: 'Overdue', label: 'Overdue' },
            ].map((st) => (
              <button
                key={st.key}
                type="button"
                onClick={() => onStatusFilterChange(st.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  statusFilter === st.key
                    ? st.key === 'Overdue'
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {counsellors.length > 0 && (
            <select
              aria-label="Filter daily schedule by assigned counsellor"
              value={counsellorFilter}
              onChange={(e) => onCounsellorFilterChange(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <option value="">All Counsellors</option>
              {counsellors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
          )}
          {hasFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-4 sm:p-5">
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-20 animate-pulse rounded-lg border border-slate-200 bg-slate-100/70 dark:border-slate-800 dark:bg-slate-800/40"
              />
            ))}
          </div>
        ) : filteredDayEvents.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 py-10 px-4 text-center dark:border-slate-800">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {rawDayEventsCount === 0
                ? 'No events scheduled for this date.'
                : 'No events match the current filters for this date.'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {rawDayEventsCount === 0
                ? 'Schedule a Google Meet, add a task or reminder, or log a student follow-up for this day.'
                : `${rawDayEventsCount} event(s) exist on ${selectedDate} under other filters.`}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {rawDayEventsCount > 0 && hasFilters && (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Show All Events
                </button>
              )}
              {canScheduleMeet && (
                <button
                  type="button"
                  onClick={() => onQuickCreate('meeting', selectedDate)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  <Video className="h-3.5 w-3.5" />
                  Schedule Meet
                </button>
              )}
              {canAddTask && (
                <button
                  type="button"
                  onClick={() => onQuickCreate('task', selectedDate)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <ListTodo className="h-3.5 w-3.5" />
                  Add Task
                </button>
              )}
              {canAddFollowup && (
                <button
                  type="button"
                  onClick={() => onQuickCreate('followup', selectedDate)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
                >
                  <PhoneCall className="h-3.5 w-3.5" />
                  Add Follow-up
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {allDay.length > 0 && (
              <div>
                <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <Clock className="h-3.5 w-3.5" />
                  All Day / Unscheduled ({allDay.length})
                </div>
                <div className="space-y-2.5">{allDay.map(renderEventRow)}</div>
              </div>
            )}

            {timed.length > 0 && (
              <div>
                {allDay.length > 0 && (
                  <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <Clock className="h-3.5 w-3.5" />
                    Scheduled Timeline ({timed.length})
                  </div>
                )}
                <div className="space-y-2.5">{timed.map(renderEventRow)}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
