import React, { useState } from 'react';
import { ArrowLeft, KeyRound, Lock, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import {
  api,
  ApiError,
  getApiBase,
  getCsrfToken,
  getDashboardPath,
  getLoginPath,
} from '../services/api';

export const AdminLoginPage: React.FC = () => {
  const { navigate, setUser, apiAvailable, dbConnected, previewMode, apiWarning, refreshAuth, toast, publicBundle } = useApp();
  const [mode, setMode] = useState<'login' | 'reset-request' | 'reset-confirm'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const instituteName = publicBundle.settings.general?.institute_name || 'Student Enquiry CRM';

  const ensureCsrfReady = async () => {
    if (!getCsrfToken()) {
      await api.authStatus();
    }
  };

  const handleRetryConnection = async () => {
    setRetrying(true);
    setError(null);
    try {
      await refreshAuth();
    } finally {
      setRetrying(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (previewMode) {
      return;
    }

    if (!identifier.trim() || !password) {
      setError('Enter your username or email and password.');
      return;
    }

    setLoading(true);
    try {
      await ensureCsrfReady();
      const res = await api.login(identifier.trim(), password);
      setUser(res.data.user);
      toast('success', 'Signed In', `Welcome back, ${res.data.user.full_name}`);
      navigate(res.data.redirect_path || getDashboardPath(), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.isPreviewMode) {
        await refreshAuth();
      } else {
        setError(err instanceof ApiError ? err.message : 'Sign-in failed. Please verify your credentials and try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (previewMode) return;
    setLoading(true);
    try {
      await ensureCsrfReady();
      const res = await api.requestPasswordReset(resetEmail.trim());
      setInfo(res.message);
      setMode('reset-confirm');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to process password reset.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (previewMode) return;
    setLoading(true);
    try {
      await ensureCsrfReady();
      const res = await api.confirmPasswordReset(resetToken.trim(), newPassword);
      setInfo(res.message);
      setMode('login');
      setPassword('');
      navigate(res.data?.redirect_path || getLoginPath(), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update password.');
    } finally {
      setLoading(false);
    }
  };

  // Show at most ONE status banner above the form (never duplicate warnings)
  const showPreviewBanner = previewMode;
  const showActionError = !showPreviewBanner && Boolean(error);
  const showApiDiagnostic = !showPreviewBanner && !showActionError && (!apiAvailable || !dbConnected || Boolean(apiWarning));

  return (
    <div className="min-h-screen flex flex-col justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
      <div className="mx-auto w-full max-w-md">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Public Enquiry Page
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--crm-primary)]">
              <ShieldCheck className="h-4 w-4" />
              <span>{instituteName}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
              {mode === 'login'
                ? 'Administrator Sign In'
                : mode === 'reset-request'
                ? 'Reset Administrator Password'
                : 'Confirm Password Reset'}
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {mode === 'login'
                ? 'Authenticate with your Hostinger MySQL CRM credentials.'
                : 'Protected by rate limiting and expiring SHA-256 reset tokens.'}
            </p>
          </div>

          {showPreviewBanner && (
            <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <strong>Static Preview Mode:</strong> This preview serves only the React frontend and does not run PHP 8.2+ or Hostinger MariaDB. Deploy to{' '}
              <code className="font-mono-tabular">https://codilearn.com/enroll/</code> to sign in against the live PHP API.
            </div>
          )}

          {showActionError && (
            <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          {showApiDiagnostic && (
            <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs leading-relaxed text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 space-y-2">
              <div>
                <strong>{!apiAvailable ? 'Hostinger PHP API Connection Error:' : 'Hostinger MariaDB Connection Issue:'}</strong>{' '}
                {apiWarning || `Unable to verify ${getApiBase()}/health.php and ${getApiBase()}/auth/status.php.`}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="font-mono-tabular text-[11px] opacity-80 truncate">
                  API: {getApiBase()}
                </span>
                <button
                  type="button"
                  onClick={handleRetryConnection}
                  disabled={retrying}
                  className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
                >
                  <RefreshCw className={`h-3 w-3 ${retrying ? 'animate-spin' : ''}`} />
                  {retrying ? 'Checking...' : 'Retry API'}
                </button>
              </div>
            </div>
          )}

          {info && (
            <div className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              {info}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="admin_ident" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                  Username or Email
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="admin_ident"
                    type="text"
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="superadmin or admin@codilearn.com"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="admin_pass" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="admin_pass"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || previewMode}
                className="w-full rounded-lg bg-[var(--crm-btn-bg)] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--crm-primary-hover)] disabled:opacity-60"
              >
                {loading ? 'Signing in...' : previewMode ? 'Available on Hostinger Deployment' : 'Sign In to CRM'}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setInfo(null);
                    setMode('reset-request');
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-[var(--crm-primary)] dark:text-slate-400"
                >
                  Forgot password?
                </button>
              </div>
            </form>
          )}

          {mode === 'reset-request' && (
            <form onSubmit={handleResetRequest} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                  Administrator Email
                </label>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="admin@codilearn.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={loading || previewMode}
                className="w-full rounded-lg bg-[var(--crm-btn-bg)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-60"
              >
                {loading ? 'Processing...' : 'Request Reset Token'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('login');
                }}
                className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400"
              >
                Return to Sign In
              </button>
            </form>
          )}

          {mode === 'reset-confirm' && (
            <form onSubmit={handleResetConfirm} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                  Reset Token
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste reset token"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm font-mono-tabular text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                  New Password (min 8 characters)
                </label>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={loading || previewMode}
                className="w-full rounded-lg bg-[var(--crm-btn-bg)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-60"
              >
                {loading ? 'Updating...' : 'Update Password'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('login');
                }}
                className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400"
              >
                Back to Sign In
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
