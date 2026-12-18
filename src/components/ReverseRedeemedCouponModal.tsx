import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Lock, Receipt, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { ApiError, api } from '../services/api';
import { RedemptionReversalImpact } from '../types/crm';
import { validateModerationReason } from '../utils/validation';

interface ReverseRedeemedCouponModalProps {
  isOpen: boolean;
  assignmentId?: number | null;
  invitationId?: number | null;
  enrolmentId?: number | null;
  couponCodeFallback?: string;
  studentNameFallback?: string;
  onClose: () => void;
  onSuccess: (message?: string) => void;
}

const formatInr = (val: number | undefined | null): string =>
  `₹${Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const ReverseRedeemedCouponModal: React.FC<ReverseRedeemedCouponModalProps> = ({
  isOpen,
  assignmentId,
  invitationId,
  enrolmentId,
  couponCodeFallback,
  studentNameFallback,
  onClose,
  onSuccess,
}) => {
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [impact, setImpact] = useState<RedemptionReversalImpact | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setReason('');
    setConfirmed(false);
    setFormError(null);
    setLoadError(null);
    setImpact(null);

    let cancelled = false;
    const fetchImpact = async () => {
      setLoadingImpact(true);
      try {
        const res =
          assignmentId && assignmentId > 0 && enrolmentId && enrolmentId > 0
            ? await api.previewAssignmentReversal(enrolmentId, assignmentId)
            : invitationId && invitationId > 0
            ? await api.previewInvitationReversal(invitationId)
            : null;
        if (!res) {
          throw new Error('Missing coupon assignment or invitation identifier.');
        }
        if (!cancelled) {
          setImpact(res.data.impact);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof ApiError
              ? err.message
              : err instanceof Error
              ? err.message
              : 'Unable to load redemption reversal impact summary.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingImpact(false);
        }
      }
    };

    fetchImpact();
    return () => {
      cancelled = true;
    };
  }, [isOpen, assignmentId, invitationId, enrolmentId]);

  if (!isOpen) return null;

  const couponCode = impact?.coupon_code || couponCodeFallback || 'COUPON';
  const blockedByPaymentPermission = Boolean(impact?.has_dependent_payments && !impact?.user_can_reverse_with_payments);
  const blockedByAlreadyReversed = Boolean(impact?.already_reversed || (impact && !impact.is_redeemed));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loadingImpact) return;

    if (blockedByPaymentPermission) {
      setFormError('Reversing a redeemed coupon with verified payments requires financial discount/fee adjustment permission.');
      return;
    }
    if (blockedByAlreadyReversed) {
      setFormError('This coupon redemption has already been reversed or revoked.');
      return;
    }

    const reasonCheck = validateModerationReason(reason, 'Reversal reason');
    if (!reasonCheck.valid) {
      setFormError(reasonCheck.error);
      return;
    }
    if (!confirmed) {
      setFormError('Please check the confirmation box to proceed with reversing this redeemed coupon.');
      return;
    }

    setFormError(null);
    setSubmitting(true);
    try {
      if (assignmentId && assignmentId > 0 && enrolmentId && enrolmentId > 0) {
        const res = await api.assignCouponToEnrolment({
          action: 'reverse_redeemed',
          enrolment_id: enrolmentId,
          assignment_id: assignmentId,
          reason: reasonCheck.reason,
          confirm_reversal: true,
        });
        onSuccess(res.message || 'Redeemed coupon reversed and student fee balance recalculated.');
      } else if (invitationId && invitationId > 0) {
        const res = await api.manageCouponInvitation({
          action: 'reverse_redeemed',
          invitation_id: invitationId,
          reason: reasonCheck.reason,
          confirm_reversal: true,
        });
        onSuccess(res.message || 'Redeemed coupon reversed and student fee balance recalculated.');
      } else {
        throw new Error('Missing coupon assignment or invitation identifier.');
      }
      onClose();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Could not reverse coupon redemption.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
              <RotateCcw className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Reverse Redeemed Coupon {couponCode}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {studentNameFallback ? `${studentNameFallback} · ` : ''}
                Controlled financial reversal with full audit trail &amp; fee recalculation
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800"
            aria-label="Close reversal dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {loadingImpact ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center text-slate-500 dark:border-slate-800 dark:bg-slate-950">
              Calculating fee impact and checking payment receipts...
            </div>
          ) : loadError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
              <div className="font-semibold">Unable to inspect reversal impact</div>
              <div className="mt-1">{loadError}</div>
            </div>
          ) : impact ? (
            <>
              {/* Financial Summary Grid */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular rounded border border-slate-300 bg-white px-2 py-0.5 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white">
                      {impact.coupon_code}
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{impact.coupon_name}</span>
                  </div>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                      impact.is_redeemed
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300'
                    }`}
                  >
                    Status: {impact.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-[11px] text-slate-500">Original Fee</div>
                    <div className="mt-0.5 font-mono-tabular font-semibold text-slate-900 dark:text-white">
                      {formatInr(impact.original_fee)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-2.5 dark:border-rose-900/50 dark:bg-rose-950/20">
                    <div className="text-[11px] text-rose-700 dark:text-rose-300">Discount Reversed</div>
                    <div className="mt-0.5 font-mono-tabular font-bold text-rose-700 dark:text-rose-300">
                      -{formatInr(impact.coupon_discount)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-[11px] text-slate-500">Current Final Payable</div>
                    <div className="mt-0.5 font-mono-tabular font-semibold text-slate-900 dark:text-white">
                      {formatInr(impact.current_final_payable)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-2.5 dark:border-amber-800 dark:bg-amber-950/30">
                    <div className="text-[11px] text-amber-800 dark:text-amber-300">Revised Final Payable</div>
                    <div className="mt-0.5 font-mono-tabular font-bold text-amber-900 dark:text-amber-200">
                      {formatInr(impact.projected_final_payable)}
                    </div>
                  </div>
                </div>

                {(impact.scholarship_discount > 0 || impact.other_discount > 0) && (
                  <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <span>
                      Valid non-coupon discounts remain preserved (
                      {impact.scholarship_discount > 0 ? `Scholarship: ${formatInr(impact.scholarship_discount)}` : ''}
                      {impact.scholarship_discount > 0 && impact.other_discount > 0 ? ' · ' : ''}
                      {impact.other_discount > 0 ? `Concession/Other: ${formatInr(impact.other_discount)}` : ''}
                      ).
                    </span>
                  </div>
                )}
              </div>

              {/* Payment & Receipt Dependency Alert Box */}
              {impact.has_dependent_payments && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <div className="flex items-start gap-2">
                    <Receipt className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <div className="space-y-1">
                      <div className="font-bold">
                        Verified Payment &amp; Receipt Dependency ({impact.verified_payment_count} receipt
                        {impact.verified_payment_count === 1 ? '' : 's'})
                      </div>
                      <p className="text-[11px] leading-relaxed">
                        Net Paid: <strong className="font-mono-tabular">{formatInr(impact.net_paid)}</strong>
                        {impact.receipt_numbers.length > 0 && (
                          <>
                            {' '}
                            · Receipts:{' '}
                            <span className="font-mono-tabular font-semibold">
                              {impact.receipt_numbers.join(', ')}
                            </span>
                          </>
                        )}
                      </p>
                      <p className="text-[11px] leading-relaxed">
                        Outstanding balance will update from{' '}
                        <strong className="font-mono-tabular">{formatInr(impact.current_outstanding)}</strong> to{' '}
                        <strong className="font-mono-tabular">{formatInr(impact.projected_outstanding)}</strong>
                        {impact.additional_amount_due > 0 && (
                          <>
                            {' '}
                            (<strong className="font-mono-tabular">+{formatInr(impact.additional_amount_due)}</strong>{' '}
                            additional balance due)
                          </>
                        )}
                        . Historical payment records and generated receipts will remain intact and unaltered.
                      </p>
                    </div>
                  </div>
                  {!impact.user_can_reverse_with_payments && (
                    <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-100 px-2.5 py-2 text-[11px] font-semibold text-rose-800 dark:border-rose-900 dark:bg-rose-950/70 dark:text-rose-200">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Your role cannot reverse a redeemed coupon when verified payments exist (requires fee discount or configuration permission).
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Single-use / quota notice */}
              <div
                className={`flex items-start gap-2 rounded-xl border p-3 text-[11px] ${
                  impact.is_single_use_restricted
                    ? 'border-sky-200 bg-sky-50/80 text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200'
                    : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{impact.single_use_notice}</span>
              </div>

              {blockedByAlreadyReversed && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] font-semibold text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>This coupon is currently "{impact.status}" and is not eligible for redemption reversal.</span>
                </div>
              )}

              {/* Mandatory Reason */}
              <div>
                <label className="mb-1 block font-semibold text-slate-800 dark:text-slate-200">
                  Audit Reversal Reason *
                </label>
                <textarea
                  rows={2}
                  required
                  disabled={submitting || blockedByPaymentPermission || blockedByAlreadyReversed}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Enter a clear financial audit reason (minimum 5 characters)..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[var(--crm-primary)] focus:outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              {/* Explicit Confirmation Checkbox */}
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                <input
                  type="checkbox"
                  disabled={submitting || blockedByPaymentPermission || blockedByAlreadyReversed}
                  checked={confirmed}
                  onChange={(e) => {
                    setConfirmed(e.target.checked);
                    if (formError) setFormError(null);
                  }}
                  className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                />
                <span>
                  I confirm reversing this redeemed coupon, preserving verified receipts, and updating the student&apos;s final payable amount and unpaid installments.
                </span>
              </label>

              {formError && (
                <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}
            </>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                loadingImpact ||
                Boolean(loadError) ||
                !impact ||
                blockedByPaymentPermission ||
                blockedByAlreadyReversed ||
                !confirmed
              }
              className="rounded-lg bg-rose-600 px-4 py-2 font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Reversing...' : 'Confirm Redemption Reversal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
