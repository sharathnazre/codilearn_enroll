import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Bell,
  CalendarPlus,
  Check,
  CheckSquare,
  Copy,
  GraduationCap,
  KeyRound,
  Mail,
  MessageCircle,
  MessageSquarePlus,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Tag,
  Video,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type {
  CouponDiscountType,
  CouponInvitation,
  CouponRecord,
  Course,
  EnquiryDetail,
  EnquiryStatus,
  MessageTemplate,
} from '../../types/crm';
import {
  cleanModerationReasonDisplay,
  formatDateOnly,
  formatDateTime,
  INTERACTION_TYPES,
  validateModerationReason,
} from '../../utils/validation';
import {
  buildCourseDetailsMessage,
  buildMailtoUrl,
  buildWhatsAppUrl,
  formatDurationMinutes,
  getPriorityBadgeClass,
  interpolateTemplate,
} from '../../utils/crmHelpers';
import { ReverseRedeemedCouponModal } from '../../components/ReverseRedeemedCouponModal';

interface EnquiryDetailPageProps {
  enquiryId: number;
}

export const EnquiryDetailPage: React.FC<EnquiryDetailPageProps> = ({ enquiryId }) => {
  const { user, navigate, hasPermission, toast } = useApp();
  const isReadOnly = user?.role_slug === 'management_readonly';
  const canViewOffers =
    hasPermission('coupons.view') || hasPermission('coupons.assign') || hasPermission('coupons.manage');
  const canAssignOffer = hasPermission('coupons.assign') && !isReadOnly;
  const canCreateCoupon = hasPermission('coupons.create') && !isReadOnly;
  const [enquiry, setEnquiry] = useState<EnquiryDetail | null>(null);
  const canRevokeOffer =
    (enquiry?.permissions_context?.can_revoke_offers ??
      (hasPermission('coupons.revoke') || hasPermission('coupons.manage') || hasPermission('coupons.assign'))) &&
    !isReadOnly;
  const canReverseRedeemed =
    (enquiry?.permissions_context?.can_reverse_redeemed ??
      (hasPermission('coupons.revoke') || hasPermission('coupons.manage') || hasPermission('fees.discounts'))) &&
    !isReadOnly;
  const [statuses, setStatuses] = useState<EnquiryStatus[]>([]);
  const [counsellors, setCounsellors] = useState<any[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Coupon Offer & Application Link modal state
  const [offerModalOpen, setOfferModalOpen] = useState(false);
  const [activeCoupons, setActiveCoupons] = useState<CouponRecord[]>([]);
  const [loadingCouponsList, setLoadingCouponsList] = useState(false);
  const [offerMode, setOfferMode] = useState<'existing' | 'individual'>('existing');
  const [offerCouponId, setOfferCouponId] = useState('');
  const [offerCourseId, setOfferCourseId] = useState('');
  const [offerExpiryDays, setOfferExpiryDays] = useState('7');
  const [offerRequireOtp, setOfferRequireOtp] = useState(true);
  const [offerSendEmail, setOfferSendEmail] = useState(false);
  const [offerTerms, setOfferTerms] = useState('');
  const [indCode, setIndCode] = useState('');
  const [indName, setIndName] = useState('Individual Admission Offer');
  const [indType, setIndType] = useState<CouponDiscountType>('Fixed Amount');
  const [indValue, setIndValue] = useState('');
  const [indMaxCap, setIndMaxCap] = useState('');
  const [indCombinable, setIndCombinable] = useState(false);
  const [savingOffer, setSavingOffer] = useState(false);
  const [copiedUrlId, setCopiedUrlId] = useState<number | null>(null);
  const [copiedTextKey, setCopiedTextKey] = useState<string | null>(null);
  const [invBusyId, setInvBusyId] = useState<number | null>(null);

  // Confirmation modal for Revoke / Regenerate link
  const [confirmInvModal, setConfirmInvModal] = useState<{
    action: 'revoke_link' | 'regenerate_link';
    inv: CouponInvitation;
  } | null>(null);
  const [reverseRedeemedInv, setReverseRedeemedInv] = useState<CouponInvitation | null>(null);
  const [revokeReasonInput, setRevokeReasonInput] = useState('');
  const [revokeReasonError, setRevokeReasonError] = useState<string | null>(null);

  // Communication Composer state (WhatsApp & Email)
  const [commChannel, setCommChannel] = useState<'WhatsApp' | 'Email'>('WhatsApp');
  const [selectedTplId, setSelectedTplId] = useState<string>('');
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [commSubject, setCommSubject] = useState('');
  const [commBody, setCommBody] = useState('');
  const [sendingSmtp, setSendingSmtp] = useState(false);

  // Lost Reason quick selection
  const [lostReasonId, setLostReasonId] = useState<string>('');

  // Communication note form
  const [interactionType, setInteractionType] = useState(INTERACTION_TYPES[0]);
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Follow-up quick form
  const [fuDate, setFuDate] = useState('');
  const [fuTime, setFuTime] = useState('11:00');
  const [fuType, setFuType] = useState('Call');
  const [fuNotes, setFuNotes] = useState('');
  const [savingFu, setSavingFu] = useState(false);

  // Convert to admission modal
  const [convertOpen, setConvertOpen] = useState(false);
  const [admCourse, setAdmCourse] = useState('');
  const [admRef, setAdmRef] = useState('');
  const [admFee, setAdmFee] = useState('');
  const [admRemarks, setAdmRemarks] = useState('');
  const [converting, setConverting] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [eRes, stRes, uRes, tplRes, crsRes] = await Promise.all([
        api.viewEnquiry(enquiryId),
        api.listStatuses().catch(() => null),
        api.listUsers(true).catch(() => null),
        api.listTemplates().catch(() => null),
        api.listCourses(true).catch(() => null),
      ]);
      setEnquiry(eRes.data);
      setAdmCourse(eRes.data?.interests?.[0]?.interest_label || '');
      setLostReasonId(eRes.data?.lost_reason_id ? String(eRes.data.lost_reason_id) : '');
      if (stRes?.data) setStatuses(stRes.data.statuses || []);
      if (uRes?.data) setCounsellors(uRes.data.users || []);
      if (tplRes?.data) setTemplates(tplRes.data.templates || []);
      if (crsRes?.data) setCourses(crsRes.data.courses || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load enquiry details.');
    } finally {
      setLoading(false);
    }
  }, [enquiryId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleStatusChange = async (newStatus: string, overrideLostReasonId?: number | null) => {
    if (!enquiry) return;
    try {
      await api.changeEnquiryStatus(enquiry.id, newStatus, undefined, {
        lost_reason_id: overrideLostReasonId !== undefined ? overrideLostReasonId : (lostReasonId ? Number(lostReasonId) : null),
      });
      toast('success', 'Status Updated', `Changed to ${newStatus}`);
      loadDetail();
    } catch (err) {
      toast('error', 'Failed', err instanceof Error ? err.message : 'Could not change status');
    }
  };

  const handlePriorityChange = async (nextPriority: 'High' | 'Medium' | 'Low') => {
    if (!enquiry) return;
    try {
      await api.bulkEnquiries({ action: 'priority', ids: [enquiry.id], priority: nextPriority });
      toast('success', 'Priority Updated', `Priority set to ${nextPriority}`);
      loadDetail();
    } catch (err: any) {
      toast('error', 'Failed', err?.message || 'Could not update priority');
    }
  };

  const handleRetentionToggle = async () => {
    if (!enquiry) return;
    const nextKeep = !(Number(enquiry.retention_keep_active ?? 1) === 1);
    try {
      await api.bulkEnquiries({ action: 'retention', ids: [enquiry.id], retention_keep_active: nextKeep });
      toast('success', 'Retention Updated', nextKeep ? 'Retention ON (protected)' : 'Retention OFF (countdown active)');
      loadDetail();
    } catch (err: any) {
      toast('error', 'Failed', err?.message || 'Could not update retention');
    }
  };

  const applyTemplateToComposer = (tplIdStr: string) => {
    setSelectedTplId(tplIdStr);
    const tpl = templates.find((t) => String(t.id) === tplIdStr);
    if (!tpl || !enquiry) return;
    const matchedCourse = courses.find(
      (c) => String(c.id) === selectedCourseId || c.name === enquiry.interests?.[0]?.interest_label
    );
    const ctx = {
      learnerName: enquiry.full_name,
      courseName: matchedCourse?.name || enquiry.interests?.[0]?.interest_label || 'our course',
      courseFee: matchedCourse?.fee_amount,
      duration: matchedCourse?.duration,
      batchDates: matchedCourse?.batch_dates,
      enquiryCode: enquiry.enquiry_code,
    };
    setCommSubject(tpl.subject ? interpolateTemplate(tpl.subject, ctx) : '');
    setCommBody(interpolateTemplate(tpl.body, ctx));
  };

  const applyCourseDetailsToComposer = (courseIdStr: string) => {
    setSelectedCourseId(courseIdStr);
    const course = courses.find((c) => String(c.id) === courseIdStr);
    if (!course || !enquiry) return;
    if (commChannel === 'Email') {
      setCommSubject(`Course Details: ${course.name}`);
      setCommBody(
        course.email_template
          ? interpolateTemplate(course.email_template, {
              learnerName: enquiry.full_name,
              courseName: course.name,
              courseFee: course.fee_amount,
              duration: course.duration,
              batchDates: course.batch_dates,
            })
          : buildCourseDetailsMessage(course, enquiry.full_name)
      );
    } else {
      setCommBody(buildCourseDetailsMessage(course, enquiry.full_name));
    }
  };

  const handleLogExternalTrigger = async (channel: 'WhatsApp' | 'Email') => {
    if (!enquiry || !commBody.trim()) return;
    try {
      await api.logCommunication({
        enquiry_id: enquiry.id,
        channel,
        recipient: channel === 'Email' ? enquiry.email || '' : enquiry.whatsapp_number || enquiry.mobile_number,
        subject: channel === 'Email' ? commSubject : undefined,
        message: commBody,
        template_id: selectedTplId ? Number(selectedTplId) : null,
        action_status: 'Triggered',
      });
      loadDetail();
    } catch {
      // Non-blocking audit log
    }
  };

  const handleSendRealSmtp = async () => {
    if (!enquiry || !enquiry.email || !commBody.trim()) {
      toast('warning', 'Missing Info', 'Ensure learner has an email and message body is filled.');
      return;
    }
    setSendingSmtp(true);
    try {
      const res = await api.logCommunication({
        enquiry_id: enquiry.id,
        channel: 'Email',
        recipient: enquiry.email,
        subject: commSubject || `Regarding your enquiry (${enquiry.enquiry_code})`,
        message: commBody,
        template_id: selectedTplId ? Number(selectedTplId) : null,
        send_via_smtp: true,
      });
      if (res.data?.sent) {
        toast('success', 'Email Sent via SMTP', `Delivered to ${enquiry.email} and logged.`);
      } else {
        toast('error', 'SMTP Delivery Failed', res.data?.error || res.message);
      }
      loadDetail();
    } catch (err: any) {
      toast('error', 'SMTP Error', err?.message || 'Unable to send email via SMTP.');
    } finally {
      setSendingSmtp(false);
    }
  };

  const handleStartLiveSession = async () => {
    if (!enquiry) return;
    try {
      await api.sessionAction({
        action: 'start',
        enquiry_id: enquiry.id,
        course_name: enquiry.interests?.[0]?.interest_label || '',
      });
      toast('success', 'Live Session Started', 'Timer running in Meets & Sessions.');
      navigate('/meetings/');
    } catch (err: any) {
      toast('error', 'Start Failed', err?.message || 'Unable to start live session.');
    }
  };

  const handleAssign = async (counsellorId: number) => {
    if (!enquiry || !counsellorId) return;
    try {
      await api.assignCounsellor(enquiry.id, counsellorId);
      toast('success', 'Counsellor Assigned');
      loadDetail();
    } catch (err) {
      toast('error', 'Failed', err instanceof Error ? err.message : 'Could not assign counsellor');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiry || !noteText.trim()) return;
    setSavingNote(true);
    try {
      await api.addEnquiryNote(enquiry.id, interactionType, noteText.trim());
      setNoteText('');
      toast('success', 'Interaction Logged');
      loadDetail();
    } catch (err) {
      toast('error', 'Error', err instanceof Error ? err.message : 'Could not save note');
    } finally {
      setSavingNote(false);
    }
  };

  const handleScheduleFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiry || !fuDate) return;
    setSavingFu(true);
    try {
      await api.createFollowup({
        enquiry_id: enquiry.id,
        scheduled_date: fuDate,
        scheduled_time: fuTime,
        followup_type: fuType,
        notes: fuNotes,
        counsellor_admin_id: enquiry.assigned_counsellor_id || undefined,
      });
      setFuDate('');
      setFuNotes('');
      toast('success', 'Follow-up Scheduled');
      loadDetail();
    } catch (err) {
      toast('error', 'Error', err instanceof Error ? err.message : 'Could not schedule follow-up');
    } finally {
      setSavingFu(false);
    }
  };

  const handleConvert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiry || !admCourse.trim()) return;
    setConverting(true);
    try {
      await api.convertEnquiry({
        enquiry_id: enquiry.id,
        selected_course_name: admCourse.trim(),
        admission_reference: admRef.trim() || undefined,
        fee_quoted: admFee ? Number(admFee) : undefined,
        remarks: admRemarks.trim(),
      });
      toast('success', 'Converted to Admission', 'Original enquiry preserved and linked to admission record.');
      setConvertOpen(false);
      loadDetail();
    } catch (err) {
      toast('error', 'Conversion Failed', err instanceof Error ? err.message : 'Could not convert enquiry');
    } finally {
      setConverting(false);
    }
  };

  const openAssignOfferModal = async () => {
    if (!enquiry) return;
    const firstInterestLabel = enquiry.interests?.[0]?.interest_label || '';
    const matchedCourse = courses.find(
      (c) => c.name.toLowerCase() === firstInterestLabel.toLowerCase()
    );
    setOfferCourseId(matchedCourse ? String(matchedCourse.id) : courses[0] ? String(courses[0].id) : '');
    setOfferMode('existing');
    setOfferCouponId('');
    setOfferExpiryDays('7');
    setOfferRequireOtp(true);
    setOfferSendEmail(Boolean(enquiry.email));
    setOfferTerms('');
    setIndCode('');
    setIndName('Individual Admission Offer');
    setIndType('Fixed Amount');
    setIndValue('');
    setIndMaxCap('');
    setIndCombinable(false);
    setOfferModalOpen(true);

    setLoadingCouponsList(true);
    try {
      const res = await api.listCoupons({ for_enrolment: 1 });
      setActiveCoupons(res.data?.coupons || []);
    } catch (err) {
      toast('error', 'Failed to Load Coupons', err instanceof ApiError ? err.message : 'Could not fetch active coupons.');
    } finally {
      setLoadingCouponsList(false);
    }
  };

  const handleAssignOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiry) return;
    setSavingOffer(true);
    try {
      const payload: Record<string, any> = {
        action: 'assign_enquiry',
        enquiry_id: enquiry.id,
        course_id: offerCourseId ? Number(offerCourseId) : null,
        expiry_days: Number(offerExpiryDays) || 7,
        require_otp: offerRequireOtp,
        offer_terms: offerTerms.trim(),
        send_offer_email: offerSendEmail && Boolean(enquiry.email),
      };
      if (offerMode === 'existing') {
        if (!offerCouponId) {
          toast('warning', 'Select Coupon', 'Please choose an active coupon or switch to Individual Offer.');
          setSavingOffer(false);
          return;
        }
        payload.coupon_id = Number(offerCouponId);
      } else {
        payload.inline_individual_coupon = {
          coupon_code: indCode.trim().toUpperCase(),
          coupon_name: indName.trim() || 'Individual Admission Offer',
          discount_type: indType,
          discount_value: Number(indValue || 0),
          max_discount_amount: indMaxCap.trim() ? Number(indMaxCap) : null,
          combinable_with_other_discounts: indCombinable,
          terms_conditions: offerTerms.trim(),
        };
      }
      const res = await api.manageCouponInvitation(payload);
      toast('success', 'Offer Link Created', res.message || 'Coupon assigned and secure application link ready.');
      setOfferModalOpen(false);
      loadDetail();
    } catch (err) {
      toast('error', 'Assignment Failed', err instanceof ApiError ? err.message : 'Could not assign coupon offer.');
    } finally {
      setSavingOffer(false);
    }
  };

  const handleCopyInvitationUrl = async (inv: CouponInvitation) => {
    if (!inv.application_url) return;
    try {
      await navigator.clipboard.writeText(inv.application_url);
      setCopiedUrlId(inv.id);
      toast('success', 'Application Link Copied', 'Secure student offer link copied to clipboard.');
      window.setTimeout(() => setCopiedUrlId(null), 2000);
    } catch {
      toast('info', 'Copy Link', inv.application_url);
    }
  };

  const handleCopyValue = async (value: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTextKey(key);
      toast('success', 'Copied', `${label} copied to clipboard.`);
      window.setTimeout(() => setCopiedTextKey(null), 2000);
    } catch {
      toast('info', label, value);
    }
  };

  const handleInvitationEmail = async (invId: number, action: 'send_email' | 'send_expiry_reminder') => {
    setInvBusyId(invId);
    try {
      const res = await api.manageCouponInvitation({ action, invitation_id: invId });
      toast('success', action === 'send_expiry_reminder' ? 'Reminder Sent' : 'Email Sent', res.message || 'Dispatched via SMTP.');
      loadDetail();
    } catch (err) {
      toast('error', 'Email Failed', err instanceof ApiError ? err.message : 'Unable to send email.');
    } finally {
      setInvBusyId(null);
    }
  };

  const handleLogInvitationWhatsapp = async (invId: number) => {
    try {
      await api.manageCouponInvitation({ action: 'log_whatsapp', invitation_id: invId });
      loadDetail();
    } catch {
      // Non-blocking audit log
    }
  };

  const handleConfirmInvitationAction = async () => {
    if (!confirmInvModal) return;
    const { action, inv } = confirmInvModal;
    let validatedReason: string | undefined = undefined;
    if (action === 'revoke_link') {
      const check = validateModerationReason(revokeReasonInput, 'Revocation reason');
      if (!check.valid) {
        setRevokeReasonError(check.error);
        return;
      }
      validatedReason = check.reason;
      setRevokeReasonError(null);
    }
    setInvBusyId(inv.id);
    try {
      const res = await api.manageCouponInvitation({
        action,
        invitation_id: inv.id,
        reason: validatedReason,
      });
      toast(
        'success',
        action === 'revoke_link' ? 'Link Revoked' : 'Link Regenerated',
        res.message || 'Updated invitation.'
      );
      setConfirmInvModal(null);
      setRevokeReasonInput('');
      setRevokeReasonError(null);
      loadDetail();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not update application link.';
      setRevokeReasonError(msg);
      toast('error', 'Action Failed', msg);
    } finally {
      setInvBusyId(null);
    }
  };

  const getInvitationStatusClass = (status: string) => {
    switch (status) {
      case 'Redeemed':
        return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300';
      case 'Pending Enrolment':
      case 'Reserved':
      case 'Accepted':
      case 'Applied':
        return 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300';
      case 'Removed':
      case 'Viewed':
      case 'Pending Application':
      case 'Link Sent':
      case 'Link Generated':
        return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300';
      case 'Rejected':
      case 'Revoked':
      case 'Reversed':
      case 'Expired':
        return 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300';
      default:
        return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
    }
  };

  return (
    <AdminLayout
      title={enquiry ? `${enquiry.full_name} (${enquiry.enquiry_code})` : 'Enquiry Details'}
      breadcrumb="Enquiries / Details"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/admin/enquiries')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Enquiries
          </button>
          {enquiry?.enrolment?.id && (
            <button
              type="button"
              onClick={() => navigate(`/enrolments/${enquiry.enrolment!.id}`)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <GraduationCap className="h-3.5 w-3.5" />
              Open Student Profile &amp; Fees
            </button>
          )}
          {enquiry && !enquiry.admission && !enquiry.enrolment && (hasPermission('enquiries.convert') || hasPermission('enrolments.create')) && (
            <>
              <button
                type="button"
                onClick={() => navigate(`/enrolments/?convert_enquiry_id=${enquiry.id}`)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                Full Enrolment &amp; Fees
              </button>
              {hasPermission('enquiries.convert') && (
                <button
                  type="button"
                  onClick={() => setConvertOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Award className="h-3.5 w-3.5" />
                  Quick Convert
                </button>
              )}
            </>
          )}
        </div>
      }
    >
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-slate-900">
          Loading enquiry record...
        </div>
      ) : error || !enquiry ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error || 'Enquiry not found.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Core Details, Education/Career, Source/UTM */}
          <div className="space-y-6 lg:col-span-7">
            {(enquiry.admission || enquiry.enrolment) && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                <div>
                  <div className="font-semibold">
                    {enquiry.enrolment ? (
                      <>
                        Enrolled Student · Adm # <span className="font-mono-tabular">{enquiry.enrolment.admission_number}</span>
                        {' · '}{enquiry.enrolment.enrolment_status} · Fee: {enquiry.enrolment.payment_status}
                      </>
                    ) : (
                      <>
                        Converted to Admission · Ref: <span className="font-mono-tabular">{enquiry.admission!.admission_reference}</span>
                      </>
                    )}
                  </div>
                  <div className="mt-1 text-xs">
                    Course: {enquiry.enrolment?.course_name || enquiry.admission?.selected_course_name}
                    {enquiry.admission && (
                      <> · Converted by {enquiry.admission.converted_by_name || 'Admin'} on {formatDateTime(enquiry.admission.conversion_date)}</>
                    )}
                  </div>
                </div>
                {enquiry.enrolment?.id && (
                  <button
                    type="button"
                    onClick={() => navigate(`/enrolments/${enquiry.enrolment!.id}`)}
                    className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    Open Student Profile &amp; Fees →
                  </button>
                )}
              </div>
            )}

            {enquiry.duplicates && enquiry.duplicates.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="h-4 w-4" />
                  Possible Duplicate Record(s) Detected ({enquiry.duplicates.length})
                </div>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {enquiry.duplicates.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => navigate(`/enquiries/${d.id}`)}
                      className="rounded border border-amber-300 bg-white px-2 py-1 font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                    >
                      {d.full_name} ({d.enquiry_code} · {d.status_name})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">{enquiry.full_name}</h2>
                    <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${getPriorityBadgeClass(enquiry.priority)}`}>
                      {enquiry.priority || 'Medium'}
                    </span>
                    <span className="rounded bg-blue-50 px-2 py-0.5 font-mono-tabular text-[11px] font-bold text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                      Score: {enquiry.lead_score ?? 0}/100
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {enquiry.profile_type} · {enquiry.profile_subtype || 'General'} · {enquiry.completion_status}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={enquiry.priority || 'Medium'}
                    onChange={(e) => handlePriorityChange(e.target.value as 'High' | 'Medium' | 'Low')}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                    title="Lead Priority"
                  >
                    <option value="High">High Priority</option>
                    <option value="Medium">Medium Priority</option>
                    <option value="Low">Low Priority</option>
                  </select>

                  <button
                    type="button"
                    onClick={handleRetentionToggle}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                      Number(enquiry.retention_keep_active ?? 1) === 1
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    Retention: {Number(enquiry.retention_keep_active ?? 1) === 1 ? 'ON' : 'OFF'}
                  </button>

                  <select
                    value={enquiry.status_name}
                    onChange={(e) => handleStatusChange(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                  >
                    {statuses.map((st) => (
                      <option key={st.id} value={st.name}>
                        {st.name}
                      </option>
                    ))}
                  </select>

                  {(enquiry.status_name === 'Lost' || enquiry.status_name === 'Not Interested') &&
                    (enquiry.lost_reasons || []).length > 0 && (
                      <select
                        value={lostReasonId}
                        onChange={(e) => {
                          setLostReasonId(e.target.value);
                          handleStatusChange(enquiry.status_name, e.target.value ? Number(e.target.value) : null);
                        }}
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
                      >
                        <option value="">Select Lost Reason...</option>
                        {(enquiry.lost_reasons || []).map((lr) => (
                          <option key={lr.id} value={lr.id}>
                            {lr.name}
                          </option>
                        ))}
                      </select>
                    )}

                  {hasPermission('enquiries.assign') && (
                    <select
                      value={enquiry.assigned_counsellor_id || ''}
                      onChange={(e) => handleAssign(Number(e.target.value))}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="">Assign Counsellor...</option>
                      {counsellors.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.full_name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-slate-500">Mobile Number</dt>
                  <dd className="mt-0.5 font-mono-tabular font-medium text-slate-900 dark:text-white">
                    +91 {enquiry.mobile_number}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">WhatsApp Number</dt>
                  <dd className="mt-0.5 font-mono-tabular text-slate-900 dark:text-white">
                    {enquiry.whatsapp_number || enquiry.mobile_number}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Email</dt>
                  <dd className="mt-0.5 break-all text-slate-900 dark:text-white">{enquiry.email || '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Training Mode / Location</dt>
                  <dd className="mt-0.5 text-slate-900 dark:text-white">
                    {enquiry.preferred_training_mode || '—'} · {enquiry.preferred_location || '—'}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Course Interests</dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-white">
                    {enquiry.interests?.map((i) => i.interest_label).join(', ') || 'None specified'}
                  </dd>
                </div>

                {enquiry.profile_type === 'Student' ? (
                  <>
                    <div>
                      <dt className="text-xs text-slate-500">Education / Year</dt>
                      <dd className="mt-0.5">{enquiry.education_level || '—'} · {enquiry.year_of_study || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">College / Department</dt>
                      <dd className="mt-0.5">{enquiry.college_institution || '—'} · {enquiry.department_stream || '—'}</dd>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <dt className="text-xs text-slate-500">Current Role / Industry</dt>
                      <dd className="mt-0.5">{enquiry.current_job_role || '—'} · {enquiry.industry || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Experience / Goal</dt>
                      <dd className="mt-0.5">{enquiry.total_experience || '—'} · {enquiry.career_goal || '—'}</dd>
                    </div>
                  </>
                )}

                {enquiry.additional_message && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-slate-500">Visitor Message</dt>
                    <dd className="mt-1 rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-950">{enquiry.additional_message}</dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Source & UTM Attribution */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Source &amp; UTM Attribution</h3>
              <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-slate-500">Source</dt>
                  <dd className="mt-0.5 font-medium">{enquiry.source_name}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Created At</dt>
                  <dd className="mt-0.5 font-mono-tabular">{formatDateTime(enquiry.created_at)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Completed At</dt>
                  <dd className="mt-0.5 font-mono-tabular">{formatDateTime(enquiry.completed_at)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">UTM Source / Medium</dt>
                  <dd className="mt-0.5">{enquiry.utm_source || '—'} / {enquiry.utm_medium || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">UTM Campaign</dt>
                  <dd className="mt-0.5">{enquiry.utm_campaign || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">UTM Term / Content</dt>
                  <dd className="mt-0.5">{enquiry.utm_term || '—'} / {enquiry.utm_content || '—'}</dd>
                </div>
                <div className="sm:col-span-3">
                  <dt className="text-slate-500">Landing Page / Referrer</dt>
                  <dd className="mt-0.5 break-all text-slate-600 dark:text-slate-400">
                    {enquiry.landing_page || '—'} {enquiry.referring_url ? `(Ref: ${enquiry.referring_url})` : ''}
                  </dd>
                </div>
                {enquiry.referral_attribution && (() => {
                  const refShareUrl = `${window.location.origin}/admission-offer/${enquiry.referral_attribution.referral_code}`;
                  return (
                    <div className="sm:col-span-3 rounded-lg border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-900/60 dark:bg-sky-950/30">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-300">
                          Referral Attribution (Tracking Only)
                        </dt>
                        <button
                          type="button"
                          onClick={() => handleCopyValue(refShareUrl, `ref-${enquiry.referral_attribution?.referral_code}`, 'Referral Link')}
                          className="inline-flex items-center gap-1 rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-50 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-200"
                        >
                          {copiedTextKey === `ref-${enquiry.referral_attribution.referral_code}` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          Copy Referral Link
                        </button>
                      </div>
                      <dd className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-800 dark:text-slate-200">
                        <span>
                          Code: <strong className="font-mono-tabular">{enquiry.referral_attribution.referral_code}</strong>
                        </span>
                        <span>
                          Owner: <strong>{enquiry.referral_attribution.owner_name}</strong> ({enquiry.referral_attribution.owner_type})
                        </span>
                        <span>
                          Status: <strong>{enquiry.referral_attribution.status}</strong>
                        </span>
                        <span className="text-slate-500">
                          Attributed: {formatDateTime(enquiry.referral_attribution.attributed_at)}
                        </span>
                      </dd>
                    </div>
                  );
                })()}
              </dl>
            </div>

            {/* Coupon Offer & Admission Application Links */}
            {canViewOffers && (
              <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                      <Tag className="h-4 w-4 text-[var(--crm-primary)]" />
                      Admission Offers &amp; Application Links
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Assign an eligible scholarship or coupon and share a secure verification link with this applicant.
                    </p>
                  </div>
                  {canAssignOffer && (
                    <button
                      type="button"
                      onClick={openAssignOfferModal}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Assign Coupon / Offer
                    </button>
                  )}
                </div>

                {(enquiry.coupon_invitations || []).length === 0 ? (
                  <p className="mt-4 rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
                    No coupon or scholarship offers assigned to this enquiry yet.
                  </p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {(enquiry.coupon_invitations || []).map((inv) => {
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
                        <div
                          key={inv.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono-tabular rounded border border-slate-300 bg-white px-2 py-0.5 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white">
                                  {inv.coupon_code_snapshot}
                                </span>
                                <span className="font-semibold text-slate-900 dark:text-white">{inv.coupon_name_snapshot}</span>
                                <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getInvitationStatusClass(inv.status)}`}>
                                  {inv.application_status || inv.status}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                    isApplied
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
                                      : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                  }`}
                                >
                                  Applied: {isApplied ? 'Yes' : 'No'}
                                </span>
                                <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                  {inv.redemption_status || (inv.status === 'Redeemed' ? 'Redeemed' : 'Not Redeemed')}
                                </span>
                                {inv.require_otp && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                      inv.otp_verified
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
                                        : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                    }`}
                                  >
                                    <KeyRound className="h-2.5 w-2.5" />
                                    {inv.otp_verified ? 'OTP Verified' : 'OTP Required'}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1.5 text-slate-600 dark:text-slate-300">
                                Course: <strong>{inv.course_name || 'Student chooses on link'}</strong> · Expires:{' '}
                                <span className="font-mono-tabular">{formatDateTime(inv.expires_at)}</span>
                              </div>
                              {inv.referral_owner_name && (
                                <div className="mt-0.5 text-[11px] text-sky-700 dark:text-sky-300">
                                  Referred by <strong>{inv.referral_owner_name}</strong> ({inv.referral_code})
                                </div>
                              )}
                            </div>

                            <div className="text-left sm:text-right font-mono-tabular">
                              <div className="text-[11px] text-slate-500">
                                Orig ₹{Number(inv.original_fee_snapshot || 0).toLocaleString('en-IN')} ·{' '}
                                <span className={isApplied ? 'text-emerald-600 font-semibold' : 'text-slate-500'}>
                                  {isApplied ? `-₹${displayedDiscount.toLocaleString('en-IN')}` : '₹0'}
                                </span>
                              </div>
                              <div className="text-sm font-bold text-slate-900 dark:text-white">
                                Final: ₹{displayedFinal.toLocaleString('en-IN')}
                              </div>
                            </div>
                          </div>

                          {(() => {
                            const displayReason =
                              inv.reversal_reason_clean ??
                              inv.revoke_reason_clean ??
                              cleanModerationReasonDisplay(inv.rejection_reason || inv.revoke_reason || inv.reversal_reason);
                            if (!displayReason) return null;
                            return (
                              <div className="mt-2 rounded bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:bg-red-950/40 dark:text-red-300">
                                {inv.status === 'Reversed' ? 'Reversed: ' : inv.status === 'Revoked' ? 'Revoked: ' : 'Note: '}
                                {displayReason}
                              </div>
                            );
                          })()}

                          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => handleCopyValue(inv.coupon_code_snapshot, `code-${inv.id}`, 'Coupon Code')}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
                            >
                              {copiedTextKey === `code-${inv.id}` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                              Copy Code
                            </button>
                            {canShare && (
                              <button
                                type="button"
                                onClick={() => handleCopyInvitationUrl(inv)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
                              >
                                {copiedUrlId === inv.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                                Copy Link
                              </button>
                            )}
                            {canShare && canAssignOffer && enquiry.email && (
                              <>
                                <button
                                  type="button"
                                  disabled={invBusyId === inv.id}
                                  onClick={() => handleInvitationEmail(inv.id, 'send_email')}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                                >
                                  <Mail className="h-3 w-3 text-blue-600" /> Send Email
                                </button>
                                <button
                                  type="button"
                                  disabled={invBusyId === inv.id}
                                  onClick={() => handleInvitationEmail(inv.id, 'send_expiry_reminder')}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                                >
                                  <Bell className="h-3 w-3 text-amber-600" /> Expiry Reminder
                                </button>
                              </>
                            )}
                            {canShare && canAssignOffer && (
                              <a
                                href={buildWhatsAppUrl(enquiry.whatsapp_number || enquiry.mobile_number, inv.whatsapp_message || inv.application_url || '')}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => handleLogInvitationWhatsapp(inv.id)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                              >
                                <MessageCircle className="h-3 w-3" /> Share WhatsApp
                              </a>
                            )}
                            {canAssignOffer && !['Redeemed', 'Revoked', 'Reversed'].includes(inv.status) && (
                              <button
                                type="button"
                                disabled={invBusyId === inv.id}
                                onClick={() => {
                                  setRevokeReasonError(null);
                                  setConfirmInvModal({ action: 'regenerate_link', inv });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                              >
                                <RefreshCw className="h-3 w-3" /> Regenerate
                              </button>
                            )}
                            {canRevokeOffer && !['Redeemed', 'Revoked', 'Reversed'].includes(inv.status) && (
                              <button
                                type="button"
                                disabled={invBusyId === inv.id}
                                onClick={() => {
                                  setRevokeReasonInput('');
                                  setRevokeReasonError(null);
                                  setConfirmInvModal({ action: 'revoke_link', inv });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:bg-slate-900 dark:text-red-300"
                              >
                                <ShieldAlert className="h-3 w-3" /> Revoke
                              </button>
                            )}
                            {canReverseRedeemed && inv.status === 'Redeemed' && (
                              <button
                                type="button"
                                disabled={invBusyId === inv.id}
                                onClick={() => setReverseRedeemedInv(inv)}
                                className="inline-flex items-center gap-1 rounded border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-300"
                              >
                                <RotateCcw className="h-3 w-3" /> Reverse Redemption
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Activity Timeline */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Activity Audit Trail</h3>
              <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {(enquiry.activity_logs || []).map((log) => (
                  <div key={log.id} className="py-2.5 text-xs">
                    <p className="text-slate-900 dark:text-slate-100">{log.description}</p>
                    <p className="mt-0.5 text-slate-500">
                      {log.admin_name || 'System / Visitor'} · {formatDateTime(log.created_at)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: WhatsApp/Email Composer, Meets/Sessions, Tasks, Notes & Follow-ups */}
          <div className="space-y-6 lg:col-span-5">
            {/* WhatsApp & Email Communication Composer */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  {commChannel === 'WhatsApp' ? (
                    <MessageCircle className="h-4 w-4 text-green-600" />
                  ) : (
                    <Mail className="h-4 w-4 text-blue-600" />
                  )}
                  WhatsApp &amp; Email Composer
                </h3>
                <div className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
                  {(['WhatsApp', 'Email'] as const).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setCommChannel(ch)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                        commChannel === ch ? 'bg-[var(--crm-primary)] text-white' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {ch}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={selectedTplId}
                  onChange={(e) => applyTemplateToComposer(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Load Template...</option>
                  {templates
                    .filter((t) => t.channel === commChannel)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
                <select
                  value={selectedCourseId}
                  onChange={(e) => applyCourseDetailsToComposer(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Insert Course Info...</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {commChannel === 'Email' && (
                <input
                  type="text"
                  value={commSubject}
                  onChange={(e) => setCommSubject(e.target.value)}
                  placeholder="Email subject..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              )}

              <textarea
                rows={4}
                value={commBody}
                onChange={(e) => setCommBody(e.target.value)}
                placeholder={`Compose ${commChannel} message for ${enquiry.full_name}...`}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />

              <div className="flex flex-wrap items-center gap-2">
                {commChannel === 'WhatsApp' ? (
                  <a
                    href={buildWhatsAppUrl(enquiry.whatsapp_number || enquiry.mobile_number, commBody)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => handleLogExternalTrigger('WhatsApp')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    Open WhatsApp &amp; Log
                  </a>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={sendingSmtp || !enquiry.email || !commBody.trim()}
                      onClick={handleSendRealSmtp}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {sendingSmtp ? 'Sending SMTP...' : 'Send via SMTP'}
                    </button>
                    {enquiry.email && (
                      <a
                        href={buildMailtoUrl(enquiry.email, commSubject, commBody)}
                        onClick={() => handleLogExternalTrigger('Email')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        Open Mail App
                      </a>
                    )}
                  </>
                )}
              </div>

              {(enquiry.communications || []).length > 0 && (
                <div className="border-t border-slate-200 pt-3 dark:border-slate-800 space-y-2 max-h-44 overflow-y-auto">
                  <div className="text-[11px] font-bold uppercase text-slate-500">Communication History</div>
                  {(enquiry.communications || []).map((cl) => (
                    <div key={cl.id} className="rounded-lg bg-slate-50 p-2 text-[11px] dark:bg-slate-800/60">
                      <div className="flex items-center justify-between font-semibold">
                        <span>{cl.channel} → {cl.recipient}</span>
                        <span
                          className={
                            cl.action_status === 'Sent'
                              ? 'text-emerald-600'
                              : cl.action_status === 'Failed'
                              ? 'text-red-600'
                              : 'text-amber-600'
                          }
                        >
                          {cl.action_status}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-slate-600 dark:text-slate-300">{cl.message_preview}</p>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        {cl.admin_name || 'Admin'} · {formatDateTime(cl.created_at)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Google Meets & Live Sessions Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <Video className="h-4 w-4 text-purple-600" />
                  Meets &amp; Live Sessions
                </h3>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleStartLiveSession}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                  >
                    <Play className="h-3 w-3" /> Start Session
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/meetings/')}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold dark:border-slate-700"
                  >
                    Schedule
                  </button>
                </div>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {(enquiry.meetings || []).length === 0 && (enquiry.sessions || []).length === 0 ? (
                  <p className="text-slate-400">No Google Meets or live sessions recorded for this learner.</p>
                ) : (
                  <>
                    {(enquiry.meetings || []).slice(0, 4).map((m) => (
                      <div key={m.id} className="flex items-center justify-between rounded-lg bg-purple-50/70 px-3 py-2 dark:bg-purple-950/30">
                        <div>
                          <div className="font-semibold text-purple-900 dark:text-purple-200">{m.title}</div>
                          <div className="text-[11px] text-purple-700 dark:text-purple-300">
                            {m.meeting_date} · {String(m.meeting_time || '').slice(0, 5)} ({m.duration_minutes}m)
                          </div>
                        </div>
                        <span className="font-semibold">{m.status}</span>
                      </div>
                    ))}
                    {(enquiry.sessions || []).slice(0, 4).map((s) => (
                      <div key={s.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                        <div>
                          <div className="font-semibold">Live Session · {formatDurationMinutes(s.duration_minutes)}</div>
                          <div className="text-[11px] text-slate-500">{s.started_at} {s.outcome ? `· ${s.outcome}` : ''}</div>
                        </div>
                        <span className="font-semibold text-emerald-600">{s.status}</span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            {/* Linked Tasks Card */}
            {(enquiry.tasks || []).length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <CheckSquare className="h-4 w-4 text-emerald-600" />
                    Linked Tasks ({enquiry.tasks!.length})
                  </h3>
                  <button type="button" onClick={() => navigate('/tasks/')} className="text-xs font-medium text-[var(--crm-primary)] hover:underline">
                    Manage
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {enquiry.tasks!.map((t) => (
                    <div key={t.id} className="py-2 flex items-center justify-between">
                      <div>
                        <div className="font-semibold">{t.title}</div>
                        <div className="text-slate-500">Due {t.due_date} · {t.priority}</div>
                      </div>
                      <span className="text-slate-500">{t.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Log Communication */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <MessageSquarePlus className="h-4 w-4 text-[var(--crm-primary)]" />
                Log Communication / Note
              </h3>
              <form onSubmit={handleAddNote} className="mt-3 space-y-3">
                <select
                  value={interactionType}
                  onChange={(e) => setInteractionType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  {INTERACTION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <textarea
                  rows={3}
                  required
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Record call summary, fee quotation details, or next steps..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={savingNote}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingNote ? 'Saving...' : 'Save Interaction'}
                </button>
              </form>

              <div className="mt-5 divide-y divide-slate-100 border-t border-slate-200 pt-3 dark:divide-slate-800 dark:border-slate-800">
                {(enquiry.notes || []).length === 0 ? (
                  <p className="py-3 text-xs text-slate-400">No counsellor notes yet.</p>
                ) : (
                  enquiry.notes.map((n) => (
                    <div key={n.id} className="py-2.5 text-xs">
                      <div className="font-semibold text-slate-900 dark:text-white">{n.interaction_type}</div>
                      <p className="mt-0.5 text-slate-600 dark:text-slate-300">{n.note}</p>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {n.admin_name || 'Admin'} · {formatDateTime(n.created_at)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Schedule Follow-up */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <CalendarPlus className="h-4 w-4 text-[var(--crm-primary)]" />
                Schedule Follow-up
              </h3>
              <form onSubmit={handleScheduleFollowup} className="mt-3 space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="date"
                    required
                    value={fuDate}
                    onChange={(e) => setFuDate(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="time"
                    value={fuTime}
                    onChange={(e) => setFuTime(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <select
                  value={fuType}
                  onChange={(e) => setFuType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="Call">Phone Call</option>
                  <option value="WhatsApp">WhatsApp Follow-up</option>
                  <option value="Email">Email Syllabus / Quote</option>
                  <option value="Counselling Session">Counselling Session</option>
                </select>
                <textarea
                  rows={2}
                  value={fuNotes}
                  onChange={(e) => setFuNotes(e.target.value)}
                  placeholder="Follow-up agenda..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={savingFu}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {savingFu ? 'Scheduling...' : 'Schedule Follow-up'}
                </button>
              </form>

              <div className="mt-5 divide-y divide-slate-100 border-t border-slate-200 pt-3 dark:divide-slate-800 dark:border-slate-800">
                {(enquiry.followups || []).map((f) => (
                  <div key={f.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {formatDateOnly(f.scheduled_date)} {f.scheduled_time || ''} · {f.followup_type}
                      </span>
                      <span className="text-slate-500">{f.status}</span>
                    </div>
                    {f.notes && <p className="mt-0.5 text-slate-600 dark:text-slate-400">{f.notes}</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Convert to Admission Modal */}
      {convertOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Convert Enquiry to Admission</h2>
            <p className="mt-1 text-xs text-slate-500">
              Records admission details while preserving the original enquiry history.
            </p>
            <form onSubmit={handleConvert} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Enrolled Course *</label>
                <input
                  required
                  value={admCourse}
                  onChange={(e) => setAdmCourse(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Admission Reference</label>
                  <input
                    value={admRef}
                    onChange={(e) => setAdmRef(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Fee Quoted (INR)</label>
                  <input
                    type="number"
                    value={admFee}
                    onChange={(e) => setAdmFee(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={admRemarks}
                  onChange={(e) => setAdmRemarks(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConvertOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={converting}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {converting ? 'Converting...' : 'Confirm Admission'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Coupon / Application Link Modal */}
      {offerModalOpen && enquiry && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/60 p-3 sm:p-4 sm:py-8">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Assign Coupon &amp; Generate Application Link
                </h2>
                <p className="text-xs text-slate-500">
                  For {enquiry.full_name} ({enquiry.enquiry_code}) · +91 {enquiry.mobile_number}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOfferModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAssignOffer} className="mt-4 space-y-4 text-xs">
              {canCreateCoupon && (
                <div className="flex rounded-lg border border-slate-200 p-1 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setOfferMode('existing')}
                    className={`flex-1 rounded-md py-1.5 font-semibold ${
                      offerMode === 'existing' ? 'bg-[var(--crm-btn-bg)] text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Select Existing Coupon
                  </button>
                  <button
                    type="button"
                    onClick={() => setOfferMode('individual')}
                    className={`flex-1 rounded-md py-1.5 font-semibold ${
                      offerMode === 'individual' ? 'bg-[var(--crm-btn-bg)] text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Create Individual Offer
                  </button>
                </div>
              )}

              {offerMode === 'existing' ? (
                <div>
                  <label className="block font-medium mb-1">Active Coupon / Scholarship *</label>
                  <select
                    required
                    value={offerCouponId}
                    onChange={(e) => setOfferCouponId(e.target.value)}
                    disabled={loadingCouponsList}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">{loadingCouponsList ? 'Loading coupons...' : '-- Select an active coupon --'}</option>
                    {[...activeCoupons]
                      .sort((a, b) => {
                        const refId = enquiry.referral_attribution?.referral_profile_id;
                        const aMatch = refId && Number(a.referral_profile_id) === Number(refId) ? 1 : 0;
                        const bMatch = refId && Number(b.referral_profile_id) === Number(refId) ? 1 : 0;
                        return bMatch - aMatch;
                      })
                      .map((c) => {
                        const matchesRef =
                          enquiry.referral_attribution?.referral_profile_id &&
                          Number(c.referral_profile_id) === Number(enquiry.referral_attribution.referral_profile_id);
                        return (
                          <option key={c.id} value={c.id}>
                            {matchesRef ? `[Matches Referral: ${enquiry.referral_attribution?.owner_name}] ` : ''}
                            {c.coupon_code} — {c.coupon_name} ({c.discount_type === 'Percentage' ? `${c.discount_value}%` : `₹${c.discount_value}`})
                          </option>
                        );
                      })}
                  </select>
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block font-medium mb-1">Offer Title *</label>
                      <input
                        required
                        value={indName}
                        onChange={(e) => setIndName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Custom Code (Optional)</label>
                      <input
                        value={indCode}
                        onChange={(e) => setIndCode(e.target.value.toUpperCase())}
                        placeholder="Auto-generated if blank"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono-tabular uppercase dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Discount Type</label>
                      <select
                        value={indType}
                        onChange={(e) => setIndType(e.target.value as CouponDiscountType)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="Fixed Amount">Fixed Amount (INR)</option>
                        <option value="Percentage">Percentage (%)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium mb-1">
                        Discount Value {indType === 'Percentage' ? '(%)' : '(INR)'} *
                      </label>
                      <input
                        type="number"
                        required
                        min="0.01"
                        max={indType === 'Percentage' ? 100 : undefined}
                        step="0.01"
                        value={indValue}
                        onChange={(e) => setIndValue(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 items-end sm:grid-cols-2">
                    <div>
                      <label className="block font-medium mb-1">Max Cap (INR, Optional)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={indMaxCap}
                        onChange={(e) => setIndMaxCap(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <label className="flex items-center gap-2 pb-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={indCombinable}
                        onChange={(e) => setIndCombinable(e.target.checked)}
                      />
                      Combinable with manual discount
                    </label>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium mb-1">Target Course (Fee Snapshot)</label>
                  <select
                    value={offerCourseId}
                    onChange={(e) => setOfferCourseId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">-- Let applicant choose course --</option>
                    {courses.map((crs) => (
                      <option key={crs.id} value={crs.id}>
                        {crs.name} {crs.fee_amount ? `(₹${Number(crs.fee_amount).toLocaleString('en-IN')})` : ''}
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
                    value={offerExpiryDays}
                    onChange={(e) => setOfferExpiryDays(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1">Custom Offer Terms (Optional)</label>
                <textarea
                  rows={2}
                  value={offerTerms}
                  onChange={(e) => setOfferTerms(e.target.value)}
                  placeholder="Optional batch or seat confirmation terms shown on the student link..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <label className="flex items-center gap-2 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={offerRequireOtp}
                    onChange={(e) => setOfferRequireOtp(e.target.checked)}
                  />
                  Require 6-digit Mobile OTP verification before coupon unlock (Recommended)
                </label>
                <label className={`flex items-center gap-2 font-medium ${enquiry.email ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
                  <input
                    type="checkbox"
                    disabled={!enquiry.email}
                    checked={offerSendEmail && Boolean(enquiry.email)}
                    onChange={(e) => setOfferSendEmail(e.target.checked)}
                  />
                  Send Application Link Email Immediately {enquiry.email ? `(${enquiry.email})` : '(No email on enquiry)'}
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setOfferModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOffer}
                  className="rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingOffer ? 'Assigning...' : 'Assign & Generate Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Revoke / Regenerate Application Link Modal */}
      {confirmInvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {confirmInvModal.action === 'revoke_link' ? 'Revoke Application Offer Link?' : 'Regenerate Application Link?'}
            </h2>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
              {confirmInvModal.action === 'revoke_link'
                ? `Revoking ${confirmInvModal.inv.coupon_code_snapshot} will immediately block the student from redeeming this link and release reserved capacity.`
                : `Regenerating ${confirmInvModal.inv.coupon_code_snapshot} will invalidate the previous link token and reset OTP verification.`}
            </p>
            {confirmInvModal.action === 'revoke_link' && (
              <div className="mt-3">
                <label className="block text-xs font-medium mb-1">Revocation Reason *</label>
                <input
                  value={revokeReasonInput}
                  onChange={(e) => {
                    setRevokeReasonInput(e.target.value);
                    if (revokeReasonError) setRevokeReasonError(null);
                  }}
                  placeholder="Provide a meaningful reason (min 5 characters)..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                {revokeReasonError && (
                  <p className="mt-1 text-[11px] font-medium text-rose-600">{revokeReasonError}</p>
                )}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmInvModal(null);
                  setRevokeReasonError(null);
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={invBusyId === confirmInvModal.inv.id}
                onClick={handleConfirmInvitationAction}
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                  confirmInvModal.action === 'revoke_link'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[var(--crm-btn-bg)] hover:bg-[var(--crm-primary-hover)]'
                }`}
              >
                {invBusyId === confirmInvModal.inv.id
                  ? 'Processing...'
                  : confirmInvModal.action === 'revoke_link'
                  ? 'Confirm Revoke'
                  : 'Regenerate Link'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Controlled Redeemed Coupon Reversal Modal */}
      <ReverseRedeemedCouponModal
        isOpen={Boolean(reverseRedeemedInv)}
        invitationId={reverseRedeemedInv?.id}
        enrolmentId={reverseRedeemedInv?.enrolment_id || enquiry?.enrolment?.id || undefined}
        couponCodeFallback={reverseRedeemedInv?.coupon_code_snapshot}
        studentNameFallback={reverseRedeemedInv?.student_name || enquiry?.full_name}
        onClose={() => setReverseRedeemedInv(null)}
        onSuccess={(msg) => {
          toast(
            'success',
            'Redemption Reversed',
            msg || 'Redeemed coupon reversed and student fee balance recalculated.'
          );
          loadDetail();
        }}
      />
    </AdminLayout>
  );
};
