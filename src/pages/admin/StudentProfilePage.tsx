import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Edit3,
  ExternalLink,
  FileText,
  History,
  IndianRupee,
  Mail,
  MessageCircle,
  Printer,
  RotateCcw,
  Save,
  Send,
  Share2,
  ShieldCheck,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type {
  CouponAssignment,
  CouponDiscountType,
  CouponRecord,
  EnrolmentDetailBundle,
  EnrolmentDocument,
  EnrolmentStatusType,
  FeeAdjustment,
  PaymentRecord,
  PaymentType,
  RefundRecord,
} from '../../types/crm';
import {
  cleanModerationReasonDisplay,
  formatDateOnly,
  formatDateTime,
  validateModerationReason,
} from '../../utils/validation';
import {
  INSTALLMENT_PLAN_OPTIONS,
  addMonthsIso,
  buildEqualInstallmentDrafts,
  buildWhatsAppUrl,
  todayIsoDate,
} from '../../utils/crmHelpers';
import { FeeReceiptModal } from '../../components/FeeReceiptModal';
import {
  StudentInfoLinkModal,
  StudentInfoPortalSection,
  getStudentInfoStatusBadgeClass,
} from '../../components/StudentInfoPortalSection';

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

const PAYMENT_METHODS = ['UPI', 'Bank Transfer', 'Cash', 'Card', 'Payment Gateway', 'Cheque', 'Other'] as const;
const ELECTRONIC_REF_METHODS = ['UPI', 'Bank Transfer', 'Card', 'Cheque'];

function getFeeStatusBadgeClass(status?: string | null): string {
  switch (status) {
    case 'Paid':
    case 'Paid in Full':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'Partially Paid':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    case 'Overdue':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    case 'Refund Pending':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'Partially Refunded':
    case 'Refunded':
      return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

export const StudentProfilePage: React.FC<StudentProfilePageProps> = ({ enrolmentId }) => {
  const { navigate, user, hasPermission, toast } = useApp();
  const [bundle, setBundle] = useState<EnrolmentDetailBundle | null>(null);
  const [staff, setStaff] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorRequestId, setErrorRequestId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'student_info' | 'fees' | 'adjustments' | 'documents' | 'timeline'
  >('overview');
  const [quickLinkModalOpen, setQuickLinkModalOpen] = useState(false);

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
  const [payType, setPayType] = useState<PaymentType>('Installment');
  const [payTxRef, setPayTxRef] = useState('');
  const [payInstallmentId, setPayInstallmentId] = useState('');
  const [payReceivedById, setPayReceivedById] = useState('');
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
  const [instIntervalMode, setInstIntervalMode] = useState<'monthly' | 'custom_days'>('monthly');
  const [instIntervalDays, setInstIntervalDays] = useState(30);
  const [instCustomRows, setInstCustomRows] = useState<Array<{ title: string; amount_due: string; due_date: string }>>([]);
  const [savingInst, setSavingInst] = useState(false);

  // Discount / Adjustment Form
  const [adjType, setAdjType] = useState<'Fixed Discount' | 'Percentage Discount' | 'Scholarship' | 'Concession'>('Fixed Discount');
  const [adjCalcMode, setAdjCalcMode] = useState<'Fixed' | 'Percentage'>('Fixed');
  const [adjValue, setAdjValue] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjAutoApprove, setAdjAutoApprove] = useState(true);
  const [savingAdj, setSavingAdj] = useState(false);

  // Adjustment Edit / Revoke / Remove Modals
  const [editingAdj, setEditingAdj] = useState<FeeAdjustment | null>(null);
  const [editAdjCalcMode, setEditAdjCalcMode] = useState<'Fixed' | 'Percentage'>('Fixed');
  const [editAdjValue, setEditAdjValue] = useState('');
  const [editAdjReason, setEditAdjReason] = useState('');
  const [savingEditAdj, setSavingEditAdj] = useState(false);
  const [revokeAdjTarget, setRevokeAdjTarget] = useState<FeeAdjustment | null>(null);
  const [revokeAdjReason, setRevokeAdjReason] = useState('');
  const [revokeAdjError, setRevokeAdjError] = useState<string | null>(null);
  const [revokingAdj, setRevokingAdj] = useState(false);
  const [removeAdjTarget, setRemoveAdjTarget] = useState<FeeAdjustment | null>(null);
  const [removingAdj, setRemovingAdj] = useState(false);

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

  // Coupon / Special Admission Offer state
  const [assignOfferOpen, setAssignOfferOpen] = useState(false);
  const [eligibleCoupons, setEligibleCoupons] = useState<CouponRecord[]>([]);
  const [assignMode, setAssignMode] = useState<'existing' | 'inline'>('existing');
  const [assignCouponId, setAssignCouponId] = useState('');
  const [assignTerms, setAssignTerms] = useState('');
  const [assignSendEmail, setAssignSendEmail] = useState(true);
  const [assignPreview, setAssignPreview] = useState<{
    eligible: boolean;
    error?: string | null;
    discount_amount: number;
  } | null>(null);
  const [inlineOfferName, setInlineOfferName] = useState('');
  const [inlineOfferCode, setInlineOfferCode] = useState('');
  const [inlineOfferType, setInlineOfferType] = useState<CouponDiscountType>('Fixed Amount');
  const [inlineOfferValue, setInlineOfferValue] = useState('');
  const [inlineOfferCap, setInlineOfferCap] = useState('');
  const [inlineOfferValidUntil, setInlineOfferValidUntil] = useState('');
  const [inlineOfferCombinable, setInlineOfferCombinable] = useState(false);
  const [inlineOfferTerms, setInlineOfferTerms] = useState('');
  const [savingAssignOffer, setSavingAssignOffer] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<CouponAssignment | null>(null);
  const [revokeActionMode, setRevokeActionMode] = useState<'revoke' | 'reverse_redeemed'>('revoke');
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [revokingOffer, setRevokingOffer] = useState(false);
  const [notifyingOffer, setNotifyingOffer] = useState(false);
  const [copiedValKey, setCopiedValKey] = useState<string | null>(null);

  const handleCopyVal = async (val: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedValKey(key);
      toast('success', 'Copied', `${label} copied to clipboard.`);
      window.setTimeout(() => setCopiedValKey(null), 2000);
    } catch {
      toast('info', label, val);
    }
  };

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    setErrorRequestId(null);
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
      setErrorRequestId(err instanceof ApiError && err.requestId ? err.requestId : null);
    } finally {
      setLoading(false);
    }
  }, [enrolmentId]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const rcpId = Number(sp.get('receipt_payment_id') || 0);
    const reqTab = sp.get('tab');
    if (rcpId > 0) {
      setActiveTab('fees');
      setReceiptPaymentId(rcpId);
      sp.delete('receipt_payment_id');
      const nextSearch = sp.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    } else if (reqTab === 'student_info') {
      setActiveTab('student_info');
    }
  }, [enrolmentId]);

  const en = bundle?.enrolment;
  const ctx = bundle?.permissions_context;
  const fee = bundle?.fee_account;
  const admissionRules = bundle?.admission_rules;
  const isTrainer = user?.role_slug === 'trainer';
  const isReadOnly = user?.role_slug === 'management_readonly';

  const openAssignOfferModal = async () => {
    setAssignMode('existing');
    setAssignCouponId('');
    setAssignTerms('');
    setAssignSendEmail(true);
    setAssignPreview(null);
    setInlineOfferName('');
    setInlineOfferCode('');
    setInlineOfferType('Fixed Amount');
    setInlineOfferValue('');
    setInlineOfferCap('');
    setInlineOfferValidUntil('');
    setInlineOfferCombinable(false);
    setInlineOfferTerms('');
    setAssignOfferOpen(true);
    try {
      const res = await api.listCoupons({ for_enrolment: 1 });
      setEligibleCoupons(res.data?.coupons || []);
    } catch {
      setEligibleCoupons([]);
    }
  };

  useEffect(() => {
    if (!assignOfferOpen || assignMode !== 'existing' || !assignCouponId || !en) {
      setAssignPreview(null);
      return;
    }
    const gross = fee
      ? Number(fee.course_fee || 0) +
        Number(fee.registration_fee || 0) +
        Number(fee.admission_fee || 0) +
        Number(fee.additional_charges || 0)
      : Number(en.total_fee || 0);
    api
      .previewCouponDiscount({
        coupon_id: Number(assignCouponId),
        course_id: en.course_id || null,
        gross_fee: gross,
        manual_discount_amount: fee ? Number(fee.discount_amount || 0) : 0,
        enrolment_id: en.id,
        enquiry_id: en.enquiry_id || undefined,
        mobile_number: en.mobile_number,
        email: en.email || undefined,
      })
      .then((res) => {
        setAssignPreview({
          eligible: Boolean(res.data?.eligible),
          error: res.data?.error || null,
          discount_amount: Number(res.data?.discount_amount || 0),
        });
        if (res.data?.coupon?.terms_conditions && !assignTerms) {
          setAssignTerms(res.data.coupon.terms_conditions);
        }
      })
      .catch(() => setAssignPreview(null));
  }, [assignOfferOpen, assignMode, assignCouponId, en, fee, assignTerms]);

  const handleAssignOfferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!en) return;
    setSavingAssignOffer(true);
    try {
      const portalLink = bundle?.student_info?.active_token?.portal_url || undefined;
      if (assignMode === 'existing') {
        if (!assignCouponId) {
          toast('warning', 'Select Coupon', 'Choose an active coupon to assign.');
          setSavingAssignOffer(false);
          return;
        }
        await api.assignCouponToEnrolment({
          action: 'assign',
          enrolment_id: en.id,
          coupon_id: Number(assignCouponId),
          offer_terms: assignTerms.trim() || undefined,
          send_offer_email: assignSendEmail,
          portal_link: portalLink,
        });
      } else {
        await api.assignCouponToEnrolment({
          action: 'assign',
          enrolment_id: en.id,
          inline_individual_coupon: {
            coupon_name: inlineOfferName.trim(),
            coupon_code: inlineOfferCode.trim() ? inlineOfferCode.trim().toUpperCase() : undefined,
            discount_type: inlineOfferType,
            discount_value: Number(inlineOfferValue),
            max_discount_amount: inlineOfferCap.trim() ? Number(inlineOfferCap) : undefined,
            valid_until: inlineOfferValidUntil || undefined,
            combinable_with_other_discounts: inlineOfferCombinable,
            terms_conditions: inlineOfferTerms.trim() || undefined,
          },
          send_offer_email: assignSendEmail,
          portal_link: portalLink,
        });
      }
      toast('success', 'Coupon Assigned', 'Coupon unlocked on the student portal for manual application (no automatic deduction).');
      setAssignOfferOpen(false);
      loadProfile();
    } catch (err) {
      toast('error', 'Assignment Failed', err instanceof ApiError ? err.message : 'Could not assign coupon.');
    } finally {
      setSavingAssignOffer(false);
    }
  };

  const handleRevokeOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!en || !revokeTarget) return;
    const label = revokeActionMode === 'reverse_redeemed' ? 'Reversal reason' : 'Revocation reason';
    const check = validateModerationReason(revokeReason, label);
    if (!check.valid) {
      setRevokeError(check.error);
      return;
    }
    setRevokeError(null);
    setRevokingOffer(true);
    try {
      await api.assignCouponToEnrolment({
        action: revokeActionMode,
        enrolment_id: en.id,
        assignment_id: revokeTarget.id,
        reason: check.reason,
      });
      toast(
        'success',
        revokeActionMode === 'reverse_redeemed' ? 'Redemption Reversed' : 'Offer Revoked',
        revokeActionMode === 'reverse_redeemed'
          ? 'Redeemed coupon reversed, usage quota restored, and student fee recalculated.'
          : 'Coupon assignment revoked and any unredeemed adjustment cleared.'
      );
      setRevokeTarget(null);
      setRevokeReason('');
      setRevokeError(null);
      loadProfile();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : revokeActionMode === 'reverse_redeemed'
          ? 'Could not reverse coupon redemption.'
          : 'Could not revoke coupon offer.';
      setRevokeError(msg);
      toast('error', revokeActionMode === 'reverse_redeemed' ? 'Reversal Failed' : 'Revoke Failed', msg);
    } finally {
      setRevokingOffer(false);
    }
  };

  const handleSendOfferEmail = async (assignment: CouponAssignment) => {
    if (!en || notifyingOffer) return;
    setNotifyingOffer(true);
    try {
      await api.assignCouponToEnrolment({
        action: 'notify_email',
        enrolment_id: en.id,
        assignment_id: assignment.id,
        portal_link: bundle?.student_info?.active_token?.portal_url || undefined,
      });
      toast('success', 'Offer Email Sent', `Special admission offer sent to ${en.email}.`);
    } catch (err) {
      toast('error', 'Email Failed', err instanceof ApiError ? err.message : 'Could not send offer email.');
    } finally {
      setNotifyingOffer(false);
    }
  };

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

  const openPaymentModal = (installmentId?: number, suggestedAmount?: number, forcedPaymentType?: PaymentType) => {
    const out = Number(fee?.outstanding_balance || 0);
    const defaultType: PaymentType =
      forcedPaymentType ||
      (installmentId
        ? 'Installment'
        : en?.enrolment_status === 'Admission Pending'
        ? 'Advance'
        : 'Installment');
    setPayAmount(suggestedAmount && suggestedAmount > 0 ? String(suggestedAmount) : out > 0 ? String(out) : '');
    setPayDate(todayIsoDate());
    setPayMethod('UPI');
    setPayType(defaultType);
    setPayTxRef('');
    setPayInstallmentId(installmentId ? String(installmentId) : '');
    setPayReceivedById(user?.id ? String(user.id) : '');
    setPayGatewayVerified(true);
    setPayNotes(defaultType === 'Advance' ? 'Initial advance fee collection' : '');
    setPayOpen(true);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fee) return;
    if (
      admissionRules?.require_tx_ref_for_non_cash &&
      ELECTRONIC_REF_METHODS.includes(payMethod) &&
      !payTxRef.trim()
    ) {
      toast('error', 'Reference Required', `Transaction reference / UTR is required for ${payMethod} payments.`);
      return;
    }
    setSavingPay(true);
    try {
      const effectiveType: PaymentType =
        payType === 'Advance' && Number(payAmount) >= Number(fee.outstanding_balance) - 0.01 && Number(fee.total_paid || 0) <= 0.01
          ? 'Full'
          : payType;
      const res = await api.recordPayment({
        student_fee_id: fee.id,
        amount: Number(payAmount),
        payment_date: payDate,
        payment_method: payMethod,
        payment_type: effectiveType,
        transaction_reference: payTxRef.trim(),
        installment_id: payInstallmentId ? Number(payInstallmentId) : undefined,
        received_by_admin_id: payReceivedById ? Number(payReceivedById) : undefined,
        gateway_verified: payMethod === 'Payment Gateway' ? payGatewayVerified : true,
        notes: payNotes.trim(),
      });
      toast(
        'success',
        res.data?.auto_confirmed_enrolment ? 'Payment Recorded & Admission Confirmed' : 'Payment Recorded',
        `Receipt #${res.data.receipt_number}`
      );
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
      const res = await api.verifyPayment(verifyTarget.id, verifyTxRef.trim());
      const verifiedId = verifyTarget.id;
      toast(
        'success',
        res.data?.auto_confirmed_enrolment ? 'Payment Verified & Enrolment Confirmed' : 'Payment Verified',
        `Receipt #${verifyTarget.receipt_number} is now verified.`
      );
      setVerifyTarget(null);
      setVerifyTxRef('');
      loadProfile();
      setReceiptPaymentId(verifiedId);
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
    const verifiedAdvance = Number(fee.total_advance_paid || 0);
    const remainingTarget = Math.max(0, Number(fee.final_payable || 0) - verifiedAdvance);
    const defaultStart = verifiedAdvance > 0 ? addMonthsIso(en?.admission_date || todayIsoDate(), 1) : (en?.admission_date || todayIsoDate());
    const existing = bundle?.installments || [];
    if (existing.length > 0) {
      setInstCustomRows(
        existing.map((i) => ({
          title: i.title,
          amount_due: String(i.amount_due),
          due_date: i.due_date,
        }))
      );
      setInstAutoCount(Math.max(1, Math.min(12, existing.length)));
    } else {
      const drafts = buildEqualInstallmentDrafts(remainingTarget, 2, defaultStart, 'monthly', 30);
      setInstCustomRows(drafts.map((d) => ({ title: d.title, amount_due: d.amount_due, due_date: d.due_date })));
      setInstAutoCount(2);
    }
    setInstPlanMode('auto');
    setInstIntervalMode('monthly');
    setInstIntervalDays(30);
    setInstStartDate(defaultStart);
    setInstOpen(true);
  };

  const handleSaveInstallments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fee) return;
    const verifiedAdvance = Number(fee.total_advance_paid || 0);
    const remainingTarget = Math.max(0, Number(fee.final_payable || 0) - verifiedAdvance);
    if (instPlanMode === 'custom') {
      const sum = instCustomRows.reduce((acc, r) => acc + Number(r.amount_due || 0), 0);
      if (Math.abs(sum - remainingTarget) > 0.05) {
        toast(
          'error',
          'Schedule Mismatch',
          `Custom installment amounts (₹${sum.toFixed(2)}) must equal the Remaining Balance after Advance (₹${remainingTarget.toFixed(2)}).`
        );
        return;
      }
    }
    setSavingInst(true);
    try {
      const payload =
        instPlanMode === 'auto'
          ? {
              student_fee_id: fee.id,
              count: instAutoCount,
              start_date: instStartDate,
              interval_days: instIntervalMode === 'custom_days' ? instIntervalDays : 0,
            }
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
    const effectiveMode: 'Fixed' | 'Percentage' =
      adjType === 'Percentage Discount'
        ? 'Percentage'
        : adjType === 'Scholarship'
        ? adjCalcMode
        : 'Fixed';
    try {
      await api.saveFeeAdjustment({
        action: 'request',
        student_fee_id: fee.id,
        adjustment_type: adjType,
        calculation_mode: effectiveMode,
        input_value: Number(adjValue),
        reason: adjReason.trim(),
        auto_approve: adjAutoApprove,
      });
      setAdjValue('');
      setAdjReason('');
      toast('success', adjAutoApprove ? 'Discount / Scholarship Applied' : 'Discount Submitted for Approval');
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

  const openEditAdjustmentModal = (adj: FeeAdjustment) => {
    setEditingAdj(adj);
    setEditAdjCalcMode(
      adj.calculation_mode || (adj.adjustment_type === 'Percentage Discount' ? 'Percentage' : 'Fixed')
    );
    setEditAdjValue(String(adj.input_value ?? adj.calculated_amount ?? ''));
    setEditAdjReason(adj.reason || '');
  };

  const handleSaveEditAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAdj) return;
    setSavingEditAdj(true);
    try {
      await api.saveFeeAdjustment({
        action: 'edit',
        id: editingAdj.id,
        calculation_mode:
          editingAdj.adjustment_type === 'Scholarship'
            ? editAdjCalcMode
            : editingAdj.adjustment_type === 'Percentage Discount'
            ? 'Percentage'
            : 'Fixed',
        input_value: Number(editAdjValue),
        reason: editAdjReason.trim(),
      });
      toast('success', 'Adjustment Updated', 'Discount recalculated and fee schedule synchronized.');
      setEditingAdj(null);
      loadProfile();
    } catch (err) {
      toast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Could not update adjustment.');
    } finally {
      setSavingEditAdj(false);
    }
  };

  const handleConfirmRemoveAdjustment = async () => {
    if (!removeAdjTarget) return;
    setRemovingAdj(true);
    try {
      await api.saveFeeAdjustment({ action: 'remove', id: removeAdjTarget.id });
      toast('success', 'Request Removed', 'Pending scholarship / discount request removed.');
      setRemoveAdjTarget(null);
      loadProfile();
    } catch (err) {
      toast('error', 'Remove Failed', err instanceof ApiError ? err.message : 'Could not remove pending item.');
    } finally {
      setRemovingAdj(false);
    }
  };

  const handleConfirmRevokeAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeAdjTarget) return;
    const check = validateModerationReason(revokeAdjReason, 'Revocation reason');
    if (!check.valid) {
      setRevokeAdjError(check.error);
      return;
    }
    setRevokeAdjError(null);
    setRevokingAdj(true);
    try {
      await api.saveFeeAdjustment({
        action: 'revoke',
        id: revokeAdjTarget.id,
        reason: check.reason,
      });
      toast('success', 'Scholarship / Discount Revoked', 'Fee balance and installments recalculated cleanly.');
      setRevokeAdjTarget(null);
      setRevokeAdjReason('');
      loadProfile();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not revoke approved adjustment.';
      setRevokeAdjError(msg);
      toast('error', 'Revoke Failed', msg);
    } finally {
      setRevokingAdj(false);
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
          {ctx?.can_manage_student_info && en && (
            <button
              type="button"
              onClick={() => setQuickLinkModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--crm-primary)] bg-blue-50/70 px-3 py-2 text-xs font-semibold text-[var(--crm-primary)] hover:bg-blue-100/70 dark:bg-blue-950/30"
            >
              <Send className="h-3.5 w-3.5" /> Student Info Form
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
          <div className="font-semibold">Unable to Load Student Profile</div>
          <p className="mt-1">{error || 'Student enrolment not found.'}</p>
          {errorRequestId && (
            <p className="mt-1.5 font-mono-tabular text-xs text-red-700/80 dark:text-red-300/80">
              Reference ID: {errorRequestId}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadProfile}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Retry
            </button>
            <button
              type="button"
              onClick={() => navigate('/enrolments/')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 dark:border-red-800 dark:bg-slate-900 dark:text-red-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Enrolments
            </button>
          </div>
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
                  <button
                    type="button"
                    onClick={() => setActiveTab('student_info')}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getStudentInfoStatusBadgeClass(
                      bundle.student_info?.status || en.student_info_status || 'Not Sent'
                    )}`}
                  >
                    Info Portal: {bundle.student_info?.status || en.student_info_status || 'Not Sent'}
                  </button>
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
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-left sm:text-right dark:border-slate-800 dark:bg-slate-950">
                    <div className="flex items-center justify-start sm:justify-end gap-1.5 text-[11px] text-slate-500">
                      <span>Fee Status:</span>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getFeeStatusBadgeClass(fee.fee_status)}`}>
                        {fee.fee_status}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono-tabular text-xs font-bold text-slate-900 dark:text-white">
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

          {/* Admission Pending Banner */}
          {en.enrolment_status === 'Admission Pending' && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <div>
                <div className="font-bold text-sm">Admission Pending Confirmation</div>
                <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                  {bundle.payments.some((p) => p.verification_status === 'Pending Verification' && !p.is_reversed)
                    ? 'A gateway payment is currently Pending Verification. Verify its transaction reference under Fees & Installments to confirm enrolment.'
                    : 'No verified advance payment has been settled yet. Collect an advance payment or verify a pending payment to confirm this student as Enrolled.'}
                </p>
              </div>
              {ctx?.can_collect_fees && fee && Number(fee.outstanding_balance) > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('fees');
                    openPaymentModal(undefined, Number(fee.outstanding_balance), 'Advance');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 font-semibold text-white hover:bg-amber-700 shrink-0"
                >
                  <IndianRupee className="h-3.5 w-3.5" /> Collect Advance &amp; Confirm Enrolment
                </button>
              )}
            </div>
          )}

          {/* Section Tabs */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-full sm:w-fit dark:bg-slate-800">
            {[
              { id: 'overview', label: 'Overview', show: true },
              {
                id: 'student_info',
                label: `Student Info Portal (${bundle.student_info?.status || en.student_info_status || 'Not Sent'})`,
                show: true,
              },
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
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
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
                    <dd className="break-all">{en.email || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Alternate Phone</dt>
                    <dd className="font-mono-tabular">{en.alternate_phone || '—'}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Address</dt>
                    <dd className="break-words">{en.address || '—'}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Course, Batch &amp; Academic Assignment</h3>
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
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
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Remarks</dt>
                    <dd className="whitespace-pre-wrap">{en.remarks || 'No remarks.'}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-12 flex flex-wrap items-center justify-between gap-4 dark:border-slate-800 dark:bg-slate-900">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Student Information Collection Portal
                    </h3>
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${getStudentInfoStatusBadgeClass(
                        bundle.student_info?.status || en.student_info_status || 'Not Sent'
                      )}`}
                    >
                      {bundle.student_info?.status || en.student_info_status || 'Not Sent'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Send a private student-facing link to collect detailed personal, education, employment, emergency contact, and KYC documents.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {ctx?.can_manage_student_info && (
                    <button
                      type="button"
                      onClick={() => setQuickLinkModalOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <Send className="h-3.5 w-3.5 text-[var(--crm-primary)]" /> Send / Copy Link
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('student_info')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    Review Submission &amp; Documents
                  </button>
                </div>
              </div>

              {/* Referral Attribution Card (Tracking Only) */}
              {bundle.offer_bundle?.referral_attribution && (() => {
                const attr = bundle.offer_bundle.referral_attribution;
                const refShareUrl = `${window.location.origin}/admission-offer/${attr.referral_code}`;
                return (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 lg:col-span-12 flex flex-wrap items-center justify-between gap-3 dark:border-sky-900/60 dark:bg-sky-950/30">
                    <div className="flex items-start gap-2.5 text-xs">
                      <Share2 className="h-4 w-4 text-sky-700 mt-0.5 shrink-0" />
                      <div>
                        <div className="font-bold text-sky-950 dark:text-sky-200">
                          Referral Attribution: <span className="font-mono-tabular">{attr.referral_code}</span>
                        </div>
                        <div className="text-sky-900 dark:text-sky-300">
                          Referred by <strong>{attr.owner_name}</strong> ({attr.owner_type}) · Attribution Status: <strong>{attr.status}</strong> (Tracking only)
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyVal(refShareUrl, `ref-${attr.referral_code}`, 'Referral Link')}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-50 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-200"
                    >
                      {copiedValKey === `ref-${attr.referral_code}` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      Copy Referral Link
                    </button>
                  </div>
                );
              })()}

              {/* Coupon & Special Admission Offer Card */}
              {ctx?.can_view_coupons && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-12 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <Tag className="h-4 w-4 text-emerald-600" />
                        Coupon &amp; Special Admission Offer
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Only explicitly staff-assigned offers appear on the student's registration portal card.
                      </p>
                    </div>
                    {ctx.can_assign_coupons && !isReadOnly && !bundle.offer_bundle?.active_assignment && (
                      <button
                        type="button"
                        onClick={openAssignOfferModal}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
                      >
                        <Tag className="h-3.5 w-3.5" /> Assign Coupon / Offer
                      </button>
                    )}
                  </div>

                  {bundle.offer_bundle?.active_assignment ? (() => {
                    const offer = bundle.offer_bundle.active_assignment;
                    const isApplied = Boolean(
                      offer.coupon_applied ?? ['Applied', 'Pending Enrolment', 'Accepted', 'Redeemed'].includes(offer.status)
                    );
                    const displayedDiscount = isApplied ? Number(offer.discount_amount || 0) : 0;
                    const displayedFinal = isApplied
                      ? Number(offer.final_payable_snapshot ?? offer.original_total_fee ?? 0)
                      : Number(offer.original_total_fee || 0);
                    const portalLink = bundle.student_info?.active_token?.portal_url || '';
                    const waText = `Hello ${en.full_name}, we have assigned coupon code ${offer.coupon_code_snapshot} (${offer.coupon_name_snapshot}) to your admission account. Enter this code on your student portal and click Apply Coupon to calculate your discounted payable fee.${portalLink ? ` Open your portal: ${portalLink}` : ''}`;
                    const waUrl = en.mobile_number ? buildWhatsAppUrl(en.mobile_number, waText) : '#';
                    const canRevoke =
                      ctx.can_assign_coupons &&
                      !['Redeemed', 'Revoked', 'Reversed', 'Expired'].includes(offer.status);
                    const canReverseRedeemed =
                      (ctx.can_manage_coupons || ctx.can_assign_coupons) && offer.status === 'Redeemed';
                    return (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono-tabular rounded border border-emerald-300 bg-white px-2 py-0.5 text-xs font-bold text-slate-900 dark:border-emerald-800 dark:bg-slate-900 dark:text-white">
                                {offer.coupon_code_snapshot}
                              </span>
                              <span className="text-sm font-bold text-slate-900 dark:text-white">{offer.coupon_name_snapshot}</span>
                              <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                                {offer.status}
                              </span>
                              <span
                                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                  isApplied
                                    ? 'border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                    : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                {isApplied ? 'Coupon Applied' : 'Assigned Only (Not Applied)'}
                              </span>
                              <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                Redemption: {offer.redemption_status || (offer.status === 'Redeemed' ? 'Redeemed' : offer.status === 'Reversed' ? 'Reversed' : 'Not Redeemed')}
                              </span>
                            </div>
                            <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              Category: {offer.category_snapshot} · Benefit:{' '}
                              {offer.discount_type_snapshot === 'Percentage'
                                ? `${Number(offer.discount_value_snapshot)}%`
                                : `₹${Number(offer.discount_value_snapshot).toLocaleString('en-IN')}`}{' '}
                              · Assigned by {offer.assigned_by_name || 'Staff'} on {formatDateTime(offer.assigned_at)}
                              {offer.expires_at ? ` · Valid until ${formatDateOnly(offer.expires_at)}` : ''}
                            </div>
                            {offer.referral_owner_name && (
                              <div className="mt-0.5 text-[11px] text-sky-700 dark:text-sky-300">
                                Referred by <strong>{offer.referral_owner_name}</strong> ({offer.referral_code})
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopyVal(offer.coupon_code_snapshot, `offer-code-${offer.id}`, 'Coupon Code')}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              {copiedValKey === `offer-code-${offer.id}` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                              Copy Code
                            </button>
                            {!isReadOnly && (
                              <>
                                {en.email && (
                                  <button
                                    type="button"
                                    disabled={notifyingOffer}
                                    onClick={() => handleSendOfferEmail(offer)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <Mail className="h-3.5 w-3.5 text-blue-600" /> Send Email
                                  </button>
                                )}
                                {en.mobile_number && (
                                  <a
                                    href={waUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => {
                                      api.assignCouponToEnrolment({
                                        action: 'log_whatsapp',
                                        enrolment_id: en.id,
                                        assignment_id: offer.id,
                                      }).catch(() => null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-800 dark:text-emerald-300"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" /> Share WhatsApp
                                  </a>
                                )}
                                {canRevoke && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRevokeTarget(offer);
                                      setRevokeActionMode('revoke');
                                      setRevokeReason('');
                                      setRevokeError(null);
                                    }}
                                    className="rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:bg-slate-800 dark:text-red-300"
                                  >
                                    Revoke Offer
                                  </button>
                                )}
                                {canReverseRedeemed && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRevokeTarget(offer);
                                      setRevokeActionMode('reverse_redeemed');
                                      setRevokeReason('');
                                      setRevokeError(null);
                                    }}
                                    className="rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:bg-slate-800 dark:text-rose-300"
                                  >
                                    Reverse Redemption
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 rounded-lg border border-emerald-200/80 bg-white p-3 text-xs sm:grid-cols-3 dark:border-emerald-900/40 dark:bg-slate-900">
                          <div>
                            <div className="text-slate-500">Original Total Fee</div>
                            <div className="font-mono-tabular font-semibold">₹{Number(offer.original_total_fee).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                          </div>
                          <div>
                            <div className="text-emerald-700">Applied Coupon Discount</div>
                            <div className="font-mono-tabular font-bold text-emerald-700">
                              {isApplied
                                ? `-₹${displayedDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                                : '₹0.00'}
                            </div>
                            {!isApplied && <div className="text-[11px] text-slate-500">Awaiting student manual apply</div>}
                          </div>
                          <div>
                            <div className="text-slate-500">Final Payable Fee</div>
                            <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                              ₹{displayedFinal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </div>
                          </div>
                        </div>

                        {offer.offer_terms_snapshot && (
                          <div className="text-xs text-slate-600 dark:text-slate-300">
                            <strong>Terms:</strong> {offer.offer_terms_snapshot}
                          </div>
                        )}
                      </div>
                    );
                  })() : (
                    <p className="text-xs text-slate-500">No active coupon or special admission offer is currently assigned to this enrolment.</p>
                  )}

                  {((bundle.offer_bundle?.offer_history && bundle.offer_bundle.offer_history.length > 0) ||
                    (bundle.offer_bundle?.assignments || []).length > 0) && (
                    <div className="border-t border-slate-100 pt-3 dark:border-slate-800 space-y-3">
                      {bundle.offer_bundle?.offer_history && bundle.offer_bundle.offer_history.length > 0 ? (
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
                            Offer Activity &amp; Audit Timeline
                          </div>
                          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                            {bundle.offer_bundle.offer_history.map((ev) => {
                              const cleanReason = cleanModerationReasonDisplay(ev.reason);
                              return (
                                <div key={ev.key} className="py-2 flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">{ev.coupon_code}</span>{' '}
                                    <span className="text-slate-700 dark:text-slate-300">· {ev.title}</span>
                                    {ev.amount !== null && ev.amount !== undefined && Number(ev.amount) > 0 && (
                                      <span className="ml-1.5 font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                                        (-₹{Number(ev.amount).toLocaleString('en-IN')})
                                      </span>
                                    )}
                                    {cleanReason && (
                                      <span className="ml-2 text-rose-600 dark:text-rose-400">· {cleanReason}</span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 text-slate-500">
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                        ev.status === 'Redeemed' || ev.status === 'Applied'
                                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                          : ev.status === 'Revoked' || ev.status === 'Reversed' || ev.status === 'Rejected'
                                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                                          : 'border-slate-200 bg-slate-50 text-slate-700'
                                      }`}
                                    >
                                      {ev.status}
                                    </span>
                                    <span>
                                      {ev.actor_name ? `${ev.actor_name} · ` : ''}
                                      {formatDateTime(ev.timestamp)}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
                            Offer Assignment History
                          </div>
                          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                            {(bundle.offer_bundle?.assignments || []).map((a) => {
                              const rowApplied = Boolean(
                                a.coupon_applied ?? ['Applied', 'Pending Enrolment', 'Accepted', 'Redeemed'].includes(a.status)
                              );
                              const cleanRevoke = a.revoke_reason_clean ?? cleanModerationReasonDisplay(a.revoke_reason);
                              const cleanReversal = a.reversal_reason_clean ?? cleanModerationReasonDisplay(a.reversal_reason);
                              const cleanReject = cleanModerationReasonDisplay(a.rejection_reason);
                              return (
                                <div key={a.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <span className="font-mono-tabular font-bold">{a.coupon_code_snapshot}</span> · {a.coupon_name_snapshot}{' '}
                                    {rowApplied ? (
                                      <span className="ml-1.5 text-emerald-700 font-semibold">
                                        · Applied (-₹{Number(a.discount_amount).toLocaleString('en-IN')})
                                      </span>
                                    ) : (
                                      <span className="ml-1 text-slate-500">· Not Applied</span>
                                    )}
                                    {cleanReject && <span className="ml-2 text-rose-600">· {cleanReject}</span>}
                                    {cleanRevoke && <span className="ml-2 text-rose-600">· Revoked: {cleanRevoke}</span>}
                                    {cleanReversal && <span className="ml-2 text-rose-600">· Reversed: {cleanReversal}</span>}
                                  </div>
                                  <div className="text-slate-500">
                                    <span className="font-semibold">{a.application_status || a.status}</span> ·{' '}
                                    <span>{a.redemption_status || (a.status === 'Redeemed' ? 'Redeemed' : a.status === 'Reversed' ? 'Reversed' : 'Not Redeemed')}</span> ·{' '}
                                    {formatDateTime(a.assigned_at)}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 1b: STUDENT INFORMATION COLLECTION PORTAL */}
          {activeTab === 'student_info' && (
            <StudentInfoPortalSection
              enrolment={en}
              studentInfo={bundle.student_info}
              canManageLinks={Boolean(ctx?.can_manage_student_info)}
              canVerify={Boolean(ctx?.can_verify_student_info)}
              onRefresh={loadProfile}
            />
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
                  {/* Fee Breakdown KPI Cards */}
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Final Payable</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-slate-900 dark:text-white">
                        ₹{Number(fee.final_payable).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10px] text-slate-400">{fee.installment_plan}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Advance Received</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-sky-600">
                        ₹{Number(fee.total_advance_paid ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Subsequent: ₹{Number(fee.subsequent_paid ?? Math.max(0, Number(fee.total_paid) - Number(fee.total_advance_paid ?? 0))).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Total Verified Paid</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-emerald-600">
                        ₹{Number(fee.total_paid).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Refunded: ₹{Number(fee.total_refunded).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Remaining Balance</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-red-600">
                        ₹{Number(fee.outstanding_balance).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getFeeStatusBadgeClass(fee.fee_status)}`}>
                          {fee.fee_status}
                        </span>
                        {Number(fee.overdue_installments_count || 0) > 0 && (
                          <span className="text-[10px] font-semibold text-red-600">
                            · {fee.overdue_installments_count} overdue
                          </span>
                        )}
                      </div>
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
                      {ctx.can_collect_fees && Math.max(0, Number(fee.final_payable) - Number(fee.total_advance_paid || 0)) > 0.01 && (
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

                  {/* Itemized Course Fee Breakdown */}
                  <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-xs font-bold text-slate-900 dark:text-white mb-2.5">Itemized Course Fee Structure</div>
                    <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4 lg:grid-cols-7">
                      <div>
                        <div className="text-[11px] text-slate-500">Course Fee</div>
                        <div className="font-mono-tabular font-semibold">₹{Number(fee.course_fee).toLocaleString('en-IN')}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Registration</div>
                        <div className="font-mono-tabular font-semibold">₹{Number(fee.registration_fee).toLocaleString('en-IN')}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Admission Fee</div>
                        <div className="font-mono-tabular font-semibold">₹{Number(fee.admission_fee).toLocaleString('en-IN')}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Additional</div>
                        <div className="font-mono-tabular font-semibold">₹{Number(fee.additional_charges).toLocaleString('en-IN')}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Scholarship</div>
                        <div className="font-mono-tabular font-semibold text-emerald-600">
                          -₹{Number(fee.scholarship_discount ?? 0).toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Applied Coupon</div>
                        <div className="font-mono-tabular font-semibold text-emerald-600">
                          -₹{Number(fee.coupon_discount ?? 0).toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">
                          {Number(fee.other_discount ?? 0) > 0 ? 'Other / Tax' : `Tax (${Number(fee.tax_percent || 0)}%)`}
                        </div>
                        <div className="font-mono-tabular font-semibold">
                          {Number(fee.other_discount ?? 0) > 0
                            ? `-₹${Number(fee.other_discount).toLocaleString('en-IN')} / +₹${Number(fee.tax_amount).toLocaleString('en-IN')}`
                            : `+₹${Number(fee.tax_amount).toLocaleString('en-IN')}`}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Installments Table */}
                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Installment Schedule {Number(fee.total_advance_paid || 0) > 0 ? '(Remaining Balance After Advance)' : ''}
                      </h3>
                      {Number(fee.total_advance_paid || 0) > 0 && (
                        <span className="font-mono-tabular text-[11px] text-slate-500">
                          Schedule Base: ₹{Math.max(0, Number(fee.final_payable) - Number(fee.total_advance_paid || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                      )}
                    </div>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                          <th className="py-2 font-medium">#</th>
                          <th className="py-2 font-medium">Installment</th>
                          <th className="py-2 font-medium">Due Date</th>
                          <th className="py-2 text-right font-medium">Amount Due</th>
                          <th className="py-2 text-right font-medium">Paid</th>
                          <th className="py-2 text-right font-medium">Remaining</th>
                          <th className="py-2 font-medium pl-3">Status</th>
                          {ctx.can_collect_fees && <th className="py-2 text-right font-medium">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {bundle.installments.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-6 text-center text-slate-400">
                              {Number(fee.outstanding_balance) <= 0.01
                                ? 'No pending installments — fee settled in full.'
                                : 'No installment schedule rows configured yet.'}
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
                                <td className="py-2.5 text-right font-mono-tabular">₹{Number(inst.amount_due).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                <td className="py-2.5 text-right font-mono-tabular text-emerald-600">₹{Number(inst.amount_paid).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                <td className="py-2.5 text-right font-mono-tabular font-semibold text-slate-700 dark:text-slate-200">
                                  ₹{rem.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </td>
                                <td className="py-2.5 pl-3">
                                  <span
                                    className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                      inst.status === 'Paid'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : inst.status === 'Partially Paid'
                                        ? 'bg-sky-50 text-sky-700'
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
                                        onClick={() =>
                                          openPaymentModal(inst.id, Math.min(rem, Number(fee.outstanding_balance)), 'Installment')
                                        }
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
                          <th className="py-2 font-medium">Type</th>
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
                            <td colSpan={7} className="py-6 text-center text-slate-400">
                              No fee payments recorded yet.
                            </td>
                          </tr>
                        ) : (
                          bundle.payments.map((p) => (
                            <tr key={p.id} className={p.is_reversed ? 'opacity-60' : ''}>
                              <td className="py-2.5 font-mono-tabular font-bold text-slate-900 dark:text-white">{p.receipt_number}</td>
                              <td className="py-2.5">
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    p.payment_type === 'Advance'
                                      ? 'bg-sky-50 text-sky-700'
                                      : p.payment_type === 'Full'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                  }`}
                                >
                                  {p.payment_type || 'Installment'}
                                </span>
                              </td>
                              <td className="py-2.5 font-mono-tabular">{formatDateOnly(p.payment_date)}</td>
                              <td className="py-2.5">
                                <div>{p.payment_method}</div>
                                {p.transaction_reference && <div className="font-mono-tabular text-[11px] text-slate-400">{p.transaction_reference}</div>}
                                {p.received_by_name && <div className="text-[11px] text-slate-400">By {p.received_by_name}</div>}
                              </td>
                              <td className="py-2.5 text-right font-mono-tabular font-bold">₹{Number(p.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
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
                                  <Printer className="h-3 w-3" /> {p.verification_status === 'Verified' && !p.is_reversed ? 'Receipt' : 'Details'}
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
                    <div className={`grid grid-cols-1 gap-2.5 ${adjType === 'Scholarship' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                      <select
                        value={adjType}
                        onChange={(e) => {
                          const next = e.target.value as any;
                          setAdjType(next);
                          if (next === 'Percentage Discount') setAdjCalcMode('Percentage');
                          else if (next !== 'Scholarship') setAdjCalcMode('Fixed');
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="Fixed Discount">Fixed Discount (INR)</option>
                        <option value="Percentage Discount">Percentage Discount (%)</option>
                        <option value="Scholarship">Scholarship</option>
                        <option value="Concession">Concession (INR)</option>
                      </select>
                      {adjType === 'Scholarship' && (
                        <select
                          value={adjCalcMode}
                          onChange={(e) => setAdjCalcMode(e.target.value as 'Fixed' | 'Percentage')}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="Fixed">Fixed Amount (INR)</option>
                          <option value="Percentage">Percentage (%)</option>
                        </select>
                      )}
                      <input
                        type="number"
                        required
                        min="0.01"
                        step="0.01"
                        max={adjType === 'Percentage Discount' || (adjType === 'Scholarship' && adjCalcMode === 'Percentage') ? '100' : undefined}
                        value={adjValue}
                        onChange={(e) => setAdjValue(e.target.value)}
                        placeholder={
                          adjType === 'Percentage Discount' || (adjType === 'Scholarship' && adjCalcMode === 'Percentage')
                            ? 'Percent %'
                            : 'Amount INR'
                        }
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
                    bundle.adjustments.map((adj) => {
                      const isCouponEntry = adj.source_type === 'coupon' || String(adj.reason || '').startsWith('[Coupon ');
                      const cleanRevoke = adj.revoke_reason_clean ?? cleanModerationReasonDisplay(adj.revoke_reason);
                      const modeTag =
                        adj.calculation_mode === 'Percentage' || adj.adjustment_type === 'Percentage Discount'
                          ? `${Number(adj.input_value || 0)}%`
                          : 'Fixed';
                      return (
                        <div key={adj.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {adj.adjustment_type} ({modeTag}) · ₹{Number(adj.calculated_amount).toLocaleString('en-IN')}
                            </div>
                            <div className="text-slate-600 dark:text-slate-300">{adj.reason}</div>
                            {cleanRevoke && (
                              <div className="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400">
                                Revocation reason: {cleanRevoke}
                              </div>
                            )}
                            <div className="text-[11px] text-slate-400">
                              Requested by {adj.requested_by_name || 'Admin'} · {formatDateTime(adj.created_at)}
                              {adj.approved_by_name && ` · Approved by ${adj.approved_by_name}`}
                              {adj.revoked_by_name && ` · Revoked by ${adj.revoked_by_name}`}
                              {adj.removed_by_name && ` · Removed by ${adj.removed_by_name}`}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                adj.status === 'Approved'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : adj.status === 'Rejected' || adj.status === 'Revoked'
                                  ? 'bg-red-50 text-red-700'
                                  : adj.status === 'Removed'
                                  ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                  : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {adj.status}
                            </span>
                            {ctx.can_manage_discounts && !isCouponEntry && adj.status === 'Pending' && (
                              <div className="flex flex-wrap gap-1.5">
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
                                <button
                                  type="button"
                                  onClick={() => openEditAdjustmentModal(adj)}
                                  className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRemoveAdjTarget(adj)}
                                  className="rounded border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:border-rose-900 dark:text-rose-300"
                                >
                                  Remove
                                </button>
                              </div>
                            )}
                            {ctx.can_manage_discounts && !isCouponEntry && adj.status === 'Approved' && (
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditAdjustmentModal(adj)}
                                  className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRevokeAdjTarget(adj);
                                    setRevokeAdjReason('');
                                    setRevokeAdjError(null);
                                  }}
                                  className="rounded border border-red-200 px-2 py-0.5 text-[10px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300"
                                >
                                  Revoke
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Refunds */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Fee Refunds</h3>
                {ctx.can_manage_refunds && fee && Number(fee.total_paid) > Number(fee.total_refunded) && (
                  <form onSubmit={handleCreateRefund} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
                      <div key={ref.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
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
                    <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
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
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
                        <div className="flex flex-col gap-2 sm:flex-row">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90dvh] overflow-y-auto">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                <CreditCard className="h-4 w-4 text-emerald-600" /> Record Fee Payment
              </h3>
              <button type="button" onClick={() => setPayOpen(false)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="mt-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-950">
                <span>
                  Remaining Outstanding:{' '}
                  <strong className="font-mono-tabular">₹{Number(fee.outstanding_balance).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                </span>
                {en?.enrolment_status === 'Admission Pending' && (
                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    Admission Pending
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium mb-1">Payment Type *</label>
                  <select
                    value={payType}
                    onChange={(e) => setPayType(e.target.value as PaymentType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Advance">Advance Payment</option>
                    <option value="Installment">Installment Payment</option>
                    <option value="Full">Full Fee Payment</option>
                    <option value="Other">Other Collection</option>
                  </select>
                </div>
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
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium mb-1">Target Installment</label>
                  <select
                    value={payInstallmentId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPayInstallmentId(val);
                      if (val) {
                        const inst = bundle?.installments.find((i) => String(i.id) === val);
                        if (inst) {
                          const rem = Math.max(0, Number(inst.amount_due) - Number(inst.amount_paid));
                          if (rem > 0) {
                            setPayAmount(String(Math.min(rem, Number(fee.outstanding_balance)).toFixed(2)));
                          }
                        }
                        setPayType('Installment');
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">Auto-allocate oldest due</option>
                    {bundle?.installments
                      .filter((inst) => Math.max(0, Number(inst.amount_due) - Number(inst.amount_paid)) > 0.01)
                      .map((inst) => {
                        const rem = Math.max(0, Number(inst.amount_due) - Number(inst.amount_paid));
                        return (
                          <option key={inst.id} value={inst.id}>
                            #{inst.installment_number} {inst.title} (Due ₹{rem.toLocaleString('en-IN')})
                          </option>
                        );
                      })}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Received By</label>
                  <select
                    value={payReceivedById}
                    onChange={(e) => setPayReceivedById(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">Current User ({user?.full_name || 'Staff'})</option>
                    {staff.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Transaction Reference / UTR / Cheque #{' '}
                  {admissionRules?.require_tx_ref_for_non_cash && ELECTRONIC_REF_METHODS.includes(payMethod) ? '*' : ''}
                </label>
                <input
                  required={Boolean(admissionRules?.require_tx_ref_for_non_cash && ELECTRONIC_REF_METHODS.includes(payMethod))}
                  value={payTxRef}
                  onChange={(e) => setPayTxRef(e.target.value)}
                  placeholder={
                    ELECTRONIC_REF_METHODS.includes(payMethod)
                      ? 'Required UTR / Bank Ref / Card Auth / Cheque #'
                      : 'Optional reference'
                  }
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
                <label className="block font-medium mb-1">Payment Notes</label>
                <input
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Optional collection notes..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPayOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={savingPay} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white disabled:opacity-50">
                  {savingPay ? 'Recording...' : 'Record Payment & Generate Receipt'}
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
      {instOpen && fee && (() => {
        const verifiedAdvance = Number(fee.total_advance_paid || 0);
        const remainingTarget = Math.max(0, Number(fee.final_payable || 0) - verifiedAdvance);
        const previewAuto = buildEqualInstallmentDrafts(
          remainingTarget,
          instAutoCount,
          instStartDate,
          instIntervalMode,
          instIntervalDays
        );
        const customSum = instCustomRows.reduce((acc, r) => acc + Number(r.amount_due || 0), 0);
        const customDiff = Math.round((remainingTarget - customSum) * 100) / 100;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
            <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90dvh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Configure Installment Schedule</h3>
                <button type="button" onClick={() => setInstOpen(false)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleSaveInstallments} className="mt-4 space-y-4 text-xs">
                <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950">
                  <div>
                    <div className="text-[11px] text-slate-500">Final Payable</div>
                    <div className="font-mono-tabular font-bold">₹{Number(fee.final_payable).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Verified Advance Deducted</div>
                    <div className="font-mono-tabular font-bold text-sky-600">-₹{verifiedAdvance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Remaining Balance to Schedule</div>
                    <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">₹{remainingTarget.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setInstPlanMode('auto')}
                      className={`rounded-lg px-3 py-1.5 font-medium ${instPlanMode === 'auto' ? 'bg-[var(--crm-primary)] text-white' : 'border border-slate-300 dark:border-slate-700'}`}
                    >
                      Auto Equal Split (1–12)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInstPlanMode('custom');
                        if (instCustomRows.length === 0) {
                          setInstCustomRows(previewAuto.map((d) => ({ title: d.title, amount_due: d.amount_due, due_date: d.due_date })));
                        }
                      }}
                      className={`rounded-lg px-3 py-1.5 font-medium ${instPlanMode === 'custom' ? 'bg-[var(--crm-primary)] text-white' : 'border border-slate-300 dark:border-slate-700'}`}
                    >
                      Custom Installments
                    </button>
                  </div>
                  {instPlanMode === 'custom' && (
                    <button
                      type="button"
                      onClick={() =>
                        setInstCustomRows(previewAuto.map((d) => ({ title: d.title, amount_due: d.amount_due, due_date: d.due_date })))
                      }
                      className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      Reset to {instAutoCount} Equal Split
                    </button>
                  )}
                </div>

                {instPlanMode === 'auto' ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="block font-medium mb-1">Installment Plan</label>
                        <select
                          value={instAutoCount}
                          onChange={(e) => setInstAutoCount(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                        >
                          {INSTALLMENT_PLAN_OPTIONS.map((opt) => (
                            <option key={opt.count} value={opt.count}>
                              {opt.label}
                            </option>
                          ))}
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
                      <div>
                        <label className="block font-medium mb-1">Interval Schedule</label>
                        <div className="flex gap-1.5">
                          <select
                            value={instIntervalMode}
                            onChange={(e) => setInstIntervalMode(e.target.value as 'monthly' | 'custom_days')}
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-2 dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="monthly">Monthly</option>
                            <option value="custom_days">Custom Days</option>
                          </select>
                          {instIntervalMode === 'custom_days' && (
                            <input
                              type="number"
                              min="1"
                              max="365"
                              value={instIntervalDays}
                              onChange={(e) => setInstIntervalDays(Math.max(1, Number(e.target.value || 30)))}
                              className="w-16 rounded-lg border border-slate-300 px-2 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                              title="Days between installments"
                            />
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-[11px]">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                            <th className="px-3 py-1.5">#</th>
                            <th className="px-3 py-1.5">Title</th>
                            <th className="px-3 py-1.5">Due Date</th>
                            <th className="px-3 py-1.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {previewAuto.map((r) => (
                            <tr key={r.installment_number}>
                              <td className="px-3 py-1.5 font-mono-tabular">{r.installment_number}</td>
                              <td className="px-3 py-1.5">{r.title}</td>
                              <td className="px-3 py-1.5 font-mono-tabular">{formatDateOnly(r.due_date)}</td>
                              <td className="px-3 py-1.5 text-right font-mono-tabular font-semibold">₹{Number(r.amount_due).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between rounded bg-slate-50 px-3 py-1.5 text-[11px] dark:bg-slate-950">
                      <span>
                        Custom Sum: <strong className="font-mono-tabular">₹{customSum.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                      </span>
                      <span className={Math.abs(customDiff) <= 0.05 ? 'font-semibold text-emerald-600' : 'font-semibold text-red-600'}>
                        {Math.abs(customDiff) <= 0.05
                          ? 'Matches Remaining Balance'
                          : `Difference: ${customDiff > 0 ? '+' : ''}₹${customDiff.toFixed(2)}`}
                      </span>
                    </div>
                    {instCustomRows.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-1 gap-2 items-center rounded-lg border border-slate-200 p-2 sm:border-0 sm:p-0 sm:grid-cols-12 dark:border-slate-800">
                        <input
                          value={row.title}
                          onChange={(e) =>
                            setInstCustomRows((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                          }
                          placeholder="Title"
                          className="sm:col-span-5 rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          type="number"
                          step="0.01"
                          value={row.amount_due}
                          onChange={(e) =>
                            setInstCustomRows((prev) => prev.map((x, i) => (i === idx ? { ...x, amount_due: e.target.value } : x)))
                          }
                          placeholder="Amount"
                          className="sm:col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          type="date"
                          value={row.due_date}
                          onChange={(e) =>
                            setInstCustomRows((prev) => prev.map((x, i) => (i === idx ? { ...x, due_date: e.target.value } : x)))
                          }
                          className="sm:col-span-3 rounded-lg border border-slate-300 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <button
                          type="button"
                          onClick={() => setInstCustomRows((prev) => prev.filter((_, i) => i !== idx))}
                          disabled={instCustomRows.length <= 1}
                          className="sm:col-span-1 justify-self-end sm:justify-self-auto text-red-500 hover:text-red-700 disabled:opacity-30"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    {instCustomRows.length < 12 && (
                      <button
                        type="button"
                        onClick={() =>
                          setInstCustomRows((prev) => [
                            ...prev,
                            {
                              title: `Installment ${prev.length + 1}`,
                              amount_due: '0',
                              due_date: addMonthsIso(instStartDate, prev.length),
                            },
                          ])
                        }
                        className="rounded border border-slate-300 px-2.5 py-1 font-medium dark:border-slate-700"
                      >
                        + Add Installment Row
                      </button>
                    )}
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
        );
      })()}

      <FeeReceiptModal paymentId={receiptPaymentId} onClose={() => setReceiptPaymentId(null)} />
      {en && (
        <StudentInfoLinkModal
          open={quickLinkModalOpen}
          onClose={() => setQuickLinkModalOpen(false)}
          enrolment={en}
          initialPortalUrl={bundle?.student_info?.active_token?.portal_url}
          initialExpiresAt={bundle?.student_info?.active_token?.expires_at}
          defaultValidityDays={bundle?.student_info?.portal_config?.link_validity_days || 7}
          onUpdated={loadProfile}
        />
      )}

      {/* ASSIGN COUPON / SPECIAL OFFER MODAL */}
      {assignOfferOpen && en && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Assign Coupon / Special Admission Offer</h3>
              <button type="button" onClick={() => setAssignOfferOpen(false)} className="text-slate-500 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAssignOfferSubmit} className="mt-4 space-y-4 text-xs">
              {ctx?.can_create_coupons && (
                <div className="flex flex-wrap gap-1.5 rounded-lg bg-slate-100 p-1 w-full sm:w-fit dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setAssignMode('existing')}
                    className={`rounded-md px-3 py-1 font-semibold ${
                      assignMode === 'existing' ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Active Coupon
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssignMode('inline')}
                    className={`rounded-md px-3 py-1 font-semibold ${
                      assignMode === 'inline' ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    + Individual Student Offer
                  </button>
                </div>
              )}

              {assignMode === 'existing' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block font-medium mb-1">Select Active Coupon *</label>
                    <select
                      required
                      value={assignCouponId}
                      onChange={(e) => {
                        setAssignCouponId(e.target.value);
                        setAssignTerms('');
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="">-- Choose coupon --</option>
                      {[...eligibleCoupons]
                        .sort((a, b) => {
                          const refId = bundle?.offer_bundle?.referral_attribution?.referral_profile_id;
                          const aMatch = refId && Number(a.referral_profile_id) === Number(refId) ? 1 : 0;
                          const bMatch = refId && Number(b.referral_profile_id) === Number(refId) ? 1 : 0;
                          return bMatch - aMatch;
                        })
                        .map((cp) => {
                          const attr = bundle?.offer_bundle?.referral_attribution;
                          const matchesRef =
                            attr?.referral_profile_id && Number(cp.referral_profile_id) === Number(attr.referral_profile_id);
                          return (
                            <option key={cp.id} value={cp.id}>
                              {matchesRef ? `[Matches Referral: ${attr.owner_name}] ` : ''}
                              {cp.coupon_code} · {cp.coupon_name} ({cp.discount_type === 'Percentage' ? `${cp.discount_value}%` : `₹${cp.discount_value}`})
                            </option>
                          );
                        })}
                    </select>
                  </div>
                  {assignPreview && (
                    <div
                      className={`rounded-lg border px-3 py-2 ${
                        assignPreview.eligible
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                          : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300'
                      }`}
                    >
                      {assignPreview.eligible
                        ? `Eligible · Benefit (Applies Only After Student Enters Code): ₹${assignPreview.discount_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                        : assignPreview.error}
                    </div>
                  )}
                  <div>
                    <label className="block font-medium mb-1">Offer Terms (Optional)</label>
                    <textarea
                      rows={2}
                      value={assignTerms}
                      onChange={(e) => setAssignTerms(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block font-medium mb-1">Offer Title *</label>
                    <input
                      required
                      value={inlineOfferName}
                      onChange={(e) => setInlineOfferName(e.target.value)}
                      placeholder="e.g. Counsellor Special Scholarship"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Custom Code (Optional)</label>
                    <input
                      value={inlineOfferCode}
                      onChange={(e) => setInlineOfferCode(e.target.value.toUpperCase())}
                      placeholder="Auto SPEC-..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular uppercase dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Valid Until</label>
                    <input
                      type="date"
                      value={inlineOfferValidUntil}
                      onChange={(e) => setInlineOfferValidUntil(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Discount Type</label>
                    <select
                      value={inlineOfferType}
                      onChange={(e) => setInlineOfferType(e.target.value as CouponDiscountType)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="Fixed Amount">Fixed Amount (INR)</option>
                      <option value="Percentage">Percentage (%)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Discount Value *</label>
                    <input
                      type="number"
                      required
                      min="0.01"
                      step="0.01"
                      value={inlineOfferValue}
                      onChange={(e) => setInlineOfferValue(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  {inlineOfferType === 'Percentage' && (
                    <div className="sm:col-span-2">
                      <label className="block font-medium mb-1">Max Discount Cap (INR, Optional)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={inlineOfferCap}
                        onChange={(e) => setInlineOfferCap(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inlineOfferCombinable}
                        onChange={(e) => setInlineOfferCombinable(e.target.checked)}
                      />
                      Combinable with existing manual discounts
                    </label>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium mb-1">Terms &amp; Conditions</label>
                    <textarea
                      rows={2}
                      value={inlineOfferTerms}
                      onChange={(e) => setInlineOfferTerms(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </div>
              )}

              {en.email && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={assignSendEmail}
                    onChange={(e) => setAssignSendEmail(e.target.checked)}
                  />
                  Send special offer email notification to {en.email}
                </label>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setAssignOfferOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAssignOffer || (assignMode === 'existing' && assignPreview !== null && !assignPreview.eligible)}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingAssignOffer ? 'Assigning...' : 'Assign Offer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* REVOKE / REVERSE REDEMPTION OFFER MODAL */}
      {revokeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {revokeActionMode === 'reverse_redeemed'
                ? `Reverse Redeemed Coupon ${revokeTarget.coupon_code_snapshot}`
                : `Revoke Offer ${revokeTarget.coupon_code_snapshot}`}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {revokeActionMode === 'reverse_redeemed'
                ? 'Reversing removes this redeemed coupon from the student fee account, restores coupon usage quota, recalculates remaining balance and unpaid installments, and keeps any valid scholarship intact.'
                : 'Revoking withdraws this assigned coupon from the student portal, blocks future apply/redemption, and clears any unredeemed coupon adjustment.'}
            </p>
            <form onSubmit={handleRevokeOffer} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  {revokeActionMode === 'reverse_redeemed' ? 'Reversal Reason *' : 'Revocation Reason *'}
                </label>
                <textarea
                  rows={2}
                  required
                  value={revokeReason}
                  onChange={(e) => {
                    setRevokeReason(e.target.value);
                    if (revokeError) setRevokeError(null);
                  }}
                  placeholder={
                    revokeActionMode === 'reverse_redeemed'
                      ? 'Provide a clear audit reason (min 5 characters)...'
                      : 'Provide a clear revocation reason (min 5 characters)...'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
                {revokeError && <p className="mt-1 text-[11px] font-medium text-rose-600">{revokeError}</p>}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRevokeTarget(null);
                    setRevokeError(null);
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={revokingOffer}
                  className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {revokingOffer
                    ? 'Processing...'
                    : revokeActionMode === 'reverse_redeemed'
                    ? 'Confirm Reversal'
                    : 'Confirm Revoke'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT SCHOLARSHIP / DISCOUNT MODAL */}
      {editingAdj && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Edit {editingAdj.adjustment_type}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Updating recalculates Final Payable and Remaining Balance while keeping any applied coupon intact.
            </p>
            <form onSubmit={handleSaveEditAdjustment} className="mt-4 space-y-3 text-xs">
              {editingAdj.adjustment_type === 'Scholarship' && (
                <div>
                  <label className="mb-1 block font-medium">Calculation Mode</label>
                  <select
                    value={editAdjCalcMode}
                    onChange={(e) => setEditAdjCalcMode(e.target.value as 'Fixed' | 'Percentage')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Fixed">Fixed Amount (INR)</option>
                    <option value="Percentage">Percentage (%)</option>
                  </select>
                </div>
              )}
              <div>
                <label className="mb-1 block font-medium">
                  {editAdjCalcMode === 'Percentage' ? 'Discount Percentage (%) *' : 'Discount Amount (INR) *'}
                </label>
                <input
                  type="number"
                  required
                  min="0.01"
                  step="0.01"
                  max={editAdjCalcMode === 'Percentage' ? '100' : undefined}
                  value={editAdjValue}
                  onChange={(e) => setEditAdjValue(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Reason *</label>
                <input
                  required
                  value={editAdjReason}
                  onChange={(e) => setEditAdjReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingAdj(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEditAdj}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingEditAdj ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* REVOKE APPROVED SCHOLARSHIP / DISCOUNT MODAL */}
      {revokeAdjTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Revoke Approved {revokeAdjTarget.adjustment_type}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Revoking ₹{Number(revokeAdjTarget.calculated_amount).toLocaleString('en-IN')} restores the pre-adjustment fee while preserving any valid applied coupon.
            </p>
            <form onSubmit={handleConfirmRevokeAdjustment} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium">Revocation Reason *</label>
                <textarea
                  rows={2}
                  required
                  value={revokeAdjReason}
                  onChange={(e) => {
                    setRevokeAdjReason(e.target.value);
                    if (revokeAdjError) setRevokeAdjError(null);
                  }}
                  placeholder="Provide a meaningful reason (min 5 characters)..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
                {revokeAdjError && <p className="mt-1 text-[11px] font-medium text-rose-600">{revokeAdjError}</p>}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRevokeAdjTarget(null);
                    setRevokeAdjError(null);
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={revokingAdj}
                  className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {revokingAdj ? 'Revoking...' : 'Confirm Revoke'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* REMOVE PENDING SCHOLARSHIP / DISCOUNT MODAL */}
      {removeAdjTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Remove Pending {removeAdjTarget.adjustment_type}?
            </h3>
            <p className="mt-1.5 text-xs text-slate-500">
              This removes the unapproved request of ₹{Number(removeAdjTarget.calculated_amount).toLocaleString('en-IN')} from active consideration.
            </p>
            <div className="mt-5 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setRemoveAdjTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removingAdj}
                onClick={handleConfirmRemoveAdjustment}
                className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
              >
                {removingAdj ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
