import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { FollowUpItem } from '../../types/crm';
import { formatDateOnly } from '../../utils/validation';

export const FollowupsPage: React.FC = () => {
  const { navigate, toast } = useApp();
  const [bucket, setBucket] = useState<'today' | 'overdue' | 'missed' | 'upcoming' | 'completed' | 'all'>('today');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [items, setItems] = useState<FollowUpItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [completeTarget, setCompleteTarget] = useState<FollowUpItem | null>(null);
  const [outcome, setOutcome] = useState('');
  const [rescheduleTarget, setRescheduleTarget] = useState<FollowUpItem | null>(null);
  const [newDate, setNewDate] = useState('');
  const [newTime, setNewTime] = useState('11:00');
  const [newNotes, setNewNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listFollowups({ bucket, priority: priorityFilter || undefined });
      setItems(res.data.items || []);
      if (res.data.counts) setCounts(res.data.counts);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load follow-ups.');
    } finally {
      setLoading(false);
    }
  }, [bucket, priorityFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completeTarget) return;
    setSaving(true);
    try {
      await api.completeFollowup(completeTarget.id, outcome.trim());
      toast('success', 'Follow-up Completed');
      setCompleteTarget(null);
      setOutcome('');
      load();
    } catch (err) {
      toast('error', 'Failed', err instanceof Error ? err.message : 'Unable to complete follow-up');
    } finally {
      setSaving(false);
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || !newDate) return;
    setSaving(true);
    try {
      await api.updateFollowup({
        id: rescheduleTarget.id,
        scheduled_date: newDate,
        scheduled_time: newTime,
        notes: newNotes,
        status: 'Pending',
      });
      toast('success', 'Follow-up Rescheduled');
      setRescheduleTarget(null);
      load();
    } catch (err) {
      toast('error', 'Failed', err instanceof Error ? err.message : 'Unable to reschedule');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout title="Follow-up Management" breadcrumb="Follow-ups">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
          {(['today', 'overdue', 'missed', 'upcoming', 'completed', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setBucket(tab)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                bucket === tab
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              {tab} {counts[tab] !== undefined ? `(${counts[tab]})` : ''}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">All Priorities</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
          <button
            type="button"
            onClick={() => navigate('/templates/')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            Retention Rules
          </button>
          <button
            type="button"
            onClick={() => navigate('/calendar/')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            Calendar View
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Mobile Card View */}
        <div className="divide-y divide-slate-100 dark:divide-slate-800 md:hidden">
          {loading ? (
            <div className="px-4 py-10 text-center text-sm text-slate-400">Loading follow-ups...</div>
          ) : items.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-400">
              No follow-ups in this queue. Schedule follow-ups from any enquiry detail page.
            </div>
          ) : (
            items.map((f) => (
              <div key={f.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/enquiries/${f.enquiry_id}`)}
                      className="text-left font-semibold text-slate-900 hover:text-[var(--crm-primary)] dark:text-white"
                    >
                      {f.full_name}
                    </button>
                    <div className="font-mono-tabular text-xs text-slate-500">
                      {f.enquiry_code} · {f.mobile_number}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {f.status}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-mono-tabular">
                    {formatDateOnly(f.scheduled_date)} · {f.scheduled_time || 'Anytime'}
                  </span>
                  <span>{f.followup_type}</span>
                  <span>{f.counsellor_name || 'Unassigned'}</span>
                </div>
                {(f.notes || f.outcome) && (
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {f.notes && <div>{f.notes}</div>}
                    {f.outcome && (
                      <div className="mt-0.5 text-emerald-700 dark:text-emerald-400">Outcome: {f.outcome}</div>
                    )}
                  </div>
                )}
                {f.status !== 'Completed' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setCompleteTarget(f)}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Complete
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRescheduleTarget(f);
                        setNewDate(f.scheduled_date);
                        setNewTime(f.scheduled_time || '11:00');
                        setNewNotes(f.notes || '');
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                    >
                      <Clock className="h-3.5 w-3.5" />
                      Reschedule
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                <th className="px-4 py-3 font-medium">Student &amp; Ref</th>
                <th className="px-3 py-3 font-medium">Schedule</th>
                <th className="px-3 py-3 font-medium">Channel</th>
                <th className="px-3 py-3 font-medium">Counsellor</th>
                <th className="px-3 py-3 font-medium">Notes / Outcome</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                    Loading follow-ups...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                    No follow-ups in this queue. Schedule follow-ups from any enquiry detail page.
                  </td>
                </tr>
              ) : (
                items.map((f) => (
                  <tr key={f.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/enquiries/${f.enquiry_id}`)}
                        className="font-medium text-slate-900 hover:text-[var(--crm-primary)] dark:text-white"
                      >
                        {f.full_name}
                      </button>
                      <div className="font-mono-tabular text-xs text-slate-500">
                        {f.enquiry_code} · {f.mobile_number}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono-tabular text-xs whitespace-nowrap">
                      <div>{formatDateOnly(f.scheduled_date)}</div>
                      <div className="text-slate-500">{f.scheduled_time || 'Anytime'}</div>
                    </td>
                    <td className="px-3 py-3 text-xs">{f.followup_type}</td>
                    <td className="px-3 py-3 text-xs">{f.counsellor_name || 'Unassigned'}</td>
                    <td className="px-3 py-3 text-xs max-w-xs">
                      <div>{f.notes || '—'}</div>
                      {f.outcome && (
                        <div className="mt-0.5 text-emerald-700 dark:text-emerald-400">Outcome: {f.outcome}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs font-medium">{f.status}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {f.status !== 'Completed' && (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setCompleteTarget(f)}
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Complete
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRescheduleTarget(f);
                              setNewDate(f.scheduled_date);
                              setNewTime(f.scheduled_time || '11:00');
                              setNewNotes(f.notes || '');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                          >
                            <Clock className="h-3.5 w-3.5" />
                            Reschedule
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Complete Modal */}
      {completeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Complete Follow-up</h2>
            <p className="mt-1 text-xs text-slate-500">
              {completeTarget.full_name} ({completeTarget.enquiry_code})
            </p>
            <form onSubmit={handleComplete} className="mt-4 space-y-3">
              <textarea
                rows={3}
                required
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                placeholder="Summarize call outcome or student decision..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCompleteTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">
                  {saving ? 'Saving...' : 'Mark Complete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Modal */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
              <Calendar className="h-4 w-4 text-[var(--crm-primary)]" />
              Reschedule Follow-up
            </h2>
            <form onSubmit={handleReschedule} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="date"
                  required
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="time"
                  value={newTime}
                  onChange={(e) => setNewTime(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <textarea
                rows={2}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRescheduleTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-sm font-semibold text-white">
                  {saving ? 'Updating...' : 'Save Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
