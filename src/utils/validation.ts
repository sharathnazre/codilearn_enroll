import type { ThemeSettings } from '../types/crm';

export const DEFAULT_CATEGORIES = [
  'Programming',
  'Python',
  'Java',
  'C / C++',
  'Web Development',
  'Full Stack Development',
  'Artificial Intelligence',
  'Machine Learning',
  'Data Science',
  'Cyber Security',
  'Ethical Hacking',
  'Networking',
  'Linux Administration',
  'Cloud Computing',
  'AWS',
  'Microsoft Azure',
  'DevOps',
  'Database Management',
  'Internship',
  'Corporate Training',
  'Personality Development',
  'Other',
];

export const STUDENT_SUBTYPES = [
  'College Student',
  'School Student',
  'Recent Graduate',
  'Looking for Internship',
  'Other',
];

export const PROFESSIONAL_SUBTYPES = [
  'IT Professional',
  'Non-IT Professional',
  'Software Professional',
  'Looking for Career Change',
  'Looking to Upgrade Skills',
  'Other',
];

export const INTERACTION_TYPES = [
  'Called student',
  'Explained course',
  'Shared syllabus',
  'Sent quotation',
  'Waiting for response',
  'Interested in admission',
  'Internal note',
];

export function normalizeIndianMobile(input: string): string {
  let digits = input.replace(/\D+/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

export function isValidIndianMobile(input: string): boolean {
  const digits = normalizeIndianMobile(input);
  return /^[6-9]\d{9}$/.test(digits);
}

export function isValidEmail(email: string): boolean {
  if (!email.trim()) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function captureUtmAndReferrer() {
  if (typeof window === 'undefined') {
    return {
      landing_page: '',
      referring_url: '',
      utm_source: '',
      utm_medium: '',
      utm_campaign: '',
      utm_term: '',
      utm_content: '',
      source_name: 'Website',
    };
  }
  const params = new URLSearchParams(window.location.search);
  const utm_source = params.get('utm_source') || '';
  const utm_medium = params.get('utm_medium') || '';
  const utm_campaign = params.get('utm_campaign') || '';
  const utm_term = params.get('utm_term') || '';
  const utm_content = params.get('utm_content') || '';
  const referring_url = document.referrer || '';
  const landing_page = window.location.href;

  let source_name = 'Website';
  const lowUtm = utm_source.toLowerCase();
  const lowRef = referring_url.toLowerCase();
  if (lowUtm.includes('insta') || lowRef.includes('instagram.com')) source_name = 'Instagram';
  else if (lowUtm.includes('fb') || lowUtm.includes('facebook') || lowRef.includes('facebook.com')) source_name = 'Facebook';
  else if (lowUtm.includes('whatsapp')) source_name = 'WhatsApp';
  else if (lowUtm.includes('google') && utm_medium.toLowerCase().includes('cpc')) source_name = 'Google Ads';
  else if (lowUtm.includes('google') || lowRef.includes('google.')) source_name = 'Google Search';
  else if (lowUtm.includes('ref')) source_name = 'Referral';

  return {
    landing_page,
    referring_url,
    utm_source,
    utm_medium,
    utm_campaign,
    utm_term,
    utm_content,
    source_name,
  };
}

export function applyThemeVariables(theme: ThemeSettings, forceDark?: boolean) {
  const root = document.documentElement;
  const isDark = forceDark ?? theme.mode === 'dark';
  if (isDark) {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }

  root.style.setProperty('--crm-primary', theme.primary_color || '#1d4ed8');
  root.style.setProperty('--crm-primary-hover', theme.hover_color || '#1e40af');
  root.style.setProperty('--crm-secondary', theme.secondary_color || '#0f172a');
  root.style.setProperty('--crm-accent', theme.accent_color || '#0284c7');
  root.style.setProperty('--crm-btn-bg', theme.button_background || theme.primary_color || '#1d4ed8');
  root.style.setProperty('--crm-btn-text', theme.button_text_color || '#ffffff');
  root.style.setProperty('--crm-link', theme.link_color || theme.primary_color || '#1d4ed8');
  root.style.setProperty('--crm-success', theme.success_color || '#16a34a');
  root.style.setProperty('--crm-warning', theme.warning_color || '#d97706');
  root.style.setProperty('--crm-error', theme.error_color || '#dc2626');

  if (!isDark && theme.mode === 'custom') {
    root.style.setProperty('--crm-bg', theme.background_color || '#f8fafc');
    root.style.setProperty('--crm-card', theme.card_background || '#ffffff');
    root.style.setProperty('--crm-heading', theme.heading_color || '#0f172a');
    root.style.setProperty('--crm-body', theme.body_text_color || '#334155');
    root.style.setProperty('--crm-input-border', theme.input_border_color || '#cbd5e1');
  } else {
    root.style.removeProperty('--crm-bg');
    root.style.removeProperty('--crm-card');
    root.style.removeProperty('--crm-heading');
    root.style.removeProperty('--crm-body');
    root.style.removeProperty('--crm-input-border');
  }
}

export function parseCsvText(text: string): { headers: string[]; rows: string[][] } {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
        if (ch === '\r') i++;
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
      } else if (ch !== '\r') {
        currentField += ch;
      }
    }
  }
  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell !== '')) {
      rows.push(currentRow);
    }
  }

  const headers = rows[0] || [];
  return { headers, rows: rows.slice(1) };
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const dt = new Date(value.replace(' ', 'T'));
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(value?: string | null): string {
  if (!value) return '—';
  const dt = new Date(value.includes('T') ? value : `${value}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

const JUNK_REASON_TOKENS = new Set([
  'n',
  'na',
  'n/a',
  'none',
  'no',
  'no reason',
  'no-reason',
  'nil',
  'null',
  'test',
  'testing',
  'reason',
  'other',
  'misc',
  'ok',
  'okay',
  'x',
  'xx',
  'xxx',
  'asdf',
  'qwerty',
  '.',
  '..',
  '...',
  '-',
  '--',
  '---',
]);

export function validateModerationReason(
  rawReason: string,
  label = 'Reason'
): { valid: boolean; reason: string; error: string | null } {
  const cleaned = rawReason.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return { valid: false, reason: '', error: `${label} is required.` };
  }
  const normalized = cleaned.toLowerCase();
  if (JUNK_REASON_TOKENS.has(normalized)) {
    return {
      valid: false,
      reason: cleaned,
      error: `Please provide a meaningful ${label.toLowerCase()} (at least 5 characters, e.g. "Offer revoked due to fee structure change").`,
    };
  }
  if (cleaned.length < 5) {
    return {
      valid: false,
      reason: cleaned,
      error: `${label} must be at least 5 characters long.`,
    };
  }
  const alnum = cleaned.replace(/[^a-zA-Z0-9]/g, '');
  if (alnum.length < 3 || /^([a-zA-Z0-9])\1+$/.test(alnum)) {
    return {
      valid: false,
      reason: cleaned,
      error: `Please enter a valid ${label.toLowerCase()} rather than placeholder characters.`,
    };
  }
  return { valid: true, reason: cleaned, error: null };
}

export function cleanModerationReasonDisplay(rawReason?: string | null): string | null {
  if (!rawReason) return null;
  const cleaned = String(rawReason).trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const normalized = cleaned.toLowerCase();
  if (JUNK_REASON_TOKENS.has(normalized) || cleaned.length < 3) return null;
  const alnum = cleaned.replace(/[^a-zA-Z0-9]/g, '');
  if (alnum.length < 2 || /^([a-zA-Z0-9])\1+$/.test(alnum)) return null;
  return cleaned;
}

