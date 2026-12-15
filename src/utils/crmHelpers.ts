import type { Course } from '../types/crm';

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
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
