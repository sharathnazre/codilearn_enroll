import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Check,
  Copy,
  CopyPlus,
  Database,
  Download,
  Edit3,
  ExternalLink,
  History,
  Info,
  KeyRound,
  Mail,
  MessageCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Share2,
  ShieldAlert,
  Sparkles,
  Ticket,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type {
  CouponAssignment,
  CouponCategory,
  CouponDiscountType,
  CouponInvitation,
  CouponMasterStatus,
  CouponRecord,
  Course,
  ReferralAttribution,
  ReferralOwnerType,
  ReferralProfile,
  ReferralStatus,
} from '../../types/crm';
import {
  cleanModerationReasonDisplay,
  formatDateOnly,
  formatDateTime,
  validateModerationReason,
} from '../../utils/validation';
import { buildWhatsAppUrl } from '../../utils/crmHelpers';
import { ReverseRedeemedCouponModal } from '../../components/ReverseRedeemedCouponModal';

function getMasterStatusClass(status: string): string {
  switch (status) {
    case 'Active':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'Draft':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'Expired':
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
    case 'Disabled':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300';
  }
}

function getAssignmentStatusClass(status: string): string {
  switch (status) {
    case 'Redeemed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'Accepted':
    case 'Pending Enrolment':
    case 'Applied':
    case 'Reserved':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    case 'Viewed':
    case 'Pending Application':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900';
    case 'Assigned':
    case 'Removed':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'Rejected':
    case 'Revoked':
    case 'Reversed':
    case 'Expired':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300';
  }
}

function getReferralStatusClass(status: string): string {
  switch (status) {
    case 'Active':
    case 'Confirmed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'Enrolled':
    case 'Converted':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    case 'Enquired':
    case 'Inactive':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'Cancelled':
    case 'Disabled':
    case 'Expired':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300';
  }
}

export const CouponsReferralsPage: React.FC = () => {
  const { user, hasPermission, navigate, routeSearch, toast } = useApp();
  const isReadOnly = user?.role_slug === 'management_readonly';

  const canViewCoupons =
    hasPermission('coupons.view') ||
    hasPermission('coupons.manage') ||
    hasPermission('coupons.create') ||
    hasPermission('coupons.assign');
  const canCreateCoupon = hasPermission('coupons.create') && !isReadOnly;
  const canManageCoupon = hasPermission('coupons.manage') && !isReadOnly;
  const canAssignCoupon = hasPermission('coupons.assign') && !isReadOnly;
  const canRevokeCoupon =
    (hasPermission('coupons.revoke') || hasPermission('coupons.manage') || hasPermission('coupons.assign')) &&
    !isReadOnly;
  const canReverseRedeemed =
    (hasPermission('coupons.revoke') || hasPermission('coupons.manage') || hasPermission('fees.discounts')) &&
    !isReadOnly;
  const canViewReferrals =
    hasPermission('referrals.view') ||
    hasPermission('referrals.manage') ||
    hasPermission('referrals.reports') ||
    hasPermission('coupons.view');
  const canManageReferrals = hasPermission('referrals.manage') && !isReadOnly;
  const canViewReports =
    hasPermission('coupons.reports') ||
    hasPermission('referrals.reports') ||
    hasPermission('reports.view') ||
    hasPermission('coupons.view');

  const defaultTab = canViewCoupons ? 'coupons' : canViewReferrals ? 'referrals' : 'reports';
  const resolveCouponTab = useCallback(
    (searchStr: string): 'coupons' | 'referrals' | 'reports' => {
      const requested = new URLSearchParams(searchStr).get('tab');
      if (requested === 'coupons' && canViewCoupons) return 'coupons';
      if (requested === 'referrals' && canViewReferrals) return 'referrals';
      if (requested === 'reports' && canViewReports) return 'reports';
      return defaultTab;
    },
    [canViewCoupons, canViewReferrals, canViewReports, defaultTab]
  );

  const [activeTab, setActiveTab] = useState<'coupons' | 'referrals' | 'reports'>(() => resolveCouponTab(routeSearch));
  const [migrationRequired, setMigrationRequired] = useState(false);

  // Coupons tab state
  const [loadingCoupons, setLoadingCoupons] = useState(false);
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);
  const [couponKpis, setCouponKpis] = useState({
    coupons_created: 0,
    coupons_assigned: 0,
    coupons_applied: 0,
    offers_accepted: 0,
    enrolments_confirmed: 0,
    coupons_redeemed: 0,
    coupons_expired: 0,
    expired_offers: 0,
    total_coupons: 0,
    active_coupons: 0,
    expired_coupons: 0,
    assigned_count: 0,
    pending_applications: 0,
    applied_accepted_count: 0,
    reserved_count: 0,
    redeemed_count: 0,
    pending_offers: 0,
    unused_remaining: 0,
    total_discount_given: 0,
  });
  const [courses, setCourses] = useState<Course[]>([]);
  const [referralOptions, setReferralOptions] = useState<ReferralProfile[]>([]);
  const [recentAssignments, setRecentAssignments] = useState<CouponAssignment[]>([]);
  const [recentInvitations, setRecentInvitations] = useState<CouponInvitation[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [couponSearch, setCouponSearch] = useState('');
  const [couponStudentQuery, setCouponStudentQuery] = useState('');
  const [couponCategoryFilter, setCouponCategoryFilter] = useState('');
  const [couponStatusFilter, setCouponStatusFilter] = useState('');
  const [couponCourseFilter, setCouponCourseFilter] = useState('');
  const [couponReferralFilter, setCouponReferralFilter] = useState('');
  const [couponDateFrom, setCouponDateFrom] = useState('');
  const [couponDateTo, setCouponDateTo] = useState('');

  // Assign-to-Enquiry modal state
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignEnqSearch, setAssignEnqSearch] = useState('');
  const [assignEnqOptions, setAssignEnqOptions] = useState<any[]>([]);
  const [loadingEnqOptions, setLoadingEnqOptions] = useState(false);
  const [assignEnquiryId, setAssignEnquiryId] = useState('');
  const [assignCouponId, setAssignCouponId] = useState('');
  const [assignCourseId, setAssignCourseId] = useState('');
  const [assignExpiryDays, setAssignExpiryDays] = useState('7');
  const [assignRequireOtp, setAssignRequireOtp] = useState(true);
  const [assignSendEmail, setAssignSendEmail] = useState(true);
  const [assignOfferTerms, setAssignOfferTerms] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);

  // Coupon Usage History modal
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyData, setHistoryData] = useState<{
    coupon: CouponRecord | null;
    assignments: CouponAssignment[];
    invitations: CouponInvitation[];
    audit_logs: any[];
  } | null>(null);

  // Confirmation modal (Disable Coupon, Disable Referral, Revoke Link, Regenerate Link, Revoke Assignment)
  const [confirmModal, setConfirmModal] = useState<{
    type:
      | 'toggle_coupon'
      | 'toggle_referral'
      | 'revoke_invitation'
      | 'regenerate_invitation'
      | 'revoke_assignment';
    id: number;
    enrolmentId?: number;
    title: string;
    message: string;
    nextStatus?: string;
    confirmLabel: string;
    danger?: boolean;
  } | null>(null);
  const [reverseRedeemedTarget, setReverseRedeemedTarget] = useState<{
    assignmentId?: number;
    invitationId?: number;
    enrolmentId?: number;
    couponCode: string;
    studentName?: string;
  } | null>(null);
  const [confirmReason, setConfirmReason] = useState('');
  const [confirmReasonError, setConfirmReasonError] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [invActionBusyId, setInvActionBusyId] = useState<number | null>(null);

  // Coupon Create / Edit Modal
  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [editingCouponId, setEditingCouponId] = useState<number | null>(null);
  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cCategory, setCCategory] = useState<CouponCategory>('Campaign');
  const [cDiscountType, setCDiscountType] = useState<CouponDiscountType>('Fixed Amount');
  const [cDiscountValue, setCDiscountValue] = useState('');
  const [cMaxCap, setCMaxCap] = useState('');
  const [cMinFee, setCMinFee] = useState('0');
  const [cCourseIds, setCCourseIds] = useState<number[]>([]);
  const [cReferralProfileId, setCReferralProfileId] = useState('');
  const [cTargetMobile, setCTargetMobile] = useState('');
  const [cTargetEmail, setCTargetEmail] = useState('');
  const [cValidFrom, setCValidFrom] = useState('');
  const [cValidUntil, setCValidUntil] = useState('');
  const [cUsageLimit, setCUsageLimit] = useState('');
  const [cMaxUsagePerStudent, setCMaxUsagePerStudent] = useState('');
  const [cCombinable, setCCombinable] = useState(false);
  const [cStatus, setCStatus] = useState<CouponMasterStatus>('Active');
  const [cTerms, setCTerms] = useState('');
  const [savingCoupon, setSavingCoupon] = useState(false);

  // Referrals tab state
  const [loadingReferrals, setLoadingReferrals] = useState(false);
  const [referralProfiles, setReferralProfiles] = useState<ReferralProfile[]>([]);
  const [attributions, setAttributions] = useState<ReferralAttribution[]>([]);
  const [referralSummary, setReferralSummary] = useState({
    total_profiles: 0,
    active_profiles: 0,
    total_visits: 0,
    total_enquiries: 0,
    coupons_assigned: 0,
    coupons_applied: 0,
    applications_accepted: 0,
    confirmed_enrolments: 0,
    redeemed_coupons: 0,
    total_discount_granted: 0,
  });
  const [staffUsers, setStaffUsers] = useState<any[]>([]);
  const [refSearch, setRefSearch] = useState('');
  const [refOwnerTypeFilter, setRefOwnerTypeFilter] = useState('');
  const [refStatusFilter, setRefStatusFilter] = useState('');
  const [refCourseFilter, setRefCourseFilter] = useState('');
  const [refCouponStatusFilter, setRefCouponStatusFilter] = useState('');
  const [refEnrolmentStatusFilter, setRefEnrolmentStatusFilter] = useState('');
  const [refDateFrom, setRefDateFrom] = useState('');
  const [refDateTo, setRefDateTo] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Referral Create / Edit Modal
  const [refModalOpen, setRefModalOpen] = useState(false);
  const [editingRefId, setEditingRefId] = useState<number | null>(null);
  const [rCode, setRCode] = useState('');
  const [rOwnerName, setROwnerName] = useState('');
  const [rOwnerType, setROwnerType] = useState<ReferralOwnerType>('Trainer');
  const [rOwnerAdminId, setROwnerAdminId] = useState('');
  const [rOwnerEmail, setROwnerEmail] = useState('');
  const [rOwnerPhone, setROwnerPhone] = useState('');
  const [rEligibleCourseIds, setREligibleCourseIds] = useState<number[]>([]);
  const [rValidFrom, setRValidFrom] = useState('');
  const [rValidUntil, setRValidUntil] = useState('');
  const [rMaxReferrals, setRMaxReferrals] = useState('');
  const [rStatus, setRStatus] = useState<ReferralStatus>('Active');
  const [rNotes, setRNotes] = useState('');
  const [rLinkCouponEnabled, setRLinkCouponEnabled] = useState(false);
  const [rCouponId, setRCouponId] = useState<number | null>(null);
  const [rCouponCode, setRCouponCode] = useState('');
  const [rCouponName, setRCouponName] = useState('');
  const [rCouponDiscountType, setRCouponDiscountType] = useState<CouponDiscountType>('Fixed Amount');
  const [rCouponDiscountValue, setRCouponDiscountValue] = useState('');
  const [rCouponMaxCap, setRCouponMaxCap] = useState('');
  const [rCouponMinFee, setRCouponMinFee] = useState('0');
  const [rCouponUsageLimit, setRCouponUsageLimit] = useState('');
  const [rCouponMaxPerStudent, setRCouponMaxPerStudent] = useState('1');
  const [rCouponStatus, setRCouponStatus] = useState<CouponMasterStatus>('Active');
  const [rCouponTerms, setRCouponTerms] = useState('');
  const [savingReferral, setSavingReferral] = useState(false);

  // Reports tab state
  const [loadingReports, setLoadingReports] = useState(false);
  const [repDateFrom, setRepDateFrom] = useState('');
  const [repDateTo, setRepDateTo] = useState('');
  const [repCategory, setRepCategory] = useState('');
  const [repStatus, setRepStatus] = useState('');
  const [repReferralId, setRepReferralId] = useState('');
  const [repCourseId, setRepCourseId] = useState('');
  const [reportData, setReportData] = useState<any>(null);

  const loadCoupons = useCallback(async () => {
    if (!canViewCoupons) return;
    setLoadingCoupons(true);
    try {
      const res = await api.listCoupons({
        search: couponSearch.trim() || undefined,
        student_query: couponStudentQuery.trim() || undefined,
        category: couponCategoryFilter || undefined,
        status: couponStatusFilter || undefined,
        course_id: couponCourseFilter || undefined,
        referral_profile_id: couponReferralFilter || undefined,
        date_from: couponDateFrom || undefined,
        date_to: couponDateTo || undefined,
        include_audit: 1,
      });
      setMigrationRequired(Boolean(res.data.migration_required));
      setCoupons(res.data.coupons || []);
      if (res.data.kpis) {
        setCouponKpis((prev) => ({ ...prev, ...res.data.kpis }));
      }
      setCourses(res.data.courses || []);
      setReferralOptions(res.data.referral_profiles || []);
      setRecentAssignments(res.data.recent_assignments || []);
      setRecentInvitations(res.data.recent_invitations || []);
      setAuditLogs(res.data.audit_logs || []);
    } catch (err) {
      toast('error', 'Failed to Load Coupons', err instanceof ApiError ? err.message : 'Unable to fetch coupons.');
    } finally {
      setLoadingCoupons(false);
    }
  }, [
    canViewCoupons,
    couponSearch,
    couponStudentQuery,
    couponCategoryFilter,
    couponStatusFilter,
    couponCourseFilter,
    couponReferralFilter,
    couponDateFrom,
    couponDateTo,
    toast,
  ]);

  const loadReferrals = useCallback(async () => {
    if (!canViewReferrals) return;
    setLoadingReferrals(true);
    try {
      const [res, crsRes] = await Promise.all([
        api.listReferrals({
          search: refSearch.trim() || undefined,
          owner_type: refOwnerTypeFilter || undefined,
          status: refStatusFilter || undefined,
          course_id: refCourseFilter || undefined,
          coupon_status: refCouponStatusFilter || undefined,
          enrolment_status: refEnrolmentStatusFilter || undefined,
          date_from: refDateFrom || undefined,
          date_to: refDateTo || undefined,
        }),
        courses.length === 0 ? api.listCourses(true).catch(() => null) : Promise.resolve(null),
      ]);
      setMigrationRequired(Boolean(res.data.migration_required));
      setReferralProfiles(res.data.profiles || []);
      setAttributions(res.data.attributions || []);
      if (res.data.summary) setReferralSummary((prev) => ({ ...prev, ...res.data.summary }));
      setStaffUsers(res.data.staff_users || []);
      if (crsRes?.data?.courses) {
        setCourses(crsRes.data.courses);
      }
    } catch (err) {
      toast('error', 'Failed to Load Referrals', err instanceof ApiError ? err.message : 'Unable to fetch referral profiles.');
    } finally {
      setLoadingReferrals(false);
    }
  }, [
    canViewReferrals,
    refSearch,
    refOwnerTypeFilter,
    refStatusFilter,
    refCourseFilter,
    refCouponStatusFilter,
    refEnrolmentStatusFilter,
    refDateFrom,
    refDateTo,
    courses.length,
    toast,
  ]);

  const loadReports = useCallback(async () => {
    if (!canViewReports) return;
    setLoadingReports(true);
    try {
      const res = await api.getCouponReports({
        date_from: repDateFrom || undefined,
        date_to: repDateTo || undefined,
        category: repCategory || undefined,
        status: repStatus || undefined,
        referral_profile_id: repReferralId || undefined,
        course_id: repCourseId || undefined,
      });
      setMigrationRequired(Boolean(res.data.migration_required));
      setReportData(res.data);
    } catch (err) {
      toast('error', 'Failed to Load Analytics', err instanceof ApiError ? err.message : 'Unable to fetch coupon analytics.');
    } finally {
      setLoadingReports(false);
    }
  }, [canViewReports, repDateFrom, repDateTo, repCategory, repStatus, repReferralId, repCourseId, toast]);

  useEffect(() => {
    const params = new URLSearchParams(routeSearch);
    const nextTab = resolveCouponTab(routeSearch);
    setActiveTab(nextTab);
    const action = params.get('action');
    if (action === 'create' && canCreateCoupon) {
      setActiveTab('coupons');
      openCouponModal();
      navigate('/coupons/?tab=coupons', { replace: true });
    } else if (action === 'assign' && canAssignCoupon) {
      setActiveTab('coupons');
      openAssignEnquiryModal();
      navigate('/coupons/?tab=coupons', { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSearch, resolveCouponTab, canCreateCoupon, canAssignCoupon]);

  useEffect(() => {
    if (activeTab === 'coupons') loadCoupons();
    else if (activeTab === 'referrals') loadReferrals();
    else if (activeTab === 'reports') {
      loadReports();
      if (canViewCoupons && (auditLogs.length === 0 || courses.length === 0 || referralOptions.length === 0)) {
        loadCoupons();
      }
    }
  }, [activeTab, loadCoupons, loadReferrals, loadReports, canViewCoupons, auditLogs.length, courses.length, referralOptions.length]);

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(text);
      toast('success', 'Copied', `${label} copied to clipboard.`);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      toast('info', 'Copy Link', text);
    }
  };

  const openCouponModal = (coupon?: CouponRecord) => {
    if (coupon) {
      setEditingCouponId(coupon.id);
      setCCode(coupon.coupon_code);
      setCName(coupon.coupon_name);
      setCCategory(coupon.category);
      setCDiscountType(coupon.discount_type);
      setCDiscountValue(String(coupon.discount_value));
      setCMaxCap(coupon.max_discount_amount != null ? String(coupon.max_discount_amount) : '');
      setCMinFee(String(coupon.min_eligible_fee ?? 0));
      setCCourseIds(Array.isArray(coupon.applicable_course_ids) ? coupon.applicable_course_ids : []);
      setCReferralProfileId(coupon.referral_profile_id ? String(coupon.referral_profile_id) : '');
      setCTargetMobile(coupon.target_student_mobile || '');
      setCTargetEmail(coupon.target_student_email || '');
      setCValidFrom(coupon.valid_from || '');
      setCValidUntil(coupon.valid_until || '');
      setCUsageLimit(coupon.usage_limit != null ? String(coupon.usage_limit) : '');
      setCMaxUsagePerStudent(coupon.max_usage_per_student != null ? String(coupon.max_usage_per_student) : '');
      setCCombinable(Boolean(coupon.combinable_with_other_discounts));
      setCStatus(coupon.status);
      setCTerms(coupon.terms_conditions || '');
    } else {
      setEditingCouponId(null);
      setCCode('');
      setCName('');
      setCCategory('Campaign');
      setCDiscountType('Fixed Amount');
      setCDiscountValue('');
      setCMaxCap('');
      setCMinFee('0');
      setCCourseIds([]);
      setCReferralProfileId('');
      setCTargetMobile('');
      setCTargetEmail('');
      setCValidFrom('');
      setCValidUntil('');
      setCUsageLimit('');
      setCMaxUsagePerStudent('');
      setCCombinable(false);
      setCStatus('Active');
      setCTerms('');
    }
    setCouponModalOpen(true);
  };

  const handleGenerateCouponCode = async () => {
    try {
      const prefix = cCategory === 'Individual' ? 'SPEC' : cCategory === 'Referral' ? 'REF' : 'SCH';
      const res = await api.saveCoupon({ action: 'generate_code', prefix });
      if (res.data?.coupon_code) setCCode(res.data.coupon_code);
    } catch (err) {
      toast('error', 'Code Generation Failed', err instanceof ApiError ? err.message : 'Unable to generate code.');
    }
  };

  const handleSaveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCoupon(true);
    try {
      await api.saveCoupon({
        action: editingCouponId ? 'update' : 'create',
        id: editingCouponId ?? undefined,
        coupon_code: cCode.trim().toUpperCase(),
        coupon_name: cName.trim(),
        category: cCategory,
        discount_type: cDiscountType,
        discount_value: Number(cDiscountValue),
        max_discount_amount: cMaxCap.trim() ? Number(cMaxCap) : null,
        min_eligible_fee: Number(cMinFee || 0),
        applicable_course_ids: cCourseIds,
        referral_profile_id: cCategory === 'Referral' && cReferralProfileId ? Number(cReferralProfileId) : null,
        target_student_mobile: cCategory === 'Individual' ? cTargetMobile.trim() : '',
        target_student_email: cCategory === 'Individual' ? cTargetEmail.trim() : '',
        valid_from: cValidFrom || null,
        valid_until: cValidUntil || null,
        usage_limit: cUsageLimit.trim() ? Number(cUsageLimit) : cCategory === 'Individual' ? 1 : null,
        max_usage_per_student: cMaxUsagePerStudent.trim() ? Number(cMaxUsagePerStudent) : null,
        combinable_with_other_discounts: cCombinable,
        status: cStatus,
        terms_conditions: cTerms.trim(),
      });
      toast('success', editingCouponId ? 'Coupon Updated' : 'Coupon Created', 'Coupon changes saved cleanly.');
      setCouponModalOpen(false);
      loadCoupons();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Could not save coupon.');
    } finally {
      setSavingCoupon(false);
    }
  };

  const handleDuplicateCoupon = async (id: number) => {
    try {
      const res = await api.saveCoupon({ action: 'duplicate', id });
      toast('success', 'Duplicated as Draft', `Created copy ${res.data?.coupon_code || ''}`);
      loadCoupons();
    } catch (err) {
      toast('error', 'Duplicate Failed', err instanceof ApiError ? err.message : 'Could not duplicate coupon.');
    }
  };

  const handleToggleCouponStatus = async (id: number, status: CouponMasterStatus) => {
    try {
      await api.saveCoupon({ action: 'toggle_status', id, status });
      toast('success', 'Status Updated', `Coupon marked ${status}.`);
      loadCoupons();
    } catch (err) {
      toast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Could not update coupon status.');
    }
  };

  const openHistoryModal = async (coupon: CouponRecord) => {
    setHistoryModalOpen(true);
    setHistoryLoading(true);
    setHistoryData({ coupon, assignments: [], invitations: [], audit_logs: [] });
    try {
      const res = await api.listCouponInvitations({ coupon_id: coupon.id, include_history: 1 });
      if (res.data?.history) {
        setHistoryData({
          coupon: res.data.history.coupon || coupon,
          assignments: res.data.history.assignments || [],
          invitations: res.data.history.invitations || [],
          audit_logs: res.data.history.audit_logs || [],
        });
      }
    } catch (err) {
      toast('error', 'History Failed', err instanceof ApiError ? err.message : 'Could not load coupon usage history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const loadAssignEnquiries = async (queryText = '') => {
    setLoadingEnqOptions(true);
    try {
      const res = await api.listEnquiries({ per_page: 40, search: queryText.trim() || undefined });
      setAssignEnqOptions(res.data?.items || []);
    } catch (err) {
      toast('error', 'Enquiries Failed', err instanceof ApiError ? err.message : 'Unable to search enquiries.');
    } finally {
      setLoadingEnqOptions(false);
    }
  };

  const openAssignEnquiryModal = (presetCoupon?: CouponRecord) => {
    setAssignCouponId(presetCoupon ? String(presetCoupon.id) : '');
    setAssignEnquiryId('');
    setAssignCourseId('');
    setAssignExpiryDays('7');
    setAssignRequireOtp(true);
    setAssignSendEmail(true);
    setAssignOfferTerms('');
    setAssignEnqSearch('');
    setAssignModalOpen(true);
    loadAssignEnquiries('');
  };

  const handleAssignToEnquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignEnquiryId || !assignCouponId) {
      toast('warning', 'Missing Selection', 'Please choose both an active coupon and a student enquiry.');
      return;
    }
    setAssignSaving(true);
    try {
      const matchedEnq = assignEnqOptions.find((eq) => String(eq.id) === assignEnquiryId);
      const res = await api.manageCouponInvitation({
        action: 'assign_enquiry',
        enquiry_id: Number(assignEnquiryId),
        coupon_id: Number(assignCouponId),
        course_id: assignCourseId ? Number(assignCourseId) : null,
        expiry_days: Number(assignExpiryDays) || 7,
        require_otp: assignRequireOtp,
        offer_terms: assignOfferTerms.trim(),
        send_offer_email: assignSendEmail && Boolean(matchedEnq?.email),
      });
      toast('success', 'Offer Link Created', res.message || 'Assigned coupon and generated application link.');
      setAssignModalOpen(false);
      loadCoupons();
    } catch (err) {
      toast('error', 'Assignment Failed', err instanceof ApiError ? err.message : 'Could not assign coupon to enquiry.');
    } finally {
      setAssignSaving(false);
    }
  };

  const handleInvitationEmailAction = async (invId: number, action: 'send_email' | 'send_expiry_reminder') => {
    setInvActionBusyId(invId);
    try {
      const res = await api.manageCouponInvitation({ action, invitation_id: invId });
      toast('success', action === 'send_expiry_reminder' ? 'Reminder Sent' : 'Email Sent', res.message || 'Dispatched via SMTP.');
      loadCoupons();
    } catch (err) {
      toast('error', 'Email Failed', err instanceof ApiError ? err.message : 'Could not send email notification.');
    } finally {
      setInvActionBusyId(null);
    }
  };

  const handleLogInvitationWhatsapp = async (invId: number) => {
    try {
      await api.manageCouponInvitation({ action: 'log_whatsapp', invitation_id: invId });
      loadCoupons();
    } catch {
      // Non-blocking audit log
    }
  };

  const handleExecuteConfirmedAction = async () => {
    if (!confirmModal) return;
    if (confirmModal.type === 'revoke_invitation' || confirmModal.type === 'revoke_assignment') {
      const check = validateModerationReason(confirmReason, 'Revocation reason');
      if (!check.valid) {
        setConfirmReasonError(check.error);
        return;
      }
      setConfirmReasonError(null);
    }
    setConfirmBusy(true);
    try {
      if (confirmModal.type === 'toggle_coupon') {
        await handleToggleCouponStatus(confirmModal.id, (confirmModal.nextStatus || 'Disabled') as CouponMasterStatus);
      } else if (confirmModal.type === 'toggle_referral') {
        await handleToggleReferralStatus(confirmModal.id, (confirmModal.nextStatus || 'Disabled') as ReferralStatus);
      } else if (confirmModal.type === 'revoke_invitation') {
        const res = await api.manageCouponInvitation({
          action: 'revoke_link',
          invitation_id: confirmModal.id,
          reason: confirmReason.trim(),
        });
        toast('success', 'Link Revoked', res.message || 'Application link revoked.');
        loadCoupons();
      } else if (confirmModal.type === 'regenerate_invitation') {
        const res = await api.manageCouponInvitation({
          action: 'regenerate_link',
          invitation_id: confirmModal.id,
          expiry_days: 7,
        });
        toast('success', 'Link Regenerated', res.message || 'New secure link generated.');
        loadCoupons();
      } else if (confirmModal.type === 'revoke_assignment' && confirmModal.enrolmentId) {
        await api.assignCouponToEnrolment({
          action: 'revoke',
          enrolment_id: confirmModal.enrolmentId,
          assignment_id: confirmModal.id,
          reason: confirmReason.trim(),
        });
        toast('success', 'Offer Revoked', 'Coupon assignment revoked and any unredeemed discount cleared.');
        loadCoupons();
      }
      setConfirmModal(null);
      setConfirmReason('');
      setConfirmReasonError(null);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not complete requested action.';
      setConfirmReasonError(msg);
      toast('error', 'Action Failed', msg);
    } finally {
      setConfirmBusy(false);
    }
  };

  const openReferralModal = (prof?: ReferralProfile) => {
    if (prof) {
      setEditingRefId(prof.id);
      setRCode(prof.referral_code);
      setROwnerName(prof.owner_name);
      setROwnerType(prof.owner_type);
      setROwnerAdminId(prof.owner_admin_id ? String(prof.owner_admin_id) : '');
      setROwnerEmail(prof.owner_email || '');
      setROwnerPhone(prof.owner_phone || '');
      setREligibleCourseIds(Array.isArray(prof.eligible_course_ids) ? prof.eligible_course_ids : []);
      setRValidFrom(prof.valid_from || '');
      setRValidUntil(prof.valid_until || '');
      setRMaxReferrals(prof.max_referrals != null ? String(prof.max_referrals) : '');
      setRStatus(prof.status);
      setRNotes(prof.notes || '');
      const linked = prof.linked_coupons && prof.linked_coupons.length > 0 ? prof.linked_coupons[0] : null;
      if (linked) {
        setRLinkCouponEnabled(true);
        setRCouponId(linked.id);
        setRCouponCode(linked.coupon_code);
        setRCouponName(linked.coupon_name);
        setRCouponDiscountType(linked.discount_type);
        setRCouponDiscountValue(String(linked.discount_value));
        setRCouponMaxCap(linked.max_discount_amount != null ? String(linked.max_discount_amount) : '');
        setRCouponMinFee(String(linked.min_eligible_fee ?? 0));
        setRCouponUsageLimit(linked.usage_limit != null ? String(linked.usage_limit) : '');
        setRCouponMaxPerStudent(linked.max_usage_per_student != null ? String(linked.max_usage_per_student) : '1');
        setRCouponStatus(linked.status);
        setRCouponTerms(linked.terms_conditions || '');
      } else {
        setRLinkCouponEnabled(false);
        setRCouponId(null);
        setRCouponCode('');
        setRCouponName('');
        setRCouponDiscountType('Fixed Amount');
        setRCouponDiscountValue('');
        setRCouponMaxCap('');
        setRCouponMinFee('0');
        setRCouponUsageLimit('');
        setRCouponMaxPerStudent('1');
        setRCouponStatus('Active');
        setRCouponTerms('');
      }
    } else {
      setEditingRefId(null);
      setRCode('');
      setROwnerName('');
      setROwnerType('Trainer');
      setROwnerAdminId('');
      setROwnerEmail('');
      setROwnerPhone('');
      setREligibleCourseIds([]);
      setRValidFrom('');
      setRValidUntil('');
      setRMaxReferrals('');
      setRStatus('Active');
      setRNotes('');
      setRLinkCouponEnabled(false);
      setRCouponId(null);
      setRCouponCode('');
      setRCouponName('');
      setRCouponDiscountType('Fixed Amount');
      setRCouponDiscountValue('');
      setRCouponMaxCap('');
      setRCouponMinFee('0');
      setRCouponUsageLimit('');
      setRCouponMaxPerStudent('1');
      setRCouponStatus('Active');
      setRCouponTerms('');
    }
    setRefModalOpen(true);
  };

  const handleGenerateReferralCode = async () => {
    try {
      const res = await api.saveReferral({ action: 'generate_code', owner_name: rOwnerName.trim() || 'REF' });
      if (res.data?.referral_code) setRCode(res.data.referral_code);
    } catch (err) {
      toast('error', 'Generation Failed', err instanceof ApiError ? err.message : 'Could not generate referral code.');
    }
  };

  const handleGenerateLinkedCouponCode = async () => {
    try {
      const res = await api.saveCoupon({ action: 'generate_code', prefix: 'REF' });
      if (res.data?.coupon_code) setRCouponCode(res.data.coupon_code);
    } catch (err) {
      toast('error', 'Generation Failed', err instanceof ApiError ? err.message : 'Could not generate coupon code.');
    }
  };

  const handleSaveReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rLinkCouponEnabled && (!rCouponDiscountValue.trim() || Number(rCouponDiscountValue) <= 0)) {
      toast('warning', 'Linked Coupon Discount Required', 'Enter a positive discount value or uncheck linked referral coupon configuration.');
      return;
    }
    setSavingReferral(true);
    try {
      const payload: Record<string, any> = {
        action: editingRefId ? 'update' : 'create',
        id: editingRefId ?? undefined,
        referral_code: rCode.trim().toUpperCase(),
        owner_name: rOwnerName.trim(),
        owner_type: rOwnerType,
        owner_admin_id: rOwnerAdminId ? Number(rOwnerAdminId) : null,
        owner_email: rOwnerEmail.trim(),
        owner_phone: rOwnerPhone.trim(),
        eligible_course_ids: rEligibleCourseIds,
        valid_from: rValidFrom || null,
        valid_until: rValidUntil || null,
        max_referrals: rMaxReferrals.trim() ? Number(rMaxReferrals) : null,
        status: rStatus,
        notes: rNotes.trim(),
      };
      if (rLinkCouponEnabled) {
        payload.linked_coupon = {
          id: rCouponId || undefined,
          coupon_code: rCouponCode.trim().toUpperCase(),
          coupon_name: rCouponName.trim() || `${rOwnerName.trim()} Referral Offer`,
          discount_type: rCouponDiscountType,
          discount_value: Number(rCouponDiscountValue),
          max_discount_amount: rCouponMaxCap.trim() ? Number(rCouponMaxCap) : null,
          min_eligible_fee: Number(rCouponMinFee || 0),
          usage_limit: rCouponUsageLimit.trim() ? Number(rCouponUsageLimit) : null,
          max_usage_per_student: rCouponMaxPerStudent.trim() ? Number(rCouponMaxPerStudent) : null,
          status: rCouponStatus,
          terms_conditions: rCouponTerms.trim(),
        };
      }
      await api.saveReferral(payload);
      toast('success', editingRefId ? 'Referral Profile Updated' : 'Referral Link Created', 'Attribution profile saved.');
      setRefModalOpen(false);
      loadReferrals();
      if (canViewCoupons) loadCoupons();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Could not save referral profile.');
    } finally {
      setSavingReferral(false);
    }
  };

  const handleToggleReferralStatus = async (id: number, status: ReferralStatus) => {
    try {
      await api.saveReferral({ action: 'toggle_status', id, status });
      toast('success', 'Referral Updated', `Status set to ${status}.`);
      loadReferrals();
    } catch (err) {
      toast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Could not update referral status.');
    }
  };

  const courseNameMap = useMemo(() => {
    const map = new Map<number, string>();
    courses.forEach((c) => map.set(Number(c.id), c.name));
    return map;
  }, [courses]);

  return (
    <AdminLayout
      title="Coupons, Offers & Referrals"
      breadcrumb="Coupons & Referrals"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (activeTab === 'coupons') loadCoupons();
              else if (activeTab === 'referrals') loadReferrals();
              else loadReports();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${(loadingCoupons || loadingReferrals || loadingReports) ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {activeTab === 'coupons' && canAssignCoupon && !migrationRequired && (
            <button
              type="button"
              onClick={() => openAssignEnquiryModal()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <UserPlus className="h-3.5 w-3.5" /> Assign to Enquiry
            </button>
          )}
          {activeTab === 'coupons' && canCreateCoupon && !migrationRequired && (
            <button
              type="button"
              onClick={() => openCouponModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
            >
              <Plus className="h-3.5 w-3.5" /> New Coupon / Offer
            </button>
          )}
          {activeTab === 'referrals' && canManageReferrals && !migrationRequired && (
            <button
              type="button"
              onClick={() => openReferralModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
            >
              <Plus className="h-3.5 w-3.5" /> Create Referral Code
            </button>
          )}
        </div>
      }
    >
      {migrationRequired && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Database className="h-4 w-4 mt-0.5 shrink-0" />
              <div>
                <div className="font-bold">Coupons &amp; Referrals Database Migration Required (v2026_12_16_0012)</div>
                <p className="mt-0.5">
                  Run database migrations from System Diagnostics before creating coupons or referral attribution codes.
                </p>
              </div>
            </div>
            {hasPermission('diagnostics.view') && (
              <button
                type="button"
                onClick={() => navigate('/diagnostics/')}
                className="rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800"
              >
                Open Diagnostics
              </button>
            )}
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mb-6 flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 w-full sm:w-fit max-w-full dark:border-slate-800 dark:bg-slate-900">
        {canViewCoupons && (
          <button
            type="button"
            onClick={() => {
              setActiveTab('coupons');
              navigate('/coupons/?tab=coupons', { replace: true });
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'coupons'
                ? 'bg-[var(--crm-btn-bg)] text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Ticket className="h-3.5 w-3.5" /> Coupons &amp; Offers
          </button>
        )}
        {canViewReferrals && (
          <button
            type="button"
            onClick={() => {
              setActiveTab('referrals');
              navigate('/coupons/?tab=referrals', { replace: true });
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'referrals'
                ? 'bg-[var(--crm-btn-bg)] text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Share2 className="h-3.5 w-3.5" /> Referral Attribution
          </button>
        )}
        {canViewReports && (
          <button
            type="button"
            onClick={() => {
              setActiveTab('reports');
              navigate('/coupons/?tab=reports', { replace: true });
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'reports'
                ? 'bg-[var(--crm-btn-bg)] text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" /> Analytics, Exports &amp; Audit
          </button>
        )}
      </div>

      {/* TAB 1: COUPONS & SCHOLARSHIP OFFERS */}
      {activeTab === 'coupons' && canViewCoupons && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Coupons Created</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">
                {couponKpis.coupons_created || couponKpis.total_coupons}
              </div>
              <div className="text-[10px] text-slate-400">Active: {couponKpis.active_coupons}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Coupons Assigned</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">
                {couponKpis.coupons_assigned ?? couponKpis.assigned_count ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Coupons Applied</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-sky-600">
                {couponKpis.coupons_applied ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Offers Accepted</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-indigo-600">
                {couponKpis.offers_accepted ?? couponKpis.applied_accepted_count ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Enrolments Confirmed</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-700">
                {couponKpis.enrolments_confirmed ?? couponKpis.redeemed_count}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Coupons Redeemed</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-600">
                {couponKpis.coupons_redeemed ?? couponKpis.redeemed_count}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Coupons Expired</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-rose-600">
                {couponKpis.coupons_expired ?? couponKpis.expired_coupons ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Pending Applications</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-amber-600">
                {couponKpis.pending_applications ?? couponKpis.pending_offers}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Unused Remaining</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-700 dark:text-slate-200">
                {couponKpis.unused_remaining ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Discount Redeemed</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-[var(--crm-primary)]">
                ₹{Number(couponKpis.total_discount_given || 0).toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          {/* Filter Strip */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:flex-1 sm:min-w-[180px]">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={couponSearch}
                  onChange={(e) => setCouponSearch(e.target.value)}
                  placeholder="Search coupon code, title, or target..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <input
                value={couponStudentQuery}
                onChange={(e) => setCouponStudentQuery(e.target.value)}
                placeholder="Filter by student name / mobile..."
                className="w-full sm:w-auto sm:min-w-[180px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={couponCategoryFilter}
                onChange={(e) => setCouponCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Categories</option>
                <option value="Campaign">Campaign</option>
                <option value="Individual">Individual</option>
                <option value="Referral">Referral</option>
              </select>
              <select
                value={couponStatusFilter}
                onChange={(e) => setCouponStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Draft">Draft</option>
                <option value="Expired">Expired</option>
                <option value="Disabled">Disabled</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <select
                value={couponCourseFilter}
                onChange={(e) => setCouponCourseFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Courses</option>
                {courses.map((crs) => (
                  <option key={crs.id} value={crs.id}>
                    {crs.name}
                  </option>
                ))}
              </select>
              <select
                value={couponReferralFilter}
                onChange={(e) => setCouponReferralFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Referral Owners</option>
                {referralOptions.map((rp) => (
                  <option key={rp.id} value={rp.id}>
                    {rp.referral_code} · {rp.owner_name}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">From:</span>
                <input
                  type="date"
                  value={couponDateFrom}
                  onChange={(e) => setCouponDateFrom(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">To:</span>
                <input
                  type="date"
                  value={couponDateTo}
                  onChange={(e) => setCouponDateTo(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {(couponSearch || couponStudentQuery || couponCategoryFilter || couponStatusFilter || couponCourseFilter || couponReferralFilter || couponDateFrom || couponDateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setCouponSearch('');
                    setCouponStudentQuery('');
                    setCouponCategoryFilter('');
                    setCouponStatusFilter('');
                    setCouponCourseFilter('');
                    setCouponReferralFilter('');
                    setCouponDateFrom('');
                    setCouponDateTo('');
                  }}
                  className="ml-auto text-xs font-medium text-[var(--crm-primary)] hover:underline"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {/* Coupons Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                  <th className="px-4 py-3 font-medium">Code &amp; Offer</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Benefit</th>
                  <th className="px-4 py-3 font-medium">Eligibility / Courses</th>
                  <th className="px-4 py-3 font-medium">Validity &amp; Usage</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loadingCoupons ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      Loading coupons...
                    </td>
                  </tr>
                ) : coupons.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      No coupons found matching your filters.
                    </td>
                  </tr>
                ) : (
                  coupons.map((c) => {
                    const courseLabels = (c.applicable_course_ids || [])
                      .map((id) => courseNameMap.get(Number(id)))
                      .filter(Boolean);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-tabular rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                              {c.coupon_code}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyText(c.coupon_code, 'Coupon code')}
                              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              title="Copy code"
                            >
                              {copiedCode === c.coupon_code ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                            </button>
                          </div>
                          <div className="mt-1 font-medium text-slate-800 dark:text-slate-200">{c.coupon_name}</div>
                          {c.linked_referral_code && (
                            <div className="text-[11px] text-slate-500">
                              Referral: {c.linked_referral_code} ({c.referral_owner_name})
                            </div>
                          )}
                          {(c.target_student_mobile || c.target_student_email) && (
                            <div className="text-[11px] text-slate-500">
                              Target: {[c.target_student_mobile, c.target_student_email].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-medium">{c.category}</td>
                        <td className="px-4 py-3">
                          <div className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                            {c.discount_type === 'Percentage'
                              ? `${c.discount_value}% OFF`
                              : `₹${Number(c.discount_value).toLocaleString('en-IN')} OFF`}
                          </div>
                          {c.max_discount_amount != null && Number(c.max_discount_amount) > 0 && (
                            <div className="text-[11px] text-slate-500">Cap: ₹{Number(c.max_discount_amount).toLocaleString('en-IN')}</div>
                          )}
                          {Number(c.min_eligible_fee) > 0 && (
                            <div className="text-[11px] text-slate-500">Min Fee: ₹{Number(c.min_eligible_fee).toLocaleString('en-IN')}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          <div>{courseLabels.length > 0 ? courseLabels.join(', ') : 'All Courses'}</div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {c.combinable_with_other_discounts ? 'Combinable with manual discount' : 'Non-combinable'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          <div>
                            {c.valid_from ? formatDateOnly(c.valid_from) : 'Immediate'} →{' '}
                            {c.valid_until ? formatDateOnly(c.valid_until) : 'No expiry'}
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-[11px]">
                            Redeemed: <strong>{c.used_count}</strong> / {c.usage_limit ?? '∞'} · Per Student: {c.max_usage_per_student ?? '∞'} · Pending: {c.pending_assigned_count ?? 0}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${getMasterStatusClass(c.status)}`}>
                            {c.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => openHistoryModal(c)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                            title="View usage history & audit logs"
                          >
                            <History className="h-3 w-3" /> History
                          </button>
                          {canAssignCoupon && c.status === 'Active' && (
                            <button
                              type="button"
                              onClick={() => openAssignEnquiryModal(c)}
                              className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"
                              title="Assign this coupon to an enquiry"
                            >
                              <UserPlus className="h-3 w-3" /> Assign
                            </button>
                          )}
                          {canManageCoupon && (
                            <button
                              type="button"
                              onClick={() => openCouponModal(c)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                              title="Edit master coupon"
                            >
                              <Edit3 className="h-3 w-3" /> Edit
                            </button>
                          )}
                          {canCreateCoupon && (
                            <button
                              type="button"
                              onClick={() => handleDuplicateCoupon(c.id)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                              title="Duplicate as Draft"
                            >
                              <CopyPlus className="h-3 w-3" /> Copy
                            </button>
                          )}
                          {canManageCoupon && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextSt = c.status === 'Active' ? 'Disabled' : 'Active';
                                if (nextSt === 'Disabled') {
                                  setConfirmModal({
                                    type: 'toggle_coupon',
                                    id: c.id,
                                    nextStatus: 'Disabled',
                                    title: `Disable Coupon ${c.coupon_code}?`,
                                    message: `Disabling "${c.coupon_name}" stops new assignments and pending application redemption while preserving historical snapshots.`,
                                    confirmLabel: 'Confirm Disable',
                                    danger: true,
                                  });
                                } else {
                                  handleToggleCouponStatus(c.id, 'Active');
                                }
                              }}
                              className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                                c.status === 'Active'
                                  ? 'border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300'
                                  : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900 dark:text-emerald-300'
                              }`}
                            >
                              {c.status === 'Active' ? 'Disable' : 'Activate'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Enquiry Offer Invitations & Secure Application Links */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Enquiry Offer Invitations &amp; Secure Application Links
                </h3>
                <p className="text-[11px] text-slate-500">
                  Track OTP-gated <code className="font-mono-tabular">/admission-application?token=...</code> links issued to prospective applicants.
                </p>
              </div>
              {canAssignCoupon && (
                <button
                  type="button"
                  onClick={() => openAssignEnquiryModal()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700"
                >
                  <UserPlus className="h-3.5 w-3.5" /> Issue New Link
                </button>
              )}
            </div>
            {recentInvitations.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No enquiry coupon application links have been generated yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 font-medium">Student / Enquiry</th>
                      <th className="py-2 font-medium">Assigned Coupon</th>
                      <th className="py-2 font-medium">Applied</th>
                      <th className="py-2 text-right font-medium">Fee Breakdown</th>
                      <th className="py-2 font-medium">Application &amp; Redemption Status</th>
                      <th className="py-2 font-medium">Expires</th>
                      <th className="py-2 text-right font-medium">Link Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {recentInvitations.slice(0, 30).map((inv) => {
                      const isTerminal =
                        inv.status === 'Redeemed' ||
                        inv.status === 'Revoked' ||
                        inv.status === 'Reversed' ||
                        inv.status === 'Expired';
                      const canShare = !isTerminal && Boolean(inv.application_url);
                      const isApplied = Boolean(
                        inv.coupon_applied ??
                          ['Applied', 'Pending Enrolment', 'Accepted', 'Reserved', 'Redeemed'].includes(inv.status)
                      );
                      const displayedDiscount = isApplied ? Number(inv.discount_amount_snapshot || 0) : 0;
                      const displayedFinal = isApplied
                        ? Number(inv.final_payable_snapshot || inv.original_fee_snapshot || 0)
                        : Number(inv.original_fee_snapshot || 0);
                      return (
                        <tr key={inv.id}>
                          <td className="py-2.5 pr-3">
                            {inv.enquiry_id ? (
                              <button
                                type="button"
                                onClick={() => navigate(`/enquiries/${inv.enquiry_id}`)}
                                className="font-semibold text-[var(--crm-primary)] hover:underline text-left"
                              >
                                {inv.student_name} {inv.enquiry_code ? `(${inv.enquiry_code})` : ''}
                              </button>
                            ) : (
                              <span className="font-semibold">{inv.student_name}</span>
                            )}
                            <div className="text-[11px] text-slate-500 font-mono-tabular">
                              {inv.mobile_number} {inv.email ? `· ${inv.email}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-mono-tabular font-bold">{inv.coupon_code_snapshot}</div>
                            <div className="text-[11px] text-slate-500">
                              {inv.coupon_name_snapshot} · {inv.course_name || 'Applicant selects course'}
                            </div>
                            {inv.referral_owner_name && (
                              <div className="text-[11px] text-sky-700 dark:text-sky-300">
                                Referred by {inv.referral_owner_name} ({inv.referral_code})
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                isApplied
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
                                  : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {isApplied ? 'Applied' : 'Not Applied'}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono-tabular">
                            <div className={isApplied ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              {isApplied ? `-₹${displayedDiscount.toLocaleString('en-IN')}` : '₹0'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Final ₹{displayedFinal.toLocaleString('en-IN')}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${getAssignmentStatusClass(inv.status)}`}>
                                {inv.application_status || inv.status}
                              </span>
                              <span className="inline-block rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                {inv.redemption_status || (inv.status === 'Redeemed' ? 'Redeemed' : 'Not Redeemed')}
                              </span>
                              {inv.require_otp && (
                                <span
                                  className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] ${
                                    inv.otp_verified
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
                                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                  }`}
                                >
                                  <KeyRound className="h-2.5 w-2.5" />
                                  {inv.otp_verified ? 'Verified' : 'OTP'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap font-mono-tabular">
                            {formatDateOnly(inv.expires_at)}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              onClick={() => handleCopyText(inv.coupon_code_snapshot, 'Coupon Code')}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-medium hover:bg-slate-50 dark:border-slate-700"
                              title="Copy coupon code"
                            >
                              {copiedCode === inv.coupon_code_snapshot ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                              Code
                            </button>
                            {canShare && (
                              <button
                                type="button"
                                onClick={() => handleCopyText(inv.application_url!, 'Application Link')}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-medium hover:bg-slate-50 dark:border-slate-700"
                                title="Copy secure application URL"
                              >
                                {copiedCode === inv.application_url ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                                Link
                              </button>
                            )}
                            {canShare && canAssignCoupon && inv.email && (
                              <>
                                <button
                                  type="button"
                                  disabled={invActionBusyId === inv.id}
                                  onClick={() => handleInvitationEmailAction(inv.id, 'send_email')}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700"
                                  title="Send application link email"
                                >
                                  <Mail className="h-3 w-3 text-blue-600" /> Email
                                </button>
                                <button
                                  type="button"
                                  disabled={invActionBusyId === inv.id}
                                  onClick={() => handleInvitationEmailAction(inv.id, 'send_expiry_reminder')}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700"
                                  title="Send expiry reminder email"
                                >
                                  <Bell className="h-3 w-3 text-amber-600" />
                                </button>
                              </>
                            )}
                            {canShare && canAssignCoupon && (
                              <a
                                href={buildWhatsAppUrl(inv.mobile_number, inv.whatsapp_message || inv.application_url || '')}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => handleLogInvitationWhatsapp(inv.id)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                                title="Share via WhatsApp"
                              >
                                <MessageCircle className="h-3 w-3" />
                              </a>
                            )}
                            {canAssignCoupon && !['Redeemed', 'Revoked', 'Reversed'].includes(inv.status) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmReason('');
                                  setConfirmReasonError(null);
                                  setConfirmModal({
                                    type: 'regenerate_invitation',
                                    id: inv.id,
                                    title: `Regenerate Link for ${inv.student_name}?`,
                                    message: `This will invalidate the old link for ${inv.coupon_code_snapshot} and issue a fresh 7-day token requiring re-verification.`,
                                    confirmLabel: 'Regenerate Link',
                                  });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-medium hover:bg-slate-50 dark:border-slate-700"
                                title="Regenerate link"
                              >
                                <RefreshCw className="h-3 w-3" />
                              </button>
                            )}
                            {canRevokeCoupon &&
                              !['Redeemed', 'Revoked', 'Reversed'].includes(inv.status) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmReason('');
                                  setConfirmReasonError(null);
                                  setConfirmModal({
                                    type: 'revoke_invitation',
                                    id: inv.id,
                                    title: `Revoke Link (${inv.coupon_code_snapshot})?`,
                                    message: `Revoking blocks ${inv.student_name} from using this application link and releases any reserved coupon quota.`,
                                    confirmLabel: 'Confirm Revoke',
                                    danger: true,
                                  });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300"
                                title="Revoke application link"
                              >
                                <ShieldAlert className="h-3 w-3" />
                              </button>
                            )}
                            {canReverseRedeemed && inv.status === 'Redeemed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReverseRedeemedTarget({
                                    invitationId: inv.id,
                                    enrolmentId: inv.enrolment_id || undefined,
                                    couponCode: inv.coupon_code_snapshot,
                                    studentName: inv.student_name,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-rose-300 px-2 py-1 text-[10px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300"
                                title="Reverse redeemed coupon"
                              >
                                <RotateCcw className="h-3 w-3" /> Reverse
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
          </div>

          {/* Recent Student Offer Assignments */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
              Recent Staff-Assigned Student Offers (Immutable Snapshots)
            </h3>
            {recentAssignments.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No coupons have been assigned to student enrolments yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 font-medium">Student / Admission #</th>
                      <th className="py-2 font-medium">Course</th>
                      <th className="py-2 font-medium">Assigned Coupon</th>
                      <th className="py-2 font-medium">Coupon State</th>
                      <th className="py-2 text-right font-medium">Discount</th>
                      <th className="py-2 text-right font-medium">Final Payable Fee</th>
                      <th className="py-2 font-medium">Application Status</th>
                      <th className="py-2 font-medium">Redemption Status</th>
                      <th className="py-2 font-medium">Assigned</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {recentAssignments.slice(0, 20).map((a) => {
                      const isApplied = Boolean(
                        a.coupon_applied ?? ['Applied', 'Pending Enrolment', 'Accepted', 'Redeemed'].includes(a.status)
                      );
                      const displayedDiscount = isApplied ? Number(a.discount_amount || 0) : 0;
                      const displayedFinal = isApplied
                        ? Number(a.final_payable_snapshot ?? a.original_total_fee ?? 0)
                        : Number(a.original_total_fee || 0);
                      const cleanRevoke = a.revoke_reason_clean ?? cleanModerationReasonDisplay(a.revoke_reason);
                      const cleanReversal = a.reversal_reason_clean ?? cleanModerationReasonDisplay(a.reversal_reason);
                      const canRevoke =
                        canRevokeCoupon &&
                        !['Redeemed', 'Revoked', 'Reversed', 'Expired'].includes(a.status);
                      const canReverse =
                        canReverseRedeemed && a.status === 'Redeemed';
                      return (
                        <tr key={a.id}>
                          <td className="py-2.5">
                            <button
                              type="button"
                              onClick={() => navigate(`/enrolments/${a.enrolment_id}`)}
                              className="font-semibold text-[var(--crm-primary)] hover:underline text-left"
                            >
                              {a.student_name || 'Student'} ({a.admission_number})
                            </button>
                            <div className="text-[11px] text-slate-500">Enrolment: {a.enrolment_status}</div>
                          </td>
                          <td className="py-2.5">{a.course_name}</td>
                          <td className="py-2.5">
                            <div>
                              <span className="font-mono-tabular font-bold">{a.coupon_code_snapshot}</span> · {a.coupon_name_snapshot}
                            </div>
                            {a.referral_owner_name && (
                              <div className="text-[11px] text-sky-700 dark:text-sky-300">
                                Referred by {a.referral_owner_name} ({a.referral_code})
                              </div>
                            )}
                            {cleanRevoke && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400">Revoked: {cleanRevoke}</div>
                            )}
                            {cleanReversal && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400">Reversed: {cleanReversal}</div>
                            )}
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                isApplied
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
                                  : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {isApplied ? 'Applied' : 'Not Applied'}
                            </span>
                          </td>
                          <td className="py-2.5 text-right font-mono-tabular font-semibold">
                            <span className={isApplied ? 'text-emerald-700' : 'text-slate-500'}>
                              {isApplied ? `-₹${displayedDiscount.toLocaleString('en-IN')}` : '₹0'}
                            </span>
                          </td>
                          <td className="py-2.5 text-right font-mono-tabular font-semibold">
                            ₹{displayedFinal.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5">
                            <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${getAssignmentStatusClass(a.status)}`}>
                              {a.application_status || (a.status === 'Reversed' ? 'Redemption Reversed' : a.status)}
                            </span>
                          </td>
                          <td className="py-2.5 text-slate-600 dark:text-slate-300">
                            {a.redemption_status || (a.status === 'Redeemed' ? 'Redeemed' : a.status === 'Reversed' ? 'Redemption Reversed' : 'Not Redeemed')}
                          </td>
                          <td className="py-2.5 text-slate-500">{formatDateTime(a.assigned_at)}</td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            {canRevoke && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmReason('');
                                  setConfirmReasonError(null);
                                  setConfirmModal({
                                    type: 'revoke_assignment',
                                    id: a.id,
                                    enrolmentId: a.enrolment_id,
                                    title: `Revoke Offer ${a.coupon_code_snapshot}?`,
                                    message: `Revoking withdraws this coupon from ${a.student_name || 'the student'}'s portal and clears any unredeemed coupon adjustment.`,
                                    confirmLabel: 'Confirm Revoke',
                                    danger: true,
                                  });
                                }}
                                className="rounded border border-red-200 px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300"
                              >
                                Revoke
                              </button>
                            )}
                            {canReverse && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReverseRedeemedTarget({
                                    assignmentId: a.id,
                                    enrolmentId: a.enrolment_id,
                                    couponCode: a.coupon_code_snapshot,
                                    studentName: a.student_name,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-rose-300 px-2 py-1 text-[10px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300"
                              >
                                <RotateCcw className="h-3 w-3" /> Reverse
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
          </div>
        </div>
      )}

      {/* TAB 2: REFERRAL ATTRIBUTION */}
      {activeTab === 'referrals' && canViewReferrals && (
        <div className="space-y-6">
          <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/80 p-3.5 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
            <Info className="h-4 w-4 mt-0.5 shrink-0" />
            <div>
              <strong>Attribution Only Policy:</strong> Public referral URLs (<code className="font-mono-tabular">/admission-offer/{'{referral_code}'}</code>) record link visits and trainer, counsellor, employee, or partner attribution on incoming enquiries and enrolments. Visiting a referral link never grants an automatic fee discount—linked referral coupons must still be explicitly assigned by staff and manually entered &amp; applied by the student.
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Referral Profiles</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">{referralSummary.total_profiles}</div>
              <div className="text-[10px] text-slate-400">Active: {referralSummary.active_profiles}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Link Visits</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">{referralSummary.total_visits ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Enquiries</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-sky-600">{referralSummary.total_enquiries}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Coupons Assigned</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-slate-900 dark:text-white">{referralSummary.coupons_assigned ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Coupons Applied</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-indigo-600">{referralSummary.coupons_applied ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Confirmed</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-700">{referralSummary.confirmed_enrolments}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Redeemed</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-600">{referralSummary.redeemed_coupons ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Discount Granted</div>
              <div className="mt-1 font-mono-tabular text-lg font-bold text-[var(--crm-primary)]">
                ₹{Number(referralSummary.total_discount_granted || 0).toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:flex-1 sm:min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={refSearch}
                  onChange={(e) => setRefSearch(e.target.value)}
                  placeholder="Search referral code, owner name, or email..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <select
                value={refOwnerTypeFilter}
                onChange={(e) => setRefOwnerTypeFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Owner Types</option>
                <option value="Trainer">Trainer</option>
                <option value="Counsellor">Counsellor</option>
                <option value="Employee">Employee</option>
                <option value="Partner">Partner</option>
                <option value="Other">Other</option>
              </select>
              <select
                value={refStatusFilter}
                onChange={(e) => setRefStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Profile Statuses</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
                <option value="Expired">Expired</option>
                <option value="Disabled">Disabled</option>
              </select>
              <select
                value={refCourseFilter}
                onChange={(e) => setRefCourseFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Courses</option>
                {courses.map((crs) => (
                  <option key={crs.id} value={crs.id}>
                    {crs.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={refCouponStatusFilter}
                onChange={(e) => setRefCouponStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Coupon Statuses</option>
                <option value="Assigned">Assigned</option>
                <option value="Applied">Applied</option>
                <option value="Accepted">Accepted</option>
                <option value="Redeemed">Redeemed</option>
                <option value="Rejected">Rejected</option>
                <option value="Revoked">Revoked</option>
              </select>
              <select
                value={refEnrolmentStatusFilter}
                onChange={(e) => setRefEnrolmentStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Enrolment Statuses</option>
                <option value="Admission Pending">Admission Pending</option>
                <option value="Enrolled">Enrolled</option>
                <option value="Active">Active</option>
                <option value="Completed">Completed</option>
                <option value="Dropped Out">Dropped Out</option>
              </select>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">From:</span>
                <input
                  type="date"
                  value={refDateFrom}
                  onChange={(e) => setRefDateFrom(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">To:</span>
                <input
                  type="date"
                  value={refDateTo}
                  onChange={(e) => setRefDateTo(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {(refSearch || refOwnerTypeFilter || refStatusFilter || refCourseFilter || refCouponStatusFilter || refEnrolmentStatusFilter || refDateFrom || refDateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setRefSearch('');
                    setRefOwnerTypeFilter('');
                    setRefStatusFilter('');
                    setRefCourseFilter('');
                    setRefCouponStatusFilter('');
                    setRefEnrolmentStatusFilter('');
                    setRefDateFrom('');
                    setRefDateTo('');
                  }}
                  className="ml-auto font-medium text-[var(--crm-primary)] hover:underline"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {/* Referral Profiles Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                  <th className="px-4 py-3 font-medium">Referral Code &amp; Link</th>
                  <th className="px-4 py-3 font-medium">Referral Person</th>
                  <th className="px-4 py-3 font-medium">Linked Coupon &amp; Offer</th>
                  <th className="px-3 py-3 text-right font-medium">Visits</th>
                  <th className="px-3 py-3 text-right font-medium">Enquiries</th>
                  <th className="px-3 py-3 text-right font-medium">Assigned / Applied</th>
                  <th className="px-3 py-3 text-right font-medium">Confirmed</th>
                  <th className="px-3 py-3 text-right font-medium">Redeemed</th>
                  <th className="px-3 py-3 text-right font-medium">Discount</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  {canManageReferrals && <th className="px-4 py-3 text-right font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loadingReferrals ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-slate-400">Loading referral profiles...</td>
                  </tr>
                ) : referralProfiles.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-slate-400">No referral profiles found.</td>
                  </tr>
                ) : (
                  referralProfiles.map((p) => {
                    const shareUrl = p.referral_url || `${window.location.origin}/admission-offer/${p.referral_code}`;
                    const linkedList = p.linked_coupons || [];
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">{p.referral_code}</div>
                          <div className="mt-1 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopyText(shareUrl, 'Referral URL')}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-[var(--crm-primary)] hover:bg-slate-50 dark:border-slate-700"
                            >
                              {copiedCode === shareUrl ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                              Copy Link
                            </button>
                            <a
                              href={shareUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-slate-400 hover:text-slate-700"
                              title="Open public referral page"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{p.owner_name}</div>
                          <div className="text-[11px] text-slate-500">
                            {p.owner_type} {p.owner_admin_name ? `· ${p.owner_admin_name}` : ''}
                          </div>
                          {(p.valid_from || p.valid_until) && (
                            <div className="text-[10px] text-slate-400">
                              {p.valid_from ? formatDateOnly(p.valid_from) : 'Now'} → {p.valid_until ? formatDateOnly(p.valid_until) : '∞'}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {linkedList.length === 0 ? (
                            <span className="text-[11px] text-slate-400">Tracking only (no linked coupon)</span>
                          ) : (
                            <div className="space-y-1">
                              {linkedList.map((lc) => (
                                <div key={lc.id} className="flex items-center gap-1.5">
                                  <span className="font-mono-tabular rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-bold dark:border-slate-700 dark:bg-slate-800">
                                    {lc.coupon_code}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyText(lc.coupon_code, 'Coupon Code')}
                                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                    title="Copy linked coupon code"
                                  >
                                    {copiedCode === lc.coupon_code ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                                  </button>
                                  <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                    {lc.discount_type === 'Percentage' ? `${lc.discount_value}%` : `₹${Number(lc.discount_value).toLocaleString('en-IN')}`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular">{p.link_visits_count ?? 0}</td>
                        <td className="px-3 py-3 text-right font-mono-tabular">{p.total_enquiries_count ?? 0}</td>
                        <td className="px-3 py-3 text-right font-mono-tabular">
                          <span>{p.coupons_assigned_count ?? 0}</span>
                          <span className="text-slate-400"> / </span>
                          <span className="text-indigo-600 font-semibold">{p.coupons_applied_count ?? 0}</span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular font-bold text-emerald-700">
                          {p.confirmed_count ?? p.successful_enrolments_count ?? 0}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular font-semibold text-emerald-600">
                          {p.redeemed_coupons_count ?? 0}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-tabular font-semibold">
                          ₹{Number(p.total_discount_granted || 0).toLocaleString('en-IN')}
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${getReferralStatusClass(p.status)}`}>
                            {p.status}
                          </span>
                        </td>
                        {canManageReferrals && (
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openReferralModal(p)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                            >
                              <Edit3 className="h-3 w-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextSt = p.status === 'Active' ? 'Disabled' : 'Active';
                                if (nextSt === 'Disabled') {
                                  setConfirmModal({
                                    type: 'toggle_referral',
                                    id: p.id,
                                    nextStatus: 'Disabled',
                                    title: `Disable Referral Code ${p.referral_code}?`,
                                    message: `Disabling referral attribution for "${p.owner_name}" stops new attribution logging on /admission-offer/${p.referral_code}.`,
                                    confirmLabel: 'Confirm Disable',
                                    danger: true,
                                  });
                                } else {
                                  handleToggleReferralStatus(p.id, 'Active');
                                }
                              }}
                              className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                                p.status === 'Active'
                                  ? 'border-red-200 text-red-700 hover:bg-red-50'
                                  : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                              }`}
                            >
                              {p.status === 'Active' ? 'Disable' : 'Activate'}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Referral Attributions Ledger */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white mb-3">
              <Users className="h-4 w-4 text-[var(--crm-primary)]" /> Tracked Referral Attributions
            </h3>
            {attributions.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No enquiries or enrolments attributed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 font-medium">Code / Referral Person</th>
                      <th className="py-2 font-medium">Enquiry</th>
                      <th className="py-2 font-medium">Student Enrolment</th>
                      <th className="py-2 font-medium">Coupon &amp; Redemption</th>
                      <th className="py-2 font-medium">Status</th>
                      <th className="py-2 font-medium">Attributed / Confirmed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attributions.map((ra) => (
                      <tr key={ra.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-mono-tabular font-bold">{ra.referral_code}</div>
                          <div className="text-[11px] text-slate-500">{ra.owner_name} ({ra.owner_type})</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          {ra.enquiry_id ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/enquiries/${ra.enquiry_id}`)}
                              className="font-medium text-[var(--crm-primary)] hover:underline text-left"
                            >
                              {ra.enquiry_code} · {ra.enquiry_name}
                            </button>
                          ) : (
                            '—'
                          )}
                          {ra.enquiry_mobile && <div className="text-[11px] text-slate-500 font-mono-tabular">{ra.enquiry_mobile}</div>}
                        </td>
                        <td className="py-2.5 pr-3">
                          {ra.enrolment_id ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/enrolments/${ra.enrolment_id}`)}
                              className="font-medium text-[var(--crm-primary)] hover:underline text-left"
                            >
                              {ra.admission_number} · {ra.student_name}
                            </button>
                          ) : (
                            <span className="text-slate-400">Not enrolled yet</span>
                          )}
                          {ra.course_name && <div className="text-[11px] text-slate-500">{ra.course_name}</div>}
                        </td>
                        <td className="py-2.5 pr-3">
                          {ra.coupon_code ? (
                            <div>
                              <span className="font-mono-tabular font-semibold">{ra.coupon_code}</span>{' '}
                              <span className="text-[11px] text-slate-500">({ra.coupon_status || 'Assigned'})</span>
                              {Number(ra.redeemed_discount || 0) > 0 && (
                                <div className="text-[11px] font-mono-tabular font-semibold text-emerald-700">
                                  -₹{Number(ra.redeemed_discount).toLocaleString('en-IN')}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${getReferralStatusClass(ra.status)}`}>
                            {ra.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-slate-500">
                          <div>{formatDateTime(ra.attributed_at)}</div>
                          {ra.confirmed_at && <div className="text-[11px] text-emerald-600">Confirmed: {formatDateTime(ra.confirmed_at)}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: REPORTS, EXPORTS & AUDIT */}
      {activeTab === 'reports' && canViewReports && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={repDateFrom}
                  onChange={(e) => setRepDateFrom(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={repDateTo}
                  onChange={(e) => setRepDateTo(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Category</label>
                <select
                  value={repCategory}
                  onChange={(e) => setRepCategory(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">All Categories</option>
                  <option value="Campaign">Campaign</option>
                  <option value="Individual">Individual</option>
                  <option value="Referral">Referral</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Offer Status</label>
                <select
                  value={repStatus}
                  onChange={(e) => setRepStatus(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">All Statuses</option>
                  <option value="Assigned">Assigned</option>
                  <option value="Viewed">Viewed</option>
                  <option value="Applied">Applied</option>
                  <option value="Pending Enrolment">Pending Enrolment</option>
                  <option value="Accepted">Accepted</option>
                  <option value="Redeemed">Redeemed</option>
                  <option value="Removed">Removed</option>
                  <option value="Rejected">Rejected</option>
                  <option value="Revoked">Revoked</option>
                  <option value="Reversed">Reversed</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Referral Person</label>
                <select
                  value={repReferralId}
                  onChange={(e) => setRepReferralId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">All Referrals</option>
                  {referralOptions.map((rp) => (
                    <option key={rp.id} value={rp.id}>
                      {rp.referral_code} · {rp.owner_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Course</label>
                <select
                  value={repCourseId}
                  onChange={(e) => setRepCourseId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">All Courses</option>
                  {courses.map((crs) => (
                    <option key={crs.id} value={crs.id}>
                      {crs.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={api.buildCouponReportsCsvUrl('coupons', { date_from: repDateFrom, date_to: repDateTo })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Download className="h-3.5 w-3.5" /> Coupons CSV
              </a>
              <a
                href={api.buildCouponReportsCsvUrl('assignments', {
                  date_from: repDateFrom,
                  date_to: repDateTo,
                  category: repCategory,
                  status: repStatus,
                  referral_profile_id: repReferralId,
                  course_id: repCourseId,
                })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Download className="h-3.5 w-3.5" /> Assignments CSV
              </a>
              <a
                href={api.buildCouponReportsCsvUrl('referrals', {
                  date_from: repDateFrom,
                  date_to: repDateTo,
                  referral_profile_id: repReferralId,
                  course_id: repCourseId,
                })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3 py-2 text-xs font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" /> Referrals CSV
              </a>
            </div>
          </div>

          {reportData?.kpis && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">Coupons Assigned</div>
                <div className="mt-1 font-mono-tabular text-lg font-bold">{reportData.kpis.total_assigned ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">Coupons Applied</div>
                <div className="mt-1 font-mono-tabular text-lg font-bold text-indigo-600">{reportData.kpis.applied_count ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">Offers Accepted</div>
                <div className="mt-1 font-mono-tabular text-lg font-bold text-sky-600">{reportData.kpis.accepted_count ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">Coupons Redeemed</div>
                <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-600">{reportData.kpis.redeemed_count ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">Declined</div>
                <div className="mt-1 font-mono-tabular text-lg font-bold text-red-600">{reportData.kpis.rejected_count ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">Total Discount Given</div>
                <div className="mt-1 font-mono-tabular text-lg font-bold text-amber-600">
                  ₹{Number(reportData.kpis.total_discount_given || 0).toLocaleString('en-IN')}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">Revenue With Offers</div>
                <div className="mt-1 font-mono-tabular text-lg font-bold text-[var(--crm-primary)]">
                  ₹{Number(reportData.kpis.total_revenue_with_coupons || 0).toLocaleString('en-IN')}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Campaign &amp; Offer Performance</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 font-medium">Coupon</th>
                      <th className="py-2 text-right font-medium">Assigned</th>
                      <th className="py-2 text-right font-medium">Redeemed</th>
                      <th className="py-2 text-right font-medium">Discount</th>
                      <th className="py-2 text-right font-medium">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(reportData?.by_campaign || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-400">No campaign activity in selected range.</td>
                      </tr>
                    ) : (
                      (reportData?.by_campaign || []).map((c: any) => (
                        <tr key={c.coupon_code}>
                          <td className="py-2">
                            <span className="font-mono-tabular font-semibold">{c.coupon_code}</span>
                            <div className="text-[11px] text-slate-500">{c.coupon_name}</div>
                          </td>
                          <td className="py-2 text-right font-mono-tabular">{c.assigned_count}</td>
                          <td className="py-2 text-right font-mono-tabular text-emerald-600 font-semibold">{c.redeemed_count}</td>
                          <td className="py-2 text-right font-mono-tabular">₹{Number(c.total_discount || 0).toLocaleString('en-IN')}</td>
                          <td className="py-2 text-right font-mono-tabular font-semibold">₹{Number(c.total_revenue || 0).toLocaleString('en-IN')}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Referral Conversion Funnel</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 font-medium">Owner &amp; Code</th>
                      <th className="py-2 font-medium">Coupon</th>
                      <th className="py-2 text-right font-medium">Visits</th>
                      <th className="py-2 text-right font-medium">Enquiries</th>
                      <th className="py-2 text-right font-medium">Assigned / Applied</th>
                      <th className="py-2 text-right font-medium">Confirmed</th>
                      <th className="py-2 text-right font-medium">Redeemed</th>
                      <th className="py-2 text-right font-medium">Discount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(reportData?.by_referral || []).length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-slate-400">No referral funnel records yet.</td>
                      </tr>
                    ) : (
                      (reportData?.by_referral || []).map((r: any) => (
                        <tr key={r.id}>
                          <td className="py-2 pr-2">
                            <span className="font-mono-tabular font-semibold">{r.referral_code}</span> · {r.owner_name}
                            <div className="text-[11px] text-slate-500">{r.owner_type}</div>
                          </td>
                          <td className="py-2 pr-2 font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
                            {r.linked_coupon_codes || '—'}
                          </td>
                          <td className="py-2 text-right font-mono-tabular">{r.visits_count ?? 0}</td>
                          <td className="py-2 text-right font-mono-tabular">{r.total_enquiries}</td>
                          <td className="py-2 text-right font-mono-tabular">
                            {r.coupons_assigned ?? 0} / <span className="text-indigo-600">{r.coupons_applied ?? 0}</span>
                          </td>
                          <td className="py-2 text-right font-mono-tabular font-bold text-emerald-700">{r.confirmed_enrolments}</td>
                          <td className="py-2 text-right font-mono-tabular text-emerald-600 font-semibold">{r.redeemed_coupons ?? 0}</td>
                          <td className="py-2 text-right font-mono-tabular font-semibold">
                            ₹{Number(r.total_discount_granted || 0).toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Course-wise Offer Impact */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Course-Wise Coupon Impact</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                    <th className="py-2 font-medium">Course</th>
                    <th className="py-2 text-right font-medium">Assigned Offers</th>
                    <th className="py-2 text-right font-medium">Redeemed</th>
                    <th className="py-2 text-right font-medium">Discount Given</th>
                    <th className="py-2 text-right font-medium">Net Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(reportData?.by_course || []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400">No course offer data available yet.</td>
                    </tr>
                  ) : (
                    (reportData?.by_course || []).map((c: any) => (
                      <tr key={c.course_name}>
                        <td className="py-2 font-medium">{c.course_name}</td>
                        <td className="py-2 text-right font-mono-tabular">{c.offers_count}</td>
                        <td className="py-2 text-right font-mono-tabular text-emerald-600">{c.redeemed_count}</td>
                        <td className="py-2 text-right font-mono-tabular">₹{Number(c.total_discount || 0).toLocaleString('en-IN')}</td>
                        <td className="py-2 text-right font-mono-tabular font-semibold">₹{Number(c.net_revenue || 0).toLocaleString('en-IN')}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Audit Trail */}
          {auditLogs.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Coupons &amp; Referrals Audit Log</h3>
              <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {auditLogs.slice(0, 25).map((log) => (
                  <div key={log.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold dark:bg-slate-800">
                        {log.action}
                      </span>{' '}
                      <span className="text-slate-800 dark:text-slate-200">{log.summary}</span>
                    </div>
                    <span className="text-slate-400">
                      {log.actor_name || log.actor_type} · {formatDateTime(log.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CREATE / EDIT COUPON MODAL */}
      {couponModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4 sm:py-8">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editingCouponId ? 'Edit Master Coupon' : 'Create Coupon / Scholarship Offer'}
              </h2>
              <button
                type="button"
                onClick={() => setCouponModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCoupon} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium mb-1">Coupon Code *</label>
                  <div className="flex gap-1.5">
                    <input
                      required
                      value={cCode}
                      onChange={(e) => setCCode(e.target.value.toUpperCase())}
                      placeholder="e.g. EARLYBIRD25"
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular uppercase dark:border-slate-700 dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={handleGenerateCouponCode}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-2 font-medium hover:bg-slate-50 dark:border-slate-700"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--crm-primary)]" /> Generate
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Offer / Scholarship Title *</label>
                  <input
                    required
                    value={cName}
                    onChange={(e) => setCName(e.target.value)}
                    placeholder="e.g. Merit Scholarship Offer"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Category *</label>
                  <select
                    value={cCategory}
                    onChange={(e) => {
                      const next = e.target.value as CouponCategory;
                      setCCategory(next);
                      if (next === 'Individual' && !cUsageLimit) setCUsageLimit('1');
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Campaign">Campaign (General / Seasonal)</option>
                    <option value="Individual">Individual (Student-Specific Single-Use)</option>
                    <option value="Referral">Referral (Partner / Trainer Linked)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Status</label>
                  <select
                    value={cStatus}
                    onChange={(e) => setCStatus(e.target.value as CouponMasterStatus)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Active">Active</option>
                    <option value="Draft">Draft</option>
                    <option value="Disabled">Disabled</option>
                    <option value="Expired">Expired</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Discount Type *</label>
                  <select
                    value={cDiscountType}
                    onChange={(e) => setCDiscountType(e.target.value as CouponDiscountType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Fixed Amount">Fixed Amount (INR)</option>
                    <option value="Percentage">Percentage (%)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">
                    Discount Value {cDiscountType === 'Percentage' ? '(%)' : '(INR)'} *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    max={cDiscountType === 'Percentage' ? 100 : undefined}
                    step="0.01"
                    value={cDiscountValue}
                    onChange={(e) => setCDiscountValue(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Max Discount Cap (INR, Optional)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={cMaxCap}
                    onChange={(e) => setCMaxCap(e.target.value)}
                    placeholder="No cap"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Minimum Eligible Fee (INR)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={cMinFee}
                    onChange={(e) => setCMinFee(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Valid From</label>
                  <input
                    type="date"
                    value={cValidFrom}
                    onChange={(e) => setCValidFrom(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Valid Until</label>
                  <input
                    type="date"
                    value={cValidUntil}
                    onChange={(e) => setCValidUntil(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Redemption Usage Limit (Blank = Unlimited)</label>
                  <input
                    type="number"
                    min="1"
                    value={cUsageLimit}
                    onChange={(e) => setCUsageLimit(e.target.value)}
                    placeholder={cCategory === 'Individual' ? '1 (Single-Use)' : 'Unlimited'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Max Usage Per Student (Blank = Unlimited)</label>
                  <input
                    type="number"
                    min="1"
                    value={cMaxUsagePerStudent}
                    onChange={(e) => setCMaxUsagePerStudent(e.target.value)}
                    placeholder="e.g. 1"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2 flex items-center pt-1">
                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cCombinable}
                      onChange={(e) => setCCombinable(e.target.checked)}
                    />
                    Combinable with other manual discounts
                  </label>
                </div>
              </div>

              {cCategory === 'Referral' && (
                <div>
                  <label className="block font-medium mb-1">Linked Referral Profile (Optional)</label>
                  <select
                    value={cReferralProfileId}
                    onChange={(e) => setCReferralProfileId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">-- Any Referral / Unlinked --</option>
                    {referralOptions.map((rp) => (
                      <option key={rp.id} value={rp.id}>
                        {rp.referral_code} · {rp.owner_name} ({rp.owner_type})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {cCategory === 'Individual' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <div>
                    <label className="block font-medium mb-1">Restrict to Student Mobile (Optional)</label>
                    <input
                      value={cTargetMobile}
                      onChange={(e) => setCTargetMobile(e.target.value)}
                      placeholder="10-digit mobile"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Restrict to Student Email (Optional)</label>
                    <input
                      type="email"
                      value={cTargetEmail}
                      onChange={(e) => setCTargetEmail(e.target.value)}
                      placeholder="student@email.com"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium mb-1.5">
                  Applicable Courses (Leave all unchecked for All Courses)
                </label>
                <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-slate-200 p-2.5 dark:border-slate-800">
                  {courses.map((crs) => {
                    const checked = cCourseIds.includes(Number(crs.id));
                    return (
                      <label key={crs.id} className="flex items-center gap-2 cursor-pointer truncate">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setCCourseIds((prev) =>
                              e.target.checked
                                ? [...prev, Number(crs.id)]
                                : prev.filter((id) => id !== Number(crs.id))
                            )
                          }
                        />
                        <span className="truncate">{crs.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1">Terms &amp; Conditions (Shown on Student Offer Card)</label>
                <textarea
                  rows={2}
                  value={cTerms}
                  onChange={(e) => setCTerms(e.target.value)}
                  placeholder="Valid for current batch admission only..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCouponModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCoupon}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingCoupon ? 'Saving...' : editingCouponId ? 'Update Coupon' : 'Create Coupon'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE / EDIT REFERRAL PROFILE MODAL */}
      {refModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4 sm:py-8">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editingRefId ? 'Edit Referral Profile' : 'Create Referral Attribution Code'}
              </h2>
              <button
                type="button"
                onClick={() => setRefModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveReferral} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium mb-1">Owner Name *</label>
                  <input
                    required
                    value={rOwnerName}
                    onChange={(e) => setROwnerName(e.target.value)}
                    placeholder="Trainer, counsellor, or partner name"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Owner Type *</label>
                  <select
                    value={rOwnerType}
                    onChange={(e) => setROwnerType(e.target.value as ReferralOwnerType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Trainer">Trainer</option>
                    <option value="Counsellor">Counsellor</option>
                    <option value="Employee">Employee</option>
                    <option value="Partner">Partner</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1">Referral Code *</label>
                  <div className="flex gap-1.5">
                    <input
                      required
                      value={rCode}
                      onChange={(e) => setRCode(e.target.value.toUpperCase())}
                      placeholder="e.g. ARUN2026"
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular uppercase dark:border-slate-700 dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={handleGenerateReferralCode}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-2 font-medium hover:bg-slate-50 dark:border-slate-700"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--crm-primary)]" /> Generate
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Link to CRM Staff User (Optional)</label>
                  <select
                    value={rOwnerAdminId}
                    onChange={(e) => {
                      const uid = e.target.value;
                      setROwnerAdminId(uid);
                      const matched = staffUsers.find((u) => String(u.id) === uid);
                      if (matched) {
                        if (!rOwnerName) setROwnerName(matched.full_name);
                        if (!rOwnerEmail && matched.email) setROwnerEmail(matched.email);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">-- External Partner / Unlinked --</option>
                    {staffUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.role_name})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Status</label>
                  <select
                    value={rStatus}
                    onChange={(e) => setRStatus(e.target.value as ReferralStatus)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                    <option value="Disabled">Disabled</option>
                    <option value="Expired">Expired</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Owner Email</label>
                  <input
                    type="email"
                    value={rOwnerEmail}
                    onChange={(e) => setROwnerEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Owner Phone</label>
                  <input
                    value={rOwnerPhone}
                    onChange={(e) => setROwnerPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Valid From</label>
                  <input
                    type="date"
                    value={rValidFrom}
                    onChange={(e) => setRValidFrom(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Valid Until</label>
                  <input
                    type="date"
                    value={rValidUntil}
                    onChange={(e) => setRValidUntil(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1">Max Referral Cap (Blank = Unlimited)</label>
                  <input
                    type="number"
                    min="1"
                    value={rMaxReferrals}
                    onChange={(e) => setRMaxReferrals(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1.5">
                    Eligible Courses (Optional — Leave unchecked for All Courses)
                  </label>
                  <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-slate-200 p-2.5 dark:border-slate-800">
                    {courses.map((crs) => {
                      const checked = rEligibleCourseIds.includes(Number(crs.id));
                      return (
                        <label key={crs.id} className="flex items-center gap-2 cursor-pointer truncate">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setREligibleCourseIds((prev) =>
                                e.target.checked
                                  ? [...prev, Number(crs.id)]
                                  : prev.filter((id) => id !== Number(crs.id))
                              )
                            }
                          />
                          <span className="truncate">{crs.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1">Internal Notes</label>
                  <textarea
                    rows={2}
                    value={rNotes}
                    onChange={(e) => setRNotes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                {/* Optional Linked Referral Coupon Configuration */}
                <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Configure Linked Referral Coupon (Optional)
                    </span>
                    <input
                      type="checkbox"
                      checked={rLinkCouponEnabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setRLinkCouponEnabled(checked);
                        if (checked && !rCouponName && rOwnerName) {
                          setRCouponName(`${rOwnerName.trim()} Referral Offer`);
                        }
                      }}
                    />
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Links a Referral-category coupon to this referral person. Visiting the referral link never auto-applies this coupon—staff assign it to the student, and the student enters &amp; applies the code manually.
                  </p>
                  {rLinkCouponEnabled && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
                      <div>
                        <label className="block font-medium mb-1">Coupon Code (Auto if blank)</label>
                        <div className="flex gap-1.5">
                          <input
                            value={rCouponCode}
                            onChange={(e) => setRCouponCode(e.target.value.toUpperCase())}
                            placeholder="e.g. REF-ARUN26"
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular uppercase dark:border-slate-700 dark:bg-slate-900"
                          />
                          <button
                            type="button"
                            onClick={handleGenerateLinkedCouponCode}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
                          >
                            Gen
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Offer Title</label>
                        <input
                          value={rCouponName}
                          onChange={(e) => setRCouponName(e.target.value)}
                          placeholder="e.g. Trainer Referral Scholarship"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Discount Type *</label>
                        <select
                          value={rCouponDiscountType}
                          onChange={(e) => setRCouponDiscountType(e.target.value as CouponDiscountType)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="Fixed Amount">Fixed Amount (INR)</option>
                          <option value="Percentage">Percentage (%)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium mb-1">
                          Discount Value {rCouponDiscountType === 'Percentage' ? '(%)' : '(INR)'} *
                        </label>
                        <input
                          type="number"
                          required={rLinkCouponEnabled}
                          min="0.01"
                          max={rCouponDiscountType === 'Percentage' ? 100 : undefined}
                          step="0.01"
                          value={rCouponDiscountValue}
                          onChange={(e) => setRCouponDiscountValue(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Max Discount Cap (INR)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={rCouponMaxCap}
                          onChange={(e) => setRCouponMaxCap(e.target.value)}
                          placeholder="No cap"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Min Eligible Fee (INR)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={rCouponMinFee}
                          onChange={(e) => setRCouponMinFee(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Total Usage Limit</label>
                        <input
                          type="number"
                          min="1"
                          value={rCouponUsageLimit}
                          onChange={(e) => setRCouponUsageLimit(e.target.value)}
                          placeholder="Unlimited"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Max Per Student</label>
                        <input
                          type="number"
                          min="1"
                          value={rCouponMaxPerStudent}
                          onChange={(e) => setRCouponMaxPerStudent(e.target.value)}
                          placeholder="1"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Coupon Status</label>
                        <select
                          value={rCouponStatus}
                          onChange={(e) => setRCouponStatus(e.target.value as CouponMasterStatus)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="Active">Active</option>
                          <option value="Draft">Draft</option>
                          <option value="Disabled">Disabled</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Offer Terms</label>
                        <input
                          value={rCouponTerms}
                          onChange={(e) => setRCouponTerms(e.target.value)}
                          placeholder="Shown on student portal..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRefModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingReferral}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingReferral ? 'Saving...' : editingRefId ? 'Update Referral' : 'Create Referral Code'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ASSIGN COUPON TO ENQUIRY MODAL */}
      {assignModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4 sm:py-8">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Assign Coupon &amp; Issue Application Link
              </h2>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAssignToEnquirySubmit} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="block font-medium mb-1">Active Coupon / Scholarship *</label>
                <select
                  required
                  value={assignCouponId}
                  onChange={(e) => setAssignCouponId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">-- Select active coupon --</option>
                  {coupons
                    .filter((c) => c.status === 'Active')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.coupon_code} — {c.coupon_name} ({c.discount_type === 'Percentage' ? `${c.discount_value}%` : `₹${c.discount_value}`})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Find Student Enquiry *</label>
                <div className="flex gap-1.5 mb-1.5">
                  <input
                    value={assignEnqSearch}
                    onChange={(e) => setAssignEnqSearch(e.target.value)}
                    placeholder="Search student name, mobile, or code..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    onClick={() => loadAssignEnquiries(assignEnqSearch)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50 dark:border-slate-700"
                  >
                    {loadingEnqOptions ? '...' : 'Search'}
                  </button>
                </div>
                <select
                  required
                  value={assignEnquiryId}
                  onChange={(e) => setAssignEnquiryId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">{loadingEnqOptions ? 'Loading enquiries...' : '-- Select student enquiry --'}</option>
                  {assignEnqOptions.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.enquiry_code} · {eq.full_name} (+91 {eq.mobile_number}) — {eq.status_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Target Course</label>
                  <select
                    value={assignCourseId}
                    onChange={(e) => setAssignCourseId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">Auto / Student Selects</option>
                    {courses.map((crs) => (
                      <option key={crs.id} value={crs.id}>
                        {crs.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Link Validity (Days)</label>
                  <input
                    type="number"
                    min="1"
                    max="90"
                    value={assignExpiryDays}
                    onChange={(e) => setAssignExpiryDays(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Custom Terms (Optional)</label>
                <textarea
                  rows={2}
                  value={assignOfferTerms}
                  onChange={(e) => setAssignOfferTerms(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <label className="flex items-center gap-2 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={assignRequireOtp}
                    onChange={(e) => setAssignRequireOtp(e.target.checked)}
                  />
                  Require 6-digit Mobile OTP verification before coupon unlock
                </label>
                <label className="flex items-center gap-2 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={assignSendEmail}
                    onChange={(e) => setAssignSendEmail(e.target.checked)}
                  />
                  Email link immediately if student email is on record
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {assignSaving ? 'Assigning...' : 'Generate Offer Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* COUPON USAGE HISTORY MODAL */}
      {historyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-3 sm:p-4 sm:py-8">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  Coupon Usage History — {historyData?.coupon?.coupon_code}
                </h2>
                <p className="text-xs text-slate-500 truncate">{historyData?.coupon?.coupon_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {historyLoading ? (
              <p className="py-10 text-center text-xs text-slate-400">Loading usage history &amp; audit trail...</p>
            ) : (
              <div className="mt-4 space-y-5 text-xs max-h-[70dvh] overflow-y-auto pr-1">
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white mb-2">
                    Enrolment Assignments ({historyData?.assignments.length || 0})
                  </h3>
                  {(historyData?.assignments || []).length === 0 ? (
                    <p className="text-slate-400">No enrolment-level coupon assignments yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                      {(historyData?.assignments || []).map((a) => (
                        <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
                          <div className="min-w-0">
                            <div className="font-semibold">{a.student_name} ({a.admission_number})</div>
                            <div className="text-[11px] text-slate-500">{a.course_name} · {formatDateTime(a.assigned_at)}</div>
                          </div>
                          <div className="text-left sm:text-right">
                            <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${getAssignmentStatusClass(a.status)}`}>
                              {a.status}
                            </span>
                            <div className="mt-0.5 font-mono-tabular text-emerald-600 font-semibold">
                              -₹{Number(a.discount_amount || 0).toLocaleString('en-IN')}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white mb-2">
                    Enquiry Invitations &amp; Application Links ({historyData?.invitations.length || 0})
                  </h3>
                  {(historyData?.invitations || []).length === 0 ? (
                    <p className="text-slate-400">No enquiry application links issued for this coupon yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                      {(historyData?.invitations || []).map((inv) => (
                        <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
                          <div className="min-w-0">
                            <div className="font-semibold">{inv.student_name} ({inv.enquiry_code || 'Enquiry'})</div>
                            <div className="text-[11px] text-slate-500">
                              {inv.course_name || 'Course pending'} · Expires {formatDateOnly(inv.expires_at)}
                            </div>
                          </div>
                          <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getAssignmentStatusClass(inv.status)}`}>
                            {inv.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white mb-2">
                    Audit Trail ({historyData?.audit_logs.length || 0})
                  </h3>
                  {(historyData?.audit_logs || []).length === 0 ? (
                    <p className="text-slate-400">No audit entries logged yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                      {(historyData?.audit_logs || []).map((lg) => (
                        <div key={lg.id} className="p-2.5 flex items-center justify-between gap-2">
                          <div>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold dark:bg-slate-800">
                              {lg.action}
                            </span>{' '}
                            <span>{lg.summary}</span>
                          </div>
                          <span className="text-[11px] text-slate-400 whitespace-nowrap">
                            {lg.actor_admin_name || lg.actor_type} · {formatDateTime(lg.created_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{confirmModal.title}</h2>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{confirmModal.message}</p>
            {(confirmModal.type === 'revoke_invitation' || confirmModal.type === 'revoke_assignment') && (
              <div className="mt-3">
                <label className="block text-xs font-medium mb-1">Revocation Reason *</label>
                <input
                  value={confirmReason}
                  onChange={(e) => {
                    setConfirmReason(e.target.value);
                    if (confirmReasonError) setConfirmReasonError(null);
                  }}
                  placeholder="Clear audit reason for revoking offer (min 5 chars)..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                {confirmReasonError && (
                  <p className="mt-1 text-[11px] font-medium text-rose-600">{confirmReasonError}</p>
                )}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmModal(null);
                  setConfirmReasonError(null);
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={handleExecuteConfirmedAction}
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                  confirmModal.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[var(--crm-btn-bg)] hover:bg-[var(--crm-primary-hover)]'
                }`}
              >
                {confirmBusy ? 'Processing...' : confirmModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Controlled Redeemed Coupon Reversal Modal */}
      <ReverseRedeemedCouponModal
        isOpen={Boolean(reverseRedeemedTarget)}
        assignmentId={reverseRedeemedTarget?.assignmentId}
        invitationId={reverseRedeemedTarget?.invitationId}
        enrolmentId={reverseRedeemedTarget?.enrolmentId}
        couponCodeFallback={reverseRedeemedTarget?.couponCode}
        studentNameFallback={reverseRedeemedTarget?.studentName}
        onClose={() => setReverseRedeemedTarget(null)}
        onSuccess={(msg) => {
          toast(
            'success',
            'Redemption Reversed',
            msg || 'Redeemed coupon reversed, usage quota updated, and student fee recalculated.'
          );
          loadCoupons();
          if (canViewReferrals) {
            loadReferrals();
          }
        }}
      />
    </AdminLayout>
  );
};
