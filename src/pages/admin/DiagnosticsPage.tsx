import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  FileCode2,
  KeyRound,
  Play,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';

interface DiagnosticIssue {
  table: string;
  missing: string;
  expected: string;
  actual: string;
  recommended_action: string;
}

interface DiagnosticCheck {
  key?: string;
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
  issues?: DiagnosticIssue[];
}

export const DiagnosticsPanel: React.FC = () => {
  const { toast } = useApp();
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningTest, setRunningTest] = useState(false);
  const [testReport, setTestReport] = useState<any>(null);
  const [migrationPlan, setMigrationPlan] = useState<any>(null);
  const [migrationResult, setMigrationResult] = useState<any>(null);
  const [confirmTestLead, setConfirmTestLead] = useState(false);
  const [confirmMigration, setConfirmMigration] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDiagnosticsStatus();
      setStatus(res.data);
      if (res.data?.migration_plan) {
        setMigrationPlan(res.data.migration_plan);
      }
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
      if (res.data?.migration_plan) {
        setMigrationPlan(res.data.migration_plan);
      }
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

  const handlePreviewMigrationPlan = async () => {
    setRunningTest(true);
    try {
      const res = await api.previewMigrationPlan();
      setMigrationPlan(res.data);
      toast(
        'info',
        'Migration Plan Ready',
        res.data?.requires_migration
          ? `${res.data.pending_migrations?.length || 0} pending migration(s) detected.`
          : 'Database schema and indexes are up to date.'
      );
    } catch (err) {
      toast('error', 'Preview Failed', err instanceof Error ? err.message : 'Unable to generate migration plan');
    } finally {
      setRunningTest(false);
    }
  };

  const handleRunMigrations = async () => {
    setRunningTest(true);
    try {
      const res = await api.runDatabaseTest('run_migrations', true);
      setMigrationResult(res.data);
      setConfirmMigration(false);
      toast('success', 'Additive Migrations Applied', res.message);
      await loadStatus();
      const verifyRes = await api.runDatabaseTest('run_diagnostics');
      setTestReport(verifyRes.data);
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

  const privilegesAudit = testReport?.privileges || status?.privileges || null;
  const privilegesMap: Record<string, boolean> = privilegesAudit?.privileges || {};
  const runtimePermissions =
    testReport?.runtime_permissions ||
    privilegesAudit?.runtime_permissions ||
    status?.runtime_permissions ||
    null;
  const migrationPermissions =
    testReport?.migration_permissions ||
    privilegesAudit?.migration_permissions ||
    status?.migration_permissions ||
    null;
  const hpanelInstructions: string[] = privilegesAudit?.hpanel_instructions || [];
  const rawGrantsSanitized: string[] = privilegesAudit?.raw_grants_sanitized || [];

  const requiredTables: Array<{
    table: string;
    group?: string;
    exists: boolean;
    column_count?: number;
    index_count?: number;
  }> = status?.required_tables || [];

  const coreTables = requiredTables.filter((t) => t.group !== 'advanced');
  const advancedTables = requiredTables.filter((t) => t.group === 'advanced');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Database className="h-4 w-4 text-[var(--crm-primary)]" />
            Hostinger Live MariaDB / MySQL Diagnostics &amp; Schema Auditor
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Runs 11 read-only schema, runtime/migration privilege, and compatibility checks plus a rollback-only InnoDB write test on{' '}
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
            Run Live Diagnostics
          </button>
          <button
            type="button"
            disabled={runningTest}
            onClick={handlePreviewMigrationPlan}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            Preview Migration SQL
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

      {/* Connection & Server Metadata */}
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

      {/* Scoped Database Privileges Matrix (Separated: Runtime vs Migration) */}
      {(runtimePermissions || migrationPermissions || Object.keys(privilegesMap).length > 0) && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <KeyRound className="h-4 w-4 text-[var(--crm-primary)]" />
                Database User Permissions (Scoped to {privilegesAudit?.database || status?.configuration?.database || 'CRM DB'})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                CURRENT_USER(): {privilegesAudit?.current_user || status?.configuration?.username || '—'}
                {privilegesAudit?.session_user && privilegesAudit.session_user !== privilegesAudit.current_user
                  ? ` · Session USER(): ${privilegesAudit.session_user}`
                  : ''}
                {privilegesAudit?.active_role ? ` · Role: ${privilegesAudit.active_role}` : ''}
              </p>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Database-scoped only · No global privileges requested
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Runtime Permissions */}
            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    Runtime Permissions (Live CRM Operations)
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Verified via SHOW GRANTS, INFORMATION_SCHEMA &amp; rollback-only DML probe
                  </p>
                </div>
                <span
                  className={`font-mono-tabular text-xs font-bold shrink-0 ${
                    runtimePermissions?.pass ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {runtimePermissions?.status || (runtimePermissions?.pass ? 'PASS' : 'FAIL')}
                </span>
              </div>
              <div className="space-y-2">
                {(runtimePermissions?.required || ['SELECT', 'INSERT', 'UPDATE', 'DELETE']).map((priv: string) => {
                  const info = runtimePermissions?.privileges?.[priv];
                  const granted = info ? Boolean(info.granted) : Boolean(privilegesMap[priv]);
                  return (
                    <div
                      key={priv}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        granted
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                          : 'border-red-200 bg-red-50/70 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-mono-tabular font-semibold">
                        {granted ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <ShieldAlert className="h-3.5 w-3.5 text-red-600" />}
                        <span>{priv}</span>
                      </div>
                      <span className="text-[11px] opacity-85 truncate">
                        {granted ? info?.verification_method || 'Verified' : 'MISSING'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Migration Permissions */}
            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    Migration Permissions (Additive Schema Updates)
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Verified via MariaDB SHOW GRANTS &amp; INFORMATION_SCHEMA.SCHEMA_PRIVILEGES
                  </p>
                </div>
                <span
                  className={`font-mono-tabular text-xs font-bold shrink-0 ${
                    migrationPermissions?.pass ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {migrationPermissions?.status || (migrationPermissions?.pass ? 'PASS' : 'FAIL')}
                </span>
              </div>
              <div className="space-y-2">
                {(migrationPermissions?.required || ['CREATE', 'ALTER', 'INDEX']).map((priv: string) => {
                  const info = migrationPermissions?.privileges?.[priv];
                  const granted = info ? Boolean(info.granted) : Boolean(privilegesMap[priv]);
                  return (
                    <div
                      key={priv}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        granted
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                          : 'border-red-200 bg-red-50/70 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-mono-tabular font-semibold">
                        {granted ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <ShieldAlert className="h-3.5 w-3.5 text-red-600" />}
                        <span>{priv}</span>
                      </div>
                      <span className="text-[11px] opacity-85 truncate">
                        {granted ? info?.verification_method || 'Verified' : 'MISSING'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Exact Missing Permissions & Hostinger hPanel Remediation Instructions */}
          {hpanelInstructions.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <div className="font-bold mb-1.5">
                How to grant missing database-scoped privileges in Hostinger hPanel:
              </div>
              <ul className="space-y-1 list-none">
                {hpanelInstructions.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Sanitized SHOW GRANTS Inspector */}
          {rawGrantsSanitized.length > 0 && (
            <details className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/40">
              <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-300">
                Inspect Sanitized MariaDB SHOW GRANTS ({rawGrantsSanitized.length} grant line{rawGrantsSanitized.length === 1 ? '' : 's'})
              </summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all font-mono-tabular text-[11px] text-slate-700 dark:text-slate-300">
                {rawGrantsSanitized.join('\n')}
              </pre>
            </details>
          )}
        </div>
      )}

      {/* Individual 11-Point Diagnostic Results */}
      {testReport && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Individual Database Verification Results ({testReport.tested_at})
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
            {(testReport.checks as DiagnosticCheck[]).map((c, idx) => (
              <div key={c.key || idx} className="py-3 text-xs">
                <div className="flex items-start justify-between gap-4">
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
                  <span className={`font-mono-tabular font-bold shrink-0 ${c.status === 'PASS' ? 'text-emerald-600' : 'text-red-600'}`}>
                    {c.status}
                  </span>
                </div>

                {c.issues && c.issues.length > 0 && (
                  <div className="mt-2.5 sm:ml-6 overflow-x-auto rounded-lg border border-red-200 bg-red-50/40 dark:border-red-900/50 dark:bg-red-950/20">
                    <table className="w-full text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-red-200/70 text-red-900 dark:border-red-900/50 dark:text-red-300">
                          <th className="px-2.5 py-1.5 font-semibold">Table</th>
                          <th className="px-2.5 py-1.5 font-semibold">Missing / Issue</th>
                          <th className="px-2.5 py-1.5 font-semibold">Expected</th>
                          <th className="px-2.5 py-1.5 font-semibold">Actual</th>
                          <th className="px-2.5 py-1.5 font-semibold">Recommended Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-100 dark:divide-red-900/30">
                        {c.issues.map((iss, iIdx) => (
                          <tr key={iIdx}>
                            <td className="px-2.5 py-1.5 font-mono-tabular font-semibold">{iss.table}</td>
                            <td className="px-2.5 py-1.5 font-medium">{iss.missing}</td>
                            <td className="px-2.5 py-1.5 text-slate-700 dark:text-slate-300">{iss.expected}</td>
                            <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-400">{iss.actual}</td>
                            <td className="px-2.5 py-1.5 font-mono-tabular text-slate-800 dark:text-slate-200">{iss.recommended_action}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dry-Run Additive Migration Plan & Exact SQL Preview */}
      {migrationPlan && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Versioned Migration Status &amp; Dry-Run SQL Plan
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">{migrationPlan.backup_advisory}</p>
            </div>
            <span
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                migrationPlan.requires_migration
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
              }`}
            >
              {migrationPlan.requires_migration
                ? `${migrationPlan.pending_migrations?.length || 0} Pending Migration(s)`
                : 'Schema Up To Date'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs">
            <div>
              <h4 className="font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Applied Migrations ({migrationPlan.applied_migrations?.length || 0})
              </h4>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {(migrationPlan.applied_migrations || []).length === 0 ? (
                  <p className="p-3 text-slate-400">No migrations recorded in crm_migrations yet.</p>
                ) : (
                  migrationPlan.applied_migrations.map((m: any) => (
                    <div key={m.version} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono-tabular font-semibold text-slate-900 dark:text-white">{m.version}</div>
                        <div className="text-[11px] text-slate-500">{m.description}</div>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-emerald-600 shrink-0">{m.applied_at}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <h4 className="font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Pending Additive Migrations ({migrationPlan.pending_migrations?.length || 0})
              </h4>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {(migrationPlan.pending_migrations || []).length === 0 ? (
                  <p className="p-3 text-emerald-600">All versioned migrations are recorded.</p>
                ) : (
                  migrationPlan.pending_migrations.map((m: any) => (
                    <div key={m.version} className="px-3 py-2">
                      <div className="font-mono-tabular font-semibold text-amber-700 dark:text-amber-300">{m.version}</div>
                      <div className="text-[11px] text-slate-500">{m.description}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {migrationPlan.sql_statements && migrationPlan.sql_statements.length > 0 && (
            <div className="mt-4">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Exact Additive SQL Statements to Execute (Non-Destructive)
              </h4>
              <pre className="max-h-56 overflow-auto rounded-lg bg-slate-950 p-3 font-mono-tabular text-[11px] text-emerald-300">
                {migrationPlan.sql_statements.join('\n')}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Migration Execution Report + Before/After Summary */}
      {migrationResult?.migrations && migrationResult.migrations.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
            Migration Execution Report (Before vs After)
          </h3>

          {migrationResult.before_summary && migrationResult.after_summary && (
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="font-semibold text-slate-500 mb-1">Before Migration</div>
                <div>Total Tables: <strong>{migrationResult.before_summary.total_tables}</strong></div>
                <div>Missing Tables: <strong>{migrationResult.before_summary.missing_tables?.length || 0}</strong></div>
                <div>Missing Columns: <strong>{migrationResult.before_summary.missing_columns?.length || 0}</strong></div>
                <div>Missing Indexes: <strong>{migrationResult.before_summary.missing_indexes?.length || 0}</strong></div>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 dark:border-emerald-900 dark:bg-emerald-950/20">
                <div className="font-semibold text-emerald-700 dark:text-emerald-300 mb-1">After Migration</div>
                <div>Total Tables: <strong>{migrationResult.after_summary.total_tables}</strong></div>
                <div>Missing Tables: <strong>{migrationResult.after_summary.missing_tables?.length || 0}</strong></div>
                <div>Missing Columns: <strong>{migrationResult.after_summary.missing_columns?.length || 0}</strong></div>
                <div>Missing Indexes: <strong>{migrationResult.after_summary.missing_indexes?.length || 0}</strong></div>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <th className="py-2 pr-3">Version</th>
                  <th className="py-2 pr-3">Operation</th>
                  <th className="py-2 pr-3">Result</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {migrationResult.migrations.map((m: any) => (
                  <tr key={m.version}>
                    <td className="py-2 pr-3 font-mono-tabular whitespace-nowrap">{m.version}</td>
                    <td className="py-2 pr-3">{m.description}</td>
                    <td className={`py-2 pr-3 font-bold ${m.status === 'FAIL' ? 'text-red-600' : 'text-emerald-600'}`}>{m.status}</td>
                    <td className="py-2 text-slate-500">{m.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Full 37-Table Schema Inventory */}
      {status && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Required CRM Schema Tables ({status.required_tables_count - (status.missing_tables?.length || 0)}/
              {status.required_tables_count} Present · {status.total_tables_in_database} Total in DB)
            </h3>
            <span className="font-mono-tabular text-xs text-slate-500">
              install.lock: {status.install_locked ? 'LOCKED' : 'UNLOCKED'}
            </span>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-500 mb-2">Core CRM Tables ({coreTables.length})</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 text-xs">
              {coreTables.map((t) => (
                <div
                  key={t.table}
                  className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular dark:border-slate-800"
                  title={t.exists ? `${t.column_count ?? 0} cols, ${t.index_count ?? 0} indexes` : 'Missing'}
                >
                  <span className="truncate">{t.table}</span>
                  <span className={t.exists ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'}>
                    {t.exists ? 'OK' : 'MISS'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {advancedTables.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-2">Advanced CRM Module Tables ({advancedTables.length})</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 text-xs">
                {advancedTables.map((t) => (
                  <div
                    key={t.table}
                    className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular dark:border-slate-800"
                    title={t.exists ? `${t.column_count ?? 0} cols, ${t.index_count ?? 0} indexes` : 'Missing'}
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

          {status.extra_tables && status.extra_tables.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-1.5">
                Additional Existing Tables Preserved Untouched ({status.extra_tables.length})
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-mono-tabular text-slate-600 dark:text-slate-400">
                {status.extra_tables.map((et: string) => (
                  <span key={et} className="rounded bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                    {et}
                  </span>
                ))}
              </div>
            </div>
          )}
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
        title="Confirm Additive Schema Migration?"
        description="Have you exported a full backup of the database in Hostinger phpMyAdmin? This runs idempotent CREATE TABLE IF NOT EXISTS, ADD COLUMN, and ADD INDEX statements (up to v2026_12_15_0007). Existing tables, enquiries, payments, courses, and admin accounts are NEVER dropped, truncated, or overwritten."
        confirmLabel="Confirm & Apply Additive Migrations"
        loading={runningTest}
        onConfirm={handleRunMigrations}
        onCancel={() => setConfirmMigration(false)}
      />
    </div>
  );
};

export const DiagnosticsPage: React.FC = () => (
  <AdminLayout title="Database Diagnostics & Schema Audit" breadcrumb="Diagnostics">
    <DiagnosticsPanel />
  </AdminLayout>
);
