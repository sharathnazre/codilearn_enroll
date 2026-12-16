import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  CreditCard,
  Edit3,
  ExternalLink,
  FileText,
  History,
  IndianRupee,
  Printer,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type {
  EnrolmentDetailBundle,
  EnrolmentDocument,
  EnrolmentStatusType,
  FeeAdjustment,
  PaymentRecord,
  RefundRecord,
} from '../../types/crm';
import { formatDateOnly, formatDateTime } from '../../utils/validation';
import { todayIsoDate } from '../../utils/crmHelpers';
import { FeeReceiptModal } from '../../components/FeeReceiptModal';

interface StudentProfilePageProps {
  enrolmentId: number;
}

const VALID_STATUSES: EnrolmentStatusType[] = [
  'Admission Pending',
  'Enrolled',
  'Active',
  'On Hold',
  'Completed',
  'Dropped Out',
  'Cancelled',
];

const PAYMENT_METHODS = ['UPI', 'Bank Transfer', 'Cash', 'Card', 'Payment Gateway', 'Cheque'] as const;

export const StudentProfilePage: React.FC<StudentProfilePageProps> = ({ enrolmentId }) => {
  const { navigate, user, hasPermission, toast } = useApp();
  const [bundle, setBundle] = useState<EnrolmentDetailBundle | null>(null);
  const [staff, setStaff] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'fees' | 'adjustments' | 'documents' | 'timeline'>('overview');

  // Receipt Modal
  const [receiptPaymentId, setReceiptPaymentId] = useState<number | null>(null);

  // Edit Profile Modal
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    full_name: '',
    mobile_number: '',
    email: '',
    alternate_phone: '',
    address: '',
    batch_name: '',
    duration_label: '',
    training_mode: 'Hybrid' as 'Online' | 'Offline' | 'Hybrid',
    start_date: '',
    end_date: '',
    counsellor_admin_id: '',
    trainer_admin_id: '',
    enrolment_status: 'Enrolled' as EnrolmentStatusType,
    remarks: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Record Payment Modal
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [payMethod, setPayMethod] = useState<(typeof PAYMENT_METHODS)[number]>('UPI');
  const [payTxRef, setPayTxRef] = useState('');
  const [payInstallmentId, setPayInstallmentId] = useState('');
  const [payGatewayVerified, setPayGatewayVerified] = useState(true);
  const [payNotes, setPayNotes] = useState('');
  const [savingPay, setSavingPay] = useState(false);

  // Reverse / Verify Payment state
  const [reverseTarget, setReverseTarget] = useState<PaymentRecord | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [verifyTarget, setVerifyTarget] = useState<PaymentRecord | null>(null);
  const [verifyTxRef, setVerifyTxRef] = useState('');

  // Installment Schedule Modal
  const [instOpen, setInstOpen] = useState(false);
  const [instPlanMode, setInstPlanMode] = useState<'auto' | 'custom'>('auto');
  const [instAutoCount, setInstAutoCount] = useState(2);
  const [instStartDate, setInstStartDate] = useState(todayIsoDate());
  const [instCustomRows, setInstCustomRows] = useState<Array<{ title: string; amount_due: string; due_date: string }>>([]);
  const [savingInst, setSavingInst] = useState(false);

  // Discount / Adjustment Form
  const [adjType, setAdjType] = useState<'Fixed Discount' | 'Percentage Discount' | 'Scholarship' | 'Concession'>('Fixed Discount');
  const [adjValue, setAdjValue] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjAutoApprove, setAdjAutoApprove] = useState(true);
  const [savingAdj, setSavingAdj] = useState(false);

  // Refund Form
  const [refAmount, setRefAmount] = useState('');
  const [refMethod, setRefMethod] = useState('Bank Transfer');
  const [refTxRef, setRefTxRef] = useState('');
  const [refReason, setRefReason] = useState('');
  const [refAutoProcess, setRefAutoProcess] = useState(false);
  const [savingRef, setSavingRef] = useState(false);

  // Document Upload Form
  const [docType, setDocType] = useState<EnrolmentDocument['document_type']>('ID Proof');
  const [docTitle, setDocTitle] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Follow-up Form (when enquiry_id exists)
  const [fuDate, setFuDate] = useState('');
  const [fuTime, setFuTime] = useState('11:00');
  const [fuType, setFuType] = useState('Call');
  const [fuNotes, setFuNotes] = useState('');
  const [savingFu, setSavingFu] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, staffRes] = await Promise.all([
        api.viewEnrolment(enrolmentId),
        api.listUsers(true).catch(() => null),
      ]);
      const data: EnrolmentDetailBundle = res.data;
      setBundle(data);
      if (staffRes?.data?.users) setStaff(staffRes.data.users);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load student profile.');
    } finally {
      setLoading(false);
    }
  }, [enrolmentId]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const en = bundle?.enrolment;
  const ctx = bundle?.permissions_context;
  const fee = bundle?.fee_account;
  const isTrainer = user?.role_slug === 'trainer';

  const openEditModal = () => {
    if (!en) return;
    setEditForm({
      full_name: en.full_name || '',
      mobile_number: en.mobile_number || '',
      email: en.email || '',
      alternate_phone: en.alternate_phone || '',
      address: en.address || '',
      batch_name: en.batch_name || '',
      duration_label: en.duration_label || '',
      training_mode: en.training_mode || 'Hybrid',
      start_date: en.start_date || '',
      end_date: en.end_date || '',
      counsellor_admin_id: en.counsellor_admin_id ? String(en.counsellor_admin_id) : '',
      trainer_admin_id: en.trainer_admin_id ? String(en.trainer_admin_id) : '',
      enrolment_status: en.enrolment_status || 'Enrolled',
      remarks: en.remarks || '',
    });
    setEditOpen(true);
  };

  const handleStatusChange = async (newStatus: EnrolmentStatusType) => {
    if (!en) return;
    try {
      await api.saveEnrolment({ action: 'update', id: en.id, enrolment_status: newStatus });
      toast('success', 'Status Updated', `Enrolment status set to ${newStatus}`);
      loadProfile();
    } catch (err) {
      toast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Unable to update status.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!en) return;
    setSavingEdit(true);
    try {
      const payload = isTrainer
        ? {
            action: 'update',
            id: en.id,
            batch_name: editForm.batch_name.trim(),
            start_date: editForm.start_date || null,
            end_date: editForm.end_date || null,
            enrolment_status: editForm.enrolment_status,
            remarks: editForm.remarks.trim(),
          }
        : {
            action: 'update',
            id: en.id,
            ...editForm,
            counsellor_admin_id: editForm.counsellor_admin_id ? Number(editForm.counsellor_admin_id) : null,
            trainer_admin_id: editForm.trainer_admin_id ? Number(editForm.trainer_admin_id) : null,
          };
      await api.saveEnrolment(payload);
      toast('success', 'Student Profile Updated');
      setEditOpen(false);
      loadProfile();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Unable to save profile.');
    } finally {
      setSavingEdit(false);
    }
  };

  const openPaymentModal = (installmentId?: number, suggestedAmount?: number) => {
    const out = Number(fee?.outstanding_balance || 0);
    setPayAmount(suggestedAmount && suggestedAmount > 0 ? String(suggestedAmount) : out > 0 ? String(out) : '');
    setPayDate(todayIsoDate());
    setPayMethod('UPI');
    setPayTxRef('');
    setPayInstallmentId(installmentId ? String(installmentId) : '');
    setPayGatewayVerified(true);
    setPayNotes('');
    setPayOpen(true);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fee) return;
    setSavingPay(true);
    try {
      const res = await api.recordPayment({
        student_fee_id: fee.id,
        amount: Number(payAmount),
        payment_date: payDate,
        payment_method: payMethod,
        transaction_reference: payTxRef.trim(),
        installment_id: payInstallmentId ? Number(payInstallmentId) : undefined,
        gateway_verified: payMethod === 'Payment Gateway' ? payGatewayVerified : true,
        notes: payNotes.trim(),
      });
      toast('success', 'Payment Recorded', `Receipt #${res.data.receipt_number}`);
      setPayOpen(false);
      loadProfile();
      if (res.data?.payment_id && res.data?.verification_status === 'Verified') {
        setReceiptPaymentId(res.data.payment_id);
      }
    } catch (err) {
      toast('error', 'Payment Failed', err instanceof ApiError ? err.message : 'Could not record payment.');
    } finally {
      setSavingPay(false);
    }
  };

  const handleVerifyPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyTarget) return;
    try {
      await api.verifyPayment(verifyTarget.id, verifyTxRef.trim());
      toast('success', 'Payment Verified');
      setVerifyTarget(null);
      setVerifyTxRef('');
      loadProfile();
    } catch (err) {
      toast('error', 'Verify Failed', err instanceof ApiError ? err.message : 'Could not verify payment.');
    }
  };

  const handleReversePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    try {
      await api.reversePayment(reverseTarget.id, reverseReason.trim());
      toast('success', 'Payment Reversed', 'Outstanding fee balance updated.');
      setReverseTarget(null);
      setReverseReason('');
      loadProfile();
    } catch (err) {
      toast('error', 'Reversal Failed', err instanceof ApiError ? err.message : 'Could not reverse payment.');
    }
  };

  const openInstallmentModal = () => {
    if (!fee) return;
    const existing = bundle?.installments || [];
    if (existing.length > 0) {
      setInstCustomRows(
        existing.map((i) => ({
          title: i.title,
          amount_due: String(i.amount_due),
          due_date: i.due_date,
        }))
      );
    } else {
      setInstCustomRows([
        { title: 'Installment 1', amount_due: String(fee.final_payable), due_date: todayIsoDate() },
      ]);
    }
    setInstPlanMode('auto');
    setInstAutoCount(2);
    setInstStartDate(en?.admission_date || todayIsoDate());
    setInstOpen(true);
  };

  const handleSaveInstallments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fee) return;
    setSavingInst(true);
    try {
      const payload =
        instPlanMode === 'auto'
          ? { student_fee_id: fee.id, count: instAutoCount, start_date: instStartDate }
          : {
              student_fee_id: fee.id,
              installment_plan: 'Custom',
              installments: instCustomRows.map((r, idx) => ({
                installment_number: idx + 1,
                title: r.title.trim() || `Installment ${idx + 1}`,
                amount_due: Number(r.amount_due || 0),
                due_date: r.due_date,
              })),
            };
      await api.saveInstallments(payload);
      toast('success', 'Installment Schedule Updated');
      setInstOpen(false);
      loadProfile();
    } catch (err) {
      toast('error', 'Schedule Error', err instanceof ApiError ? err.message : 'Could not save installment schedule.');
    } finally {
      setSavingInst(false);
    }
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fee) return;
    setSavingAdj(true);
    try {
      await api.saveFeeAdjustment({
        action: 'request',
        student_fee_id: fee.id,
        adjustment_type: adjType,
        input_value: Number(adjValue),
        reason: adjReason.trim(),
        auto_approve: adjAutoApprove,
      });
      setAdjValue('');
      setAdjReason('');
      toast('success', adjAutoApprove ? 'Discount Applied' : 'Discount Submitted for Approval');
      loadProfile();
    } catch (err) {
      toast('error', 'Discount Failed', err instanceof ApiError ? err.message : 'Could not save discount.');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleAdjustmentDecision = async (adj: FeeAdjustment, action: 'approve' | 'reject') => {
    try {
      await api.saveFeeAdjustment({ action, id: adj.id });
      toast('success', action === 'approve' ? 'Discount Approved' : 'Discount Rejected');
      loadProfile();
    } catch (err) {
      toast('error', 'Action Failed', err instanceof ApiError ? err.message : 'Unable to update adjustment.');
    }
  };

  const handleCreateRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fee) return;
    setSavingRef(true);
    try {
      await api.saveFeeRefund({
        action: 'request',
        student_fee_id: fee.id,
        amount: Number(refAmount),
        refund_method: refMethod,
        transaction_reference: refTxRef.trim(),
        reason: refReason.trim(),
        auto_process: refAutoProcess,
      });
      setRefAmount('');
      setRefTxRef('');
      setRefReason('');
      toast('success', refAutoProcess ? 'Refund Processed' : 'Refund Requested');
      loadProfile();
    } catch (err) {
      toast('error', 'Refund Failed', err instanceof ApiError ? err.message : 'Could not submit refund.');
    } finally {
      setSavingRef(false);
    }
  };

  const handleRefundDecision = async (ref: RefundRecord, action: 'approve' | 'process' | 'reject') => {
    try {
      await api.saveFeeRefund({ action, id: ref.id });
      toast('success', 'Refund Updated');
      loadProfile();
    } catch (err) {
      toast('error', 'Action Failed', err instanceof ApiError ? err.message : 'Unable to update refund.');
    }
  };

  const handleUploadDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !en) return;
    if (file.size > 10 * 1024 * 1024) {
      toast('error', 'File Too Large', 'Student documents must be 10 MB or smaller.');
      return;
    }
    setUploadingDoc(true);
    try {
      await api.uploadEnrolmentDocument(en.id, file, docType, docTitle.trim());
      setDocTitle('');
      toast('success', 'Document Uploaded');
      loadProfile();
    } catch (err) {
      toast('error', 'Upload Failed', err instanceof ApiError ? err.message : 'Unable to upload document.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDeleteDoc = async (docId: number) => {
    try {
      await api.deleteEnrolmentDocument(docId);
      toast('success', 'Document Deleted');
      loadProfile();
    } catch (err) {
      toast('error', 'Delete Failed', err instanceof ApiError ? err.message : 'Unable to delete document.');
    }
  };

  const handleScheduleFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!en?.enquiry_id || !fuDate) return;
    setSavingFu(true);
    try {
      await api.createFollowup({
        enquiry_id: en.enquiry_id,
        scheduled_date: fuDate,
        scheduled_time: fuTime,
        followup_type: fuType,
        notes: fuNotes.trim(),
        counsellor_admin_id: en.counsellor_admin_id || undefined,
      });
      setFuDate('');
      setFuNotes('');
      toast('success', 'Follow-up Scheduled');
      loadProfile();
    } catch (err) {
      toast('error', 'Follow-up Error', err instanceof ApiError ? err.message : 'Could not schedule follow-up.');
    } finally {
      setSavingFu(false);
    }
  };

  const trainers = staff.filter((s) => s.role_slug === 'trainer' || s.role_slug === 'admin' || s.role_slug === 'super_admin');

  return (
    <AdminLayout
      title={en ? `${en.full_name} · ${en.admission_number}` : 'Student Profile'}
      breadcrumb="Enrolments / Profile"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/enrolments/')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> All Enrolments
          </button>
          {en?.enquiry_id && (
            <button
              type="button"
              onClick={() => navigate(`/enquiries/${en.enquiry_id}`)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Origin Enquiry <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
          {(ctx?.can_edit_profile || ctx?.can_edit_status) && (
            <button
              type="button"
              onClick={openEditModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <Edit3 className="h-3.5 w-3.5" /> {isTrainer ? 'Update Progress' : 'Edit Profile'}
            </button>
          )}
          {ctx?.can_collect_fees && fee && Number(fee.outstanding_balance) > 0 && (
            <button
              type="button"
              onClick={() => openPaymentModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <IndianRupee className="h-3.5 w-3.5" /> Collect Payment
            </button>
          )}
        </div>
      }
    >
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-slate-900">
          Loading student profile...
        </div>
      ) : error || !bundle || !en ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error || 'Student enrolment not found.'}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Header Summary Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="rounded bg-blue-50 px-2.5 py-1 font-mono-tabular text-xs font-bold text-[var(--crm-primary)] dark:bg-blue-950/40">
                    {en.admission_number}
                  </span>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">{en.full_name}</h2>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span>{en.course_name}</span>
                  <span>· {en.training_mode}</span>
                  {en.batch_name && <span>· Batch: {en.batch_name}</span>}
                  <span>· Admitted {formatDateOnly(en.admission_date)}</span>
                  <span className="font-mono-tabular">· {en.mobile_number}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {ctx?.can_view_fees && fee && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-right dark:border-slate-800 dark:bg-slate-950">
                    <div className="text-[11px] text-slate-500">Fee Status: <strong className="text-slate-900 dark:text-white">{fee.fee_status}</strong></div>
                    <div className="font-mono-tabular text-xs font-bold text-slate-900 dark:text-white">
                      Due ₹{Number(fee.outstanding_balance || 0).toLocaleString('en-IN')} / ₹{Number(fee.final_payable || 0).toLocaleString('en-IN')}
                    </div>
                  </div>
                )}

                {ctx?.can_edit_status ? (
                  <select
                    value={en.enrolment_status}
                    onChange={(e) => handleStatusChange(e.target.value as EnrolmentStatusType)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                  >
                    {VALID_STATUSES.filter((st) => st !== 'Cancelled' || hasPermission('enrolments.delete')).map((st) => (
                      <option key={st} value={st}>
                        Status: {st}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
                    {en.enrolment_status}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Section Tabs */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit dark:bg-slate-800">
            {[
              { id: 'overview', label: 'Overview', show: true },
              { id: 'fees', label: 'Fees & Installments', show: Boolean(ctx?.can_view_fees) },
              { id: 'adjustments', label: 'Discounts & Refunds', show: Boolean(ctx?.can_view_fees) },
              { id: 'documents', label: `Documents (${bundle.documents.length})`, show: true },
              { id: 'timeline', label: 'Comms, Follow-ups & Audit', show: true },
            ]
              .filter((t) => t.show)
              .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id as any)}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    activeTab === t.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {t.label}
                </button>
              ))}
          </div>

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Personal &amp; Contact Details</h3>
                <dl className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-slate-500">Full Name</dt>
                    <dd className="font-semibold text-slate-900 dark:text-white">{en.full_name}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Mobile Number</dt>
                    <dd className="font-mono-tabular font-semibold">{en.mobile_number}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Email</dt>
                    <dd>{en.email || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Alternate Phone</dt>
                    <dd className="font-mono-tabular">{en.alternate_phone || '—'}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-500">Address</dt>
                    <dd>{en.address || '—'}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Course, Batch &amp; Academic Assignment</h3>
                <dl className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-slate-500">Course</dt>
                    <dd className="font-semibold text-slate-900 dark:text-white">{en.course_name}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Batch / Cohort</dt>
                    <dd>{en.batch_name || 'Not assigned'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Training Mode &amp; Duration</dt>
                    <dd>{en.training_mode} · {en.duration_label || en.course_duration || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Schedule Dates</dt>
                    <dd>{en.start_date || '—'} to {en.end_date || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Assigned Counsellor</dt>
                    <dd>{en.counsellor_name || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Assigned Trainer</dt>
                    <dd>{en.trainer_name || 'Unassigned'}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-500">Remarks</dt>
                    <dd className="whitespace-pre-wrap">{en.remarks || 'No remarks.'}</dd>
                  </div>
                </dl>
              </div>
            </div>
          )}

          {/* TAB 2: FEES & INSTALLMENTS */}
          {activeTab === 'fees' && ctx?.can_view_fees && (
            <div className="space-y-6">
              {!fee ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                  No fee ledger record found for this enrolment.
                </div>
              ) : (
                <>
                  {/* Breakdown KPI Cards */}
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Course + Extras</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold">
                        ₹{(Number(fee.course_fee) + Number(fee.registration_fee) + Number(fee.admission_fee) + Number(fee.additional_charges)).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Disc: -₹{Number(fee.discount_amount).toLocaleString('en-IN')} · Tax: +₹{Number(fee.tax_amount).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Final Payable</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-slate-900 dark:text-white">
                        ₹{Number(fee.final_payable).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-slate-400">{fee.installment_plan}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Verified Paid</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-emerald-600">
                        ₹{Number(fee.total_paid).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-slate-400">Refunded: ₹{Number(fee.total_refunded).toLocaleString('en-IN')}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Outstanding Due</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-red-600">
                        ₹{Number(fee.outstanding_balance).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-slate-400">{fee.fee_status}</div>
                    </div>
                    <div className="col-span-2 sm:col-span-1 flex flex-col justify-center gap-2">
                      {ctx.can_collect_fees && Number(fee.outstanding_balance) > 0 && (
                        <button
                          type="button"
                          onClick={() => openPaymentModal()}
                          className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          + Record Payment
                        </button>
                      )}
                      {ctx.can_collect_fees && (
                        <button
                          type="button"
                          onClick={openInstallmentModal}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Configure Installments
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Installments Table */}
                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Installment Schedule</h3>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                          <th className="py-2 font-medium">#</th>
                          <th className="py-2 font-medium">Installment</th>
                          <th className="py-2 font-medium">Due Date</th>
                          <th className="py-2 text-right font-medium">Amount Due</th>
                          <th className="py-2 text-right font-medium">Paid</th>
                          <th className="py-2 font-medium pl-3">Status</th>
                          {ctx.can_collect_fees && <th className="py-2 text-right font-medium">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {bundle.installments.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center text-slate-400">
                              No installment schedule rows configured yet.
                            </td>
                          </tr>
                        ) : (
                          bundle.installments.map((inst) => {
                            const rem = Math.max(0, Number(inst.amount_due) - Number(inst.amount_paid));
                            return (
                              <tr key={inst.id}>
                                <td className="py-2.5 font-mono-tabular">{inst.installment_number}</td>
                                <td className="py-2.5 font-medium text-slate-900 dark:text-white">{inst.title}</td>
                                <td className="py-2.5 font-mono-tabular">{formatDateOnly(inst.due_date)}</td>
                                <td className="py-2.5 text-right font-mono-tabular">₹{Number(inst.amount_due).toLocaleString('en-IN')}</td>
                                <td className="py-2.5 text-right font-mono-tabular text-emerald-600">₹{Number(inst.amount_paid).toLocaleString('en-IN')}</td>
                                <td className="py-2.5 pl-3">
                                  <span
                                    className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                      inst.status === 'Paid'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : inst.status === 'Overdue'
                                        ? 'bg-red-50 text-red-700'
                                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {inst.status}
                                  </span>
                                </td>
                                {ctx.can_collect_fees && (
                                  <td className="py-2.5 text-right">
                                    {rem > 0.01 && Number(fee.outstanding_balance) > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => openPaymentModal(inst.id, Math.min(rem, Number(fee.outstanding_balance)))}
                                        className="font-semibold text-[var(--crm-primary)] hover:underline"
                                      >
                                        Pay ₹{rem.toLocaleString('en-IN')}
                                      </button>
                                    )}
                                  </td>
                                )}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Payments History Table */}
                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Payment Transactions &amp; Receipts</h3>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                          <th className="py-2 font-medium">Receipt #</th>
                          <th className="py-2 font-medium">Date</th>
                          <th className="py-2 font-medium">Method / Ref</th>
                          <th className="py-2 text-right font-medium">Amount</th>
                          <th className="py-2 pl-3 font-medium">Verification</th>
                          <th className="py-2 text-right font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {bundle.payments.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-slate-400">
                              No fee payments recorded yet.
                            </td>
                          </tr>
                        ) : (
                          bundle.payments.map((p) => (
                            <tr key={p.id} className={p.is_reversed ? 'opacity-60' : ''}>
                              <td className="py-2.5 font-mono-tabular font-bold text-slate-900 dark:text-white">{p.receipt_number}</td>
                              <td className="py-2.5 font-mono-tabular">{formatDateOnly(p.payment_date)}</td>
                              <td className="py-2.5">
                                <div>{p.payment_method}</div>
                                {p.transaction_reference && <div className="font-mono-tabular text-[11px] text-slate-400">{p.transaction_reference}</div>}
                              </td>
                              <td className="py-2.5 text-right font-mono-tabular font-bold">₹{Number(p.amount).toLocaleString('en-IN')}</td>
                              <td className="py-2.5 pl-3">
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    p.verification_status === 'Verified'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : p.verification_status === 'Pending Verification'
                                      ? 'bg-amber-50 text-amber-700'
                                      : 'bg-red-50 text-red-700'
                                  }`}
                                >
                                  {p.verification_status}
                                </span>
                              </td>
                              <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setReceiptPaymentId(p.id)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                                >
                                  <Printer className="h-3 w-3" /> Receipt
                                </button>
                                {ctx.can_collect_fees && p.verification_status === 'Pending Verification' && !p.is_reversed && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVerifyTarget(p);
                                      setVerifyTxRef(p.transaction_reference || '');
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-emerald-200 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50"
                                  >
                                    <ShieldCheck className="h-3 w-3" /> Verify
                                  </button>
                                )}
                                {ctx.can_collect_fees && !p.is_reversed && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReverseTarget(p);
                                      setReverseReason('');
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50"
                                  >
                                    <RotateCcw className="h-3 w-3" /> Reverse
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: DISCOUNTS & REFUNDS */}
          {activeTab === 'adjustments' && ctx?.can_view_fees && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Discounts & Scholarships */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Discounts, Scholarships &amp; Concessions</h3>
                {ctx.can_manage_discounts && fee && (
                  <form onSubmit={handleCreateAdjustment} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="grid grid-cols-2 gap-2.5">
                      <select
                        value={adjType}
                        onChange={(e) => setAdjType(e.target.value as any)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="Fixed Discount">Fixed Discount (INR)</option>
                        <option value="Percentage Discount">Percentage Discount (%)</option>
                        <option value="Scholarship">Scholarship (INR)</option>
                        <option value="Concession">Concession (INR)</option>
                      </select>
                      <input
                        type="number"
                        required
                        min="0.01"
                        step="0.01"
                        value={adjValue}
                        onChange={(e) => setAdjValue(e.target.value)}
                        placeholder={adjType === 'Percentage Discount' ? 'Percent %' : 'Amount INR'}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <input
                      required
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      placeholder="Reason / justification (required)..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={adjAutoApprove}
                          onChange={(e) => setAdjAutoApprove(e.target.checked)}
                        />
                        Approve &amp; apply immediately
                      </label>
                      <button
                        type="submit"
                        disabled={savingAdj}
                        className="rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-1.5 font-semibold text-white disabled:opacity-50"
                      >
                        {savingAdj ? 'Saving...' : 'Submit Adjustment'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {bundle.adjustments.length === 0 ? (
                    <p className="py-6 text-center text-slate-400">No discounts or scholarships recorded.</p>
                  ) : (
                    bundle.adjustments.map((adj) => (
                      <div key={adj.id} className="py-3 flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {adj.adjustment_type} · ₹{Number(adj.calculated_amount).toLocaleString('en-IN')}
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">{adj.reason}</div>
                          <div className="text-[11px] text-slate-400">
                            Requested by {adj.requested_by_name || 'Admin'} · {formatDateTime(adj.created_at)}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                              adj.status === 'Approved'
                                ? 'bg-emerald-50 text-emerald-700'
                                : adj.status === 'Rejected'
                                ? 'bg-red-50 text-red-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {adj.status}
                          </span>
                          {ctx.can_manage_discounts && adj.status === 'Pending' && (
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleAdjustmentDecision(adj, 'approve')}
                                className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdjustmentDecision(adj, 'reject')}
                                className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Refunds */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Fee Refunds</h3>
                {ctx.can_manage_refunds && fee && Number(fee.total_paid) > Number(fee.total_refunded) && (
                  <form onSubmit={handleCreateRefund} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="number"
                        required
                        min="0.01"
                        step="0.01"
                        value={refAmount}
                        onChange={(e) => setRefAmount(e.target.value)}
                        placeholder="Refund INR"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                      />
                      <select
                        value={refMethod}
                        onChange={(e) => setRefMethod(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900"
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <input
                        value={refTxRef}
                        onChange={(e) => setRefTxRef(e.target.value)}
                        placeholder="Ref / UTR"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <input
                      required
                      value={refReason}
                      onChange={(e) => setRefReason(e.target.value)}
                      placeholder="Refund reason (required)..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={refAutoProcess}
                          onChange={(e) => setRefAutoProcess(e.target.checked)}
                        />
                        Mark Processed immediately
                      </label>
                      <button
                        type="submit"
                        disabled={savingRef}
                        className="rounded-lg bg-slate-900 px-3.5 py-1.5 font-semibold text-white disabled:opacity-50 dark:bg-blue-600"
                      >
                        {savingRef ? 'Submitting...' : 'Create Refund'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {bundle.refunds.length === 0 ? (
                    <p className="py-6 text-center text-slate-400">No refund requests recorded.</p>
                  ) : (
                    bundle.refunds.map((ref) => (
                      <div key={ref.id} className="py-3 flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            ₹{Number(ref.amount).toLocaleString('en-IN')} · {ref.refund_method}
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">{ref.reason}</div>
                          <div className="text-[11px] text-slate-400">
                            By {ref.requested_by_name || 'Admin'} · {formatDateTime(ref.created_at)}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                              ref.status === 'Processed'
                                ? 'bg-emerald-50 text-emerald-700'
                                : ref.status === 'Rejected'
                                ? 'bg-red-50 text-red-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {ref.status}
                          </span>
                          {ctx.can_manage_refunds && (ref.status === 'Requested' || ref.status === 'Approved') && (
                            <div className="flex gap-1.5">
                              {ref.status === 'Requested' && (
                                <button
                                  type="button"
                                  onClick={() => handleRefundDecision(ref, 'approve')}
                                  className="rounded bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                                >
                                  Approve
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRefundDecision(ref, 'process')}
                                className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                              >
                                Mark Processed
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRefundDecision(ref, 'reject')}
                                className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: DOCUMENTS */}
          {activeTab === 'documents' && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Student Documents &amp; KYC Vault</h3>
                  <p className="text-xs text-slate-500">
                    Protected files stored securely outside public web directories (PDF, JPG, PNG, WEBP up to 10 MB).
                  </p>
                </div>
              </div>

              {ctx?.can_manage_documents && (
                <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as any)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="Photo">Student Photo</option>
                    <option value="ID Proof">ID Proof</option>
                    <option value="Educational Certificate">Educational Certificate</option>
                    <option value="Admission Form">Admission Form</option>
                    <option value="Other">Other Document</option>
                  </select>
                  <input
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="Document title (optional)"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 sm:col-span-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                  <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3 py-2 font-semibold text-white">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingDoc ? 'Uploading...' : 'Select & Upload'}</span>
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp"
                      disabled={uploadingDoc}
                      onChange={handleUploadDoc}
                      className="hidden"
                    />
                  </label>
                </div>
              )}

              {bundle.documents.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">No documents uploaded for this student yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {bundle.documents.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText className="h-4 w-4 text-[var(--crm-primary)] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {doc.title} <span className="font-normal text-slate-500">({doc.document_type})</span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {doc.original_name} · {(doc.file_size / 1024).toFixed(1)} KB · Uploaded by {doc.uploaded_by_name || 'Staff'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={api.buildEnrolmentDocumentUrl(doc.id, true)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 font-medium text-[var(--crm-primary)] hover:bg-slate-50 dark:border-slate-700"
                        >
                          <ExternalLink className="h-3 w-3" /> Open
                        </a>
                        {ctx?.can_manage_documents && (
                          <button
                            type="button"
                            onClick={() => handleDeleteDoc(doc.id)}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Delete document"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: COMMS, FOLLOW-UPS, ATTENDANCE & AUDIT LOGS */}
          {activeTab === 'timeline' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-6">
                {/* Attendance Module Availability Notice */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Attendance Summary</h3>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {bundle.attendance.note}
                  </p>
                </div>

                {/* Follow-ups Linked to Enquiry */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                    <CalendarPlus className="h-4 w-4 text-[var(--crm-primary)]" /> Follow-ups
                  </h3>
                  {en.enquiry_id ? (
                    hasPermission('followups.manage') && (
                      <form onSubmit={handleScheduleFollowup} className="mt-3 space-y-2.5 text-xs">
                        <div className="grid grid-cols-3 gap-2">
                          <input
                            type="date"
                            required
                            value={fuDate}
                            onChange={(e) => setFuDate(e.target.value)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            type="time"
                            value={fuTime}
                            onChange={(e) => setFuTime(e.target.value)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                          />
                          <select
                            value={fuType}
                            onChange={(e) => setFuType(e.target.value)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="Call">Phone Call</option>
                            <option value="WhatsApp">WhatsApp</option>
                            <option value="Email">Email</option>
                            <option value="Fee Reminder">Fee Reminder</option>
                          </select>
                        </div>
                        <div className="flex gap-2">
                          <input
                            value={fuNotes}
                            onChange={(e) => setFuNotes(e.target.value)}
                            placeholder="Follow-up notes or installment reminder..."
                            className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                          />
                          <button
                            type="submit"
                            disabled={savingFu}
                            className="rounded-lg bg-[var(--crm-btn-bg)] px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                          >
                            {savingFu ? 'Saving...' : 'Schedule'}
                          </button>
                        </div>
                      </form>
                    )
                  ) : (
                    <p className="mt-2 text-xs text-slate-400">
                      Direct enrolment (no originating enquiry record linked for enquiry follow-ups).
                    </p>
                  )}

                  <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {bundle.followups.length === 0 ? (
                      <p className="py-4 text-slate-400">No follow-ups recorded.</p>
                    ) : (
                      bundle.followups.map((f) => (
                        <div key={f.id} className="py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold">{formatDateOnly(f.scheduled_date)} {f.scheduled_time || ''} · {f.followup_type}</div>
                            {f.notes && <div className="text-slate-500">{f.notes}</div>}
                          </div>
                          <span className="text-slate-500">{f.status}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Communications */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Communication Logs</h3>
                  {bundle.communications.length === 0 ? (
                    <p className="text-xs text-slate-400">No WhatsApp, Email, or Call logs recorded.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {bundle.communications.map((c) => (
                        <div key={c.id} className="py-2">
                          <div className="font-semibold">
                            {c.channel} · {c.action_status} <span className="font-normal text-slate-400">({formatDateTime(c.created_at)})</span>
                          </div>
                          <div className="text-slate-600 dark:text-slate-300 line-clamp-2">{c.message_preview}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Audit Logs Timeline */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white mb-3">
                  <History className="h-4 w-4 text-[var(--crm-primary)]" /> Audit &amp; Activity History
                </h3>
                {bundle.audit_logs.length === 0 && bundle.activity_logs.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">No audit trail entries recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-[560px] overflow-y-auto">
                    {bundle.audit_logs.map((al) => (
                      <div key={`aud-${al.id}`} className="py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white uppercase text-[11px]">
                            {al.module} · {al.action.replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-slate-400">{formatDateTime(al.created_at)}</span>
                        </div>
                        {al.reason && <p className="mt-0.5 text-slate-600 dark:text-slate-300">Reason: {al.reason}</p>}
                        <div className="text-[11px] text-slate-400">Actor: {al.user_name || 'System'}</div>
                      </div>
                    ))}
                    {bundle.activity_logs.map((act) => (
                      <div key={`act-${act.id}`} className="py-2.5">
                        <div className="text-slate-800 dark:text-slate-200">{act.description}</div>
                        <div className="text-[11px] text-slate-400">
                          {act.admin_name || 'System'} · {formatDateTime(act.created_at)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Edit Profile / Academic Progress Modal */}
      {editOpen && en && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {isTrainer ? 'Update Student Training Progress' : 'Edit Student Profile'}
              </h3>
              <button type="button" onClick={() => setEditOpen(false)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="mt-4 space-y-3 text-xs">
              {!isTrainer && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block font-medium mb-1">Full Name *</label>
                    <input
                      required
                      value={editForm.full_name}
                      onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Mobile *</label>
                    <input
                      required
                      value={editForm.mobile_number}
                      onChange={(e) => setEditForm({ ...editForm, mobile_number: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Email</label>
                    <input
                      type="email"
                      value={editForm.email}
                      onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Alternate Phone</label>
                    <input
                      value={editForm.alternate_phone}
                      onChange={(e) => setEditForm({ ...editForm, alternate_phone: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium mb-1">Address</label>
                    <input
                      value={editForm.address}
                      onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium mb-1">Batch Name</label>
                  <input
                    value={editForm.batch_name}
                    onChange={(e) => setEditForm({ ...editForm, batch_name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Enrolment Status</label>
                  <select
                    value={editForm.enrolment_status}
                    onChange={(e) => setEditForm({ ...editForm, enrolment_status: e.target.value as EnrolmentStatusType })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {VALID_STATUSES.filter((st) => st !== 'Cancelled' || hasPermission('enrolments.delete')).map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Start Date</label>
                  <input
                    type="date"
                    value={editForm.start_date}
                    onChange={(e) => setEditForm({ ...editForm, start_date: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">End Date</label>
                  <input
                    type="date"
                    value={editForm.end_date}
                    onChange={(e) => setEditForm({ ...editForm, end_date: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                {!isTrainer && (
                  <>
                    <div>
                      <label className="block font-medium mb-1">Assigned Counsellor</label>
                      <select
                        value={editForm.counsellor_admin_id}
                        onChange={(e) => setEditForm({ ...editForm, counsellor_admin_id: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="">-- Unassigned --</option>
                        {staff.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Assigned Trainer</label>
                      <select
                        value={editForm.trainer_admin_id}
                        onChange={(e) => setEditForm({ ...editForm, trainer_admin_id: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="">-- Unassigned --</option>
                        {trainers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block font-medium mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={editForm.remarks}
                  onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={savingEdit} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 font-semibold text-white">
                  <Save className="h-3.5 w-3.5" /> {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {payOpen && fee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                <CreditCard className="h-4 w-4 text-emerald-600" /> Record Fee Payment
              </h3>
              <button type="button" onClick={() => setPayOpen(false)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="mt-4 space-y-3 text-xs">
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-950">
                Remaining Outstanding: <strong className="font-mono-tabular">₹{Number(fee.outstanding_balance).toLocaleString('en-IN')}</strong>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Amount (INR) *</label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    max={Number(fee.outstanding_balance)}
                    step="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Payment Date *</label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Payment Method *</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as any)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Installment (optional)</label>
                  <select
                    value={payInstallmentId}
                    onChange={(e) => setPayInstallmentId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">Auto-allocate oldest</option>
                    {bundle?.installments.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        #{inst.installment_number} {inst.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Transaction Reference / UTR / Receipt Ref</label>
                <input
                  value={payTxRef}
                  onChange={(e) => setPayTxRef(e.target.value)}
                  placeholder="Optional UTR / Bank Ref / Cheque #"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {payMethod === 'Payment Gateway' && (
                <label className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={payGatewayVerified}
                    onChange={(e) => setPayGatewayVerified(e.target.checked)}
                  />
                  Gateway settlement confirmed (if unchecked or blank ref, saved as Pending Verification)
                </label>
              )}
              <div>
                <label className="block font-medium mb-1">Notes</label>
                <input
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPayOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={savingPay} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white disabled:opacity-50">
                  {savingPay ? 'Recording...' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Verify Pending Gateway Payment Modal */}
      {verifyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Verify Payment {verifyTarget.receipt_number}</h3>
            <form onSubmit={handleVerifyPayment} className="mt-3 space-y-3 text-xs">
              <input
                required
                value={verifyTxRef}
                onChange={(e) => setVerifyTxRef(e.target.value)}
                placeholder="Verified Gateway Transaction Reference *"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setVerifyTarget(null)} className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirm Verified
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reverse Payment Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Reverse Payment {reverseTarget.receipt_number}</h3>
            <p className="mt-1 text-xs text-slate-500">
              Reversing ₹{Number(reverseTarget.amount).toLocaleString('en-IN')} keeps the audit record intact and restores the student due balance.
            </p>
            <form onSubmit={handleReversePayment} className="mt-3 space-y-3 text-xs">
              <input
                required
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="Reason for reversal (required)..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setReverseTarget(null)} className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white">
                  Confirm Reversal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Installment Schedule Modal */}
      {instOpen && fee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Configure Installment Schedule</h3>
              <button type="button" onClick={() => setInstOpen(false)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveInstallments} className="mt-4 space-y-4 text-xs">
              <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-950">
                <span>Total Final Payable (Schedule must match)</span>
                <strong className="font-mono-tabular">₹{Number(fee.final_payable).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setInstPlanMode('auto')}
                  className={`rounded-lg px-3 py-1.5 font-medium ${instPlanMode === 'auto' ? 'bg-[var(--crm-primary)] text-white' : 'border border-slate-300 dark:border-slate-700'}`}
                >
                  Auto Equal Split
                </button>
                <button
                  type="button"
                  onClick={() => setInstPlanMode('custom')}
                  className={`rounded-lg px-3 py-1.5 font-medium ${instPlanMode === 'custom' ? 'bg-[var(--crm-primary)] text-white' : 'border border-slate-300 dark:border-slate-700'}`}
                >
                  Custom Installments
                </button>
              </div>

              {instPlanMode === 'auto' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Number of Installments</label>
                    <select
                      value={instAutoCount}
                      onChange={(e) => setInstAutoCount(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value={1}>1 (Full Payment)</option>
                      <option value={2}>2 Equal Installments</option>
                      <option value={3}>3 Equal Installments</option>
                      <option value={4}>4 Equal Installments</option>
                      <option value={6}>6 Monthly Installments</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">First Due Date</label>
                    <input
                      type="date"
                      value={instStartDate}
                      onChange={(e) => setInstStartDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {instCustomRows.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        value={row.title}
                        onChange={(e) =>
                          setInstCustomRows((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                        }
                        placeholder="Title"
                        className="col-span-5 rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={row.amount_due}
                        onChange={(e) =>
                          setInstCustomRows((prev) => prev.map((x, i) => (i === idx ? { ...x, amount_due: e.target.value } : x)))
                        }
                        placeholder="Amount"
                        className="col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        type="date"
                        value={row.due_date}
                        onChange={(e) =>
                          setInstCustomRows((prev) => prev.map((x, i) => (i === idx ? { ...x, due_date: e.target.value } : x)))
                        }
                        className="col-span-3 rounded-lg border border-slate-300 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => setInstCustomRows((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 text-red-500 hover:text-red-700"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setInstCustomRows((prev) => [
                        ...prev,
                        { title: `Installment ${prev.length + 1}`, amount_due: '0', due_date: todayIsoDate() },
                      ])
                    }
                    className="rounded border border-slate-300 px-2.5 py-1 font-medium dark:border-slate-700"
                  >
                    + Add Installment Row
                  </button>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setInstOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={savingInst} className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 font-semibold text-white">
                  {savingInst ? 'Saving...' : 'Save Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <FeeReceiptModal paymentId={receiptPaymentId} onClose={() => setReceiptPaymentId(null)} />
    </AdminLayout>
  );
};
