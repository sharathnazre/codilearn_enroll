import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Tag,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { resolveBranding } from '../utils/branding';
import { BrandMark } from './BrandMark';
import { formatDateOnly, formatDateTime } from '../utils/validation';

interface CouponApplicationFlowProps {
  token: string;
}

export const CouponApplicationFlow: React.FC<CouponApplicationFlowProps> = ({ token }) => {
  const { publicBundle, toast } = useApp();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [session, setSession] = useState<any>(null);
  const [courses, setCourses] = useState<any[]>([]);
  const [brandingRaw, setBrandingRaw] = useState<Record<string, any> | null>(null);

  // Mobile OTP state
  const [mobileInput, setMobileInput] = useState('');
  const [otpSentHint, setOtpSentHint] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  // Manual Coupon Apply / Remove state
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [removingCoupon, setRemovingCoupon] = useState(false);
  const [offerPreview, setOfferPreview] = useState<any>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [appliedBanner, setAppliedBanner] = useState<string | null>(null);

  // Application Submission state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [trainingMode, setTrainingMode] = useState('Online');
  const [remarks, setRemarks] = useState('');
  const [offerDecision, setOfferDecision] = useState<'accept' | 'none' | 'reject'>('none');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedState, setSubmittedState] = useState<{ status: string; decision: string; message: string } | null>(null);

  const loadSession = useCallback(async () => {
    if (!token.trim()) {
      setLoadError('Missing or invalid admission application token.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getPublicApplicationSession(token);
      const s = res.data?.session;
      setSession(s);
      setCourses(res.data?.courses || []);
      if (res.data?.branding) setBrandingRaw(res.data.branding);
      if (s) {
        setFullName(s.student_name || '');
        setCity(s.city || '');
        setTrainingMode(s.preferred_training_mode || 'Online');
        if (s.course_id) setSelectedCourseId(String(s.course_id));

        // Only hydrate discount preview if the student actually applied the coupon previously
        if (s.coupon_applied && s.offer_preview) {
          setOfferPreview(s.offer_preview);
          setCouponCodeInput(s.offer_preview.coupon_code || '');
          setOfferDecision('accept');
          setAppliedBanner(
            `Coupon successfully applied. Your final payable amount is ₹${Number(
              s.offer_preview.final_payable || 0
            ).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
          );
        } else {
          setOfferPreview(null);
          setCouponCodeInput('');
          setOfferDecision('none');
          setAppliedBanner(null);
        }

        if (s.status === 'Pending Enrolment' || s.status === 'Reserved' || s.status === 'Redeemed') {
          setSubmittedState({
            status: s.status,
            decision: 'accept',
            message:
              s.status === 'Redeemed'
                ? 'Your enrolment has been confirmed and this coupon offer has been redeemed.'
                : 'Your application and discounted fee offer have been submitted and are pending enrolment confirmation.',
          });
        }
      }
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'This admission application link is invalid or unavailable.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const branding = resolveBranding(
    publicBundle,
    brandingRaw ? { branding: brandingRaw } : undefined
  );

  const selectedCourse = useMemo(
    () => courses.find((c) => String(c.id) === String(selectedCourseId)) || null,
    [courses, selectedCourseId]
  );

  const activeOriginalFee = useMemo(() => {
    if (offerPreview && offerPreview.original_fee !== undefined && offerPreview.original_fee !== null) {
      return Number(offerPreview.original_fee);
    }
    if (selectedCourse) {
      return Number(selectedCourse.gross_fee ?? selectedCourse.fee_amount ?? session?.original_fee ?? 0);
    }
    return Number(session?.original_fee ?? 0);
  }, [offerPreview, selectedCourse, session?.original_fee]);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingOtp(true);
    try {
      const res = await api.applicationAction({
        action: 'send_otp',
        token,
        mobile_number: mobileInput.trim(),
      });
      setOtpSentHint(res.data?.delivery_hint || 'your registered email');
      toast('success', 'OTP Sent', res.message || 'Verification OTP sent.');
    } catch (err) {
      toast('error', 'OTP Delivery Failed', err instanceof ApiError ? err.message : 'Could not send OTP.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyingOtp(true);
    try {
      const res = await api.applicationAction({
        action: 'verify_otp',
        token,
        otp_code: otpCode.trim(),
      });
      await loadSession();
      toast('success', 'Mobile Verified', res.message || 'OTP verified successfully.');
    } catch (err) {
      toast('error', 'Invalid OTP', err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleCourseChange = async (nextCourseId: string) => {
    setSelectedCourseId(nextCourseId);
    setCouponError(null);

    // If a coupon is currently applied, automatically revalidate it for the newly chosen course & fee
    if (offerPreview?.coupon_code) {
      setApplyingCoupon(true);
      try {
        const res = await api.applyApplicationCoupon(
          token,
          offerPreview.coupon_code,
          nextCourseId ? Number(nextCourseId) : undefined
        );
        const nextPreview = res.data?.offer_preview || null;
        setOfferPreview(nextPreview);
        setOfferDecision(nextPreview ? 'accept' : 'none');
        setAppliedBanner(
          nextPreview
            ? res.message ||
                `Coupon successfully applied. Your final payable amount is ₹${Number(
                  nextPreview.final_payable || 0
                ).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
            : null
        );
        setSession((prev: any) =>
          prev
            ? {
                ...prev,
                course_id: nextCourseId ? Number(nextCourseId) : null,
                coupon_applied: Boolean(nextPreview),
                status: res.data?.status || 'Applied',
                original_fee: res.data?.original_fee ?? prev.original_fee,
              }
            : prev
        );
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : 'This coupon is not valid for the selected course. Standard fee has been restored.';
        setOfferPreview(null);
        setAppliedBanner(null);
        setConsentAccepted(false);
        setOfferDecision('none');
        setCouponError(msg);
        setSession((prev: any) =>
          prev
            ? {
                ...prev,
                course_id: nextCourseId ? Number(nextCourseId) : null,
                coupon_applied: false,
                status: 'Removed',
                original_fee:
                  err instanceof ApiError && (err.errors as any)?.original_fee !== undefined
                    ? Number((err.errors as any).original_fee)
                    : prev.original_fee,
              }
            : prev
        );
        toast('warning', 'Coupon Cleared for Selected Course', msg);
      } finally {
        setApplyingCoupon(false);
      }
    }
  };

  const handleApplyCoupon = async () => {
    setCouponError(null);
    if (!couponCodeInput.trim()) {
      const msg = 'Enter your coupon code before clicking Apply Coupon.';
      setCouponError(msg);
      toast('warning', 'Coupon Code Required', msg);
      return;
    }
    setApplyingCoupon(true);
    try {
      const res = await api.applyApplicationCoupon(
        token,
        couponCodeInput.trim().toUpperCase(),
        selectedCourseId ? Number(selectedCourseId) : undefined
      );
      const nextPreview = res.data?.offer_preview || null;
      setOfferPreview(nextPreview);
      setOfferDecision('accept');
      const finalAmt = Number(nextPreview?.final_payable ?? res.data?.final_payable ?? activeOriginalFee);
      const bannerMsg =
        res.message ||
        `Coupon successfully applied. Your final payable amount is ₹${finalAmt.toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}.`;
      setAppliedBanner(bannerMsg);
      setSession((prev: any) =>
        prev
          ? {
              ...prev,
              coupon_applied: true,
              status: res.data?.status || 'Applied',
              original_fee: res.data?.original_fee ?? prev.original_fee,
            }
          : prev
      );
      toast('success', 'Coupon Applied', bannerMsg);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Coupon validation failed.';
      setCouponError(msg);
      if (err instanceof ApiError && (err.errors as any)?.coupon_cleared) {
        setOfferPreview(null);
        setAppliedBanner(null);
        setConsentAccepted(false);
        setOfferDecision('none');
      }
      toast('error', 'Unable to Apply Coupon', msg);
    } finally {
      setApplyingCoupon(false);
    }
  };

  const handleRemoveCoupon = async () => {
    setRemovingCoupon(true);
    setCouponError(null);
    try {
      const res = await api.removeApplicationCoupon(
        token,
        selectedCourseId ? Number(selectedCourseId) : undefined
      );
      setOfferPreview(null);
      setAppliedBanner(null);
      setConsentAccepted(false);
      setOfferDecision('none');
      setSession((prev: any) =>
        prev
          ? {
              ...prev,
              coupon_applied: false,
              status: res.data?.status || 'Removed',
              original_fee: res.data?.original_fee ?? prev.original_fee,
            }
          : prev
      );
      toast('info', 'Coupon Removed', res.message || 'Standard original course fee has been restored.');
    } catch (err) {
      toast('error', 'Unable to Remove Coupon', err instanceof ApiError ? err.message : 'Request failed.');
    } finally {
      setRemovingCoupon(false);
    }
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (offerDecision === 'accept' && !offerPreview) {
      toast('warning', 'Apply Coupon First', 'Please enter your coupon code and click Apply Coupon before accepting.');
      return;
    }
    if (offerDecision === 'accept' && !consentAccepted) {
      toast('warning', 'Consent Required', 'Please confirm the final payable fee and accept the coupon terms.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.applicationAction({
        action: 'submit_application',
        token,
        offer_decision: offerDecision,
        consent_accepted: offerDecision === 'accept' ? consentAccepted : false,
        rejection_reason: offerDecision === 'reject' ? rejectionReason.trim() : '',
        full_name: fullName.trim(),
        email: email.trim(),
        city: city.trim(),
        preferred_training_mode: trainingMode,
        course_id: selectedCourseId ? Number(selectedCourseId) : undefined,
        remarks: remarks.trim(),
      });
      const resultingStatus =
        res.data?.status ||
        (offerDecision === 'accept'
          ? 'Pending Enrolment'
          : offerDecision === 'reject'
          ? 'Rejected'
          : 'Pending Application');
      setSubmittedState({
        status: resultingStatus,
        decision: offerDecision,
        message: res.message || 'Application recorded successfully.',
      });
      toast('success', 'Submitted', res.message || 'Your application response has been saved.');
    } catch (err) {
      toast('error', 'Submission Failed', err instanceof ApiError ? err.message : 'Could not submit application.');
    } finally {
      setSubmitting(false);
    }
  };

  const isOtpVerified = Boolean(session && (!session.require_otp || session.otp_verified));
  const hasAssignedCoupon = Boolean(session?.has_assigned_coupon);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <BrandMark branding={branding} variant="header" />
          </div>
          <div className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-emerald-700">
            <ShieldCheck className="h-4 w-4" /> Secure Admission Application
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-10 text-center text-sm text-slate-500 shadow-xs">
            Verifying your secure admission invitation link...
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-red-200 bg-white p-5 sm:p-8 text-center shadow-xs">
            <AlertTriangle className="mx-auto h-10 w-10 text-red-500" />
            <h1 className="mt-3 text-lg font-bold text-slate-900">Link Unavailable</h1>
            <p className="mt-1.5 text-sm text-slate-600">{loadError}</p>
          </div>
        ) : submittedState ? (
          <div className="rounded-2xl border border-emerald-200 bg-white p-5 sm:p-8 shadow-xs space-y-5">
            <div className="flex items-start gap-3">
              {submittedState.decision === 'reject' ? (
                <XCircle className="h-8 w-8 shrink-0 text-amber-600" />
              ) : (
                <CheckCircle2 className="h-8 w-8 shrink-0 text-emerald-600" />
              )}
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  {submittedState.decision === 'accept'
                    ? 'Application Submitted — Discounted Offer Confirmed'
                    : 'Application Recorded'}
                </h1>
                <p className="mt-1 text-sm text-slate-600">{submittedState.message}</p>
              </div>
            </div>

            {offerPreview && submittedState.decision === 'accept' ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm space-y-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Applied Coupon</span>
                  <span className="font-mono-tabular font-bold">{offerPreview.coupon_code}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Original Fee</span>
                  <span className="font-mono-tabular">₹{Number(offerPreview.original_fee).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2 text-emerald-700">
                  <span>Applied Discount</span>
                  <span className="font-mono-tabular font-semibold">
                    {offerPreview.discount_type === 'Percentage' && Number(offerPreview.discount_value || 0) > 0
                      ? `${Number(offerPreview.discount_value)}% (-₹${Number(offerPreview.discount_amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
                      : `-₹${Number(offerPreview.discount_amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 pt-2 font-bold text-base">
                  <span>Final Payable Fee</span>
                  <span className="font-mono-tabular text-[var(--crm-primary)]">
                    ₹{Number(offerPreview.final_payable).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="text-xs text-slate-500 pt-1">
                  Status: <strong>{submittedState.status}</strong> · Offer discount will be officially redeemed when admissions confirms your enrolment.
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm space-y-1.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Fee Basis</span>
                  <span className="font-semibold">Standard Course Fee (No Coupon Applied)</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Payable Fee</span>
                  <span className="font-mono-tabular font-bold">
                    ₹{Number(activeOriginalFee || 0).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="text-xs text-slate-500 pt-1">
                  Status: <strong>{submittedState.status}</strong>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Invitation Overview Banner */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--crm-primary)]">
                    Personal Admission Invitation
                  </div>
                  <h1 className="mt-1 text-xl font-bold text-slate-900">Welcome, {session.student_name}</h1>
                  <p className="mt-1 text-xs text-slate-500">
                    Invited Mobile: <span className="font-mono-tabular font-semibold">{session.mobile_masked}</span>
                    {session.email_masked ? ` · Email: ${session.email_masked}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900">
                  <Clock className="h-3.5 w-3.5" />
                  Valid until {formatDateTime(session.expires_at)}
                </div>
              </div>
            </div>

            {/* Step 1: Mobile OTP Verification Gate */}
            {!isOtpVerified ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-4">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                  <Lock className="h-5 w-5 text-[var(--crm-primary)]" />
                  Step 1: Verify Your Mobile Number via OTP
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  To protect your personal admission application, confirm the mobile number associated with this invitation ({session.mobile_masked}) and verify the 6-digit OTP to continue.
                </p>

                <form onSubmit={handleSendOtp} className="flex flex-wrap gap-2">
                  <input
                    required
                    value={mobileInput}
                    onChange={(e) => setMobileInput(e.target.value)}
                    placeholder={`Enter full mobile (${session.mobile_masked})`}
                    className="w-full sm:w-auto flex-1 sm:min-w-[220px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                  <button
                    type="submit"
                    disabled={sendingOtp}
                    className="rounded-xl bg-[var(--crm-btn-bg)] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-50"
                  >
                    {sendingOtp ? 'Sending OTP...' : otpSentHint ? 'Resend 6-Digit OTP' : 'Send 6-Digit OTP'}
                  </button>
                </form>

                {otpSentHint && (
                  <form onSubmit={handleVerifyOtp} className="border-t border-slate-200 pt-4 space-y-3">
                    <div className="text-xs text-emerald-700 font-medium">
                      6-digit verification OTP sent to <strong>{otpSentHint}</strong>. Valid for 10 minutes.
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <div className="relative w-full sm:w-auto flex-1 sm:min-w-[200px]">
                        <KeyRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                        <input
                          required
                          maxLength={6}
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value.replace(/\D+/g, ''))}
                          placeholder="Enter 6-digit OTP"
                          className="w-full rounded-xl border border-slate-300 pl-9 pr-3.5 py-2.5 text-sm font-mono-tabular tracking-widest"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={verifyingOtp || otpCode.length !== 6}
                        className="rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {verifyingOtp ? 'Verifying...' : 'Verify OTP & Continue'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitApplication} className="space-y-6">
                {/* 1. Application Summary, Applicant Details & Fee Details */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                      <Tag className="h-5 w-5 text-[var(--crm-primary)]" />
                      Application Details &amp; Course Fee Summary
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {session.referral_owner_name && (
                        <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-900">
                          Referred by <strong>{session.referral_owner_name}</strong> ({session.referral_code})
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Mobile Verified
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                    <div>
                      <label className="block font-medium mb-1">Full Name *</label>
                      <input
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Email Address</label>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={session.email_masked || 'student@example.com'}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">City</label>
                      <input
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Preferred Training Mode</label>
                      <select
                        value={trainingMode}
                        onChange={(e) => setTrainingMode(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="Online">Online</option>
                        <option value="Offline">Offline</option>
                        <option value="Hybrid">Hybrid</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-medium mb-1">Remarks / Questions (Optional)</label>
                      <textarea
                        rows={2}
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Course Selection</label>
                      <select
                        value={selectedCourseId}
                        onChange={(e) => handleCourseChange(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">-- Select Course --</option>
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}{' '}
                            {Number(c.gross_fee ?? c.fee_amount ?? 0) > 0
                              ? `(₹${Number(c.gross_fee ?? c.fee_amount).toLocaleString('en-IN')})`
                              : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Original Course Fee
                        </div>
                        <div className="font-mono-tabular text-base font-bold text-slate-900">
                          ₹{Number(activeOriginalFee || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                      {!offerPreview && (
                        <span className="text-[11px] font-medium text-slate-500">Standard Fee</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 2. Coupon Code Section (Rendered cleanly in Review / Submission Area) */}
                {hasAssignedCoupon && (
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900">Have a coupon code?</div>
                        <p className="text-xs text-slate-600">
                          Enter your assigned coupon code manually and click <strong>Apply Coupon</strong> to calculate your discounted payable fee.
                          {session.referral_owner_name && (
                            <span className="ml-1 text-sky-800">
                              (Referred by <strong>{session.referral_owner_name}</strong> · <span className="font-mono-tabular">{session.referral_code}</span>)
                            </span>
                          )}
                        </p>
                      </div>
                      {session.assigned_coupon_code_hint && !offerPreview && (
                        <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600">
                          Assigned code:{' '}
                          <strong className="font-mono-tabular text-slate-900">
                            {session.assigned_coupon_code_hint}
                          </strong>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <input
                        value={couponCodeInput}
                        onChange={(e) => {
                          setCouponCodeInput(e.target.value.toUpperCase());
                          if (couponError) setCouponError(null);
                        }}
                        disabled={applyingCoupon || removingCoupon}
                        placeholder="Enter coupon code"
                        className="w-full sm:w-auto flex-1 sm:min-w-[200px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono-tabular uppercase"
                      />
                      <button
                        type="button"
                        onClick={handleApplyCoupon}
                        disabled={applyingCoupon || removingCoupon}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {applyingCoupon ? 'Validating...' : 'Apply Coupon'}
                      </button>
                      {offerPreview && (
                        <button
                          type="button"
                          onClick={handleRemoveCoupon}
                          disabled={removingCoupon || applyingCoupon}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {removingCoupon ? 'Removing...' : 'Remove Coupon'}
                        </button>
                      )}
                    </div>

                    {couponError && (
                      <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{couponError}</span>
                      </div>
                    )}

                    {offerPreview && appliedBanner && (
                      <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" />
                        <span>{appliedBanner}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. Updated Financial Summary */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700">
                      Updated Financial Summary
                    </h2>
                    {offerPreview && (
                      <span className="font-mono-tabular rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                        {offerPreview.coupon_code}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                      <div className="text-slate-500 font-semibold uppercase tracking-wider text-[11px]">Original Fee</div>
                      <div className="mt-1 font-mono-tabular text-sm font-semibold text-slate-900">
                        ₹{Number(offerPreview ? offerPreview.original_fee : activeOriginalFee || 0).toLocaleString('en-IN', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                      <div className="text-emerald-700 font-semibold uppercase tracking-wider text-[11px]">Applied Discount</div>
                      <div className="mt-1 font-mono-tabular text-sm font-bold text-emerald-700">
                        {offerPreview
                          ? offerPreview.discount_type === 'Percentage' && Number(offerPreview.discount_value || 0) > 0
                            ? `${Number(offerPreview.discount_value)}% (-₹${Number(offerPreview.discount_amount).toLocaleString('en-IN', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })})`
                            : `-₹${Number(offerPreview.discount_amount).toLocaleString('en-IN', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}`
                          : '₹0.00'}
                      </div>
                      <div className={`text-[11px] mt-0.5 ${offerPreview ? 'font-medium text-emerald-700' : 'text-slate-500'}`}>
                        Status: {offerPreview ? 'Coupon applied successfully' : hasAssignedCoupon ? 'No coupon applied yet' : 'Standard course fee'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-300 bg-slate-50 p-3.5">
                      <div className="text-slate-500 font-semibold uppercase tracking-wider text-[11px]">Final Payable Fee</div>
                      <div className="mt-1 font-mono-tabular text-base font-bold text-[var(--crm-primary)]">
                        ₹{Number(offerPreview ? offerPreview.final_payable : activeOriginalFee || 0).toLocaleString('en-IN', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </div>
                    </div>
                  </div>

                  {offerPreview?.offer_terms && (
                    <div className="border-t border-slate-100 pt-2 text-xs text-slate-700">
                      <strong>Offer Terms:</strong> {offerPreview.offer_terms}
                    </div>
                  )}
                  {offerPreview && (
                    <div className="text-[11px] text-slate-500">
                      Valid until {offerPreview.valid_until || session.expires_at ? formatDateOnly(offerPreview.valid_until || session.expires_at) : '—'} · Redeemed officially upon CRM enrolment confirmation.
                    </div>
                  )}
                </div>

                {/* 4. Final Acceptance Checkbox & 5. Submit Application */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-4">
                  {offerPreview ? (
                    <div className="flex flex-wrap gap-3 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer font-semibold">
                        <input
                          type="radio"
                          name="offerDecision"
                          checked={offerDecision === 'accept'}
                          onChange={() => setOfferDecision('accept')}
                        />
                        Confirm Applied Coupon &amp; Submit Application (₹
                        {Number(offerPreview.final_payable).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-600">
                        <input
                          type="radio"
                          name="offerDecision"
                          checked={offerDecision === 'none'}
                          onChange={() => setOfferDecision('none')}
                        />
                        Submit at Standard Fee Without Coupon (₹
                        {Number(offerPreview.original_fee).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                      </label>
                    </div>
                  ) : hasAssignedCoupon ? (
                    <div className="flex flex-wrap gap-3 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-800">
                        <input
                          type="radio"
                          name="offerDecision"
                          checked={offerDecision === 'none'}
                          onChange={() => setOfferDecision('none')}
                        />
                        Submit Application at Standard Original Fee (₹
                        {Number(activeOriginalFee || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-600">
                        <input
                          type="radio"
                          name="offerDecision"
                          checked={offerDecision === 'reject'}
                          onChange={() => setOfferDecision('reject')}
                        />
                        Decline Assigned Coupon Offer
                      </label>
                    </div>
                  ) : null}

                  {offerDecision === 'reject' && (
                    <div>
                      <label className="block text-xs font-medium mb-1">Reason for Declining Offer (Optional)</label>
                      <input
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                        placeholder="e.g. Prefer standard installment schedule..."
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentAccepted}
                      onChange={(e) => setConsentAccepted(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong>
                        {offerDecision === 'accept' && offerPreview
                          ? `I confirm the final discounted payable fee of ₹${Number(offerPreview.final_payable).toLocaleString('en-IN', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })} and accept the coupon terms.`
                          : `I confirm my application details and the payable fee of ₹${Number(activeOriginalFee || 0).toLocaleString('en-IN', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}.`}
                      </strong>{' '}
                      I understand any applied coupon discount becomes officially redeemed only when my enrolment is confirmed by the institute.
                    </span>
                  </label>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={submitting || !consentAccepted || (offerDecision === 'accept' && !offerPreview)}
                      className="w-full sm:w-auto rounded-xl bg-[var(--crm-btn-bg)] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-50"
                    >
                      {submitting ? 'Submitting...' : 'Submit Application'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

