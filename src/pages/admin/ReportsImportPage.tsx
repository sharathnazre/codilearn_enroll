import React, { useState } from 'react';
import { Download, FileSpreadsheet, FileText, Upload } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import { parseCsvText } from '../../utils/validation';

const TARGET_FIELDS = [
  { key: 'full_name', label: 'Full Name (Required)' },
  { key: 'mobile_number', label: 'Mobile Number (Required)' },
  { key: 'whatsapp_number', label: 'WhatsApp Number' },
  { key: 'email', label: 'Email Address' },
  { key: 'profile_type', label: 'Profile Type (Student / Working Professional)' },
  { key: 'course_interests', label: 'Course Interests (Comma-separated)' },
  { key: 'source_name', label: 'Enquiry Source' },
  { key: 'preferred_training_mode', label: 'Training Mode' },
  { key: 'preferred_location', label: 'Preferred Location' },
  { key: 'additional_message', label: 'Additional Message' },
];

export const ReportsImportPage: React.FC = () => {
  const { hasPermission, toast } = useApp();

  // Export filters
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [completionFilter, setCompletionFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');

  // CSV Import state
  const [filename, setFilename] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'update' | 'create'>('skip');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    total: number;
    imported: number;
    skipped: number;
    failed: number;
    errors: Array<{ row: number; error: string }>;
  } | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFilename(file.name);
    setImportResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const parsed = parseCsvText(text);
      setCsvHeaders(parsed.headers);
      setCsvRows(parsed.rows);

      // Auto-guess column mappings from header text
      const autoMap: Record<string, string> = {};
      parsed.headers.forEach((h) => {
        const low = h.toLowerCase();
        if (low.includes('name') && !autoMap.full_name) autoMap.full_name = h;
        else if ((low.includes('mobile') || low.includes('phone')) && !autoMap.mobile_number) autoMap.mobile_number = h;
        else if (low.includes('whatsapp') && !autoMap.whatsapp_number) autoMap.whatsapp_number = h;
        else if (low.includes('email') && !autoMap.email) autoMap.email = h;
        else if (low.includes('profile') && !autoMap.profile_type) autoMap.profile_type = h;
        else if (low.includes('course') && !autoMap.course_interests) autoMap.course_interests = h;
        else if (low.includes('source') && !autoMap.source_name) autoMap.source_name = h;
        else if (low.includes('mode') && !autoMap.preferred_training_mode) autoMap.preferred_training_mode = h;
        else if (low.includes('location') && !autoMap.preferred_location) autoMap.preferred_location = h;
      });
      setColumnMap(autoMap);
    };
    reader.readAsText(file);
  };

  const handleRunImport = async () => {
    if (!columnMap.full_name || !columnMap.mobile_number) {
      toast('error', 'Mapping Required', 'Map at least Full Name and Mobile Number columns before importing.');
      return;
    }

    const mappedRows = csvRows.map((row) => {
      const obj: Record<string, string> = {};
      TARGET_FIELDS.forEach((tf) => {
        const csvHeader = columnMap[tf.key];
        if (!csvHeader) return;
        const idx = csvHeaders.indexOf(csvHeader);
        if (idx >= 0) obj[tf.key] = row[idx] || '';
      });
      return obj;
    });

    setImporting(true);
    try {
      const res = await api.importCsvRows({
        filename: filename || 'enquiries.csv',
        duplicate_strategy: duplicateStrategy,
        rows: mappedRows,
      });
      setImportResult(res.data);
      toast('success', 'CSV Import Complete', res.message);
    } catch (err) {
      toast('error', 'Import Failed', err instanceof ApiError ? err.message : 'Unable to import CSV');
    } finally {
      setImporting(false);
    }
  };

  const buildUrl = (fmt: 'csv' | 'pdf' | 'xlsx') =>
    api.buildExportUrl(fmt, {
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      status: statusFilter || undefined,
      completion: completionFilter || undefined,
      source: sourceFilter || undefined,
    });

  return (
    <AdminLayout title="Reports, Exports & CSV Import" breadcrumb="Reports">
      <div className="space-y-6">
        {/* Export Reports Panel */}
        {hasPermission('reports.export') && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Export Filtered Enquiry Reports</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Generate real MySQL reports in UTF-8 CSV, branded PDF (Dompdf), or multi-sheet Excel XLSX (PhpSpreadsheet).
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="block text-xs font-medium mb-1">From Date</label>
                <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">To Date</label>
                <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status</label>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                  <option value="">All Statuses</option>
                  {['New', 'Contacted', 'Interested', 'Follow-up Required', 'Counselling Scheduled', 'Converted', 'Not Interested', 'Lost', 'New - Incomplete'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Completion</label>
                <select value={completionFilter} onChange={(e) => setCompletionFilter(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                  <option value="">All</option>
                  <option value="Complete">Complete</option>
                  <option value="Partial">Incomplete</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Source</label>
                <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                  <option value="">All Sources</option>
                  {['Website', 'Instagram', 'Facebook', 'WhatsApp', 'Google Ads', 'Google Search', 'Referral', 'Direct Walk-in', 'Phone Call', 'Other'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <a
                href={buildUrl('csv')}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
              >
                <Download className="h-4 w-4" />
                Download CSV
              </a>
              <a
                href={buildUrl('xlsx')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                Download Excel (.xlsx)
              </a>
              <a
                href={buildUrl('pdf')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <FileText className="h-4 w-4 text-red-600" />
                Download Branded PDF
              </a>
            </div>
          </div>
        )}

        {/* CSV Import Wizard */}
        {hasPermission('reports.import') && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Import Enquiries via CSV</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Upload a CSV file, map columns to CRM fields, choose duplicate mobile handling, and persist validated leads into Hostinger MySQL.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
                <Upload className="h-4 w-4 text-[var(--crm-primary)]" />
                <span>{filename || 'Choose CSV File (.csv)'}</span>
                <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
              </label>

              {csvRows.length > 0 && (
                <span className="font-mono-tabular text-xs text-slate-500">
                  {csvRows.length} data rows detected · {csvHeaders.length} columns
                </span>
              )}
            </div>

            {csvHeaders.length > 0 && (
              <div className="mt-6 space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">1. Map CSV Columns</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {TARGET_FIELDS.map((tf) => (
                      <div key={tf.key}>
                        <label className="block text-xs font-medium mb-1">{tf.label}</label>
                        <select
                          value={columnMap[tf.key] || ''}
                          onChange={(e) => setColumnMap({ ...columnMap, [tf.key]: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="">-- Ignore --</option>
                          {csvHeaders.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">2. Preview First 5 Rows</h3>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                          {csvHeaders.map((h) => (
                            <th key={h} className="px-3 py-2 font-medium">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {csvRows.slice(0, 5).map((r, rIdx) => (
                          <tr key={rIdx}>
                            {csvHeaders.map((_, cIdx) => (
                              <td key={cIdx} className="px-3 py-2">{r[cIdx] || ''}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div>
                    <label className="block text-xs font-medium mb-1">Duplicate Mobile Number Handling</label>
                    <select
                      value={duplicateStrategy}
                      onChange={(e) => setDuplicateStrategy(e.target.value as any)}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="skip">Skip existing mobile numbers (Recommended)</option>
                      <option value="update">Update existing enquiry record</option>
                      <option value="create">Create new enquiry record anyway</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleRunImport}
                    className="rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {importing ? 'Importing into MySQL...' : `Import ${csvRows.length} Rows`}
                  </button>
                </div>
              </div>
            )}

            {importResult && (
              <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Import Summary: {importResult.imported} Imported · {importResult.skipped} Skipped · {importResult.failed} Failed
                </div>
                {importResult.errors.length > 0 && (
                  <ul className="mt-2 max-h-40 overflow-y-auto space-y-1 text-red-700 dark:text-red-400">
                    {importResult.errors.map((er, idx) => (
                      <li key={idx}>Row {er.row}: {er.error}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
