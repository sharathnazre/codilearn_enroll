import type { Course, InstallmentPlanType } from '../types/crm';

export interface TemplateContext {
  learnerName?: string | null;
  courseName?: string | null;
  courseFee?: string | number | null;
  duration?: string | null;
  batchDates?: string | null;
  meetingLink?: string | null;
  date?: string | null;
  time?: string | null;
  enquiryCode?: string | null;
}

export const TEMPLATE_PLACEHOLDERS = [
  '{Learner Name}',
  '{Course Name}',
  '{Course Fee}',
  '{Duration}',
  '{Batch Dates}',
  '{Meeting Link}',
  '{Date}',
  '{Time}',
  '{Enquiry Code}',
] as const;

export function interpolateTemplate(template: string, ctx: TemplateContext): string {
  const feeStr =
    ctx.courseFee !== undefined && ctx.courseFee !== null && String(ctx.courseFee).trim() !== ''
      ? `₹${Number(ctx.courseFee).toLocaleString('en-IN')}`
      : 'Shared on call';
  return (template || '')
    .replace(/\{Learner Name\}|\{Name\}/gi, ctx.learnerName || 'Learner')
    .replace(/\{Course Name\}|\{Course\}/gi, ctx.courseName || 'our course')
    .replace(/\{Course Fee\}|\{Fee\}/gi, feeStr)
    .replace(/\{Duration\}/gi, ctx.duration || 'Flexible schedule')
    .replace(/\{Batch Dates\}/gi, ctx.batchDates || 'Upcoming batch')
    .replace(/\{Meeting Link\}/gi, ctx.meetingLink || '')
    .replace(/\{Date\}/gi, ctx.date || '')
    .replace(/\{Time\}/gi, ctx.time || '')
    .replace(/\{Enquiry Code\}/gi, ctx.enquiryCode || '');
}

export function formatWhatsAppNumber(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsAppUrl(phone?: string | null, message = ''): string {
  const clean = formatWhatsAppNumber(phone);
  if (!clean) return '#';
  const encoded = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${clean}${encoded}`;
}

export function buildMailtoUrl(email?: string | null, subject = '', body = ''): string {
  const clean = String(email || '').trim();
  if (!clean) return '#';
  const params = new URLSearchParams();
  if (subject) params.set('subject', subject);
  if (body) params.set('body', body);
  const qs = params.toString();
  return `mailto:${encodeURIComponent(clean)}${qs ? `?${qs}` : ''}`;
}

export function isSafeHttpUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatDurationMinutes(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes || 0));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatClockSeconds(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function todayIsoDate(): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fallback below
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function nowTimeHHMMIst(): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
    if (/^\d{2}:\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fallback below
  }
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function getPriorityBadgeClass(priority?: string | null): string {
  switch (priority) {
    case 'High':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    case 'Low':
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
  }
}

export function buildCourseDetailsMessage(course: Course, learnerName: string, greeting = 'Hi {Learner Name},'): string {
  if (course.whatsapp_template && course.whatsapp_template.trim() !== '') {
    return interpolateTemplate(course.whatsapp_template, {
      learnerName,
      courseName: course.name,
      courseFee: course.fee_amount,
      duration: course.duration,
      batchDates: course.batch_dates,
    });
  }
  const greet = interpolateTemplate(greeting, { learnerName });
  const lines = [
    greet,
    '',
    `Here are the details for *${course.name}*:`,
    course.duration ? `• Duration: ${course.duration}` : '',
    course.training_mode ? `• Mode: ${course.training_mode}` : '',
    course.fee_amount ? `• Fee: ₹${Number(course.fee_amount).toLocaleString('en-IN')}` : '',
    course.batch_dates ? `• Upcoming Batches: ${course.batch_dates}` : '',
    course.short_description ? `\n${course.short_description}` : '',
    '',
    'Reply here or let us know a good time for a quick counselling call!',
  ].filter(Boolean);
  return lines.join('\n');
}

export interface InstallmentPlanOption {
  count: number;
  value: InstallmentPlanType;
  label: string;
}

export const INSTALLMENT_PLAN_OPTIONS: InstallmentPlanOption[] = [
  { count: 1, value: 'Full Payment', label: 'Full Payment (1 Installment)' },
  { count: 2, value: '2 Installments', label: '2 Equal Installments' },
  { count: 3, value: '3 Installments', label: '3 Equal Installments' },
  { count: 4, value: '4 Installments', label: '4 Equal Installments' },
  { count: 5, value: '5 Installments', label: '5 Equal Installments' },
  { count: 6, value: '6 Installments', label: '6 Equal Installments' },
  { count: 7, value: '7 Installments', label: '7 Equal Installments' },
  { count: 8, value: '8 Installments', label: '8 Equal Installments' },
  { count: 9, value: '9 Installments', label: '9 Equal Installments' },
  { count: 10, value: '10 Installments', label: '10 Equal Installments' },
  { count: 11, value: '11 Installments', label: '11 Equal Installments' },
  { count: 12, value: '12 Installments', label: '12 Equal Installments' },
];

export function parseInstallmentPlanCount(plan: string): number {
  if (plan === 'Full Payment') return 1;
  const match = plan.match(/^(\d+)\s+Installments?$/i);
  if (match) {
    return Math.max(1, Math.min(12, Number(match[1])));
  }
  return 1;
}

export function formatInstallmentPlanValue(count: number): InstallmentPlanType {
  const clamped = Math.max(1, Math.min(12, Math.round(count || 1)));
  if (clamped === 1) return 'Full Payment';
  return `${clamped} Installments` as InstallmentPlanType;
}

export function addMonthsIso(isoDate: string, monthsToAdd: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : todayIsoDate();
  const [yStr, mStr, dStr] = base.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const d = Number(dStr);
  const targetMonthIndex = m + monthsToAdd;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const maxDayInMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDayInMonth);
  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function addDaysIso(isoDate: string, daysToAdd: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : todayIsoDate();
  const [yStr, mStr, dStr] = base.split('-');
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
  dt.setUTCDate(dt.getUTCDate() + daysToAdd);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface InstallmentDraftRow {
  installment_number: number;
  title: string;
  amount_due: string;
  due_date: string;
  amount_paid: number;
}

export function buildEqualInstallmentDrafts(
  finalPayable: number,
  count: number,
  startDate: string,
  intervalMode: 'monthly' | 'custom_days' = 'monthly',
  customIntervalDays = 30
): InstallmentDraftRow[] {
  const safeCount = Math.max(1, Math.min(12, Math.round(count || 1)));
  const safeTotal = Math.max(0, Number(finalPayable || 0));
  const totalPaise = Math.round(safeTotal * 100);
  const basePaise = Math.floor(totalPaise / safeCount);
  const remainderPaise = totalPaise - basePaise * safeCount;
  const stepDays = Math.max(1, Math.min(365, Math.round(customIntervalDays || 30)));
  const cleanStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : todayIsoDate();

  const rows: InstallmentDraftRow[] = [];
  for (let i = 0; i < safeCount; i++) {
    const paise = i === safeCount - 1 ? basePaise + remainderPaise : basePaise;
    const dueDate =
      intervalMode === 'custom_days'
        ? addDaysIso(cleanStart, i * stepDays)
        : addMonthsIso(cleanStart, i);
    rows.push({
      installment_number: i + 1,
      title: safeCount === 1 ? 'Full Payment' : `Installment ${i + 1}`,
      amount_due: (paise / 100).toFixed(2),
      due_date: dueDate,
      amount_paid: 0,
    });
  }
  return rows;
}

