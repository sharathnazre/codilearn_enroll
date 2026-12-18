import React, { useEffect, useState } from 'react';
import { ArrowRight, UserCheck, X } from 'lucide-react';
import { todayIsoDate } from '../../utils/crmHelpers';

interface StaffOption {
  id: number;
  full_name: string;
  role_name: string;
  role_slug: string;
}

interface ReassignLeadModalProps {
  open: boolean;
  lead: {
    id: number;
    enquiry_code: string;
    full_name: string;
    status_name: string;
    current_owner_id?: number | null;
    current_owner_name?: string | null;
  } | null;
  staffOptions: StaffOption[];
  saving: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    enquiry_id: number;
    counsellor_id: number;
    assignment_date: string;
    remarks: string;
  }) => Promise<void>;
}

export const ReassignLeadModal: React.FC<ReassignLeadModalProps> = ({
  open,
  lead,
  staffOptions,
  saving,
  onClose,
  onConfirm,
}) => {
  const [targetId, setTargetId] = useState('');
  const [assignmentDate, setAssignmentDate] = useState(todayIsoDate());
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !lead) return;
    setError(null);
    const firstAlternate = staffOptions.find((s) => s.id !== lead.current_owner_id);
    setTargetId(firstAlternate ? String(firstAlternate.id) : staffOptions[0] ? String(staffOptions[0].id) : '');
    setAssignmentDate(todayIsoDate());
    setRemarks('');
  }, [lead, open, staffOptions]);

  if (!open || !lead) return null;

  const selectedStaff = staffOptions.find((s) => s.id === Number(targetId));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!targetId || Number(targetId) <= 0) {
      setError('Please choose a target staff member.');
      return;
    }
    if (lead.current_owner_id && Number(targetId) === lead.current_owner_id) {
      setError('Lead is already assigned to this staff member. Choose a different owner to reassign.');
      return;
    }
    await onConfirm({
      enquiry_id: lead.id,
      counsellor_id: Number(targetId),
      assignment_date: assignmentDate,
      remarks: remarks.trim(),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reassign-modal-title"
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
              <UserCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 id="reassign-modal-title" className="truncate text-base font-bold text-slate-900 dark:text-white">
                {lead.current_owner_id ? 'Reassign Lead Ownership' : 'Assign Lead'}
              </h3>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {lead.full_name} ({lead.enquiry_code})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reassign dialog"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Visual transition preview */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Current Owner</div>
              <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                {lead.current_owner_name || 'Unassigned'}
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
            <div className="min-w-0 flex-1 text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">New Owner</div>
              <div className="truncate font-semibold text-[var(--crm-primary)] dark:text-blue-300">
                {selectedStaff?.full_name || 'Select staff'}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-300">
            Current lead status (<strong>{lead.status_name}</strong>), historical notes, follow-ups, and activity owners are preserved intact.
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Assign / Reassign To
            </label>
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              required
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">Select active staff member</option>
              {staffOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({s.role_name})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Assignment Date
            </label>
            <input
              type="date"
              value={assignmentDate}
              onChange={(e) => setAssignmentDate(e.target.value)}
              required
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Reassignment Remarks (Optional)
            </label>
            <textarea
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              maxLength={255}
              placeholder="Reason for transfer or handoff instructions"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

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
              {saving ? 'Processing...' : lead.current_owner_id ? 'Confirm Reassignment' : 'Assign Lead'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
