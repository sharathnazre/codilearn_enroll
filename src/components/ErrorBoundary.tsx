import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    // Preserve error details in browser console for production diagnostics
    console.error('[Student Enquiry CRM] Uncaught render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 py-12 text-slate-800 dark:bg-slate-950 dark:text-slate-200">
          <div className="w-full max-w-lg rounded-xl border border-red-200 bg-white p-8 shadow-sm dark:border-red-900/60 dark:bg-slate-900">
            <div className="flex items-center gap-3 text-red-700 dark:text-red-400">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h1 className="text-lg font-bold">Student Enquiry CRM — Display Recovery</h1>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              The page encountered an unexpected client error while rendering. Your backend data and
              database records are unaffected.
            </p>
            <div className="mt-4 rounded-lg bg-slate-100 px-3.5 py-2.5 font-mono text-xs text-slate-700 break-words dark:bg-slate-950 dark:text-slate-300">
              {this.state.errorMessage}
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
              >
                <RefreshCw className="h-4 w-4" />
                Reload CRM
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
