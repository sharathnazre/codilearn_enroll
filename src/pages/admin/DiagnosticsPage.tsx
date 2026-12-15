import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Database, Play, RefreshCw, ShieldAlert, Wrench } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';

export const DiagnosticsPanel: React.FC = () => {
  const { toast } = useApp();
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningTest, setRunningTest] = useState(false);
  const [testReport, setTestReport] = useState<any>(null);
  const [migrationReport, setMigrationReport] = useState<any[]>([]);
  const [confirmTestLead, setConfirmTestLead] = useState(false);
  const [confirmMigration, setConfirmMigration] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDiagnosticsStatus();
      setStatus(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to retrieve database diagnostics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleRunReadWriteTest = async () => {
    setRunningTest(true);
    try {
      const res = await api.runDatabaseTest('run_diagnostics');
      setTestReport(res.data);
      toast(
        res.data?.overall_status === 'PASS' ? 'success' : 'error',
        'Diagnostics Complete',
        res.message
      );
      loadStatus();
    } catch (err) {
      toast('error', 'Diagnostics Failed', err instanceof Error ? err.message : 'Error running test');
    } finally {
      setRunningTest(false);
    }
  };

  const handleRunMigrations = async () => {
    setRunningTest(true);
    try {
      const res = await api.runDatabaseTest('run_migrations', true);
      setMigrationReport(res.data?.migrations || []);
      setConfirmMigration(false);
      toast('success', 'Additive Migrations Applied', res.message);
      loadStatus();
    } catch (err) {
      toast('error', 'Migration Error', err instanceof Error ? err.message : 'Unable to run migrations');
    } finally {
      setRunningTest(false);
    }
  };

  const handleCreateTestEnquiry = async () => {
    setRunningTest(true);
    try {
      const res = await api.runDatabaseTest('create_test_enquiry');
      toast('success', 'Real Test Enquiry Committed', `Created ${res.data?.enquiry_code} in crm_enquiries`);
      setConfirmTestLead(false);
    } catch (err) {
      toast('error', 'Test Enquiry Failed', err instanceof Error ? err.message : 'Error creating test enquiry');
    } finally {
      setRunningTest(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Database className="h-4 w-4 text-[var(--crm-primary)]" />
            Hostinger Live MySQL / MariaDB Diagnostics
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Executes real PDO queries and transactional BEGIN → INSERT → SELECT → VERIFY → ROLLBACK checks on{' '}
            <code className="font-mono-tabular">crm_database_diagnostics</code>. Passwords are never exposed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningTest}
            onClick={handleRunReadWriteTest}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            Run Live Read/Write Test
          </button>
          <button
            type="button"
            disabled={runningTest}
            onClick={() => setConfirmMigration(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Wrench className="h-3.5 w-3.5" />
            Run Safe Additive Migrations
          </button>
          <button
            type="button"
            onClick={() => setConfirmTestLead(true)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
          >
            Commit Test Enquiry
          </button>
          <button
            type="button"
            onClick={loadStatus}
            disabled={loading}
            className="rounded-lg border border-slate-200 p-2 text-slate-600 dark:border-slate-700"
            aria-label="Refresh status"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {status && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Database Host', value: `${status.configuration.host}:${status.configuration.port}` },
            { label: 'Database Name', value: status.configuration.database },
            { label: 'Database Username', value: status.configuration.username },
            { label: 'Password Source', value: status.configuration.password_source },
            { label: 'Connection Status', value: status.connection_status },
            { label: 'Server Version', value: status.server_version },
            { label: 'Connection Latency', value: status.latency_ms !== null ? `${status.latency_ms} ms` : '—' },
            { label: 'Charset / PHP', value: `${status.charset} · PHP ${status.php_version}` },
          ].map((item) => (
            <div key={item.label} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs text-slate-500">{item.label}</div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white break-all">
                {item.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {testReport && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Live Transaction &amp; Permission Test Results
            </h3>
            <span
              className={`font-mono-tabular text-xs font-bold ${
                testReport.overall_status === 'PASS' ? 'text-emerald-600' : 'text-red-600'
              }`}
            >
              OVERALL: {testReport.overall_status}
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {testReport.checks.map((c: any, idx: number) => (
              <div key={idx} className="flex items-start justify-between gap-4 py-2.5 text-xs">
                <div className="flex items-start gap-2">
                  {c.status === 'PASS' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                    <div className="text-slate-600 dark:text-slate-400">{c.detail}</div>
                  </div>
                </div>
                <span className={`font-mono-tabular font-bold ${c.status === 'PASS' ? 'text-emerald-600' : 'text-red-600'}`}>
                  {c.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {migrationReport.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Migration Execution Report</h3>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <th className="py-2">Version</th>
                <th className="py-2">Operation</th>
                <th className="py-2">Result</th>
                <th className="py-2">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {migrationReport.map((m) => (
                <tr key={m.version}>
                  <td className="py-2 font-mono-tabular">{m.version}</td>
                  <td className="py-2">{m.description}</td>
                  <td className={`py-2 font-bold ${m.status === 'FAIL' ? 'text-red-600' : 'text-emerald-600'}`}>{m.status}</td>
                  <td className="py-2 text-slate-500">{m.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {status && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Required CRM Schema Tables ({status.required_tables_count - status.missing_tables.length}/
              {status.required_tables_count} Present · {status.total_tables_in_database} Total in DB)
            </h3>
            <span className="font-mono-tabular text-xs text-slate-500">
              install.lock: {status.install_locked ? 'LOCKED' : 'UNLOCKED'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 text-xs">
            {status.required_tables.map((t: any) => (
              <div
                key={t.table}
                className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular dark:border-slate-800"
              >
                <span className="truncate">{t.table}</span>
                <span className={t.exists ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'}>
                  {t.exists ? 'OK' : 'MISS'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmTestLead}
        title="Commit Explicit Real Test Enquiry?"
        description="This inserts and commits one clearly marked diagnostic record (TEST-...) into crm_enquiries to verify live production persistence. Proceed?"
        confirmLabel="Commit Test Record"
        loading={runningTest}
        onConfirm={handleCreateTestEnquiry}
        onCancel={() => setConfirmTestLead(false)}
      />

      <ConfirmDialog
        open={confirmMigration}
        title="Run Safe Additive Schema Migration?"
        description="This executes idempotent CREATE TABLE IF NOT EXISTS and additive ALTER TABLE statements (including v2026_12_15_0006 for meetings, sessions, tasks, templates, communication logs, lost reasons, and course attachments). Existing tables, enquiries, courses, and admin credentials are NEVER dropped, truncated, or overwritten."
        confirmLabel="Run Additive Migration"
        loading={runningTest}
        onConfirm={handleRunMigrations}
        onCancel={() => setConfirmMigration(false)}
      />
    </div>
  );
};

export const DiagnosticsPage: React.FC = () => (
  <AdminLayout title="Database Diagnostics" breadcrumb="Diagnostics">
    <DiagnosticsPanel />
  </AdminLayout>
);
