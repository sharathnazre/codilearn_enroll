/**
 * Real PHP REST API Client.
 * - Never simulates database writes or returns fake success responses.
 * - Automatically detects subdirectory base path (/enroll/api) on Hostinger.
 * - Manages CSRF token strictly in memory (never localStorage/sessionStorage).
 */

export interface ApiEnvelope<T = any> {
  success: boolean;
  message: string;
  data: T;
  errors?: Record<string, string>;
}

export class ApiError extends Error {
  status: number;
  errors?: Record<string, string>;
  isBackendUnavailable: boolean;
  isPreviewMode: boolean;
  endpointUrl?: string;

  constructor(
    message: string,
    status: number,
    errors?: Record<string, string>,
    isBackendUnavailable = false,
    isPreviewMode = false,
    endpointUrl?: string
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.isBackendUnavailable = isBackendUnavailable;
    this.isPreviewMode = isPreviewMode;
    this.endpointUrl = endpointUrl;
  }
}

export function isStaticPreviewEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__CRM_CONFIG__?.appUrl) return false;
  const host = (window.location?.hostname || '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.run.app') ||
    host.endsWith('.aistudio.google.com') ||
    host.endsWith('.googleusercontent.com') ||
    host.endsWith('.web.app')
  );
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

    const pathname = window.location.pathname || '';
    if (/^\/enroll(\/|$)/i.test(pathname)) {
      return '/enroll';
    }

    if (typeof document !== 'undefined') {
      const baseEl = document.querySelector('base[href]');
      const baseHref = baseEl?.getAttribute('href');
      const parsedBase = normalizeBasePathValue(baseHref);
      if (parsedBase) return parsedBase;
    }

    const host = (window.location?.hostname || '').toLowerCase().replace(/^www\./, '');
    if (host === 'codilearn.com') {
      return '/enroll';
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
  return getBasePath() || 'https://codilearn.com/enroll';
}

export function getLoginPath(): string {
  const configured = typeof window !== 'undefined' ? window.__CRM_CONFIG__?.loginPath : undefined;
  if (configured && configured.trim() !== '') {
    return '/' + configured.trim().replace(/^\/+|\/+$/g, '');
  }
  return '/login.php';
}

export function getDashboardPath(): string {
  const configured = typeof window !== 'undefined' ? window.__CRM_CONFIG__?.dashboardPath : undefined;
  if (configured && configured.trim() !== '') {
    return '/' + configured.trim().replace(/^\/+|\/+$/g, '');
  }
  return '/admin/dashboard';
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
  const internal = stripBasePath(routePath);
  if (internal === '/') {
    return basePath ? `${basePath}/` : '/';
  }
  return `${basePath}${internal}`;
}

export function buildAppUrl(routePath = '/'): string {
  const appUrl = getAppUrl().replace(/\/+$/, '');
  const internal = stripBasePath(routePath);
  if (internal === '/') {
    return `${appUrl}/`;
  }
  return `${appUrl}${internal}`;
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
    rawBase = basePath ? `${basePath}/api` : '/api';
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
  'Preview mode: this static preview does not run PHP 8.2+ or Hostinger MariaDB. Deploy to https://codilearn.com/enroll/ to authenticate with the live Hostinger PHP API.';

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
    const preview = isStaticPreviewEnvironment();
    throw new ApiError(
      preview
        ? PREVIEW_MODE_MESSAGE
        : `Unable to reach PHP API endpoint (${url}). Verify public_html/enroll/api/ is deployed, HTTPS is active, and Apache/PHP is responding.`,
      0,
      undefined,
      true,
      preview,
      url
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const preview = isStaticPreviewEnvironment();
    const isHtmlOrMissing = res.status === 404 || contentType.includes('text/html');
    const msg =
      preview && isHtmlOrMissing
        ? PREVIEW_MODE_MESSAGE
        : res.status === 404
        ? `API endpoint not found (HTTP 404 at ${url}). Confirm public_html/enroll/api/ files are uploaded and .htaccess routes /api/ properly.`
        : `PHP API returned a non-JSON response (HTTP ${res.status} at ${url}). Check public_html/enroll/storage/logs/php-errors.log and verify PHP 8.2+ with PDO MySQL.`;
    throw new ApiError(msg, res.status, undefined, true, preview && isHtmlOrMissing, url);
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
    if (res.status === 401 && cleanEp !== 'auth/login.php' && cleanEp !== 'auth/status.php' && unauthorizedHandler) {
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
      url
    );
  }

  return parsed;
}

export const api = {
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
    request<{ items: any[]; pagination: { total: number; page: number; per_page: number; total_pages: number } }>(
      'enquiries/list.php',
      { query }
    ),
  viewEnquiry: (id: number) => request<any>('enquiries/view.php', { query: { id } }),
  updateEnquiry: (payload: Record<string, any>) =>
    request('enquiries/update.php', { method: 'POST', body: payload }),
  deleteEnquiry: (id: number) =>
    request('enquiries/delete.php', { method: 'POST', body: { id } }),
  changeEnquiryStatus: (id: number, status_name: string, status_id?: number) =>
    request('enquiries/status.php', { method: 'POST', body: { id, status_name, status_id } }),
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

  // Follow-ups
  listFollowups: (query?: Record<string, any>) =>
    request<{ items: any[] }>('followups/list.php', { query }),
  createFollowup: (payload: Record<string, any>) =>
    request('followups/create.php', { method: 'POST', body: payload }),
  updateFollowup: (payload: Record<string, any>) =>
    request('followups/update.php', { method: 'POST', body: payload }),
  completeFollowup: (id: number, outcome: string) =>
    request('followups/complete.php', { method: 'POST', body: { id, outcome } }),

  // Courses & Categories & Statuses
  listCourses: (includeInactive = false) =>
    request<{ categories: any[]; courses: any[] }>('courses/list.php', {
      query: { include_inactive: includeInactive ? 1 : 0 },
    }),
  createCourse: (payload: Record<string, any>) =>
    request('courses/create.php', { method: 'POST', body: payload }),
  updateCourse: (payload: Record<string, any>) =>
    request('courses/update.php', { method: 'POST', body: payload }),
  saveCategory: (payload: Record<string, any>) =>
    request('courses/categories.php', { method: 'POST', body: payload }),
  listStatuses: () => request<{ statuses: any[]; sources: any[] }>('statuses/list.php'),
  saveStatus: (payload: Record<string, any>) =>
    request('statuses/save.php', { method: 'POST', body: payload }),

  // Users & Roles
  listUsers: (counsellorsOnly = false) =>
    request<{ users: any[]; roles: any[] }>('users/list.php', {
      query: { counsellors_only: counsellorsOnly ? 1 : 0 },
    }),
  saveUser: (payload: Record<string, any>) =>
    request('users/save.php', { method: 'POST', body: payload }),
  getRolesMatrix: () => request<{ roles: any[]; permissions: any[] }>('users/roles.php'),
  saveRolePermissions: (role_id: number, permission_ids: number[]) =>
    request('users/roles.php', { method: 'POST', body: { role_id, permission_ids } }),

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

  // Reports & CSV Import
  importCsvRows: (payload: { filename: string; duplicate_strategy: string; rows: any[] }) =>
    request<{
      batch_id: number;
      total: number;
      imported: number;
      skipped: number;
      failed: number;
      errors: Array<{ row: number; error: string }>;
    }>('reports/import-csv.php', { method: 'POST', body: payload }),
  buildExportUrl: (format: 'csv' | 'pdf' | 'xlsx', filters: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) sp.set(k, v);
    });
    const qs = sp.toString();
    return `${buildApiUrl(`reports/export-${format}.php`)}${qs ? '?' + qs : ''}`;
  },

  // Diagnostics
  getDiagnosticsStatus: () => request<any>('diagnostics/status.php'),
  runDatabaseTest: (action: 'run_diagnostics' | 'run_migrations' | 'create_test_enquiry' = 'run_diagnostics') =>
    request<any>('diagnostics/database-test.php', { method: 'POST', body: { action } }),
};
