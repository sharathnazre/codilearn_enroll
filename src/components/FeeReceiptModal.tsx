import React, { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Printer, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { resolveBranding } from '../utils/branding';
import { api, ApiError } from '../services/api';

interface FeeReceiptModalProps {
  paymentId: number | null;
  onClose: () => void;
}

const fmtInr = (val: number | string | undefined | null) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const FeeReceiptModal: React.FC<FeeReceiptModalProps> = ({ paymentId, onClose }) => {
  const { publicBundle } = useApp();
  const branding = resolveBranding(publicBundle);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<any | null>(null);

  useEffect(() => {
    if (!paymentId) {
      setReceipt(null);
      return;
    }
    let mounted = true;
    setLoading(true);
    setError(null);
    api
      .getFeeReceipt(paymentId)
      .then((res) => {
        if (mounted) setReceipt(res.data.receipt || null);
      })
      .catch((err) => {
        if (mounted) setError(err instanceof ApiError ? err.message : 'Unable to load payment receipt.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [paymentId]);

  if (!paymentId) return null;

  const htmlReceiptUrl = api.buildFeeReceiptHtmlUrl(paymentId);
  const isOfficial = Boolean(receipt?.is_official_receipt);

  const itemDescription =
    receipt?.payment_type === 'Advance'
      ? 'Advance Fee Payment (Initial Admission Collection)'
      : receipt?.installment_title
      ? `Fee Payment — ${receipt.installment_title}`
      : receipt?.payment_type === 'Full'
      ? 'Full Course Fee Settlement'
      : 'Course Fee Installment / Payment';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 print:bg-white print:p-0">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90dvh] overflow-y-auto print:max-h-none print:border-none print:shadow-none print:bg-white print:text-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-slate-200 pb-3 dark:border-slate-800 print:hidden">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {receipt?.receipt_type_label || 'Fee Payment Receipt'}{' '}
            {receipt?.receipt_number ? `· ${receipt.receipt_number}` : ''}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {isOfficial && (
              <>
                <a
                  href={htmlReceiptUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Printable View
                </a>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <Printer className="h-3.5 w-3.5" /> Print / PDF
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt modal"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {loading ? (
          <p className="py-12 text-center text-xs text-slate-500">Generating payment receipt...</p>
        ) : error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        ) : receipt ? (
          <div className="mt-4 space-y-5 text-sm">
            {!isOfficial && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Provisional Record ({receipt.is_reversed ? 'Reversed' : receipt.verification_status})
                  </div>
                  <p className="mt-0.5">
                    Official printable receipts are only issued for Verified, non-reversed payments. Verify this payment
                    once gateway settlement is confirmed.
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4 dark:border-slate-700">
              <div>
                {(receipt.institute?.logo_url || branding.mainLogoUrl) && (
                  <img
                    src={receipt.institute?.logo_url || branding.mainLogoUrl}
                    alt={receipt.institute?.name || branding.crmName}
                    referrerPolicy="no-referrer"
                    style={{
                      maxWidth: `${branding.logoMaxWidth}px`,
                      maxHeight: `${branding.logoMaxHeight}px`,
                      objectFit: branding.logoDisplayMode,
                    }}
                    className="mb-2"
                  />
                )}
                <div className="text-lg font-bold text-slate-900 dark:text-white">
                  {receipt.institute?.name || branding.crmName}
                </div>
                {receipt.institute?.address && (
                  <div className="text-xs text-slate-500">{receipt.institute.address}</div>
                )}
                <div className="text-xs text-slate-500">
                  {[receipt.institute?.phone, receipt.institute?.email].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className="text-left sm:text-right">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {receipt.receipt_type_label || 'Official Fee Receipt'}
                </div>
                <div className="mt-0.5 font-mono-tabular text-base font-bold text-slate-900 dark:text-white">
                  {receipt.receipt_number}
                </div>
                <div className="text-xs text-slate-500">Payment Date: {receipt.payment_date}</div>
                {receipt.generated_at && (
                  <div className="text-[11px] text-slate-400">Generated: {receipt.generated_at}</div>
                )}
                <div className="mt-1 flex items-center justify-start sm:justify-end gap-1.5">
                  <span
                    className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                      receipt.is_reversed
                        ? 'bg-red-100 text-red-700'
                        : receipt.verification_status === 'Verified'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {receipt.is_reversed ? 'Reversed' : receipt.verification_status}
                  </span>
                  {receipt.payment_type && (
                    <span className="inline-block rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                      {receipt.payment_type}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
              <div>
                <div className="text-slate-500">Student Name</div>
                <div className="font-semibold text-slate-900 dark:text-white">{receipt.student?.full_name}</div>
                <div className="mt-1 text-slate-500">
                  Admission #: <span className="font-mono-tabular font-semibold">{receipt.student?.admission_number}</span>
                  {receipt.student?.enquiry_code ? (
                    <span className="ml-2">
                      · Enquiry #: <span className="font-mono-tabular font-semibold">{receipt.student.enquiry_code}</span>
                    </span>
                  ) : null}
                </div>
                <div className="text-slate-500">Mobile: {receipt.student?.mobile_number}</div>
              </div>
              <div className="sm:text-right">
                <div className="text-slate-500">Program / Course</div>
                <div className="font-semibold text-slate-900 dark:text-white">{receipt.student?.course_name}</div>
                {receipt.student?.batch_name && (
                  <div className="mt-1 text-slate-500">Batch: {receipt.student.batch_name}</div>
                )}
                <div className="text-slate-500">Received By: {receipt.received_by_name}</div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Description</th>
                    <th className="px-4 py-2.5 font-medium">Payment Method &amp; Ref</th>
                    <th className="px-4 py-2.5 text-right font-medium">Amount Received (INR)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">{itemDescription}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                      {receipt.payment_method}
                      {receipt.transaction_reference ? ` · Ref: ${receipt.transaction_reference}` : ''}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-sm font-bold text-slate-900 dark:text-white">
                      {fmtInr(receipt.amount)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rounded-lg bg-slate-50 p-4 text-xs space-y-1.5 dark:bg-slate-950">
              <div className="font-semibold text-slate-700 dark:text-slate-200 pb-1 border-b border-slate-200 dark:border-slate-800">
                Course Fee Breakdown &amp; Balance Summary
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Standard Course Fee</span>
                <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.course_fee)}</span>
              </div>
              {Number(receipt.fee_summary?.registration_fee || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Registration Fee</span>
                  <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.registration_fee)}</span>
                </div>
              )}
              {Number(receipt.fee_summary?.admission_fee || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Admission Fee</span>
                  <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.admission_fee)}</span>
                </div>
              )}
              {Number(receipt.fee_summary?.additional_charges || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Additional Charges</span>
                  <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.additional_charges)}</span>
                </div>
              )}
              {(Number(receipt.fee_summary?.scholarship_discount || 0) > 0 ||
                Number(receipt.fee_summary?.coupon_discount || 0) > 0 ||
                Number(receipt.fee_summary?.other_discount || 0) > 0) ? (
                <>
                  {Number(receipt.fee_summary?.scholarship_discount || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Scholarship Discount</span>
                      <span className="font-mono-tabular text-emerald-600">
                        - {fmtInr(receipt.fee_summary?.scholarship_discount)}
                      </span>
                    </div>
                  )}
                  {Number(receipt.fee_summary?.coupon_discount || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">
                        Coupon Discount
                        {receipt.applied_coupon?.coupon_code ? ` (${receipt.applied_coupon.coupon_code})` : ''}
                      </span>
                      <span className="font-mono-tabular text-emerald-600">
                        - {fmtInr(receipt.fee_summary?.coupon_discount)}
                      </span>
                    </div>
                  )}
                  {Number(receipt.fee_summary?.other_discount || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Other Authorized Discount</span>
                      <span className="font-mono-tabular text-emerald-600">
                        - {fmtInr(receipt.fee_summary?.other_discount)}
                      </span>
                    </div>
                  )}
                </>
              ) : (
                Number(receipt.fee_summary?.discount_amount || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      Discount
                      {receipt.applied_coupon?.coupon_code ? ` (Coupon: ${receipt.applied_coupon.coupon_code})` : ''}
                    </span>
                    <span className="font-mono-tabular text-emerald-600">- {fmtInr(receipt.fee_summary?.discount_amount)}</span>
                  </div>
                )
              )}
              {Number(receipt.fee_summary?.tax_amount || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Tax ({Number(receipt.fee_summary?.tax_percent || 0)}%)</span>
                  <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.tax_amount)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold dark:border-slate-800">
                <span className="text-slate-700 dark:text-slate-200">Total Final Course Fee</span>
                <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.final_payable)}</span>
              </div>
              {Number(receipt.fee_summary?.total_advance_paid || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Advance Paid</span>
                  <span className="font-mono-tabular text-indigo-600 dark:text-indigo-400">
                    {fmtInr(receipt.fee_summary?.total_advance_paid)}
                  </span>
                </div>
              )}
              {Number(receipt.fee_summary?.subsequent_paid || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Installment / Subsequent Paid</span>
                  <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.subsequent_paid)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">Cumulative Verified Paid</span>
                <span className="font-mono-tabular text-emerald-600 font-semibold">
                  {fmtInr(receipt.fee_summary?.total_paid)}
                </span>
              </div>
              {Number(receipt.fee_summary?.total_refunded || 0) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Refunded</span>
                  <span className="font-mono-tabular text-rose-600">
                    {fmtInr(receipt.fee_summary?.total_refunded)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold text-slate-900 dark:border-slate-800 dark:text-white">
                <span>Remaining Balance Due</span>
                <span className="font-mono-tabular">{fmtInr(receipt.fee_summary?.outstanding_balance)}</span>
              </div>
            </div>

            {receipt.notes && (
              <p className="text-xs text-slate-500">Remarks: {receipt.notes}</p>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};
