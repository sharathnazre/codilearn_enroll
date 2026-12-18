import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  api,
  ApiError,
  buildAppPath,
  detectRuntimeEnvironment,
  getLoginPath,
  isStaticPreviewEnvironment,
  setUnauthorizedHandler,
  stripBasePath,
  syncRuntimeConfig,
  type RuntimeEnvironment,
} from '../services/api';
import type { AdminUser, PublicSiteBundle, ThemeSettings, ToastMessage } from '../types/crm';
import { applyThemeVariables, DEFAULT_CATEGORIES } from '../utils/validation';
import { DEFAULT_BRANDING } from '../utils/branding';
import { ToastContainer } from '../components/ToastContainer';

export const DEFAULT_THEME: ThemeSettings = {
  mode: 'light',
  preset_name: 'corporate-blue',
  primary_color: '#1d4ed8',
  secondary_color: '#0f172a',
  accent_color: '#0284c7',
  background_color: '#f8fafc',
  card_background: '#ffffff',
  heading_color: '#0f172a',
  body_text_color: '#334155',
  button_background: '#1d4ed8',
  button_text_color: '#ffffff',
  hover_color: '#1e40af',
  input_border_color: '#cbd5e1',
  link_color: '#1d4ed8',
  success_color: '#16a34a',
  warning_color: '#d97706',
  error_color: '#dc2626',
};

const FALLBACK_PUBLIC_BUNDLE: PublicSiteBundle = {
  settings: {
    general: {
      institute_name: 'CodiLearn Institute',
      website_url: 'https://enroll.codilearn.com',
      contact_email: 'admissions@codilearn.com',
      contact_phone: '+91 98765 43210',
      whatsapp_number: '919876543210',
      address: 'Bengaluru, Karnataka, India',
    },
    branding: { ...DEFAULT_BRANDING },
    header: {
      header_enabled: true,
      website_name: 'CodiLearn',
      logo_width: 140,
      logo_height: 36,
      header_bg: '#ffffff',
      header_text_color: '#0f172a',
      header_height: 72,
      header_alignment: 'space-between',
      header_padding: 24,
      sticky_header: true,
    },
    footer: {
      footer_institute_name: 'CodiLearn Institute',
      footer_description:
        'Industry-aligned software engineering, cloud, data science, and career upskilling programs for students and working professionals.',
      footer_copyright: '© 2026 CodiLearn Institute. All rights reserved.',
      footer_bg: '#0f172a',
      footer_text_color: '#e2e8f0',
      privacy_policy_url: '#privacy',
      terms_url: '#terms',
    },
    enquiry_form: {
      hero_heading: 'Start Your Learning Journey With Us',
      hero_subheading:
        "Tell us what you're interested in. Our team will contact you with the right course details.",
      submit_button_text: 'Submit My Enquiry',
      success_message:
        'Thank you! Your enquiry has been received. Our admissions counsellor will reach out shortly.',
    },
    autosave: {
      autosave_enabled: true,
      autosave_debounce_ms: 1000,
    },
    social: {},
  },
  theme: DEFAULT_THEME,
  menus: [
    {
      id: 1,
      location: 'primary',
      name: 'Primary Header Menu',
      items: [
        { id: 1, label: 'Home', url: '#top', link_type: 'internal', open_new_tab: false, is_active: true, sort_order: 1 },
        { id: 2, label: 'Courses', url: '#courses', link_type: 'internal', open_new_tab: false, is_active: true, sort_order: 2 },
        { id: 3, label: 'About Us', url: '#about', link_type: 'internal', open_new_tab: false, is_active: true, sort_order: 3 },
        { id: 4, label: 'Contact Us', url: '#contact', link_type: 'internal', open_new_tab: false, is_active: true, sort_order: 4 },
      ],
    },
  ],
  footer_sections: [
    {
      id: 1,
      title: 'Programs',
      sort_order: 1,
      is_active: true,
      links: [
        { id: 1, label: 'Full Stack Development', url: '#enquiry-form', open_new_tab: false, sort_order: 1, is_active: true },
        { id: 2, label: 'Data Science & AI', url: '#enquiry-form', open_new_tab: false, sort_order: 2, is_active: true },
        { id: 3, label: 'Cloud & DevOps', url: '#enquiry-form', open_new_tab: false, sort_order: 3, is_active: true },
      ],
    },
    {
      id: 2,
      title: 'Admissions',
      sort_order: 2,
      is_active: true,
      links: [
        { id: 4, label: 'Submit Enquiry', url: '#enquiry-form', open_new_tab: false, sort_order: 1, is_active: true },
        { id: 5, label: 'Admin Portal', url: '/login/', open_new_tab: false, sort_order: 2, is_active: true },
      ],
    },
  ],
  media: {},
  categories: DEFAULT_CATEGORIES.map((name, idx) => ({
    id: idx + 1,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name,
    sort_order: idx + 1,
    is_active: 1,
  })),
  courses: [],
};

interface AppContextValue {
  route: string;
  routeSearch: string;
  navigate: (path: string, options?: { replace?: boolean }) => void;
  user: AdminUser | null;
  authLoading: boolean;
  runtimeEnv: RuntimeEnvironment;
  apiAvailable: boolean;
  dbConnected: boolean;
  previewMode: boolean;
  apiWarning: string | null;
  publicBundle: PublicSiteBundle;
  darkMode: boolean;
  toggleDarkMode: () => void;
  refreshAuth: () => Promise<void>;
  refreshPublicBundle: () => Promise<void>;
  setUser: (u: AdminUser | null) => void;
  hasPermission: (perm: string) => boolean;
  toast: (type: ToastMessage['type'], title: string, description?: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function normalizeRouteFromLocation(): string {
  if (typeof window === 'undefined') return '/';
  return stripBasePath(window.location.pathname);
}

function normalizeSearchFromLocation(): string {
  if (typeof window === 'undefined') return '';
  return window.location.search || '';
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialEnv = detectRuntimeEnvironment();
  const initialPreview = initialEnv === 'preview';
  const [route, setRoute] = useState<string>(() => normalizeRouteFromLocation());
  const [routeSearch, setRouteSearch] = useState<string>(() => normalizeSearchFromLocation());
  const [user, setUser] = useState<AdminUser | null>(null);
  const [authLoading, setAuthLoading] = useState(!initialPreview);
  const [runtimeEnv] = useState<RuntimeEnvironment>(initialEnv);
  const [apiAvailable, setApiAvailable] = useState(false);
  const [dbConnected, setDbConnected] = useState(false);
  const [previewMode] = useState(initialPreview);
  const [apiWarning, setApiWarning] = useState<string | null>(null);
  const [publicBundle, setPublicBundle] = useState<PublicSiteBundle>(FALLBACK_PUBLIC_BUNDLE);
  const [darkMode, setDarkMode] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const toast = useCallback((type: ToastMessage['type'], title: string, description?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { id, type, title, description }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const navigate = useCallback((nextPath: string, options?: { replace?: boolean }) => {
    const internal = stripBasePath(nextPath);
    const browserUrl = buildAppPath(nextPath);
    let nextSearch = '';
    try {
      nextSearch = new URL(browserUrl, window.location.origin).search || '';
    } catch {
      const qIdx = nextPath.indexOf('?');
      nextSearch = qIdx >= 0 ? nextPath.slice(qIdx) : '';
    }
    if (options?.replace) {
      window.history.replaceState({}, '', browserUrl);
    } else {
      window.history.pushState({}, '', browserUrl);
    }
    setRoute(internal);
    setRouteSearch(nextSearch);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPop = () => {
      setRoute(normalizeRouteFromLocation());
      setRouteSearch(normalizeSearchFromLocation());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((redirectPath) => {
      setUser(null);
      const current = normalizeRouteFromLocation();
      const isProtected =
        current === '/admin' ||
        current.startsWith('/admin/') ||
        ['/dashboard', '/enquiries', '/enrolments', '/fees', '/coupons', '/followups', '/calendar', '/meetings', '/tasks', '/templates', '/courses', '/counsellors', '/reports', '/staff-profiles', '/settings', '/diagnostics'].some(
          (p) => current === p || current.startsWith(`${p}/`)
        );
      if (isProtected) {
        toast('info', 'Session Expired', 'Please sign in again to continue.');
        navigate(redirectPath || getLoginPath(), { replace: true });
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [navigate, toast]);

  const refreshAuth = useCallback(async () => {
    if (isStaticPreviewEnvironment()) {
      setApiAvailable(false);
      setDbConnected(false);
      setApiWarning(null);
      setUser(null);
      setAuthLoading(false);
      return;
    }

    setAuthLoading(true);
    try {
      // Verify BOTH /api/health.php (PHP + centralized PDO MariaDB) and /api/auth/status.php (SECRM_SESSID)
      const [healthOutcome, authOutcome] = await Promise.allSettled([
        api.health(),
        api.authStatus(),
      ]);

      let apiReachable = false;
      let liveDbOk = false;
      let warningMsg: string | null = null;

      if (healthOutcome.status === 'fulfilled') {
        apiReachable = Boolean(healthOutcome.value.data?.api_reachable ?? true);
        liveDbOk = Boolean(healthOutcome.value.data?.database_connected);
        if (!liveDbOk) {
          warningMsg = healthOutcome.value.message || 'Hostinger MariaDB connection check failed.';
        }
      } else {
        const err = healthOutcome.reason;
        if (err instanceof ApiError) {
          // HTTP 503 JSON from health.php means PHP API responded, but DB connection failed
          apiReachable = err.status === 503 && !err.isBackendUnavailable;
          liveDbOk = false;
          warningMsg = err.message;
        } else if (err instanceof Error) {
          apiReachable = false;
          liveDbOk = false;
          warningMsg = err.message;
        }
      }

      if (authOutcome.status === 'fulfilled') {
        apiReachable = true;
        syncRuntimeConfig(authOutcome.value.data);
        setUser(authOutcome.value.data?.authenticated ? authOutcome.value.data.user : null);
        if (!warningMsg && authOutcome.value.data?.warning) {
          warningMsg = authOutcome.value.data.warning;
        }
      } else {
        const err = authOutcome.reason;
        setUser(null);
        if (err instanceof ApiError && err.status === 401) {
          // 401 on auth/status.php means API is reachable and user is simply signed out
          apiReachable = true;
        } else if (err instanceof ApiError) {
          if (!warningMsg) warningMsg = err.message;
        } else if (err instanceof Error) {
          if (!warningMsg) warningMsg = err.message;
        }
      }

      setApiAvailable(apiReachable);
      setDbConnected(liveDbOk);
      setApiWarning(warningMsg);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const refreshPublicBundle = useCallback(async () => {
    if (isStaticPreviewEnvironment()) {
      applyThemeVariables(DEFAULT_THEME, false);
      return;
    }
    try {
      const res = await api.getPublicSettings();
      if (res.data && typeof res.data === 'object') {
        const incoming = res.data as Partial<PublicSiteBundle>;
        const asPlainObject = <T extends Record<string, any>>(val: unknown, fallback: T): T =>
          val && typeof val === 'object' && !Array.isArray(val) ? { ...fallback, ...(val as T) } : fallback;

        const rawSettings =
          incoming.settings && typeof incoming.settings === 'object' && !Array.isArray(incoming.settings)
            ? incoming.settings
            : {};

        const mergedTheme: ThemeSettings = asPlainObject(incoming.theme, DEFAULT_THEME);
        const mergedBundle: PublicSiteBundle = {
          settings: {
            general: asPlainObject((rawSettings as any).general, FALLBACK_PUBLIC_BUNDLE.settings.general),
            branding: asPlainObject((rawSettings as any).branding, FALLBACK_PUBLIC_BUNDLE.settings.branding),
            header: asPlainObject((rawSettings as any).header, FALLBACK_PUBLIC_BUNDLE.settings.header),
            footer: asPlainObject((rawSettings as any).footer, FALLBACK_PUBLIC_BUNDLE.settings.footer),
            enquiry_form: asPlainObject((rawSettings as any).enquiry_form, FALLBACK_PUBLIC_BUNDLE.settings.enquiry_form),
            autosave: asPlainObject((rawSettings as any).autosave, FALLBACK_PUBLIC_BUNDLE.settings.autosave),
            social: asPlainObject((rawSettings as any).social, FALLBACK_PUBLIC_BUNDLE.settings.social),
          },
          theme: mergedTheme,
          menus:
            Array.isArray(incoming.menus) && incoming.menus.length > 0
              ? incoming.menus
              : FALLBACK_PUBLIC_BUNDLE.menus,
          footer_sections:
            Array.isArray(incoming.footer_sections) && incoming.footer_sections.length > 0
              ? incoming.footer_sections
              : FALLBACK_PUBLIC_BUNDLE.footer_sections,
          media: asPlainObject(incoming.media, {}),
          categories:
            Array.isArray(incoming.categories) && incoming.categories.length > 0
              ? incoming.categories
              : FALLBACK_PUBLIC_BUNDLE.categories,
          courses: Array.isArray(incoming.courses) ? incoming.courses : [],
        };

        setPublicBundle(mergedBundle);
        setDarkMode(mergedTheme.mode === 'dark');
        applyThemeVariables(mergedTheme, mergedTheme.mode === 'dark');
      }
    } catch {
      // Keep structural UI defaults so public homepage renders, while apiAvailable/dbConnected surface real backend errors
      applyThemeVariables(DEFAULT_THEME, false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
    refreshPublicBundle();
  }, [refreshAuth, refreshPublicBundle]);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      applyThemeVariables(publicBundle.theme || DEFAULT_THEME, next);
      return next;
    });
  }, [publicBundle.theme]);

  const hasPermission = useCallback(
    (perm: string) => {
      if (!user) return false;
      if (user.role_slug === 'super_admin') return true;
      return Array.isArray(user.permissions) && user.permissions.includes(perm);
    },
    [user]
  );

  return (
    <AppContext.Provider
      value={{
        route,
        routeSearch,
        navigate,
        user,
        authLoading,
        runtimeEnv,
        apiAvailable,
        dbConnected,
        previewMode,
        apiWarning,
        publicBundle,
        darkMode,
        toggleDarkMode,
        refreshAuth,
        refreshPublicBundle,
        setUser,
        hasPermission,
        toast,
      }}
    >
      {children}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
