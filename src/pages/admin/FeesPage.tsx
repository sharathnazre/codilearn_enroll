import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CreditCard,
  Database,
  Download,
  ExternalLink,
  IndianRupee,
  RefreshCw,
  Save,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type {
  AdmissionRules,
  Course,
  FeeAdjustment,
  FeeInstallment,
  FeeStructure,
  PaymentType,
  RefundRecord,
  StudentFeeAccount,
} from '../../types/crm';
import {
  cleanModerationReasonDisplay,
  formatDateOnly,
  formatDateTime,
  validateModerationReason,
} from '../../utils/validation';
import { todayIsoDate } from '../../utils/crmHelpers';
import { FeeReceiptModal } from '../../components/FeeReceiptModal';

const FEE_STATUS_OPTIONS = [
  'Unpaid',
  'Partially Paid',
  'Paid',
  'Overdue',
  'Refund Pending',
  'Partially Refunded',
  'Refunded',
  'Cancelled',
] as const;

const PAYMENT_METHODS = ['UPI', 'Bank Transfer', 'Cash', 'Card', 'Payment Gateway', 'Cheque', 'Other'] as const;
const ELECTRONIC_REF_METHODS = ['UPI', 'Bank Transfer', 'Card', 'Cheque'];

function getFeeStatusBadgeClass(status?: string | null): string {
  switch (status) {
    case 'Paid':
    case 'Paid in Full':
      return 'bg-emerald-50 text-emerald-700';
    case 'Partially Paid':
      return 'bg-sky-50 text-sky-700';
    case 'Overdue':
      return 'bg-red-50 text-red-700';
    case 'Refund Pending':
      return 'bg-amber-50 text-amber-800';
    case 'Partially Refunded':
    case 'Refunded':
      return 'bg-purple-50 text-purple-700';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

export const FeesPage: React.FC = () => {
  const { navigate, routeSearch, user, hasPermission, toast } = useApp();
  const canConfigure = hasPermission('fees.configure') && user?.role_slug !== 'management_readonly';
  const canCollect = hasPermission('fees.collect') && user?.role_slug !== 'management_readonly';
  const canDiscounts = hasPermission('fees.discounts') && user?.role_slug !== 'management_readonly';
  const canRefunds = hasPermission('fees.refunds') && user?.role_slug !== 'management_readonly';
  const canExport = hasPermission('fees.reports') || hasPermission('reports.export');
  const canViewLedger = hasPermission('fees.view') || hasPermission('fees.reports');
  const canViewAdjustments = hasPermission('fees.view') || hasPermission('fees.discounts') || hasPermission('fees.refunds');
  const canViewStructures = hasPermission('fees.configure') || hasPermission('fees.view');
  const defaultTab: 'accounts' | 'dues' | 'adjustments' | 'structures' = canViewLedger ? 'accounts' : 'structures';

  const resolveFeeTab = useCallback(
    (searchStr: string): 'accounts' | 'dues' | 'adjustments' | 'structures' => {
      const requested = new URLSearchParams(searchStr).get('tab');
      if (requested === 'accounts' && canViewLedger) return 'accounts';
      if (requested === 'dues' && canViewLedger) return 'dues';
      if (requested === 'adjustments' && canViewAdjustments) return 'adjustments';
      if (requested === 'structures' && canViewStructures) return 'structures';
      return defaultTab;
    },
    [canViewAdjustments, canViewLedger, canViewStructures, defaultTab]
  );

  const [activeTab, setActiveTab] = useState<'accounts' | 'dues' | 'adjustments' | 'structures'>(() =>
    resolveFeeTab(routeSearch)
  );

  useEffect(() => {
    setActiveTab(resolveFeeTab(routeSearch));
  }, [resolveFeeTab, routeSearch]);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<StudentFeeAccount[]>([]);
  const [summary, setSummary] = useState({
    total_expected: 0,
    total_collected: 0,
    total_refunded: 0,
    net_collected: 0,
    total_outstanding: 0,
    overdue_amount: 0,
    overdue_accounts: 0,
    today_collections: 0,
    month_collections: 0,
    pending_adjustments_count: 0,
    pending_refunds_count: 0,
  });
  const [courseBreakdown, setCourseBreakdown] = useState<any[]>([]);
  const [upcomingDues, setUpcomingDues] = useState<FeeInstallment[]>([]);
  const [adjustments, setAdjustments] = useState<FeeAdjustment[]>([]);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [structures, setStructures] = useState<FeeStructure[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [admissionRules, setAdmissionRules] = useState<AdmissionRules>({
    require_advance_for_enrolment: false,
    auto_confirm_on_advance_payment: true,
    require_tx_ref_for_non_cash: true,
  });

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Quick Collect Payment Modal
  const [payAccount, setPayAccount] = useState<{
    student_fee_id: number;
    enrolment_id: number;
    student_name: string;
    admission_number: string;
    outstanding: number;
    installment_id?: number;
  } | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [payMethod, setPayMethod] = useState<(typeof PAYMENT_METHODS)[number]>('UPI');
  const [payType, setPayType] = useState<PaymentType>('Installment');
  const [payReceivedById, setPayReceivedById] = useState('');
  const [payGatewayVerified, setPayGatewayVerified] = useState(true);
  const [payTxRef, setPayTxRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [savingPay, setSavingPay] = useState(false);

  // Course Structure Edit Modal
  const [editingStructure, setEditingStructure] = useState<FeeStructure | null>(null);
  const [savingStruct, setSavingStruct] = useState(false);

  // Receipt Modal
  const [receiptPaymentId, setReceiptPaymentId] = useState<number | null>(null);

  // Discount / Scholarship Edit / Revoke / Remove Modals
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

  const loadFees = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [feesRes, adjRes, refRes, structRes, crsRes, staffRes] = await Promise.allSettled([
        hasPermission('fees.view') || hasPermission('fees.reports')
          ? api.listFees({
              page,
              per_page: 20,
              search: search.trim() || undefined,
              fee_status: statusFilter || undefined,
              course_id: courseFilter || undefined,
              overdue_only: overdueOnly ? 1 : undefined,
            })
          : Promise.resolve(null),
        hasPermission('fees.view') || hasPermission('fees.discounts') || hasPermission('fees.reports')
          ? api.listFeeAdjustments()
          : Promise.resolve(null),
        hasPermission('fees.view') || hasPermission('fees.refunds') || hasPermission('fees.reports')
          ? api.listFeeRefunds()
          : Promise.resolve(null),
        api.listFeeStructures(),
        api.listCourses(true),
        canCollect ? api.listUsers(true) : Promise.resolve(null),
      ]);

      if (feesRes.status === 'fulfilled' && feesRes.value) {
        setMigrationRequired(Boolean(feesRes.value.data.migration_required));
        setAccounts(feesRes.value.data.items || []);
        if (feesRes.value.data.summary) setSummary(feesRes.value.data.summary);
        setCourseBreakdown(feesRes.value.data.course_breakdown || []);
        setUpcomingDues(feesRes.value.data.upcoming_dues || []);
        setTotalPages(Math.max(1, feesRes.value.data.pagination?.total_pages || 1));
      } else if (feesRes.status === 'rejected') {
        throw feesRes.reason;
      }

      if (adjRes.status === 'fulfilled' && adjRes.value) {
        setAdjustments(adjRes.value.data.items || []);
      }
      if (refRes.status === 'fulfilled' && refRes.value) {
        setRefunds(refRes.value.data.items || []);
      }
      if (structRes.status === 'fulfilled') {
        if (structRes.value.data.migration_required) setMigrationRequired(true);
        setStructures(structRes.value.data.structures || []);
        if (structRes.value.data.admission_rules) {
          setAdmissionRules(structRes.value.data.admission_rules);
        }
      }
      if (crsRes.status === 'fulfilled') {
        setCourses(crsRes.value.data.courses || []);
      }
      if (staffRes.status === 'fulfilled' && staffRes.value?.data?.users) {
        setStaff(staffRes.value.data.users);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load fee management workspace.');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, courseFilter, overdueOnly, hasPermission, canCollect]);

  useEffect(() => {
    loadFees();
  }, [loadFees]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payAccount) return;
    if (
      admissionRules.require_tx_ref_for_non_cash &&
      ELECTRONIC_REF_METHODS.includes(payMethod) &&
      !payTxRef.trim()
    ) {
      toast('error', 'Reference Required', `Transaction reference / UTR is required for ${payMethod} payments.`);
      return;
    }
    setSavingPay(true);
    try {
      const res = await api.recordPayment({
        student_fee_id: payAccount.student_fee_id,
        amount: Number(payAmount),
        payment_date: payDate,
        payment_method: payMethod,
        payment_type: payType,
        transaction_reference: payTxRef.trim(),
        installment_id: payAccount.installment_id,
        received_by_admin_id: payReceivedById ? Number(payReceivedById) : undefined,
        gateway_verified: payMethod === 'Payment Gateway' ? payGatewayVerified : true,
        notes: payNotes.trim(),
      });
      toast(
        'success',
        res.data?.auto_confirmed_enrolment ? 'Payment Recorded & Enrolment Confirmed' : 'Payment Recorded',
        `Receipt #${res.data.receipt_number}`
      );
      setPayAccount(null);
      loadFees();
      if (res.data?.payment_id && res.data?.verification_status === 'Verified') {
        setReceiptPaymentId(res.data.payment_id);
      }
    } catch (err) {
      toast('error', 'Payment Failed', err instanceof ApiError ? err.message : 'Unable to record payment.');
    } finally {
      setSavingPay(false);
    }
  };

  const handleSaveStructure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStructure) return;
    setSavingStruct(true);
    try {
      await api.saveFeeStructure({
        course_id: editingStructure.course_id,
        standard_fee: Number(editingStructure.standard_fee || 0),
        registration_fee: Number(editingStructure.registration_fee || 0),
        admission_fee: Number(editingStructure.admission_fee || 0),
        additional_charges: Number(editingStructure.additional_charges || 0),
        tax_percent: Number(editingStructure.tax_percent || 0),
        discount_eligible: Boolean(editingStructure.discount_eligible),
        max_discount_percent: Number(editingStructure.max_discount_percent || 0),
        installments_allowed: Boolean(editingStructure.installments_allowed),
        default_installments: Number(editingStructure.default_installments || 2),
        is_active: Boolean(editingStructure.is_active),
      });
      toast('success', 'Course Fee Structure Saved');
      setEditingStructure(null);
      loadFees();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Unable to update course fee structure.');
    } finally {
      setSavingStruct(false);
    }
  };

  const handleAdjustmentAction = async (id: number, action: 'approve' | 'reject') => {
    try {
      await api.saveFeeAdjustment({ action, id });
      toast('success', action === 'approve' ? 'Discount Approved' : 'Discount Rejected');
      loadFees();
    } catch (err) {
      toast('error', 'Failed', err instanceof ApiError ? err.message : 'Could not update discount.');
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
      toast('success', 'Adjustment Updated', 'Fee balance and installments recalculated cleanly.');
      setEditingAdj(null);
      loadFees();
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
      loadFees();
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
      toast('success', 'Scholarship / Discount Revoked', 'Fee balance and installments recalculated.');
      setRevokeAdjTarget(null);
      setRevokeAdjReason('');
      loadFees();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not revoke approved adjustment.';
      setRevokeAdjError(msg);
      toast('error', 'Revoke Failed', msg);
    } finally {
      setRevokingAdj(false);
    }
  };

  const handleRefundAction = async (id: number, action: 'approve' | 'process' | 'reject') => {
    try {
      await api.saveFeeRefund({ action, id });
      toast('success', 'Refund Updated');
      loadFees();
    } catch (err) {
      toast('error', 'Failed', err instanceof ApiError ? err.message : 'Could not update refund.');
    }
  };

  const exportCsvUrl = api.buildFeesCsvUrl({
    search: search.trim() || undefined,
    fee_status: statusFilter || undefined,
    course_id: courseFilter || undefined,
    overdue_only: overdueOnly ? '1' : undefined,
  });

  return (
    <AdminLayout
      title="Student Fee Management"
      breadcrumb="Fees & Accounting"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {canExport && !migrationRequired && (
            <a
              href={exportCsvUrl}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" /> Export Fee CSV
            </a>
          )}
          <button
            type="button"
            onClick={loadFees}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      }
    >
      {migrationRequired && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <Database className="h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <div className="font-bold">Database Migration Required (v2026_12_16_0008)</div>
              <div className="mt-0.5">
                Fee structures, student fee ledgers, installments, and payment tables are pending migration.
              </div>
            </div>
          </div>
          {hasPermission('diagnostics.view') && (
            <button
              type="button"
              onClick={() => navigate('/diagnostics/')}
              className="rounded-lg bg-amber-600 px-3.5 py-2 font-semibold text-white hover:bg-amber-700"
            >
              Open Database Diagnostics
            </button>
          )}
        </div>
      )}

      {/* Financial KPI Cards */}
      {(hasPermission('fees.view') || hasPermission('fees.reports')) && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500">Expected Fees</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">
              ₹{Number(summary.total_expected).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500">Net Collected</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-600">
              ₹{Number(summary.net_collected).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500">Total Outstanding</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-amber-600">
              ₹{Number(summary.total_outstanding).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500">Overdue ({summary.overdue_accounts} accts)</div>
            <div className="mt-1 font-mono-tabular text-lg font-bold text-red-600">
              ₹{Number(summary.overdue_amount).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500">Today / This Month</div>
            <div className="mt-1 font-mono-tabular text-sm font-bold text-slate-900 dark:text-white">
              ₹{Number(summary.today_collections).toLocaleString('en-IN')}
            </div>
            <div className="font-mono-tabular text-[11px] text-slate-400">
              Month: ₹{Number(summary.month_collections).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] text-slate-500">Refunds &amp; Pending</div>
            <div className="mt-1 font-mono-tabular text-sm font-bold text-purple-600">
              ₹{Number(summary.total_refunded).toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] text-slate-400">
              {summary.pending_adjustments_count + summary.pending_refunds_count} approvals waiting
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mb-5 flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-full sm:w-fit max-w-full dark:bg-slate-800">
        {[
          { id: 'accounts', label: 'Student Fee Accounts', show: canViewLedger },
          { id: 'dues', label: `Upcoming & Overdue Dues (${upcomingDues.length})`, show: canViewLedger },
          {
            id: 'adjustments',
            label: `Discounts & Refunds (${summary.pending_adjustments_count + summary.pending_refunds_count})`,
            show: canViewAdjustments,
          },
          { id: 'structures', label: 'Course Fee Setup', show: canViewStructures },
        ]
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id as any);
                navigate(`/fees/?tab=${t.id}`, { replace: true });
              }}
              className={`rounded-md px-3.5 py-2 sm:py-1.5 text-xs font-medium transition-colors ${
                activeTab === t.id
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* TAB 1: STUDENT FEE ACCOUNTS */}
      {activeTab === 'accounts' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search student, admission #, mobile, course..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">All Fee Statuses</option>
              {FEE_STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-3">
              <select
                value={courseFilter}
                onChange={(e) => {
                  setCourseFilter(e.target.value);
                  setPage(1);
                }}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Courses</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-xs whitespace-nowrap cursor-pointer">
                <input
                  type="checkbox"
                  checked={overdueOnly}
                  onChange={(e) => {
                    setOverdueOnly(e.target.checked);
                    setPage(1);
                  }}
                />
                Overdue
              </label>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-medium">Student &amp; Admission #</th>
                  <th className="px-3 py-3 font-medium">Course</th>
                  <th className="px-3 py-3 text-right font-medium">Final Payable</th>
                  <th className="px-3 py-3 text-right font-medium">Paid</th>
                  <th className="px-3 py-3 text-right font-medium">Outstanding</th>
                  <th className="px-3 py-3 font-medium">Next Due</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                      Loading student fee accounts...
                    </td>
                  </tr>
                ) : accounts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                      No student fee accounts found.
                    </td>
                  </tr>
                ) : (
                  accounts.map((sf) => (
                    <tr key={sf.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => navigate(`/enrolments/${sf.enrolment_id}`)}
                          className="font-mono-tabular font-bold text-[var(--crm-primary)] hover:underline"
                        >
                          {sf.admission_number}
                        </button>
                        <div className="font-semibold text-slate-900 dark:text-white">{sf.full_name}</div>
                        <div className="font-mono-tabular text-[11px] text-slate-500">{sf.mobile_number}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium">{sf.course_name}</div>
                        <div className="text-[11px] text-slate-400">{sf.installment_plan}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono-tabular font-semibold">
                        <div>₹{Number(sf.final_payable).toLocaleString('en-IN')}</div>
                        {(Number(sf.scholarship_discount || 0) > 0 || Number(sf.coupon_discount || 0) > 0) && (
                          <div className="text-[10px] font-normal text-emerald-700 dark:text-emerald-400">
                            {Number(sf.scholarship_discount || 0) > 0
                              ? `Schol -₹${Number(sf.scholarship_discount).toLocaleString('en-IN')}`
                              : ''}
                            {Number(sf.scholarship_discount || 0) > 0 && Number(sf.coupon_discount || 0) > 0 ? ' · ' : ''}
                            {Number(sf.coupon_discount || 0) > 0
                              ? `Cpn -₹${Number(sf.coupon_discount).toLocaleString('en-IN')}`
                              : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono-tabular text-emerald-600 font-semibold">
                        ₹{Number(sf.total_paid).toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-3 text-right font-mono-tabular text-red-600 font-bold">
                        ₹{Number(sf.outstanding_balance).toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-3 font-mono-tabular text-[11px]">
                        {sf.next_due_date ? formatDateOnly(sf.next_due_date) : '—'}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${getFeeStatusBadgeClass(sf.fee_status)}`}
                        >
                          {sf.fee_status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {canCollect && Number(sf.outstanding_balance) > 0 && sf.fee_status !== 'Cancelled' && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayAccount({
                                student_fee_id: sf.id,
                                enrolment_id: sf.enrolment_id,
                                student_name: sf.full_name || '',
                                admission_number: sf.admission_number || '',
                                outstanding: Number(sf.outstanding_balance),
                              });
                              setPayAmount(String(sf.outstanding_balance));
                              setPayDate(todayIsoDate());
                              setPayMethod('UPI');
                              setPayType(Number(sf.total_paid || 0) <= 0 ? 'Advance' : 'Installment');
                              setPayReceivedById(user?.id ? String(user.id) : '');
                              setPayGatewayVerified(true);
                              setPayTxRef('');
                              setPayNotes('');
                            }}
                            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                          >
                            <IndianRupee className="h-3 w-3" /> Collect
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => navigate(`/enrolments/${sf.enrolment_id}`)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                        >
                          Ledger <ExternalLink className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40 dark:border-slate-700"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40 dark:border-slate-700"
                >
                  Next
                </button>
              </div>
            </div>
          )}

          {/* Course-Wise Revenue BarChart */}
          {courseBreakdown.length > 0 && (
            <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">Course-Wise Collection vs. Outstanding</h3>
              <div className="h-64 min-w-0 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={courseBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="course_name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="net_collected" name="Net Collected" fill="#059669" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="outstanding_total" name="Outstanding" fill="#d97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: UPCOMING & OVERDUE INSTALLMENT DUES */}
      {activeTab === 'dues' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Pending &amp; Overdue Fee Installments</h3>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <th className="py-2 font-medium">Due Date</th>
                <th className="py-2 font-medium">Student &amp; Admission #</th>
                <th className="py-2 font-medium">Course &amp; Installment</th>
                <th className="py-2 text-right font-medium">Remaining Due</th>
                <th className="py-2 pl-3 font-medium">Status</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {upcomingDues.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No overdue or pending installments.
                  </td>
                </tr>
              ) : (
                upcomingDues.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 font-mono-tabular font-semibold">{formatDateOnly(d.due_date)}</td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={() => navigate(`/enrolments/${d.enrolment_id}`)}
                        className="font-semibold text-[var(--crm-primary)] hover:underline"
                      >
                        {d.full_name} ({d.admission_number})
                      </button>
                      <div className="text-[11px] text-slate-500">{d.mobile_number}</div>
                    </td>
                    <td className="py-2.5">
                      {d.course_name} · {d.title}
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular font-bold text-red-600">
                      ₹{Number(d.remaining_due || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 pl-3">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          d.status === 'Overdue' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {d.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      {canCollect && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayAccount({
                              student_fee_id: d.student_fee_id,
                              enrolment_id: d.enrolment_id || 0,
                              student_name: d.full_name || '',
                              admission_number: d.admission_number || '',
                              outstanding: Number(d.remaining_due || 0),
                              installment_id: d.id,
                            });
                            setPayAmount(String(d.remaining_due || 0));
                            setPayDate(todayIsoDate());
                            setPayMethod('UPI');
                            setPayType('Installment');
                            setPayReceivedById(user?.id ? String(user.id) : '');
                            setPayGatewayVerified(true);
                            setPayTxRef('');
                            setPayNotes(`Installment: ${d.title}`);
                          }}
                          className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          Collect ₹{Number(d.remaining_due || 0).toLocaleString('en-IN')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: DISCOUNTS & REFUNDS */}
      {activeTab === 'adjustments' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Discounts &amp; Scholarships Queue</h3>
            {adjustments.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No discount requests found.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {adjustments.map((a) => {
                  const isCouponEntry = a.source_type === 'coupon' || String(a.reason || '').startsWith('[Coupon ');
                  const cleanRevoke = a.revoke_reason_clean ?? cleanModerationReasonDisplay(a.revoke_reason);
                  const modeTag =
                    a.calculation_mode === 'Percentage' || a.adjustment_type === 'Percentage Discount'
                      ? `${Number(a.input_value || 0)}%`
                      : 'Fixed';
                  return (
                    <div key={a.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => navigate(`/enrolments/${a.enrolment_id}`)}
                          className="font-semibold text-[var(--crm-primary)] hover:underline"
                        >
                          {a.student_name} ({a.admission_number})
                        </button>
                        <div className="font-medium text-slate-900 dark:text-white">
                          {a.adjustment_type} ({modeTag}) · ₹{Number(a.calculated_amount).toLocaleString('en-IN')}
                        </div>
                        <div className="text-slate-500">{a.reason}</div>
                        {cleanRevoke && (
                          <div className="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400">
                            Revoked: {cleanRevoke}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-400">
                          {formatDateTime(a.created_at)}
                          {a.revoked_by_name && ` · Revoked by ${a.revoked_by_name}`}
                          {a.removed_by_name && ` · Removed by ${a.removed_by_name}`}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            a.status === 'Approved'
                              ? 'bg-emerald-50 text-emerald-700'
                              : a.status === 'Rejected' || a.status === 'Revoked'
                              ? 'bg-red-50 text-red-700'
                              : a.status === 'Removed'
                              ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {a.status}
                        </span>
                        {canDiscounts && !isCouponEntry && a.status === 'Pending' && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleAdjustmentAction(a.id, 'approve')}
                              className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAdjustmentAction(a.id, 'reject')}
                              className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditAdjustmentModal(a)}
                              className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemoveAdjTarget(a)}
                              className="rounded border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:border-rose-900 dark:text-rose-300"
                            >
                              Remove
                            </button>
                          </div>
                        )}
                        {canDiscounts && !isCouponEntry && a.status === 'Approved' && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditAdjustmentModal(a)}
                              className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeAdjTarget(a);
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
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Refunds Queue</h3>
            {refunds.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No refund requests found.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {refunds.map((r) => (
                  <div key={r.id} className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <button
                        type="button"
                        onClick={() => navigate(`/enrolments/${r.enrolment_id}`)}
                        className="font-semibold text-[var(--crm-primary)] hover:underline"
                      >
                        {r.student_name} ({r.admission_number})
                      </button>
                      <div className="font-medium text-slate-900 dark:text-white">
                        ₹{Number(r.amount).toLocaleString('en-IN')} · {r.refund_method}
                      </div>
                      <div className="text-slate-500">{r.reason}</div>
                      <div className="text-[11px] text-slate-400">{formatDateTime(r.created_at)}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          r.status === 'Processed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : r.status === 'Rejected'
                            ? 'bg-red-50 text-red-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {r.status}
                      </span>
                      {canRefunds && (r.status === 'Requested' || r.status === 'Approved') && (
                        <div className="flex gap-1.5">
                          {r.status === 'Requested' && (
                            <button
                              type="button"
                              onClick={() => handleRefundAction(r.id, 'approve')}
                              className="rounded bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRefundAction(r.id, 'process')}
                            className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                          >
                            Process
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRefundAction(r.id, 'reject')}
                            className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: COURSE FEE STRUCTURES */}
      {activeTab === 'structures' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Course Fee Configurations</h3>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <th className="py-2 font-medium">Course</th>
                <th className="py-2 text-right font-medium">Standard Fee</th>
                <th className="py-2 text-right font-medium">Reg + Adm + Addl</th>
                <th className="py-2 text-right font-medium">Tax %</th>
                <th className="py-2 text-center font-medium">Max Discount</th>
                <th className="py-2 text-center font-medium">Installments</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {structures.map((st) => {
                const extras = Number(st.registration_fee || 0) + Number(st.admission_fee || 0) + Number(st.additional_charges || 0);
                return (
                  <tr key={st.course_id}>
                    <td className="py-2.5 font-semibold text-slate-900 dark:text-white">
                      {st.course_name} {st.course_code ? <span className="font-mono-tabular text-slate-400">({st.course_code})</span> : null}
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular">₹{Number(st.standard_fee || 0).toLocaleString('en-IN')}</td>
                    <td className="py-2.5 text-right font-mono-tabular">₹{extras.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 text-right font-mono-tabular">{Number(st.tax_percent || 0)}%</td>
                    <td className="py-2.5 text-center font-mono-tabular">
                      {st.discount_eligible ? `Up to ${Number(st.max_discount_percent || 0)}%` : 'Disabled'}
                    </td>
                    <td className="py-2.5 text-center">
                      {st.installments_allowed ? `Yes (Default ${st.default_installments})` : 'Full Only'}
                    </td>
                    <td className="py-2.5 text-right">
                      {canConfigure && (
                        <button
                          type="button"
                          onClick={() => setEditingStructure({ ...st })}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 font-medium text-[var(--crm-primary)] hover:bg-slate-50 dark:border-slate-700"
                        >
                          <Settings2 className="h-3 w-3" /> Configure
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Quick Payment Collection Modal */}
      {payAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                <CreditCard className="h-4 w-4 text-emerald-600" /> Collect Fee Payment
              </h3>
              <button type="button" onClick={() => setPayAccount(null)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="mt-4 space-y-3 text-xs">
              <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
                <div className="font-semibold text-slate-900 dark:text-white">
                  {payAccount.student_name} ({payAccount.admission_number})
                </div>
                <div className="text-slate-500">
                  Max Collectible: <strong className="font-mono-tabular">₹{payAccount.outstanding.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    max={payAccount.outstanding}
                    step="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Method *</label>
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">
                    Transaction Ref / UTR{' '}
                    {admissionRules.require_tx_ref_for_non_cash && ELECTRONIC_REF_METHODS.includes(payMethod) ? '*' : ''}
                  </label>
                  <input
                    required={Boolean(admissionRules.require_tx_ref_for_non_cash && ELECTRONIC_REF_METHODS.includes(payMethod))}
                    value={payTxRef}
                    onChange={(e) => setPayTxRef(e.target.value)}
                    placeholder={ELECTRONIC_REF_METHODS.includes(payMethod) ? 'Required UTR / Ref #' : 'Optional reference'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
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
                <button type="button" onClick={() => setPayAccount(null)} className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={savingPay} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white disabled:opacity-50">
                  {savingPay ? 'Recording...' : 'Save Payment & View Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Course Fee Structure Editor Modal */}
      {editingStructure && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Fee Configuration · {editingStructure.course_name}
              </h3>
              <button type="button" onClick={() => setEditingStructure(null)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStructure} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Standard Course Fee (INR)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editingStructure.standard_fee}
                    onChange={(e) => setEditingStructure({ ...editingStructure, standard_fee: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Registration Fee (INR)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editingStructure.registration_fee}
                    onChange={(e) => setEditingStructure({ ...editingStructure, registration_fee: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Admission Fee (INR)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editingStructure.admission_fee}
                    onChange={(e) => setEditingStructure({ ...editingStructure, admission_fee: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Additional Charges (INR)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editingStructure.additional_charges}
                    onChange={(e) => setEditingStructure({ ...editingStructure, additional_charges: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Tax / GST (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={editingStructure.tax_percent}
                    onChange={(e) => setEditingStructure({ ...editingStructure, tax_percent: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Max Discount (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={editingStructure.max_discount_percent}
                    onChange={(e) => setEditingStructure({ ...editingStructure, max_discount_percent: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Default Installments</label>
                  <input
                    type="number"
                    min="1"
                    max="12"
                    value={editingStructure.default_installments}
                    onChange={(e) => setEditingStructure({ ...editingStructure, default_installments: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="flex flex-col justify-end gap-2 pb-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editingStructure.discount_eligible)}
                      onChange={(e) => setEditingStructure({ ...editingStructure, discount_eligible: e.target.checked })}
                    />
                    Discounts Eligible
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editingStructure.installments_allowed)}
                      onChange={(e) => setEditingStructure({ ...editingStructure, installments_allowed: e.target.checked })}
                    />
                    Allow Installments
                  </label>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button type="button" onClick={() => setEditingStructure(null)} className="rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={savingStruct} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 font-semibold text-white">
                  <Save className="h-3.5 w-3.5" /> {savingStruct ? 'Saving...' : 'Save Fee Config'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <FeeReceiptModal paymentId={receiptPaymentId} onClose={() => setReceiptPaymentId(null)} />

      {/* EDIT SCHOLARSHIP / DISCOUNT MODAL */}
      {editingAdj && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Edit {editingAdj.adjustment_type} ({editingAdj.student_name})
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
