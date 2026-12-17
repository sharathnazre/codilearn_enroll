import type { CalendarEvent } from '../types/crm';
import { addDaysIso, nowTimeHHMMIst, todayIsoDate } from './crmHelpers';

export type CalendarViewMode = 'day' | 'week' | 'month';
export type CalendarCategoryFilter = 'all' | 'followup' | 'meeting' | 'task';
export type CalendarStatusFilter =
  | 'all'
  | 'Pending'
  | 'Scheduled'
  | 'Completed'
  | 'Overdue'
  | 'Rescheduled'
  | 'Cancelled';

export interface SelectedDateSummary {
  total: number;
  meetings: number;
  followups: number;
  tasks: number;
  completed: number;
  pending: number;
  overdue: number;
}

export function isCalendarEventOverdue(
  ev: CalendarEvent,
  today = todayIsoDate(),
  nowHHMM = nowTimeHHMMIst()
): boolean {
  if (ev.status === 'Completed' || ev.status === 'Cancelled') {
    return false;
  }
  if (ev.date < today) {
    return true;
  }
  if (ev.date === today && ev.time && ev.time.trim() !== '') {
    return ev.time.slice(0, 5) < nowHHMM;
  }
  return false;
}

export function isCalendarEventPending(ev: CalendarEvent): boolean {
  return ev.status !== 'Completed' && ev.status !== 'Cancelled';
}

export function getCalendarDateRange(
  anchor: string,
  view: CalendarViewMode
): { from: string; to: string; days: string[] } {
  const cleanAnchor = /^\d{4}-\d{2}-\d{2}$/.test(anchor) ? anchor : todayIsoDate();
  const [y, m, d] = cleanAnchor.split('-').map(Number);

  if (view === 'day') {
    return { from: cleanAnchor, to: cleanAnchor, days: [cleanAnchor] };
  }

  if (view === 'week') {
    const baseUtc = new Date(Date.UTC(y, m - 1, d));
    const dayOfWeek = baseUtc.getUTCDay(); // 0 Sun .. 6 Sat
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = addDaysIso(cleanAnchor, mondayOffset);
    const days = Array.from({ length: 7 }, (_, i) => addDaysIso(start, i));
    return { from: days[0], to: days[days.length - 1], days };
  }

  const firstOfMonth = new Date(Date.UTC(y, m - 1, 1));
  const lastOfMonth = new Date(Date.UTC(y, m, 0));
  const startOffset = firstOfMonth.getUTCDay() === 0 ? -6 : 1 - firstOfMonth.getUTCDay();
  const endOffset = lastOfMonth.getUTCDay() === 0 ? 0 : 7 - lastOfMonth.getUTCDay();

  const startIso = addDaysIso(`${y}-${String(m).padStart(2, '0')}-01`, startOffset);
  const lastMonthDayIso = `${y}-${String(m).padStart(2, '0')}-${String(lastOfMonth.getUTCDate()).padStart(2, '0')}`;
  const endIso = addDaysIso(lastMonthDayIso, endOffset);

  const days: string[] = [];
  let cursor = startIso;
  let guard = 0;
  while (cursor <= endIso && guard < 49) {
    days.push(cursor);
    cursor = addDaysIso(cursor, 1);
    guard++;
  }
  return { from: days[0], to: days[days.length - 1], days };
}

export function shiftCalendarAnchor(
  anchor: string,
  view: CalendarViewMode,
  dir: -1 | 1
): string {
  const cleanAnchor = /^\d{4}-\d{2}-\d{2}$/.test(anchor) ? anchor : todayIsoDate();
  if (view === 'day') return addDaysIso(cleanAnchor, dir);
  if (view === 'week') return addDaysIso(cleanAnchor, dir * 7);
  const [y, m] = cleanAnchor.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + dir, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export function formatCalendarDateHeading(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const dt = new Date(`${isoDate}T12:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatMonthYearTitle(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const dt = new Date(`${isoDate}T12:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'long',
    year: 'numeric',
  });
}

export function formatTimeRange(ev: CalendarEvent): string {
  const start = (ev.time || '').trim().slice(0, 5);
  if (!start) return 'All Day';
  if (ev.end_time && ev.end_time.trim() !== '') {
    return `${start} – ${ev.end_time.slice(0, 5)}`;
  }
  const [h, m] = start.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return start;
  const total = h * 60 + m + Math.max(5, Number(ev.duration_minutes || 30));
  const eh = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const em = String(total % 60).padStart(2, '0');
  return `${start} – ${eh}:${em}`;
}

export function filterCalendarEvents(
  events: CalendarEvent[],
  options: {
    typeFilter?: string;
    statusFilter?: string;
    counsellorId?: string;
    today?: string;
    nowHHMM?: string;
  }
): CalendarEvent[] {
  const typeFilter = (options.typeFilter || 'all').toLowerCase();
  const statusFilter = options.statusFilter || 'all';
  const counsellorId = options.counsellorId ? Number(options.counsellorId) : null;
  const today = options.today || todayIsoDate();
  const nowHHMM = options.nowHHMM || nowTimeHHMMIst();

  return events.filter((ev) => {
    if (typeFilter !== '' && typeFilter !== 'all') {
      if (ev.source_type !== typeFilter) {
        return false;
      }
    }
    if (counsellorId !== null && Number.isFinite(counsellorId) && counsellorId > 0) {
      if (Number(ev.counsellor_id || 0) !== counsellorId) {
        return false;
      }
    }
    if (statusFilter !== '' && statusFilter !== 'all') {
      if (statusFilter === 'Overdue') {
        return isCalendarEventOverdue(ev, today, nowHHMM);
      }
      if (statusFilter === 'Pending') {
        return isCalendarEventPending(ev);
      }
      if (statusFilter === 'Scheduled') {
        return ev.status === 'Scheduled' || ev.display_status === 'Confirmed';
      }
      return ev.status.toLowerCase() === statusFilter.toLowerCase();
    }
    return true;
  });
}

export function computeSelectedDateSummary(
  dayEvents: CalendarEvent[],
  today = todayIsoDate(),
  nowHHMM = nowTimeHHMMIst()
): SelectedDateSummary {
  const summary: SelectedDateSummary = {
    total: dayEvents.length,
    meetings: 0,
    followups: 0,
    tasks: 0,
    completed: 0,
    pending: 0,
    overdue: 0,
  };

  for (const ev of dayEvents) {
    if (ev.source_type === 'meeting') summary.meetings++;
    else if (ev.source_type === 'followup') summary.followups++;
    else summary.tasks++;

    if (ev.status === 'Completed') {
      summary.completed++;
    } else if (ev.status !== 'Cancelled') {
      summary.pending++;
      if (isCalendarEventOverdue(ev, today, nowHHMM)) {
        summary.overdue++;
      }
    }
  }

  return summary;
}

export function splitAllDayAndTimedEvents(dayEvents: CalendarEvent[]): {
  allDay: CalendarEvent[];
  timed: CalendarEvent[];
} {
  const allDay: CalendarEvent[] = [];
  const timed: CalendarEvent[] = [];

  for (const ev of dayEvents) {
    const t = (ev.time || '').trim();
    if (!t || ev.is_all_day) {
      allDay.push(ev);
    } else {
      timed.push(ev);
    }
  }

  timed.sort((a, b) => {
    const cmp = (a.time || '').slice(0, 5).localeCompare((b.time || '').slice(0, 5));
    if (cmp !== 0) return cmp;
    return (a.uid || '').localeCompare(b.uid || '');
  });

  allDay.sort((a, b) => (a.uid || '').localeCompare(b.uid || ''));

  return { allDay, timed };
}
