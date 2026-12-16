import React, { useEffect, useState } from 'react';
import { ExternalLink, Printer, X } from 'lucide-react';
import { api, ApiError } from '../services/api';

interface FeeReceiptModalProps {
  paymentId: number | null;
  onClose: () => void;
}

export const FeeReceiptModal: React.FC<FeeReceiptModalProps> = ({ paymentId, onClose }) => {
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 print:bg-white print:p-0">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[92vh] overflow-y-auto print:max-h-none print:border-none print:shadow-none print:bg-white print:text-slate-900">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800 print:hidden">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Fee Payment Receipt {receipt?.receipt_number ? `· ${receipt.receipt_number}` : ''}
          </h3>
          <div className="flex items-center gap-2">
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
          <p className="py-12 text-center text-xs text-slate-500">Generating official receipt...</p>
        ) : error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        ) : receipt ? (
          <div className="mt-4 space-y-5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4 dark:border-slate-700">
              <div>
                {receipt.institute?.logo_url && (
                  <img
                    src={receipt.institute.logo_url}
                    alt={receipt.institute.name}
                    referrerPolicy="no-referrer"
                    className="mb-2 h-10 object-contain"
                  />
                )}
                <div className="text-lg font-bold text-slate-900 dark:text-white">
                  {receipt.institute?.name || 'CodiLearn Institute'}
                </div>
                {receipt.institute?.address && (
                  <div className="text-xs text-slate-500">{receipt.institute.address}</div>
                )}
                <div className="text-xs text-slate-500">
                  {[receipt.institute?.phone, receipt.institute?.email].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Official Fee Receipt
                </div>
                <div className="mt-0.5 font-mono-tabular text-base font-bold text-slate-900 dark:text-white">
                  {receipt.receipt_number}
                </div>
                <div className="text-xs text-slate-500">Date: {receipt.payment_date}</div>
                <span
                  className={`mt-1 inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                    receipt.is_reversed
                      ? 'bg-red-100 text-red-700'
                      : receipt.verification_status === 'Verified'
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {receipt.verification_status}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
              <div>
                <div className="text-slate-500">Student Name</div>
                <div className="font-semibold text-slate-900 dark:text-white">{receipt.student?.full_name}</div>
                <div className="mt-1 text-slate-500">
                  Admission #: <span className="font-mono-tabular font-semibold">{receipt.student?.admission_number}</span>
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

            <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Description</th>
                    <th className="px-4 py-2.5 font-medium">Payment Method &amp; Ref</th>
                    <th className="px-4 py-2.5 text-right font-medium">Amount (INR)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-4 py-3 font-medium">Course Tuition / Fee Installment</td>
                    <td className="px-4 py-3">
                      {receipt.payment_method}
                      {receipt.transaction_reference ? ` · Ref: ${receipt.transaction_reference}` : ''}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular font-bold text-slate-900 dark:text-white">
                      ₹{Number(receipt.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rounded-lg bg-slate-50 p-4 text-xs space-y-1.5 dark:bg-slate-950">
              <div className="flex justify-between">
                <span className="text-slate-500">Total Final Course Fee</span>
                <span className="font-mono-tabular">
                  ₹{Number(receipt.fee_summary?.final_payable || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Cumulative Verified Paid</span>
                <span className="font-mono-tabular text-emerald-600 font-semibold">
                  ₹{Number(receipt.fee_summary?.total_paid || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
                <span>Remaining Balance Due</span>
                <span className="font-mono-tabular">
                  ₹{Number(receipt.fee_summary?.outstanding_balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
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
