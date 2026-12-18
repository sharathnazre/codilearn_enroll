import React, { useEffect, useState } from 'react';
import { Target, X } from 'lucide-react';
import type { StaffTargetConfig } from '../../types/crm';
import { todayIsoDate } from '../../utils/crmHelpers';

interface TargetFormModalProps {
  open: boolean;
  staffId: number;
  staffName: string;
  initialTarget?: StaffTargetConfig | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: Record<string, any>) => Promise<void>;
}

export const TargetFormModal: React.FC<TargetFormModalProps> = ({
  open,
  staffId,
  staffName,
  initialTarget,
  saving,
  onClose,
  onSubmit,
}) => {
  const currentMonth = todayIsoDate().slice(0, 7);
  const [periodType, setPeriodType] = useState<'monthly' | 'custom'>('monthly');
  const [month, setMonth] = useState(currentMonth);
  const [startDate, setStartDate] = useState(`${currentMonth}-01`);
  const [endDate, setEndDate] = useState(todayIsoDate());
  const [periodLabel, setPeriodLabel] = useState('');
  const [leadTarget, setLeadTarget] = useState('');
  const [enrolmentTarget, setEnrolmentTarget] = useState('');
  const [collectionTarget, setCollectionTarget] = useState('');
  const [followupTarget, setFollowupTarget] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (initialTarget) {
      setPeriodType(initialTarget.period_type || 'monthly');
      setMonth(initialTarget.start_date ? initialTarget.start_date.slice(0, 7) : currentMonth);
      setStartDate(initialTarget.start_date || `${currentMonth}-01`);
      setEndDate(initialTarget.end_date || todayIsoDate());
      setPeriodLabel(initialTarget.period_label || '');
      setLeadTarget(initialTarget.lead_assignment_target !== null ? String(initialTarget.lead_assignment_target) : '');
      setEnrolmentTarget(initialTarget.enrolment_target !== null ? String(initialTarget.enrolment_target) : '');
      setCollectionTarget(initialTarget.collection_target !== null ? String(initialTarget.collection_target) : '');
      setFollowupTarget(
        initialTarget.followup_completion_target !== null ? String(initialTarget.followup_completion_target) : ''
      );
      setIsEnabled(Boolean(initialTarget.is_enabled));
      setNotes(initialTarget.notes || '');
    } else {
      const m = todayIsoDate().slice(0, 7);
      setPeriodType('monthly');
      setMonth(m);
      setStartDate(`${m}-01`);
      setEndDate(todayIsoDate());
      setPeriodLabel('');
      setLeadTarget('');
      setEnrolmentTarget('');
      setCollectionTarget('');
      setFollowupTarget('');
      setIsEnabled(true);
      setNotes('');
    }
  }, [currentMonth, initialTarget, open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (
      leadTarget.trim() === '' &&
      enrolmentTarget.trim() === '' &&
      collectionTarget.trim() === '' &&
      followupTarget.trim() === ''
    ) {
      setFormError('Enter at least one optional target metric (leads, enrolments, collection, or follow-ups).');
      return;
    }

    if (periodType === 'custom' && (!startDate || !endDate || startDate > endDate)) {
      setFormError('Please provide a valid start and end date range.');
      return;
    }

    await onSubmit({
      id: initialTarget?.id || undefined,
      admin_id: staffId,
      period_type: periodType,
      month: periodType === 'monthly' ? month : undefined,
      start_date: periodType === 'custom' ? startDate : undefined,
      end_date: periodType === 'custom' ? endDate : undefined,
      period_label: periodLabel.trim(),
      lead_assignment_target: leadTarget.trim() === '' ? null : Number(leadTarget),
      enrolment_target: enrolmentTarget.trim() === '' ? null : Number(enrolmentTarget),
      collection_target: collectionTarget.trim() === '' ? null : Number(collectionTarget),
      followup_completion_target: followupTarget.trim() === '' ? null : Number(followupTarget),
      is_enabled: isEnabled,
      notes: notes.trim(),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="target-modal-title"
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[var(--crm-primary)] dark:bg-blue-950/40 dark:text-blue-300">
              <Target className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 id="target-modal-title" className="truncate text-base font-bold text-slate-900 dark:text-white">
                {initialTarget ? 'Edit Optional Staff Target' : 'Set Optional Staff Target'}
              </h3>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">{staffName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close target dialog"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Target Period Type
              </label>
              <select
                value={periodType}
                onChange={(e) => setPeriodType(e.target.value === 'custom' ? 'custom' : 'monthly')}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="monthly">Monthly Target</option>
                <option value="custom">Custom Date Range</option>
              </select>
            </div>

            {periodType === 'monthly' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Target Month
                </label>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  required
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Period Label (Optional)
                </label>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="e.g. Q4 Admission Drive"
                  maxLength={80}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {periodType === 'custom' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  required
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Lead Assignment Target (Optional)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={leadTarget}
                onChange={(e) => setLeadTarget(e.target.value)}
                placeholder="Leave blank if unset"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirmed Enrolment Target (Optional)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={enrolmentTarget}
                onChange={(e) => setEnrolmentTarget(e.target.value)}
                placeholder="Leave blank if unset"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Collection Target ₹ (Optional)
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={collectionTarget}
                onChange={(e) => setCollectionTarget(e.target.value)}
                placeholder="Leave blank if unset"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Follow-up Completion Target (Optional)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={followupTarget}
                onChange={(e) => setFollowupTarget(e.target.value)}
                placeholder="Leave blank if unset"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Target Notes (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={255}
              placeholder="Optional guidance or target context"
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[var(--crm-primary)]"
            />
            <span>Enable target tracking for this period</span>
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] rounded-lg bg-[var(--crm-primary)] px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              {saving ? 'Saving...' : initialTarget ? 'Update Target' : 'Save Target'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
