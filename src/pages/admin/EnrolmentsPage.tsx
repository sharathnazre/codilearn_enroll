import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  ExternalLink,
  GraduationCap,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type {
  Course,
  EnrolmentStatusType,
  EnrolmentSummary,
  EnquirySummary,
  FeeStructure,
  InstallmentPlanType,
} from '../../types/crm';
import { formatDateOnly } from '../../utils/validation';
import {
  INSTALLMENT_PLAN_OPTIONS,
  buildEqualInstallmentDrafts,
  formatInstallmentPlanValue,
  parseInstallmentPlanCount,
  todayIsoDate,
  type InstallmentDraftRow,
} from '../../utils/crmHelpers';

const ENROLMENT_STATUSES: EnrolmentStatusType[] = [
  'Admission Pending',
  'Enrolled',
  'Active',
  'On Hold',
  'Completed',
  'Cancelled',
  'Dropped Out',
];

function getEnrolmentStatusClass(status: string): string {
  switch (status) {
    case 'Active':
    case 'Enrolled':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'Completed':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900';
    case 'Admission Pending':
    case 'On Hold':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'Cancelled':
    case 'Dropped Out':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function getPaymentBadgeClass(status?: string | null): string {
  switch (status) {
    case 'Paid in Full':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'Partially Paid':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    case 'Overdue':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    case 'Refunded':
      return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

export const EnrolmentsPage: React.FC = () => {
  const { navigate, user, hasPermission, toast } = useApp();
  const canViewFees = hasPermission('fees.view');
  const canConfigureFees = hasPermission('fees.configure') && user?.role_slug !== 'management_readonly';
  const canApplyDiscount =
    (hasPermission('fees.discounts') || hasPermission('fees.configure')) &&
    user?.role_slug !== 'management_readonly';
  const canCustomizeSchedule =
    (hasPermission('fees.configure') || hasPermission('fees.collect')) &&
    user?.role_slug !== 'management_readonly';
  const canCreate =
    (hasPermission('enrolments.create') || hasPermission('enquiries.convert')) &&
    user?.role_slug !== 'management_readonly';
  const canExport = hasPermission('reports.export') || hasPermission('fees.reports');

  const [items, setItems] = useState<EnrolmentSummary[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Reference lists
  const [courses, setCourses] = useState<Course[]>([]);
  const [feeStructures, setFeeStructures] = useState<FeeStructure[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [enquiriesList, setEnquiriesList] = useState<EnquirySummary[]>([]);

  // Create / Convert Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [mode, setMode] = useState<'convert' | 'direct'>('direct');
  const [selectedEnquiryId, setSelectedEnquiryId] = useState<string>('');
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [alternatePhone, setAlternatePhone] = useState('');
  const [address, setAddress] = useState('');
  const [courseId, setCourseId] = useState<string>('');
  const [batchName, setBatchName] = useState('');
  const [trainingMode, setTrainingMode] = useState<'Online' | 'Offline' | 'Hybrid'>('Hybrid');
  const [admissionDate, setAdmissionDate] = useState(todayIsoDate());
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [durationLabel, setDurationLabel] = useState('');
  const [counsellorId, setCounsellorId] = useState<string>('');
  const [trainerId, setTrainerId] = useState<string>('');
  const [enrolStatus, setEnrolStatus] = useState<EnrolmentStatusType>('Enrolled');
  const [admissionNumber, setAdmissionNumber] = useState('');
  const [remarks, setRemarks] = useState('');

  // Fee breakdown fields inside enrolment modal
  const [courseFee, setCourseFee] = useState('0');
  const [registrationFee, setRegistrationFee] = useState('0');
  const [admissionFee, setAdmissionFee] = useState('0');
  const [additionalCharges, setAdditionalCharges] = useState('0');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [taxPercent, setTaxPercent] = useState('0');
  const [installmentPlan, setInstallmentPlan] = useState<InstallmentPlanType>('Full Payment');
  const [intervalMode, setIntervalMode] = useState<'monthly' | 'custom_days'>('monthly');
  const [customIntervalDays, setCustomIntervalDays] = useState('30');
  const [installmentStartDate, setInstallmentStartDate] = useState(todayIsoDate());
  const [startDateEdited, setStartDateEdited] = useState(false);
  const [installmentRows, setInstallmentRows] = useState<InstallmentDraftRow[]>([]);

  // Duplicate check inside modal
  const [duplicates, setDuplicates] = useState<any[]>([]);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listEnrolments({
        page,
        per_page: 20,
        search: search.trim() || undefined,
        enrolment_status: statusFilter || undefined,
        payment_status: canViewFees && paymentFilter ? paymentFilter : undefined,
        course_id: courseFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      });
      setMigrationRequired(Boolean(res.data.migration_required));
      setItems(res.data.items || []);
      setCounts(res.data.counts || {});
      setTotalPages(Math.max(1, res.data.pagination?.total_pages || 1));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load student enrolments.');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, paymentFilter, courseFilter, dateFrom, dateTo, canViewFees]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadLookups = useCallback(async () => {
    const [cRes, fsRes, uRes, eRes] = await Promise.allSettled([
      api.listCourses(true),
      api.listFeeStructures(),
      api.listUsers(true),
      api.listEnquiries({ per_page: 100 }),
    ]);
    if (cRes.status === 'fulfilled') setCourses(cRes.value.data.courses || []);
    if (fsRes.status === 'fulfilled') setFeeStructures(fsRes.value.data.structures || []);
    if (uRes.status === 'fulfilled') setStaff(uRes.value.data.users || []);
    if (eRes.status === 'fulfilled') {
      setEnquiriesList((eRes.value.data.items || []).filter((e: EnquirySummary) => e.status_name !== 'Converted'));
    }
  }, []);

  useEffect(() => {
    loadLookups();
  }, [loadLookups]);

  // Apply course fee structure defaults when course selected
  const applyCourseSelection = useCallback(
    (cidStr: string) => {
      setCourseId(cidStr);
      const cidNum = Number(cidStr);
      if (!cidNum) return;
      const crs = courses.find((c) => Number(c.id) === cidNum);
      const fs = feeStructures.find((s) => Number(s.course_id) === cidNum);
      if (crs) {
        if (crs.duration) setDurationLabel(crs.duration);
        if (crs.training_mode) setTrainingMode(crs.training_mode);
      }
      if (fs) {
        setCourseFee(String(Number(fs.standard_fee || 0)));
        setRegistrationFee(String(Number(fs.registration_fee || 0)));
        setAdmissionFee(String(Number(fs.admission_fee || 0)));
        setAdditionalCharges(String(Number(fs.additional_charges || 0)));
        setTaxPercent(String(Number(fs.tax_percent || 0)));
        const defInst = Math.max(1, Math.min(12, Number(fs.default_installments || 1)));
        setInstallmentPlan(
          fs.installments_allowed || canConfigureFees
            ? formatInstallmentPlanValue(defInst)
            : 'Full Payment'
        );
      } else if (crs) {
        setCourseFee(String(Number(crs.fee_amount || 0)));
        setRegistrationFee('0');
        setAdmissionFee('0');
        setAdditionalCharges('0');
        setTaxPercent('0');
      }
      if (!canApplyDiscount) {
        setDiscountAmount('0');
      }
    },
    [courses, feeStructures, canConfigureFees, canApplyDiscount]
  );

  const handleSelectEnquiry = useCallback(
    async (enqIdStr: string) => {
      setSelectedEnquiryId(enqIdStr);
      if (!enqIdStr) return;
      try {
        const res = await api.viewEnquiry(Number(enqIdStr));
        const eq = res.data;
        if (!eq) return;
        setFullName(eq.full_name || '');
        setMobileNumber(eq.mobile_number || '');
        setEmail(eq.email || '');
        setAlternatePhone(eq.whatsapp_number || '');
        if (eq.assigned_counsellor_id) setCounsellorId(String(eq.assigned_counsellor_id));
        if (eq.preferred_training_mode && ['Online', 'Offline', 'Hybrid'].includes(eq.preferred_training_mode)) {
          setTrainingMode(eq.preferred_training_mode);
        }
        const firstCourseId = eq.interests?.[0]?.course_id;
        if (firstCourseId) {
          applyCourseSelection(String(firstCourseId));
        }
      } catch {
        // Fallback from list summary
        const summary = enquiriesList.find((x) => String(x.id) === enqIdStr);
        if (summary) {
          setFullName(summary.full_name || '');
          setMobileNumber(summary.mobile_number || '');
          setEmail(summary.email || '');
        }
      }
    },
    [applyCourseSelection, enquiriesList]
  );

  // Check URL query params for ?new=1 or ?convert_enquiry_id=123
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const convertId = sp.get('convert_enquiry_id');
    const isNew = sp.get('new');
    if (convertId && canCreate) {
      setMode('convert');
      setModalOpen(true);
      handleSelectEnquiry(convertId);
    } else if (isNew === '1' && canCreate) {
      setMode('direct');
      setModalOpen(true);
    }
  }, [canCreate, handleSelectEnquiry]);

  // Live duplicate check when mobile/email changes in modal
  useEffect(() => {
    if (!modalOpen) return;
    const cleanMob = mobileNumber.trim();
    const cleanEm = email.trim();
    if (cleanMob.length < 6 && !cleanEm) {
      setDuplicates([]);
      return;
    }
    const t = window.setTimeout(() => {
      api
        .checkEnrolmentDuplicates(cleanMob, cleanEm)
        .then((res) => setDuplicates(res.data.duplicates || []))
        .catch(() => null);
    }, 350);
    return () => window.clearTimeout(t);
  }, [modalOpen, mobileNumber, email]);

  const selectedCourseStructure = useMemo(
    () => feeStructures.find((s) => Number(s.course_id) === Number(courseId)) || null,
    [feeStructures, courseId]
  );
  const installmentsAllowedForCourse =
    canConfigureFees || !selectedCourseStructure || Boolean(selectedCourseStructure.installments_allowed);

  const feePreview = useMemo(() => {
    const cf = Math.max(0, Number(courseFee || 0));
    const rf = Math.max(0, Number(registrationFee || 0));
    const af = Math.max(0, Number(admissionFee || 0));
    const ac = Math.max(0, Number(additionalCharges || 0));
    const gross = cf + rf + af + ac;
    const disc = Math.min(gross, Math.max(0, Number(discountAmount || 0)));
    const net = Math.max(0, gross - disc);
    const tp = Math.min(100, Math.max(0, Number(taxPercent || 0)));
    const tax = Number(((net * tp) / 100).toFixed(2));
    const finalPayable = Number((net + tax).toFixed(2));
    return { gross, disc, net, tax, finalPayable };
  }, [courseFee, registrationFee, admissionFee, additionalCharges, discountAmount, taxPercent]);

  // Keep installment start date synchronized with admission date unless manually edited
  useEffect(() => {
    if (!startDateEdited && admissionDate) {
      setInstallmentStartDate(admissionDate);
    }
  }, [admissionDate, startDateEdited]);

  // Automatically recalculate installment schedule when final payable, plan count, start date, or interval changes
  useEffect(() => {
    if (feePreview.finalPayable <= 0) {
      setInstallmentRows([]);
      return;
    }
    const planCount = installmentsAllowedForCourse ? parseInstallmentPlanCount(installmentPlan) : 1;
    setInstallmentRows(
      buildEqualInstallmentDrafts(
        feePreview.finalPayable,
        planCount,
        installmentStartDate || admissionDate,
        intervalMode,
        Number(customIntervalDays || 30)
      )
    );
  }, [
    feePreview.finalPayable,
    installmentPlan,
    installmentsAllowedForCourse,
    installmentStartDate,
    admissionDate,
    intervalMode,
    customIntervalDays,
  ]);

  const scheduleSummary = useMemo(() => {
    const total = Number(
      installmentRows.reduce((sum, r) => sum + Math.max(0, Number(r.amount_due || 0)), 0).toFixed(2)
    );
    const diff = Number((feePreview.finalPayable - total).toFixed(2));
    const allRowsValid =
      installmentRows.length > 0 &&
      installmentRows.every(
        (r) => Number(r.amount_due || 0) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.due_date)
      );
    const isBalanced =
      feePreview.finalPayable <= 0 || (allRowsValid && Math.abs(diff) <= 0.009);
    return { total, diff, allRowsValid, isBalanced };
  }, [installmentRows, feePreview.finalPayable]);

  const handleResetEqualSplit = () => {
    if (feePreview.finalPayable <= 0) return;
    const planCount = installmentsAllowedForCourse ? parseInstallmentPlanCount(installmentPlan) : 1;
    setInstallmentRows(
      buildEqualInstallmentDrafts(
        feePreview.finalPayable,
        planCount,
        installmentStartDate || admissionDate,
        intervalMode,
        Number(customIntervalDays || 30)
      )
    );
  };

  const handleAutoBalanceFinalRow = () => {
    if (installmentRows.length === 0 || feePreview.finalPayable <= 0) return;
    const lastIdx = installmentRows.length - 1;
    const prefixTotal = installmentRows
      .slice(0, lastIdx)
      .reduce((sum, r) => sum + Math.max(0, Number(r.amount_due || 0)), 0);
    const targetLast = Number((feePreview.finalPayable - prefixTotal).toFixed(2));
    if (targetLast <= 0) {
      toast('warning', 'Cannot Auto-Balance', 'Earlier installments exceed or equal the Final Payable amount.');
      return;
    }
    setInstallmentRows((prev) =>
      prev.map((row, idx) => (idx === lastIdx ? { ...row, amount_due: targetLast.toFixed(2) } : row))
    );
  };

  const handleUpdateInstallmentRow = (
    idx: number,
    field: 'amount_due' | 'due_date' | 'title',
    value: string
  ) => {
    setInstallmentRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const resetModal = () => {
    setSelectedEnquiryId('');
    setFullName('');
    setMobileNumber('');
    setEmail('');
    setAlternatePhone('');
    setAddress('');
    setCourseId('');
    setBatchName('');
    setTrainingMode('Hybrid');
    const today = todayIsoDate();
    setAdmissionDate(today);
    setStartDate('');
    setEndDate('');
    setDurationLabel('');
    setCounsellorId(user ? String(user.id) : '');
    setTrainerId('');
    setEnrolStatus('Enrolled');
    setAdmissionNumber('');
    setRemarks('');
    setCourseFee('0');
    setRegistrationFee('0');
    setAdmissionFee('0');
    setAdditionalCharges('0');
    setDiscountAmount('0');
    setTaxPercent('0');
    setInstallmentPlan('Full Payment');
    setIntervalMode('monthly');
    setCustomIntervalDays('30');
    setInstallmentStartDate(today);
    setStartDateEdited(false);
    setInstallmentRows([]);
    setDuplicates([]);
    setConfirmDuplicate(false);
  };

  const openModal = (initialMode: 'convert' | 'direct') => {
    resetModal();
    setMode(initialMode);
    setModalOpen(true);
  };

  const handleSubmitEnrolment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'convert' && !selectedEnquiryId) {
      toast('warning', 'Select Enquiry', 'Choose an existing enquiry to convert.');
      return;
    }
    if (!courseId) {
      toast('warning', 'Select Course', 'Please choose an enrolled course.');
      return;
    }
    if (duplicates.length > 0 && !confirmDuplicate) {
      toast('warning', 'Confirm Duplicate', 'Review the duplicate student warning and confirm to proceed.');
      return;
    }
    if (canCustomizeSchedule && feePreview.finalPayable > 0 && !scheduleSummary.isBalanced) {
      toast(
        'warning',
        'Check Installment Schedule',
        `Installment amounts must all be positive and sum to ₹${feePreview.finalPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const effectivePlan: InstallmentPlanType = installmentsAllowedForCourse ? installmentPlan : 'Full Payment';
      const payload: Record<string, any> = {
        action: mode === 'convert' ? 'convert' : 'create',
        enquiry_id: mode === 'convert' ? Number(selectedEnquiryId) : undefined,
        full_name: fullName.trim(),
        mobile_number: mobileNumber.trim(),
        email: email.trim(),
        alternate_phone: alternatePhone.trim(),
        address: address.trim(),
        course_id: Number(courseId),
        batch_name: batchName.trim(),
        training_mode: trainingMode,
        admission_date: admissionDate,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        duration_label: durationLabel.trim(),
        counsellor_admin_id: counsellorId ? Number(counsellorId) : undefined,
        trainer_admin_id: trainerId ? Number(trainerId) : undefined,
        enrolment_status: enrolStatus,
        admission_number: admissionNumber.trim() || undefined,
        remarks: remarks.trim(),
        installment_plan: effectivePlan,
        confirm_duplicate: confirmDuplicate,
      };

      if (canConfigureFees) {
        payload.course_fee = Number(courseFee || 0);
        payload.registration_fee = Number(registrationFee || 0);
        payload.admission_fee = Number(admissionFee || 0);
        payload.additional_charges = Number(additionalCharges || 0);
        payload.tax_percent = Number(taxPercent || 0);
      }
      if (canApplyDiscount) {
        payload.discount_amount = Number(discountAmount || 0);
      }
      if (canCustomizeSchedule && feePreview.finalPayable > 0 && installmentRows.length > 0) {
        payload.installment_start_date = installmentStartDate || admissionDate;
        payload.interval_days = intervalMode === 'custom_days' ? Math.max(1, Number(customIntervalDays || 30)) : 0;
        payload.installments = installmentRows.map((r, idx) => ({
          installment_number: idx + 1,
          title: r.title.trim() || (installmentRows.length === 1 ? 'Full Payment' : `Installment ${idx + 1}`),
          amount_due: Number(Number(r.amount_due || 0).toFixed(2)),
          due_date: r.due_date,
        }));
      }

      const res = await api.saveEnrolment(payload);

      toast('success', 'Student Enrolled', `Admission #${res.data.admission_number || ''} created.`);
      setModalOpen(false);
      loadData();
      if (res.data?.id) {
        navigate(`/enrolments/${res.data.id}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.errors && (err.errors as any).requires_confirmation) {
        setDuplicates(((err.errors as any).duplicates as any[]) || []);
        toast('warning', 'Duplicate Student Detected', err.message);
      } else {
        toast('error', 'Enrolment Failed', err instanceof ApiError ? err.message : 'Could not save enrolment.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const trainers = staff.filter((s) => s.role_slug === 'trainer' || s.role_slug === 'admin' || s.role_slug === 'super_admin');
  const exportCsvUrl = api.buildEnrolmentsCsvUrl({
    search: search.trim() || undefined,
    enrolment_status: statusFilter || undefined,
    payment_status: canViewFees && paymentFilter ? paymentFilter : undefined,
    course_id: courseFilter || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
  });

  return (
    <AdminLayout
      title="Student Enrolment & Admissions"
      breadcrumb="Enrolments"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {canExport && !migrationRequired && (
            <a
              href={exportCsvUrl}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </a>
          )}
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canCreate && !migrationRequired && (
            <>
              <button
                type="button"
                onClick={() => openModal('convert')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                <UserCheck className="h-3.5 w-3.5" /> Convert Enquiry
              </button>
              <button
                type="button"
                onClick={() => openModal('direct')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
              >
                <Plus className="h-3.5 w-3.5" /> New Enrolment
              </button>
            </>
          )}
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
                Student Enrolment &amp; Fee tables have not been created yet in Hostinger MariaDB. Run the additive migration to activate this module.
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

      {/* Status Summary Strip */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {[
          { label: 'All Enrolled', value: counts.all ?? 0, filter: '' },
          { label: 'Active / Enrolled', value: counts.active ?? 0, filter: 'Active' },
          { label: 'Admission Pending', value: counts.pending ?? 0, filter: 'Admission Pending' },
          { label: 'On Hold', value: counts.on_hold ?? 0, filter: 'On Hold' },
          { label: 'Completed', value: counts.completed ?? 0, filter: 'Completed' },
          { label: 'Cancelled / Dropped', value: counts.cancelled ?? 0, filter: 'Cancelled' },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => {
              setStatusFilter(card.filter);
              setPage(1);
            }}
            className={`rounded-xl border p-3.5 text-left transition-colors ${
              statusFilter === card.filter
                ? 'border-[var(--crm-primary)] bg-blue-50/50 dark:bg-blue-950/30'
                : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{card.label}</div>
            <div className="mt-1 font-mono-tabular text-xl font-bold text-slate-900 dark:text-white">{card.value}</div>
          </button>
        ))}
      </div>

      {/* Filters Bar */}
      <div className="mb-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search admission #, student, mobile, batch..."
            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <select
          value={courseFilter}
          onChange={(e) => {
            setCourseFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="">All Courses</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="">All Enrolment Statuses</option>
          {ENROLMENT_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
        {canViewFees ? (
          <select
            value={paymentFilter}
            onChange={(e) => {
              setPaymentFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">All Fee Statuses</option>
            {['Unpaid', 'Partially Paid', 'Paid in Full', 'Overdue', 'Refunded', 'Cancelled'].map((ps) => (
              <option key={ps} value={ps}>
                {ps}
              </option>
            ))}
          </select>
        ) : (
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            aria-label="From Date"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        )}
        <input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setPage(1);
          }}
          aria-label="To Admission Date"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
        />
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Desktop Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
              <th className="px-4 py-3 font-medium">Admission # &amp; Date</th>
              <th className="px-3 py-3 font-medium">Student</th>
              <th className="px-3 py-3 font-medium">Course &amp; Batch</th>
              <th className="px-3 py-3 font-medium">Counsellor / Trainer</th>
              <th className="px-3 py-3 font-medium">Enrolment Status</th>
              {canViewFees && <th className="px-3 py-3 font-medium">Fee Balance</th>}
              <th className="px-4 py-3 text-right font-medium">Profile</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr>
                <td colSpan={canViewFees ? 7 : 6} className="px-4 py-10 text-center text-slate-400">
                  Loading enrolled students...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={canViewFees ? 7 : 6} className="px-4 py-12 text-center text-slate-400">
                  No student enrolments match the current filters.
                </td>
              </tr>
            ) : (
              items.map((en) => (
                <tr key={en.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => navigate(`/enrolments/${en.id}`)}
                      className="font-mono-tabular font-bold text-[var(--crm-primary)] hover:underline"
                    >
                      {en.admission_number}
                    </button>
                    <div className="text-[11px] text-slate-500">{formatDateOnly(en.admission_date)}</div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{en.full_name}</div>
                    <div className="font-mono-tabular text-[11px] text-slate-500">{en.mobile_number}</div>
                    {en.email && <div className="text-[11px] text-slate-400">{en.email}</div>}
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-medium text-slate-900 dark:text-white">{en.course_name}</div>
                    <div className="text-[11px] text-slate-500">
                      {en.training_mode}
                      {en.batch_name ? ` · ${en.batch_name}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-[11px] text-slate-600 dark:text-slate-300">
                    <div>Cns: {en.counsellor_name || '—'}</div>
                    <div>Trn: {en.trainer_name || 'Unassigned'}</div>
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getEnrolmentStatusClass(
                        en.enrolment_status
                      )}`}
                    >
                      {en.enrolment_status}
                    </span>
                  </td>
                  {canViewFees && (
                    <td className="px-3 py-3">
                      <div className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                        Paid ₹{Number(en.total_paid || 0).toLocaleString('en-IN')} / ₹
                        {Number(en.final_payable ?? en.final_fee ?? 0).toLocaleString('en-IN')}
                      </div>
                      <span
                        className={`mt-1 inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getPaymentBadgeClass(
                          en.fee_status || en.payment_status
                        )}`}
                      >
                        {en.fee_status || en.payment_status || 'Unpaid'}
                      </span>
                    </td>
                  )}
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => navigate(`/enrolments/${en.id}`)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      Open Profile <ExternalLink className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="space-y-3 md:hidden">
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900">
            Loading enrolments...
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900">
            No student enrolments found.
          </div>
        ) : (
          items.map((en) => (
            <div
              key={en.id}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <button
                    type="button"
                    onClick={() => navigate(`/enrolments/${en.id}`)}
                    className="font-mono-tabular text-xs font-bold text-[var(--crm-primary)]"
                  >
                    {en.admission_number}
                  </button>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">{en.full_name}</div>
                  <div className="text-xs text-slate-500">{en.mobile_number}</div>
                </div>
                <span
                  className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${getEnrolmentStatusClass(
                    en.enrolment_status
                  )}`}
                >
                  {en.enrolment_status}
                </span>
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                <div className="font-medium">{en.course_name}</div>
                <div className="text-[11px] text-slate-500">
                  {en.training_mode} {en.batch_name ? `· Batch: ${en.batch_name}` : ''}
                </div>
              </div>
              {canViewFees && (
                <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-950">
                  <span className="font-mono-tabular font-semibold">
                    Due ₹{Number(en.outstanding_balance || 0).toLocaleString('en-IN')}
                  </span>
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getPaymentBadgeClass(en.fee_status || en.payment_status)}`}>
                    {en.fee_status || en.payment_status || 'Unpaid'}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => navigate(`/enrolments/${en.id}`)}
                className="w-full rounded-lg border border-slate-200 py-2 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:text-slate-100"
              >
                Open Student Profile
              </button>
            </div>
          ))
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-5 flex items-center justify-between text-xs text-slate-500">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium disabled:opacity-40 dark:border-slate-700"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium disabled:opacity-40 dark:border-slate-700"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* New Enrolment / Convert Enquiry Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <GraduationCap className="h-5 w-5 text-[var(--crm-primary)]" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {mode === 'convert' ? 'Convert Enquiry to Student Enrolment' : 'New Direct Student Enrolment'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setMode('convert')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  mode === 'convert' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Convert Existing Enquiry
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('direct');
                  setSelectedEnquiryId('');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  mode === 'direct' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Direct Student Enrolment
              </button>
            </div>

            <form onSubmit={handleSubmitEnrolment} className="mt-4 space-y-5 text-xs">
              {mode === 'convert' && (
                <div>
                  <label className="block font-semibold mb-1">Select Enquiry / Lead *</label>
                  <select
                    required
                    value={selectedEnquiryId}
                    onChange={(e) => handleSelectEnquiry(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">-- Choose an active enquiry --</option>
                    {enquiriesList.map((eq) => (
                      <option key={eq.id} value={eq.id}>
                        {eq.enquiry_code} · {eq.full_name} ({eq.mobile_number}) — {eq.course_interests || eq.status_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {duplicates.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4" /> Existing Student Enrolment Match Found ({duplicates.length})
                  </div>
                  <ul className="mt-1.5 space-y-1">
                    {duplicates.map((d) => (
                      <li key={d.id}>
                        <span className="font-mono-tabular font-semibold">{d.admission_number}</span> · {d.full_name} ({d.mobile_number}) — {d.course_name} ({d.enrolment_status})
                      </li>
                    ))}
                  </ul>
                  <label className="mt-2.5 flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmDuplicate}
                      onChange={(e) => setConfirmDuplicate(e.target.checked)}
                    />
                    Confirm creating a separate enrolment record for this student
                  </label>
                </div>
              )}

              {/* Student Details */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium mb-1">Student Full Name *</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Mobile Number *</label>
                  <input
                    required
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Email Address</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Alternate / WhatsApp Phone</label>
                  <input
                    value={alternatePhone}
                    onChange={(e) => setAlternatePhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1">Address / City</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Residential address or city"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              {/* Course & Batch */}
              <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-3 dark:border-slate-800">
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1">Enrolled Course *</label>
                  <select
                    required
                    value={courseId}
                    onChange={(e) => applyCourseSelection(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">-- Select Course --</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.code ? `(${c.code})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Training Mode</label>
                  <select
                    value={trainingMode}
                    onChange={(e) => setTrainingMode(e.target.value as any)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Hybrid">Hybrid</option>
                    <option value="Online">Online</option>
                    <option value="Offline">Offline</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Batch / Cohort</label>
                  <input
                    value={batchName}
                    onChange={(e) => setBatchName(e.target.value)}
                    placeholder="e.g. Weekend May-2026"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Duration</label>
                  <input
                    value={durationLabel}
                    onChange={(e) => setDurationLabel(e.target.value)}
                    placeholder="e.g. 12 Weeks"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Enrolment Status</label>
                  <select
                    value={enrolStatus}
                    onChange={(e) => setEnrolStatus(e.target.value as EnrolmentStatusType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {ENROLMENT_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Admission Date *</label>
                  <input
                    type="date"
                    required
                    value={admissionDate}
                    onChange={(e) => setAdmissionDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Start Date</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">End Date</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Assigned Counsellor</label>
                  <select
                    value={counsellorId}
                    onChange={(e) => setCounsellorId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">-- Self / Auto --</option>
                    {staff.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.role_name})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Assigned Trainer</label>
                  <select
                    value={trainerId}
                    onChange={(e) => setTrainerId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">-- Unassigned --</option>
                    {trainers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.role_name})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Admission # (optional)</label>
                  <input
                    value={admissionNumber}
                    onChange={(e) => setAdmissionNumber(e.target.value)}
                    placeholder="Auto ADM-YYYYMMDD-XXXX"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              {/* Fee Account Initialization */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Initial Fee Account &amp; Installment Plan</div>
                    {!canConfigureFees && (
                      <div className="text-[11px] text-slate-500">
                        Fee structure amounts are managed by authorized fee administrators.
                      </div>
                    )}
                  </div>
                  <div className="font-mono-tabular font-bold text-[var(--crm-primary)]">
                    Final Payable: ₹{feePreview.finalPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Standard Course Fee</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={!canConfigureFees}
                      value={courseFee}
                      onChange={(e) => setCourseFee(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:disabled:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Reg. Fee</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={!canConfigureFees}
                      value={registrationFee}
                      onChange={(e) => setRegistrationFee(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:disabled:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Admission Fee</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={!canConfigureFees}
                      value={admissionFee}
                      onChange={(e) => setAdmissionFee(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:disabled:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Addl. Charges</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={!canConfigureFees}
                      value={additionalCharges}
                      onChange={(e) => setAdditionalCharges(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:disabled:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Discount (INR)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={!canApplyDiscount}
                      value={discountAmount}
                      onChange={(e) => setDiscountAmount(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:disabled:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Tax %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      disabled={!canConfigureFees}
                      value={taxPercent}
                      onChange={(e) => setTaxPercent(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:disabled:bg-slate-800"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] text-slate-500 mb-1">Installment Plan</label>
                    <select
                      value={installmentsAllowedForCourse ? installmentPlan : 'Full Payment'}
                      disabled={!installmentsAllowedForCourse}
                      onChange={(e) => setInstallmentPlan(e.target.value as InstallmentPlanType)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:disabled:bg-slate-800"
                    >
                      {INSTALLMENT_PLAN_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Dynamic Installment Schedule Section */}
                {feePreview.finalPayable > 0 && installmentRows.length > 0 && (
                  <div className="border-t border-slate-200 pt-3.5 space-y-3 dark:border-slate-800">
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          Installment Schedule ({installmentRows.length}{' '}
                          {installmentRows.length === 1 ? 'Installment' : 'Installments'})
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {canCustomizeSchedule
                            ? 'Adjust individual amounts, due dates, or intervals before saving.'
                            : 'Auto-calculated schedule based on selected installment plan.'}
                        </div>
                      </div>

                      {canCustomizeSchedule && (
                        <div className="flex flex-wrap items-end gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">First Due Date</label>
                            <input
                              type="date"
                              value={installmentStartDate}
                              onChange={(e) => {
                                setStartDateEdited(true);
                                setInstallmentStartDate(e.target.value);
                              }}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">Payment Interval</label>
                            <select
                              value={intervalMode}
                              onChange={(e) => setIntervalMode(e.target.value as 'monthly' | 'custom_days')}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                            >
                              <option value="monthly">Monthly</option>
                              <option value="custom_days">Custom Interval (Days)</option>
                            </select>
                          </div>
                          {intervalMode === 'custom_days' && (
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">Every (Days)</label>
                              <input
                                type="number"
                                min={1}
                                max={365}
                                value={customIntervalDays}
                                onChange={(e) => setCustomIntervalDays(e.target.value)}
                                className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                              />
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={handleResetEqualSplit}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset Equal Split
                          </button>
                          {!scheduleSummary.isBalanced && (
                            <button
                              type="button"
                              onClick={handleAutoBalanceFinalRow}
                              className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                            >
                              Auto-Balance Last
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Desktop Schedule Table */}
                    <div className="hidden sm:block overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                            <th className="px-3 py-2 font-medium">#</th>
                            <th className="px-3 py-2 font-medium">Installment Amount</th>
                            <th className="px-3 py-2 font-medium">Due Date</th>
                            <th className="px-3 py-2 font-medium">Status</th>
                            <th className="px-3 py-2 text-right font-medium">Paid</th>
                            <th className="px-3 py-2 text-right font-medium">Remaining</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {installmentRows.map((row, idx) => {
                            const amtNum = Math.max(0, Number(row.amount_due || 0));
                            const remaining = Math.max(0, Number((amtNum - row.amount_paid).toFixed(2)));
                            const isOverdue = row.due_date && row.due_date < todayIsoDate();
                            return (
                              <tr key={row.installment_number}>
                                <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                  <span className="font-mono-tabular">{row.installment_number}.</span> {row.title}
                                </td>
                                <td className="px-3 py-1.5">
                                  {canCustomizeSchedule ? (
                                    <input
                                      type="number"
                                      min="0.01"
                                      step="0.01"
                                      value={row.amount_due}
                                      onChange={(e) => handleUpdateInstallmentRow(idx, 'amount_due', e.target.value)}
                                      aria-label={`Installment ${row.installment_number} amount`}
                                      className="w-28 rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-xs dark:border-slate-700 dark:bg-slate-950"
                                    />
                                  ) : (
                                    <span className="font-mono-tabular font-semibold">
                                      ₹{amtNum.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-1.5">
                                  {canCustomizeSchedule ? (
                                    <input
                                      type="date"
                                      value={row.due_date}
                                      onChange={(e) => handleUpdateInstallmentRow(idx, 'due_date', e.target.value)}
                                      aria-label={`Installment ${row.installment_number} due date`}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                                    />
                                  ) : (
                                    <span>{formatDateOnly(row.due_date)}</span>
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <span
                                    className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                      isOverdue
                                        ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                                        : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                                    }`}
                                  >
                                    {isOverdue ? 'Overdue' : 'Pending'}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-right font-mono-tabular text-slate-500">
                                  ₹{row.amount_paid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </td>
                                <td className="px-3 py-2 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                                  ₹{remaining.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Responsive Schedule Cards */}
                    <div className="space-y-2 sm:hidden">
                      {installmentRows.map((row, idx) => {
                        const amtNum = Math.max(0, Number(row.amount_due || 0));
                        const remaining = Math.max(0, Number((amtNum - row.amount_paid).toFixed(2)));
                        const isOverdue = row.due_date && row.due_date < todayIsoDate();
                        return (
                          <div
                            key={row.installment_number}
                            className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                #{row.installment_number} · {row.title}
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                  isOverdue
                                    ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                                    : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                                }`}
                              >
                                {isOverdue ? 'Overdue' : 'Pending'}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <div className="text-[10px] text-slate-500 mb-0.5">Amount (₹)</div>
                                {canCustomizeSchedule ? (
                                  <input
                                    type="number"
                                    min="0.01"
                                    step="0.01"
                                    value={row.amount_due}
                                    onChange={(e) => handleUpdateInstallmentRow(idx, 'amount_due', e.target.value)}
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-xs dark:border-slate-700 dark:bg-slate-950"
                                  />
                                ) : (
                                  <div className="font-mono-tabular font-semibold">
                                    ₹{amtNum.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                  </div>
                                )}
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500 mb-0.5">Due Date</div>
                                {canCustomizeSchedule ? (
                                  <input
                                    type="date"
                                    value={row.due_date}
                                    onChange={(e) => handleUpdateInstallmentRow(idx, 'due_date', e.target.value)}
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                                  />
                                ) : (
                                  <div>{formatDateOnly(row.due_date)}</div>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                              <span>Paid: ₹{row.amount_paid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                              <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
                                Remaining: ₹{remaining.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Schedule Total Reconciliation */}
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                        scheduleSummary.isBalanced
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
                          : 'border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
                      }`}
                    >
                      <span className="font-medium">
                        {scheduleSummary.isBalanced
                          ? 'Schedule balanced: installment sum matches Final Payable exactly.'
                          : !scheduleSummary.allRowsValid
                          ? 'Every installment requires a positive amount and valid due date.'
                          : `Installment sum differs from Final Payable by ${
                              scheduleSummary.diff > 0 ? '+' : '-'
                            }₹${Math.abs(scheduleSummary.diff).toLocaleString('en-IN', { minimumFractionDigits: 2 })}.`}
                      </span>
                      <span className="font-mono-tabular font-bold">
                        Scheduled: ₹{scheduleSummary.total.toLocaleString('en-IN', { minimumFractionDigits: 2 })} / ₹
                        {feePreview.finalPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-medium mb-1">Admission Remarks</label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional notes, batch preference, or scholarship context..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || (canCustomizeSchedule && feePreview.finalPayable > 0 && !scheduleSummary.isBalanced)}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {submitting ? 'Creating Enrolment...' : 'Confirm Student Enrolment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
