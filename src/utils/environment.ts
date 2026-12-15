/**
 * Strict Runtime Environment Detection:
 * Separates Google AI Studio Static Preview from Hostinger Production (https://codilearn.com/enroll/).
 *
 * Rules:
 * - Hostinger production (codilearn.com, www.codilearn.com, any non-preview host, or PHP-injected __CRM_CONFIG__)
 *   MUST NEVER enter Static Preview Mode.
 * - Google AI Studio Preview (*.run.app, *.aistudio.google.com, *.googleusercontent.com, *.web.app)
 *   and local Vite dev (localhost / 127.0.0.1 without PHP backend) are classified as 'preview'.
 */

export type RuntimeEnvironment = 'preview' | 'production';

export const PRODUCTION_APP_URL = 'https://codilearn.com/enroll';
export const PRODUCTION_API_URL = 'https://codilearn.com/enroll/backend/api';

const PREVIEW_HOST_SUFFIXES = [
  '.run.app',
  '.aistudio.google.com',
  '.googleusercontent.com',
  '.web.app',
  '.firebaseapp.com',
];

export function detectRuntimeEnvironment(): RuntimeEnvironment {
  if (typeof window === 'undefined') {
    return 'production';
  }

  // If PHP index.php injected runtime config, we are unambiguously running on the PHP server
  if (window.__CRM_CONFIG__?.appUrl) {
    return 'production';
  }

  const host = (window.location?.hostname || '').toLowerCase();
  const bareHost = host.replace(/^www\./, '');

  // Explicit production domain lock: codilearn.com is NEVER Static Preview Mode
  if (bareHost === 'codilearn.com') {
    return 'production';
  }

  // Local Vite dev server or Google AI Studio preview hosts
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    PREVIEW_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return 'preview';
  }

  // Any other real custom domain defaults to production
  return 'production';
}

export function isStaticPreviewEnvironment(): boolean {
  return detectRuntimeEnvironment() === 'preview';
}

export function isHostingerProductionEnvironment(): boolean {
  return detectRuntimeEnvironment() === 'production';
}
