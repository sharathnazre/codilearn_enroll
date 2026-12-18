import type { BrandingConfig, PublicSiteBundle } from '../types/crm';

export const DEFAULT_BRANDING: BrandingConfig = {
  crm_name: 'Student Enquiry CRM',
  browser_tab_title: 'Student Enquiry CRM',
  default_page_title: 'Student Enquiry & Course Admissions',
  login_page_title: 'Administrator Sign In',
  tagline: 'Admissions & Lead Management',
  logo_width: 140,
  logo_height: 36,
  logo_max_width: 200,
  logo_max_height: 48,
  logo_display_mode: 'contain',
  logo_alignment: 'left',
};

export interface ResolvedBranding {
  crmName: string;
  browserTabTitle: string;
  defaultPageTitle: string;
  loginPageTitle: string;
  tagline: string;
  logoWidth: number;
  logoHeight: number;
  logoMaxWidth: number;
  logoMaxHeight: number;
  logoDisplayMode: 'contain' | 'cover';
  logoAlignment: 'left' | 'center' | 'right';
  mainLogoUrl: string;
  sidebarLogoUrl: string;
  loginLogoUrl: string;
  footerLogoUrl: string;
  faviconUrl: string;
}

export interface BrandingOverrides {
  branding?: Partial<BrandingConfig>;
  mediaUrls?: Partial<Record<'main_logo' | 'admin_logo' | 'login_logo' | 'footer_logo' | 'favicon', string>>;
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

export function resolveBranding(
  bundle?: Partial<PublicSiteBundle> | null,
  overrides?: BrandingOverrides
): ResolvedBranding {
  const settings = bundle?.settings || {};
  const b = { ...(settings.branding || {}), ...(overrides?.branding || {}) } as Record<string, any>;
  const general = (settings.general || {}) as Record<string, any>;
  const header = (settings.header || {}) as Record<string, any>;
  const media = bundle?.media || {};

  const crmNameRaw = String(b.crm_name ?? '').trim();
  const generalName = String(general.institute_name ?? '').trim();
  const headerName = String(header.website_name ?? '').trim();
  const crmName = crmNameRaw || generalName || headerName || DEFAULT_BRANDING.crm_name;

  const browserTabTitle = String(b.browser_tab_title ?? '').trim() || crmName;
  const defaultPageTitle =
    String(b.default_page_title ?? '').trim() || `${crmName} — Student Enquiry & Admissions`;
  const loginPageTitle = String(b.login_page_title ?? '').trim() || DEFAULT_BRANDING.login_page_title;
  const tagline = String(b.tagline ?? '').trim();

  const logoWidth = clampInt(b.logo_width ?? header.logo_width, DEFAULT_BRANDING.logo_width, 20, 400);
  const logoHeight = clampInt(b.logo_height ?? header.logo_height, DEFAULT_BRANDING.logo_height, 16, 200);
  const logoMaxWidth = Math.max(
    logoWidth,
    clampInt(b.logo_max_width, DEFAULT_BRANDING.logo_max_width, 20, 500)
  );
  const logoMaxHeight = Math.max(
    logoHeight,
    clampInt(b.logo_max_height, DEFAULT_BRANDING.logo_max_height, 16, 240)
  );

  const logoDisplayMode: 'contain' | 'cover' =
    b.logo_display_mode === 'cover' ? 'cover' : 'contain';
  const logoAlignment: 'left' | 'center' | 'right' =
    b.logo_alignment === 'center' || b.logo_alignment === 'right' ? b.logo_alignment : 'left';

  const pickMediaUrl = (slot: 'main_logo' | 'admin_logo' | 'login_logo' | 'footer_logo' | 'favicon'): string => {
    if (overrides?.mediaUrls && Object.prototype.hasOwnProperty.call(overrides.mediaUrls, slot)) {
      return String(overrides.mediaUrls[slot] || '').trim();
    }
    return String(media[slot]?.url || '').trim();
  };

  const mainLogoUrl = pickMediaUrl('main_logo');
  const sidebarLogoUrl = pickMediaUrl('admin_logo') || mainLogoUrl;
  const loginLogoUrl = pickMediaUrl('login_logo') || mainLogoUrl;
  const footerLogoUrl = pickMediaUrl('footer_logo') || mainLogoUrl;
  const faviconUrl = pickMediaUrl('favicon');

  return {
    crmName,
    browserTabTitle,
    defaultPageTitle,
    loginPageTitle,
    tagline,
    logoWidth,
    logoHeight,
    logoMaxWidth,
    logoMaxHeight,
    logoDisplayMode,
    logoAlignment,
    mainLogoUrl,
    sidebarLogoUrl,
    loginLogoUrl,
    footerLogoUrl,
    faviconUrl,
  };
}

export function buildRouteTitle(route: string, branding: ResolvedBranding, loginRoute = '/login'): string {
  const clean = route.replace(/\/+$/, '') || '/';
  const normLogin = loginRoute.replace(/\/+$/, '') || '/login';

  if (
    clean === normLogin ||
    clean === '/login' ||
    clean === '/login.php' ||
    clean === '/admin/login'
  ) {
    return `${branding.loginPageTitle} | ${branding.browserTabTitle}`;
  }

  if (clean === '/admin' || clean === '/admin/dashboard' || clean === '/dashboard') {
    return `Dashboard | ${branding.browserTabTitle}`;
  }
  if (/^\/(?:admin\/)?enquiries\/\d+$/.test(clean)) {
    return `Enquiry Details | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/enquiries' || clean === '/enquiries') {
    return `Student Enquiries | ${branding.browserTabTitle}`;
  }
  if (/^\/(?:admin\/)?enrolments\/\d+$/.test(clean)) {
    return `Student Profile | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/enrolments' || clean === '/enrolments') {
    return `Student Enrolment | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/fees' || clean === '/fees') {
    return `Fee Management | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/coupons' || clean === '/coupons') {
    return `Coupons & Referrals | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/followups' || clean === '/followups') {
    return `Follow-ups | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/calendar' || clean === '/calendar') {
    return `Calendar | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/meetings' || clean === '/meetings') {
    return `Meetings | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/tasks' || clean === '/tasks') {
    return `Tasks & Reminders | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/templates' || clean === '/templates') {
    return `Templates & Rules | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/courses' || clean === '/courses') {
    return `Courses & Statuses | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/reports' || clean === '/reports') {
    return `Reports | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/staff-profiles' || clean === '/staff-profiles') {
    return `Multi-User Profile | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/settings' || clean === '/settings' || clean === '/admin/counsellors' || clean === '/counsellors') {
    return `Settings | ${branding.browserTabTitle}`;
  }
  if (clean === '/admin/diagnostics' || clean === '/diagnostics') {
    return `Database Diagnostics | ${branding.browserTabTitle}`;
  }

  if (clean.startsWith('/student-registration')) {
    return `Student Information Form | ${branding.browserTabTitle}`;
  }
  if (clean.startsWith('/admission-offer/')) {
    return `Course Enquiry | ${branding.browserTabTitle}`;
  }

  return branding.defaultPageTitle || branding.browserTabTitle || branding.crmName;
}

export function applyFavicon(faviconUrl?: string | null): void {
  if (typeof document === 'undefined') return;
  const href = String(faviconUrl || '').trim();
  const rels = ['icon', 'shortcut icon'];
  for (const rel of rels) {
    let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (href) {
      if (!link) {
        link = document.createElement('link');
        link.rel = rel;
        document.head.appendChild(link);
      }
      if (link.getAttribute('href') !== href) {
        link.href = href;
      }
    } else if (link) {
      link.remove();
    }
  }
}
