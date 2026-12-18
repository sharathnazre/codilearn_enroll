/**
 * Real PHP REST API Client.
 * - Never simulates database writes or returns fake success responses.
 * - Uses same-origin Hostinger PHP REST API (/backend/api) on https://enroll.codilearn.com.
 * - Manages CSRF token strictly in memory (never localStorage/sessionStorage).
 */

import {
  detectRuntimeEnvironment,
  isHostingerProductionEnvironment,
  isStaticPreviewEnvironment,
  PRODUCTION_API_URL,
  PRODUCTION_APP_URL,
  type RuntimeEnvironment,
} from '../utils/environment';

export {
  detectRuntimeEnvironment,
  isHostingerProductionEnvironment,
  isStaticPreviewEnvironment,
  PRODUCTION_API_URL,
  PRODUCTION_APP_URL,
  type RuntimeEnvironment,
};

export interface ApiEnvelope<T = any> {
  success: boolean;
  message: string;
  data: T;
  errors?: Record<string, string>;
  request_id?: string;
}

export class ApiError extends Error {
  status: number;
  errors?: Record<string, string>;
  isBackendUnavailable: boolean;
  isPreviewMode: boolean;
  endpointUrl?: string;
  requestId?: string;

  constructor(
    message: string,
    status: number,
    errors?: Record<string, string>,
    isBackendUnavailable = false,
    isPreviewMode = false,
    endpointUrl?: string,
    requestId?: string
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.isBackendUnavailable = isBackendUnavailable;
    this.isPreviewMode = isPreviewMode;
    this.endpointUrl = endpointUrl;
    this.requestId = requestId;
  }
}

let csrfTokenMemory = '';
let unauthorizedHandler: ((redirectPath?: string) => void) | null = null;

export function setCsrfToken(token: string) {
  if (token) {
    csrfTokenMemory = token;
  }
}

export function getCsrfToken(): string {
  return csrfTokenMemory;
}

export function setUnauthorizedHandler(handler: ((redirectPath?: string) => void) | null) {
  unauthorizedHandler = handler;
}

function normalizeBasePathValue(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '/') return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed).pathname.replace(/\/+$/, '');
      return parsed === '/' ? '' : parsed;
    } catch {
      return '';
    }
  }
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withSlash.replace(/\/+$/, '');
}

export function getBasePath(): string {
  if (typeof window !== 'undefined') {
    const cfgBase = normalizeBasePathValue(window.__CRM_CONFIG__?.basePath);
    if (cfgBase) return cfgBase;

    const cfgAppPath = normalizeBasePathValue(window.__CRM_CONFIG__?.appUrl);
    if (cfgAppPath) return cfgAppPath;

    if (typeof document !== 'undefined') {
      const baseEl = document.querySelector('base[href]');
      const baseHref = baseEl?.getAttribute('href');
      const parsedBase = normalizeBasePathValue(baseHref);
      if (parsedBase) return parsedBase;
    }
  }

  const envBase = normalizeBasePathValue((import.meta as any).env?.VITE_BASE_PATH);
  if (envBase) return envBase;

  const viteBase = normalizeBasePathValue((import.meta as any).env?.BASE_URL);
  if (viteBase) return viteBase;

  return '';
}

export function getAppUrl(): string {
  if (typeof window !== 'undefined' && window.__CRM_CONFIG__?.appUrl) {
    return window.__CRM_CONFIG__.appUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/, '')}${getBasePath()}`;
  }
  const envAppBase = (import.meta as any).env?.VITE_APP_BASE;
  if (envAppBase && typeof envAppBase === 'string' && envAppBase.trim() !== '') {
    return envAppBase.trim().replace(/\/+$/, '');
  }
  return PRODUCTION_APP_URL;
}

const CANONICAL_DIRECTORY_ROUTES = new Set([
  '/login',
  '/dashboard',
  '/enquiries',
  '/enrolments',
  '/fees',
  '/coupons',
  '/followups',
  '/calendar',
  '/meetings',
  '/tasks',
  '/templates',
  '/courses',
  '/counsellors',
  '/reports',
  '/staff-profiles',
  '/settings',
  '/diagnostics',
  '/admin/dashboard',
  '/admin/enquiries',
  '/admin/enrolments',
  '/admin/fees',
  '/admin/coupons',
  '/admin/followups',
  '/admin/calendar',
  '/admin/meetings',
  '/admin/tasks',
  '/admin/templates',
  '/admin/courses',
  '/admin/counsellors',
  '/admin/reports',
  '/admin/staff-profiles',
  '/admin/settings',
  '/admin/diagnostics',
]);

function formatCanonicalRoutePath(internalPath: string): string {
  if (internalPath === '/') {
    return '/';
  }
  if (CANONICAL_DIRECTORY_ROUTES.has(internalPath)) {
    return `${internalPath}/`;
  }
  return internalPath;
}

export function getLoginPath(): string {
  const configured = typeof window !== 'undefined' ? window.__CRM_CONFIG__?.loginPath : undefined;
  if (configured && configured.trim() !== '') {
    return buildAppPath(configured);
  }
  return buildAppPath('/login/');
}

export function getDashboardPath(): string {
  const configured = typeof window !== 'undefined' ? window.__CRM_CONFIG__?.dashboardPath : undefined;
  if (configured && configured.trim() !== '') {
    return buildAppPath(configured);
  }
  return buildAppPath('/dashboard/');
}

export function syncRuntimeConfig(meta?: {
  app_url?: string;
  base_path?: string;
  api_url?: string;
  login_url?: string;
  login_path?: string;
  dashboard_url?: string;
  dashboard_path?: string;
  installed?: boolean;
  db_configured?: boolean;
}): void {
  if (typeof window === 'undefined' || !meta) return;
  const current = window.__CRM_CONFIG__;
  window.__CRM_CONFIG__ = {
    appUrl: meta.app_url || current?.appUrl || getAppUrl(),
    basePath: meta.base_path || current?.basePath || getBasePath(),
    apiBase: meta.api_url || current?.apiBase || getApiBase(),
    loginUrl: meta.login_url || current?.loginUrl,
    loginPath: meta.login_path ? buildAppPath(meta.login_path) : current?.loginPath || buildAppPath('/login/'),
    dashboardUrl: meta.dashboard_url || current?.dashboardUrl,
    dashboardPath: meta.dashboard_path ? buildAppPath(meta.dashboard_path) : current?.dashboardPath || buildAppPath('/dashboard/'),
    installed: typeof meta.installed === 'boolean' ? meta.installed : Boolean(current?.installed),
    dbPasswordConfigured: typeof meta.db_configured === 'boolean' ? meta.db_configured : Boolean(current?.dbPasswordConfigured),
  };
}

export function stripBasePath(rawPath: string): string {
  const basePath = getBasePath();
  let path = (rawPath || '/').trim();
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      path = '/';
    }
  }
  const qIdx = path.indexOf('?');
  if (qIdx >= 0) path = path.slice(0, qIdx);
  const hIdx = path.indexOf('#');
  if (hIdx >= 0) path = path.slice(0, hIdx);

  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  if (basePath && (path.toLowerCase() === basePath.toLowerCase() || path.toLowerCase().startsWith(`${basePath.toLowerCase()}/`))) {
    path = path.slice(basePath.length) || '/';
  }
  if (path.endsWith('/index.php')) {
    path = path.slice(0, -10) || '/';
  } else if (path.endsWith('/index.html')) {
    path = path.slice(0, -11) || '/';
  }
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  return path.replace(/\/+$/, '') || '/';
}

export function buildAppPath(routePath: string): string {
  const basePath = getBasePath();
  const qIdx = routePath.indexOf('?');
  const hIdx = routePath.indexOf('#');
  let splitAt = -1;
  if (qIdx >= 0 && hIdx >= 0) splitAt = Math.min(qIdx, hIdx);
  else if (qIdx >= 0) splitAt = qIdx;
  else if (hIdx >= 0) splitAt = hIdx;
  const suffix = splitAt >= 0 ? routePath.slice(splitAt) : '';

  const internal = stripBasePath(routePath);
  const formatted = formatCanonicalRoutePath(internal);
  if (formatted === '/') {
    return `${basePath ? `${basePath}/` : '/'}${suffix}`;
  }
  return `${basePath}${formatted}${suffix}`;
}

export function buildAppUrl(routePath = '/'): string {
  const appUrl = getAppUrl().replace(/\/+$/, '');
  const internal = stripBasePath(routePath);
  const formatted = formatCanonicalRoutePath(internal);
  if (formatted === '/') {
    return `${appUrl}/`;
  }
  return `${appUrl}${formatted}`;
}

export function isInternalAppRoute(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.startsWith('#') || /^(mailto:|tel:|javascript:|data:|vbscript:)/i.test(trimmed)) {
    return false;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const appUrl = getAppUrl().toLowerCase();
    return trimmed.toLowerCase() === appUrl || trimmed.toLowerCase().startsWith(`${appUrl}/`);
  }
  return trimmed.startsWith('/');
}

export function resolveInternalUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '#';
  if (/^(javascript:|data:|vbscript:)/i.test(trimmed)) return '#';
  if (trimmed.startsWith('#') || /^(mailto:|tel:)/i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) {
    return buildAppPath(trimmed);
  }
  return trimmed;
}

export function getApiBase(): string {
  let rawBase = '';
  const envBase = (import.meta as any).env?.VITE_API_BASE;

  if (typeof window !== 'undefined' && window.__CRM_CONFIG__?.apiBase) {
    rawBase = window.__CRM_CONFIG__.apiBase;
  } else if (envBase && typeof envBase === 'string' && envBase.trim() !== '') {
    rawBase = envBase;
  } else {
    const basePath = getBasePath();
    rawBase = basePath ? `${basePath}/backend/api` : '/backend/api';
  }

  let normalized = rawBase.trim().replace(/\/+$/, '').replace(/(\/api)+$/i, '/api');

  // Keep requests first-party same-origin when apex vs www. host differs on the same domain
  if (typeof window !== 'undefined' && window.location?.origin && /^https?:\/\//i.test(normalized)) {
    try {
      const apiUrl = new URL(normalized);
      const currentHost = (window.location.hostname || '').toLowerCase();
      const apiHost = apiUrl.hostname.toLowerCase();
      const bareCurrent = currentHost.replace(/^www\./, '');
      const bareApi = apiHost.replace(/^www\./, '');
      if (bareCurrent !== '' && bareCurrent === bareApi && apiUrl.origin !== window.location.origin) {
        normalized = `${window.location.origin.replace(/\/+$/, '')}${apiUrl.pathname.replace(/\/+$/, '')}`;
      }
    } catch {
      // Keep normalized URL if parsing fails
    }
  }

  return normalized;
}

export function buildApiUrl(endpoint: string): string {
  const base = getApiBase();
  const cleanEndpoint = endpoint.trim().replace(/^\/+/, '').replace(/^api\//i, '');
  return `${base}/${cleanEndpoint}`;
}

const PREVIEW_MODE_MESSAGE =
  'Static Preview Mode: The PHP 8.2+ REST API and Hostinger MariaDB database activate when deployed to https://enroll.codilearn.com/. No simulated writes are performed here.';

async function request<T>(
  endpoint: string,
  options: {
    method?: 'GET' | 'POST';
    body?: any;
    isFormData?: boolean;
    query?: Record<string, string | number | undefined | null>;
  } = {}
): Promise<ApiEnvelope<T>> {
  const { method = 'GET', body, isFormData = false, query } = options;
  let url = buildApiUrl(endpoint);
  const cleanEp = endpoint.trim().replace(/^\/+/, '').replace(/^api\//i, '');

  // Strict environment isolation: Google AI Studio Preview never simulates PHP or DB calls
  if (isStaticPreviewEnvironment()) {
    throw new ApiError(PREVIEW_MODE_MESSAGE, 0, undefined, true, true, url);
  }

  if (query) {
    const sp = new URLSearchParams();
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') {
        sp.set(k, String(v));
      }
    });
    const qs = sp.toString();
    if (qs) url += `?${qs}`;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };

  if (method !== 'GET' && csrfTokenMemory) {
    headers['X-CSRF-Token'] = csrfTokenMemory;
  }

  let fetchBody: BodyInit | undefined;
  if (body !== undefined && method !== 'GET') {
    if (isFormData) {
      fetchBody = body as FormData;
    } else {
      headers['Content-Type'] = 'application/json';
      fetchBody = JSON.stringify(body);
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      credentials: 'include',
      body: fetchBody,
    });
  } catch {
    // In Hostinger production, never show Static Preview Mode—report the real API connection error
    throw new ApiError(
      `Unable to connect to the Hostinger PHP REST API (${url}). Verify backend/api/ is deployed in the enroll.codilearn.com document root, HTTPS is active, and Apache/PHP is responding.`,
      0,
      undefined,
      true,
      false,
      url
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const msg =
      res.status === 404
        ? `Hostinger PHP API endpoint not found (HTTP 404 at ${url}). Verify backend/api/ files are uploaded and .htaccess does not rewrite /backend/api/ requests.`
        : `Hostinger PHP API returned a non-JSON response (HTTP ${res.status} at ${url}). Inspect backend/storage/logs/php-errors.log and verify PHP 8.2+ with PDO MySQL.`;
    throw new ApiError(msg, res.status, undefined, true, false, url);
  }

  let parsed: ApiEnvelope<T>;
  try {
    parsed = (await res.json()) as ApiEnvelope<T>;
  } catch {
    throw new ApiError(
      `Invalid JSON returned by ${url} (HTTP ${res.status}). Check PHP error logs for unexpected output.`,
      res.status,
      undefined,
      false,
      false,
      url
    );
  }

  if (parsed?.data && typeof parsed.data === 'object' && 'csrf_token' in (parsed.data as any)) {
    setCsrfToken(String((parsed.data as any).csrf_token));
  }

  if (!res.ok || !parsed.success) {
    if (
      res.status === 401 &&
      cleanEp !== 'auth/login.php' &&
      cleanEp !== 'auth/status.php' &&
      cleanEp !== 'coupons/referral-resolve.php' &&
      cleanEp !== 'coupons/application.php' &&
      !cleanEp.startsWith('student-portal/') &&
      unauthorizedHandler
    ) {
      const serverRedirectPath =
        parsed?.data && typeof parsed.data === 'object' && 'redirect_path' in (parsed.data as any)
          ? String((parsed.data as any).redirect_path)
          : getLoginPath();
      unauthorizedHandler(serverRedirectPath);
    }
    throw new ApiError(
      parsed?.message || `Request failed with HTTP ${res.status} at ${url}.`,
      res.status,
      parsed?.errors,
      false,
      false,
      url,
      typeof parsed?.request_id === 'string' ? parsed.request_id : undefined
    );
  }

  return parsed;
}

export const api = {
  // Live PHP API & Centralized PDO MariaDB Health Check
  health: () => request<{
    environment: string;
    api_reachable: boolean;
    database_connected: boolean;
    db_configured: boolean;
    php_version?: string;
    server_version?: string;
    active_database?: string;
    charset?: string;
    table_count?: number;
    installed: boolean;
    timezone?: string;
    app_url?: string;
    base_path?: string;
    api_url?: string;
    login_url?: string;
    checked_at?: string;
  }>('health.php'),

  // Auth
  authStatus: () => request<{
    authenticated: boolean;
    user: any;
    csrf_token: string;
    installed: boolean;
    db_configured: boolean;
    app_url?: string;
    base_path?: string;
    api_url?: string;
    login_url?: string;
    login_path?: string;
    dashboard_url?: string;
    dashboard_path?: string;
    warning?: string;
  }>('auth/status.php'),
  login: (identifier: string, password: string) =>
    request<{ user: any; csrf_token: string; redirect_url?: string; redirect_path?: string }>('auth/login.php', {
      method: 'POST',
      body: { identifier, password },
    }),
  logout: () =>
    request<{ authenticated: boolean; csrf_token: string; redirect_url?: string; redirect_path?: string }>('auth/logout.php', {
      method: 'POST',
      body: {},
    }),
  getProfile: () => request<{ user: any }>('auth/profile.php'),
  updateProfile: (payload: Record<string, any>) =>
    request<{ user: any }>('auth/profile.php', { method: 'POST', body: payload }),
  requestPasswordReset: (email: string) =>
    request('auth/reset-password.php', { method: 'POST', body: { action: 'request', email } }),
  confirmPasswordReset: (token: string, new_password: string) =>
    request<{ redirect_url?: string; redirect_path?: string }>('auth/reset-password.php', {
      method: 'POST',
      body: { action: 'confirm', token, new_password },
    }),

  // Public site bundle
  getPublicSettings: () => request<any>('settings/public.php'),

  // Enquiries
  autosaveEnquiry: (payload: Record<string, any>) =>
    request<{
      enquiry_id: number;
      enquiry_code: string;
      autosave_token: string;
      completion_status: 'Partial';
      saved_at: string;
    }>('enquiries/autosave.php', { method: 'POST', body: payload }),
  createEnquiry: (payload: Record<string, any>) =>
    request<{
      enquiry_id: number;
      enquiry_code: string;
      completion_status: 'Complete';
      courses: string[];
    }>('enquiries/create.php', { method: 'POST', body: payload }),
  listEnquiries: (query: Record<string, any>) =>
    request<{
      items: any[];
      counts?: Record<string, number>;
      pagination: { total: number; page: number; per_page: number; total_pages: number };
    }>('enquiries/list.php', { query }),
  viewEnquiry: (id: number) => request<any>('enquiries/view.php', { query: { id } }),
  updateEnquiry: (payload: Record<string, any>) =>
    request('enquiries/update.php', { method: 'POST', body: payload }),
  deleteEnquiry: (id: number) =>
    request('enquiries/delete.php', { method: 'POST', body: { id } }),
  changeEnquiryStatus: (
    id: number,
    status_name: string,
    status_id?: number,
    extra?: { lost_reason_id?: number | null; lost_reason_note?: string }
  ) =>
    request('enquiries/status.php', {
      method: 'POST',
      body: { id, status_name, status_id, ...extra },
    }),
  bulkEnquiries: (payload: {
    action: 'status' | 'assign' | 'priority' | 'retention' | 'delete' | 'restore' | 'find_duplicates';
    ids?: number[];
    status_name?: string;
    counsellor_id?: number;
    priority?: 'High' | 'Medium' | 'Low';
    retention_keep_active?: boolean;
    lost_reason_id?: number | null;
    lost_reason_note?: string;
  }) => request<any>('enquiries/bulk.php', { method: 'POST', body: payload }),
  assignCounsellor: (enquiry_id: number, counsellor_id: number, remarks = '') =>
    request('enquiries/assign.php', { method: 'POST', body: { enquiry_id, counsellor_id, remarks } }),
  addEnquiryNote: (enquiry_id: number, interaction_type: string, note: string) =>
    request('enquiries/note.php', { method: 'POST', body: { enquiry_id, interaction_type, note } }),
  convertEnquiry: (payload: Record<string, any>) =>
    request('enquiries/convert.php', { method: 'POST', body: payload }),

  // Dashboard
  getDashboardStats: (query?: Record<string, any>) =>
    request<any>('dashboard/statistics.php', { query }),
  getDashboardCharts: (query?: Record<string, any>) =>
    request<any>('dashboard/charts.php', { query }),
  getDashboardRecent: () => request<any>('dashboard/recent.php'),

  // Follow-ups & Retention Automation
  listFollowups: (query?: Record<string, any>) =>
    request<{ items: any[]; counts?: Record<string, number> }>('followups/list.php', { query }),
  createFollowup: (payload: Record<string, any>) =>
    request('followups/create.php', { method: 'POST', body: payload }),
  updateFollowup: (payload: Record<string, any>) =>
    request('followups/update.php', { method: 'POST', body: payload }),
  completeFollowup: (id: number, outcome: string) =>
    request('followups/complete.php', { method: 'POST', body: { id, outcome } }),
  getFollowupAutomation: () => request<any>('followups/automation.php'),
  saveFollowupAutomation: (payload: Record<string, any>) =>
    request<any>('followups/automation.php', { method: 'POST', body: payload }),

  // Calendar & Free Slots & ICS Export
  getCalendarEvents: (query?: Record<string, any>) =>
    request<any>('calendar/events.php', { query }),
  buildCalendarIcsUrl: (filters: Record<string, string | number | undefined>) => {
    const sp = new URLSearchParams({ format: 'ics' });
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') sp.set(k, String(v));
    });
    return `${buildApiUrl('calendar/events.php')}?${sp.toString()}`;
  },

  // Google Meets & Live Sessions
  listMeetings: (query?: Record<string, any>) => request<any>('meetings/list.php', { query }),
  saveMeeting: (payload: Record<string, any>) =>
    request<any>('meetings/save.php', { method: 'POST', body: payload }),
  sessionAction: (payload: Record<string, any>) =>
    request<any>('meetings/session.php', { method: 'POST', body: payload }),

  // Tasks & Reminders
  listTasks: (query?: Record<string, any>) =>
    request<{ items: any[]; counts?: Record<string, number>; migration_required?: boolean }>('tasks/list.php', { query }),
  saveTask: (payload: Record<string, any>) =>
    request<any>('tasks/save.php', { method: 'POST', body: payload }),

  // WhatsApp & Email Templates & Honest Communication Logs
  listTemplates: (channel?: 'WhatsApp' | 'Email') =>
    request<{ templates: any[]; communication_settings: Record<string, string>; migration_required?: boolean }>(
      'communications/templates.php',
      { query: channel ? { channel } : undefined }
    ),
  saveTemplate: (payload: Record<string, any>) =>
    request<any>('communications/templates.php', { method: 'POST', body: payload }),
  listCommunications: (enquiry_id: number) =>
    request<{ items: any[]; migration_required?: boolean }>('communications/log.php', { query: { enquiry_id } }),
  logCommunication: (payload: {
    enquiry_id: number;
    channel: 'WhatsApp' | 'Email' | 'Call' | 'SMS';
    recipient?: string;
    subject?: string;
    message: string;
    template_id?: number | null;
    action_status?: 'Prepared' | 'Triggered';
    send_via_smtp?: boolean;
  }) => request<any>('communications/log.php', { method: 'POST', body: payload }),

  // Courses & Attachments & Categories & Statuses
  listCourses: (includeInactive = false) =>
    request<{ categories: any[]; courses: any[] }>('courses/list.php', {
      query: { include_inactive: includeInactive ? 1 : 0 },
    }),
  createCourse: (payload: Record<string, any>) =>
    request('courses/create.php', { method: 'POST', body: payload }),
  updateCourse: (payload: Record<string, any>) =>
    request('courses/update.php', { method: 'POST', body: payload }),
  listCourseAttachments: (course_id?: number) =>
    request<{ items: any[]; migration_required?: boolean }>('courses/attachments.php', {
      query: course_id ? { course_id } : undefined,
    }),
  uploadCourseAttachment: (courseId: number, file: File, title = '') => {
    const fd = new FormData();
    fd.append('course_id', String(courseId));
    fd.append('file', file);
    if (title) fd.append('title', title);
    return request<any>('courses/attachments.php', { method: 'POST', body: fd, isFormData: true });
  },
  addCourseLink: (course_id: number, title: string, external_url: string) =>
    request<any>('courses/attachments.php', {
      method: 'POST',
      body: { action: 'add_link', course_id, title, external_url },
    }),
  deleteCourseAttachment: (id: number) =>
    request<any>('courses/attachments.php', { method: 'POST', body: { action: 'delete', id } }),
  saveCategory: (payload: Record<string, any>) =>
    request('courses/categories.php', { method: 'POST', body: payload }),
  listStatuses: () => request<{ statuses: any[]; sources: any[]; lost_reasons?: any[] }>('statuses/list.php'),
  saveStatus: (payload: Record<string, any>) =>
    request('statuses/save.php', { method: 'POST', body: payload }),

  // Users & Roles & Per-User Overrides
  listUsers: (counsellorsOnly = false) =>
    request<{ users: any[]; roles: any[] }>('users/list.php', {
      query: { counsellors_only: counsellorsOnly ? 1 : 0 },
    }),
  saveUser: (payload: Record<string, any>) =>
    request('users/save.php', { method: 'POST', body: payload }),
  getRolesMatrix: (adminId?: number) =>
    request<{
      roles: any[];
      permissions: any[];
      user_overrides?: Array<{ admin_id: number; permission_id: number; effect: 'allow' | 'deny'; slug: string }>;
    }>('users/roles.php', { query: adminId ? { admin_id: adminId } : undefined }),
  saveRolePermissions: (role_id: number, permission_ids: number[]) =>
    request('users/roles.php', { method: 'POST', body: { action: 'save_role_permissions', role_id, permission_ids } }),
  createCustomRole: (payload: { name: string; slug?: string; description?: string; permission_ids?: number[] }) =>
    request<{ role_id: number; slug: string; name: string }>('users/roles.php', {
      method: 'POST',
      body: { action: 'create_role', ...payload },
    }),
  saveUserPermissions: (admin_id: number, overrides: Array<{ permission_id: number; effect: 'allow' | 'deny' }>) =>
    request<{ admin_id: number; saved_count: number }>('users/roles.php', {
      method: 'POST',
      body: { action: 'save_user_permissions', admin_id, overrides },
    }),

  // Student Enrolment & Admissions Management
  listEnrolments: (query: Record<string, any> = {}) =>
    request<{
      migration_required?: boolean;
      items: any[];
      counts: Record<string, number>;
      pagination: { total: number; page: number; per_page: number; total_pages: number };
    }>('enrolments/list.php', { query }),
  checkEnrolmentDuplicates: (mobile: string, email = '', excludeId = 0) =>
    request<{ duplicates: any[] }>('enrolments/list.php', {
      query: { check_duplicate: 1, mobile, email, exclude_id: excludeId || undefined },
    }),
  viewEnrolment: (id: number) => request<any>('enrolments/view.php', { query: { id } }),
  saveEnrolment: (payload: Record<string, any>) =>
    request<{
      id: number;
      admission_number?: string;
      student_fee_id?: number;
      enrolment_status?: string;
      final_payable?: number;
      verified_advance_paid?: number;
      remaining_balance?: number;
      advance_payment_id?: number | null;
      advance_receipt_number?: string | null;
      advance_verification_status?: string | null;
    }>('enrolments/save.php', {
      method: 'POST',
      body: payload,
    }),
  uploadEnrolmentDocument: (enrolmentId: number, file: File, documentType: string, title = '') => {
    const fd = new FormData();
    fd.append('enrolment_id', String(enrolmentId));
    fd.append('document_type', documentType);
    if (title) fd.append('title', title);
    fd.append('file', file);
    return request<any>('enrolments/documents.php', { method: 'POST', body: fd, isFormData: true });
  },
  deleteEnrolmentDocument: (id: number) =>
    request<any>('enrolments/documents.php', { method: 'POST', body: { action: 'delete', id } }),
  buildEnrolmentDocumentUrl: (id: number, inline = false) =>
    `${buildApiUrl('enrolments/documents.php')}?id=${encodeURIComponent(String(id))}${inline ? '&inline=1' : ''}`,
  buildEnrolmentsCsvUrl: (filters: Record<string, string | number | undefined> = {}) => {
    const sp = new URLSearchParams({ format: 'csv' });
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') sp.set(k, String(v));
    });
    return `${buildApiUrl('enrolments/list.php')}?${sp.toString()}`;
  },

  // Student Information Collection Portal (Public token-scoped + Admin link/review)
  getStudentPortalSession: (token: string) =>
    request<any>('student-portal/session.php', { query: { token } }),
  saveStudentPortalForm: (payload: {
    token: string;
    action: 'draft' | 'submit';
    current_step: number;
    consent_accepted: boolean;
    personal: Record<string, any>;
    education: any[];
    employment: Record<string, any>;
    emergency: Record<string, any>;
  }) =>
    request<{
      status: string;
      is_locked: boolean;
      draft_saved_at: string;
      submitted_at: string | null;
      assigned_offer?: any;
      fee_summary?: any;
    }>('student-portal/save.php', { method: 'POST', body: payload }),
  uploadStudentPortalDocument: (
    token: string,
    file: File,
    docCategory: string,
    title = '',
    replaceDocId = 0
  ) => {
    const fd = new FormData();
    fd.append('token', token);
    fd.append('doc_category', docCategory);
    if (title) fd.append('title', title);
    if (replaceDocId > 0) fd.append('replace_doc_id', String(replaceDocId));
    fd.append('file', file);
    return request<{ document: any }>('student-portal/document.php', {
      method: 'POST',
      body: fd,
      isFormData: true,
    });
  },
  deleteStudentPortalDocument: (token: string, docId: number) =>
    request<{ deleted: boolean }>('student-portal/document.php', {
      method: 'POST',
      body: { action: 'delete', token, doc_id: docId },
    }),
  buildStudentPortalDocUrl: (docId: number, options?: { token?: string; inline?: boolean }) => {
    const sp = new URLSearchParams({ doc_id: String(docId) });
    if (options?.token) sp.set('token', options.token);
    if (options?.inline) sp.set('inline', '1');
    return `${buildApiUrl('student-portal/document.php')}?${sp.toString()}`;
  },
  manageStudentInfoLink: (payload: {
    enrolment_id: number;
    action: 'generate' | 'regenerate' | 'revoke' | 'send_email' | 'log_whatsapp';
    validity_days?: number;
    force_new?: boolean;
    recipient?: string;
    subject?: string;
    message?: string;
  }) => request<any>('enrolments/info-link.php', { method: 'POST', body: payload }),
  getStudentInfoReview: (enrolment_id: number) =>
    request<any>('enrolments/info-review.php', { query: { enrolment_id } }),
  reviewStudentInfo: (payload: {
    enrolment_id: number;
    action:
      | 'mark_under_review'
      | 'update_remarks'
      | 'review_document'
      | 'verify_all'
      | 'request_corrections'
      | 'reject_submission';
    admin_remarks?: string;
    reason?: string;
    doc_id?: number;
    decision?: 'Approved' | 'Rejected' | 'Pending';
    rejection_reason?: string;
    approve_pending_docs?: boolean;
    correction_note?: string;
    correction_fields?: string[];
    correction_docs?: string[];
    send_email?: boolean;
  }) => request<any>('enrolments/info-review.php', { method: 'POST', body: payload }),
  respondStudentPortalOffer: (payload: {
    token: string;
    action?: 'apply' | 'remove' | 'accept' | 'reject';
    decision?: 'accept' | 'reject';
    coupon_code?: string;
    reason?: string;
    consent_accepted?: boolean;
  }) =>
    request<{ action?: string; decision: string; assigned_offer: any; fee_summary?: any }>('student-portal/offer-action.php', {
      method: 'POST',
      body: payload,
    }),

  // Coupons, Scholarship Offers & Referral Management
  listCoupons: (query: Record<string, any> = {}) =>
    request<{
      migration_required?: boolean;
      coupons: any[];
      kpis: {
        coupons_created?: number;
        coupons_assigned?: number;
        coupons_applied?: number;
        offers_accepted?: number;
        enrolments_confirmed?: number;
        coupons_redeemed?: number;
        coupons_expired?: number;
        expired_offers?: number;
        total_coupons: number;
        active_coupons: number;
        expired_coupons?: number;
        assigned_count?: number;
        pending_applications?: number;
        applied_accepted_count?: number;
        reserved_count?: number;
        redeemed_count: number;
        pending_offers: number;
        unused_remaining?: number;
        total_discount_given: number;
      };
      courses: any[];
      referral_profiles: any[];
      recent_assignments: any[];
      recent_invitations?: any[];
      audit_logs: any[];
    }>('coupons/list.php', { query }),
  listCouponInvitations: (query: Record<string, any> = {}) =>
    request<{ migration_required?: boolean; invitations: any[]; history?: any }>('coupons/invitations.php', { query }),
  manageCouponInvitation: (payload: Record<string, any>) =>
    request<any>('coupons/invitations.php', { method: 'POST', body: payload }),
  getPublicApplicationSession: (token: string) =>
    request<{ csrf_token?: string; branding: Record<string, any>; courses: any[]; session: any }>(
      'coupons/application.php',
      { query: { token } }
    ),
  applicationAction: (payload: Record<string, any>) =>
    request<any>('coupons/application.php', { method: 'POST', body: payload }),
  applyApplicationCoupon: (token: string, coupon_code: string, course_id?: number | null) =>
    request<any>('coupons/application.php', {
      method: 'POST',
      body: {
        action: 'apply_coupon',
        token,
        coupon_code,
        course_id: course_id ?? undefined,
      },
    }),
  removeApplicationCoupon: (token: string, course_id?: number | null) =>
    request<any>('coupons/application.php', {
      method: 'POST',
      body: {
        action: 'remove_coupon',
        token,
        course_id: course_id ?? undefined,
      },
    }),
  saveCoupon: (payload: Record<string, any>) =>
    request<any>('coupons/save.php', { method: 'POST', body: payload }),
  previewCouponDiscount: (payload: {
    coupon_id: number;
    course_id?: number | null;
    gross_fee: number;
    manual_discount_amount?: number;
    enrolment_id?: number;
    enquiry_id?: number;
    mobile_number?: string;
    email?: string;
  }) =>
    request<{ eligible: boolean; error?: string | null; discount_amount: number; coupon: any }>('coupons/save.php', {
      method: 'POST',
      body: { action: 'preview_discount', ...payload },
    }),
  previewInvitationReversal: (invitation_id: number) =>
    request<{ impact: import('../types/crm').RedemptionReversalImpact }>('coupons/invitations.php', {
      method: 'POST',
      body: { action: 'reversal_preview', invitation_id },
    }),
  previewAssignmentReversal: (enrolment_id: number, assignment_id: number) =>
    request<{ impact: import('../types/crm').RedemptionReversalImpact }>('coupons/assign.php', {
      method: 'POST',
      body: { action: 'reversal_preview', enrolment_id, assignment_id },
    }),
  assignCouponToEnrolment: (payload: {
    action: 'assign' | 'revoke' | 'reversal_preview' | 'reverse_redeemed' | 'notify_email' | 'log_whatsapp';
    enrolment_id: number;
    assignment_id?: number;
    coupon_id?: number;
    inline_individual_coupon?: Record<string, any>;
    offer_terms?: string;
    send_offer_email?: boolean;
    portal_link?: string;
    reason?: string;
    confirm_reversal?: boolean;
  } & Record<string, any>) =>
    request<any>('coupons/assign.php', { method: 'POST', body: payload }),
  listReferrals: (query: Record<string, any> = {}) =>
    request<{
      migration_required?: boolean;
      profiles: any[];
      attributions: any[];
      summary: {
        total_profiles: number;
        active_profiles: number;
        total_visits?: number;
        total_enquiries: number;
        coupons_assigned?: number;
        coupons_applied?: number;
        applications_accepted?: number;
        confirmed_enrolments: number;
        redeemed_coupons?: number;
        total_discount_granted?: number;
      };
      staff_users: any[];
      can_manage?: boolean;
    }>('coupons/referrals.php', { query }),
  saveReferral: (payload: Record<string, any>) =>
    request<any>('coupons/referrals.php', { method: 'POST', body: payload }),
  resolvePublicReferral: (code: string, meta?: { landing_url?: string; referrer_url?: string; no_track?: boolean }) =>
    request<{ valid: boolean; referral_code: string | null; owner_name: string | null; owner_type: string | null }>(
      'coupons/referral-resolve.php',
      {
        query: {
          code,
          landing_url: meta?.landing_url || undefined,
          referrer_url: meta?.referrer_url || undefined,
          no_track: meta?.no_track ? 1 : undefined,
        },
      }
    ),
  getCouponReports: (query: Record<string, any> = {}) =>
    request<any>('coupons/reports.php', { query }),
  buildCouponReportsCsvUrl: (reportType: 'coupons' | 'assignments' | 'referrals', filters: Record<string, any> = {}) => {
    const sp = new URLSearchParams({ format: 'csv', report_type: reportType });
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') sp.set(k, String(v));
    });
    return `${buildApiUrl('coupons/reports.php')}?${sp.toString()}`;
  },

  // Student Fee Management
  listFeeStructures: () =>
    request<{
      migration_required?: boolean;
      structures: any[];
      admission_rules?: {
        require_advance_for_enrolment: boolean;
        auto_confirm_on_advance_payment: boolean;
        require_tx_ref_for_non_cash: boolean;
      };
    }>('fees/structures.php'),
  saveFeeStructure: (payload: Record<string, any>) =>
    request<any>('fees/structures.php', { method: 'POST', body: payload }),
  listFees: (query: Record<string, any> = {}) =>
    request<{
      migration_required?: boolean;
      items: any[];
      summary: {
        total_expected: number;
        total_collected: number;
        total_refunded: number;
        net_collected: number;
        total_outstanding: number;
        overdue_amount: number;
        overdue_accounts: number;
        today_collections: number;
        month_collections: number;
        pending_adjustments_count: number;
        pending_refunds_count: number;
      };
      course_breakdown: any[];
      upcoming_dues: any[];
      pagination: { total: number; page: number; per_page: number; total_pages: number };
    }>('fees/list.php', { query }),
  saveInstallments: (payload: Record<string, any>) =>
    request<any>('fees/installments.php', { method: 'POST', body: payload }),
  recordPayment: (payload: Record<string, any>) => {
    const body = {
      action: 'record',
      ...payload,
      idempotency_key:
        payload.idempotency_key ||
        `pay_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    };
    return request<{
      payment_id: number;
      receipt_number: string;
      verification_status: string;
      auto_confirmed_enrolment?: boolean;
      summary: any;
    }>('fees/payments.php', { method: 'POST', body });
  },
  verifyPayment: (payment_id: number, transaction_reference: string) =>
    request<any>('fees/payments.php', {
      method: 'POST',
      body: { action: 'verify', payment_id, transaction_reference },
    }),
  reversePayment: (payment_id: number, reason: string) =>
    request<any>('fees/payments.php', {
      method: 'POST',
      body: { action: 'reverse', payment_id, reason },
    }),
  getFeeReceipt: (payment_id: number) =>
    request<{ receipt: any }>('fees/receipt.php', { query: { payment_id } }),
  buildFeeReceiptHtmlUrl: (payment_id: number) =>
    `${buildApiUrl('fees/receipt.php')}?payment_id=${encodeURIComponent(String(payment_id))}&format=html`,
  listFeeAdjustments: (query: Record<string, any> = {}) =>
    request<{ migration_required?: boolean; items: any[] }>('fees/adjustments.php', { query }),
  saveFeeAdjustment: (payload: {
    action: 'request' | 'approve' | 'reject' | 'edit' | 'remove' | 'revoke';
    id?: number;
    student_fee_id?: number;
    adjustment_type?: 'Fixed Discount' | 'Percentage Discount' | 'Scholarship' | 'Concession';
    calculation_mode?: 'Fixed' | 'Percentage';
    input_value?: number;
    reason?: string;
    auto_approve?: boolean;
  } & Record<string, any>) =>
    request<any>('fees/adjustments.php', { method: 'POST', body: payload }),
  listFeeRefunds: (query: Record<string, any> = {}) =>
    request<{ migration_required?: boolean; items: any[] }>('fees/refunds.php', { query }),
  saveFeeRefund: (payload: Record<string, any>) =>
    request<any>('fees/refunds.php', { method: 'POST', body: payload }),
  buildFeesCsvUrl: (filters: Record<string, string | number | undefined> = {}) => {
    const sp = new URLSearchParams({ format: 'csv' });
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') sp.set(k, String(v));
    });
    return `${buildApiUrl('fees/list.php')}?${sp.toString()}`;
  },

  // Settings, Menus, Footer, Theme, Media, SMTP
  getAdminSettings: () => request<any>('settings/get.php'),
  updateSettingsGroup: (group: string, values: Record<string, any>) =>
    request('settings/update.php', { method: 'POST', body: { group, values } }),
  saveMenus: (items: any[]) =>
    request('settings/menus.php', { method: 'POST', body: { items } }),
  saveFooter: (sections: any[]) =>
    request('settings/footer.php', { method: 'POST', body: { sections } }),
  saveTheme: (theme: Record<string, any>) =>
    request('settings/theme.php', { method: 'POST', body: theme }),
  uploadMedia: (slot: string, file: File, altText = '') => {
    const fd = new FormData();
    fd.append('slot', slot);
    fd.append('file', file);
    fd.append('alt_text', altText);
    return request<{ media: Record<string, any> }>('settings/media.php', { method: 'POST', body: fd, isFormData: true });
  },
  removeMedia: (slot: string) =>
    request<{ media: Record<string, any> }>('settings/media.php', { method: 'POST', body: { slot, remove: true } }),
  sendTestEmail: (to_email: string) =>
    request('settings/test-email.php', { method: 'POST', body: { to_email } }),
  getEmailLogs: () => request<{ logs: any[] }>('settings/email-logs.php'),

  // Reports, Analytics & Excel/CSV Import
  getAnalyticsReport: (query?: Record<string, any>) =>
    request<any>('reports/analytics.php', { query }),
  previewImportRows: (payload: { filename: string; rows: any[] }) =>
    request<{
      dry_run: boolean;
      total: number;
      valid_count: number;
      duplicate_count: number;
      invalid_count: number;
      preview_rows: any[];
      errors: Array<{ row: number; name?: string; mobile?: string; error: string }>;
    }>('reports/import-csv.php', { method: 'POST', body: { ...payload, action: 'preview' } }),
  importCsvRows: (payload: { filename: string; duplicate_strategy: string; rows: any[] }) =>
    request<{
      batch_id: number;
      total: number;
      imported: number;
      skipped: number;
      failed: number;
      errors: Array<{ row: number; error: string }>;
    }>('reports/import-csv.php', { method: 'POST', body: { ...payload, action: 'import' } }),
  buildExportUrl: (format: 'csv' | 'pdf' | 'xlsx', filters: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) sp.set(k, v);
    });
    const qs = sp.toString();
    return `${buildApiUrl(`reports/export-${format}.php`)}${qs ? '?' + qs : ''}`;
  },
  buildEntityExportUrl: (
    entity: 'followups' | 'meetings' | 'sessions' | 'tasks' | 'counsellors',
    filters: Record<string, string | undefined> = {}
  ) => {
    const sp = new URLSearchParams({ entity });
    Object.entries(filters).forEach(([k, v]) => {
      if (v) sp.set(k, v);
    });
    return `${buildApiUrl('reports/export-entity.php')}?${sp.toString()}`;
  },

  // Multi-User Profile & Staff Lead Performance (Admin-Only)
  getStaffProfilesDirectory: (query: Record<string, any> = {}) =>
    request<any>('staff-profiles/directory.php', { query }),
  getStaffProfileDetail: (query: Record<string, any>) =>
    request<any>('staff-profiles/profile.php', { query }),
  listAssignableLeads: (query: Record<string, any> = {}) =>
    request<{ items: any[] }>('staff-profiles/leads.php', { query }),
  assignStaffLeads: (payload: {
    enquiry_id?: number;
    enquiry_ids?: number[];
    counsellor_id: number;
    remarks?: string;
    assignment_date?: string;
  }) => request<any>('staff-profiles/assign.php', { method: 'POST', body: payload }),
  saveStaffTarget: (payload: Record<string, any>) =>
    request<any>('staff-profiles/targets.php', { method: 'POST', body: payload }),
  updateStaffAttributionPolicy: (policy: string) =>
    request<{ attribution_policy: string }>('staff-profiles/targets.php', {
      method: 'POST',
      body: { action: 'save_attribution_policy', policy },
    }),

  // Diagnostics
  getDiagnosticsStatus: () => request<any>('diagnostics/status.php'),
  previewMigrationPlan: () =>
    request<any>('diagnostics/database-test.php', {
      method: 'POST',
      body: { action: 'preview_migration_plan' },
    }),
  runDatabaseTest: (
    action: 'run_diagnostics' | 'run_migrations' | 'create_test_enquiry' = 'run_diagnostics',
    confirmSchemaMutation = false
  ) =>
    request<any>('diagnostics/database-test.php', {
      method: 'POST',
      body: { action, confirm_schema_mutation: confirmSchemaMutation },
    }),
};
