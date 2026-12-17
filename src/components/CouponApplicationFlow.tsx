import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  Tag,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { resolveBranding } from '../utils/branding';
import { BrandMark } from './BrandMark';
import { formatDateTime } from '../utils/validation';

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

  // Manual Coupon Apply state
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [offerPreview, setOfferPreview] = useState<any>(null);

  // Application Submission state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [trainingMode, setTrainingMode] = useState('Online');
  const [remarks, setRemarks] = useState('');
  const [offerDecision, setOfferDecision] = useState<'accept' | 'reject'>('accept');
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
        if (s.offer_preview) {
          setOfferPreview(s.offer_preview);
          setCouponCodeInput(s.offer_preview.coupon_code || '');
        }
        if (s.status === 'Reserved' || s.status === 'Redeemed') {
          setSubmittedState({
            status: s.status,
            decision: 'accept',
            message:
              s.status === 'Redeemed'
                ? 'Your enrolment has been confirmed and this coupon offer has been redeemed.'
                : 'Your application and offer acceptance are reserved pending final enrolment confirmation.',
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
      setSession((prev: any) => (prev ? { ...prev, otp_verified: true } : prev));
      toast('success', 'Mobile Verified', res.message || 'OTP verified successfully.');
    } catch (err) {
      toast('error', 'Invalid OTP', err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleApplyCoupon = async () => {
    if (!couponCodeInput.trim()) {
      toast('warning', 'Coupon Code Required', 'Enter your coupon code before clicking Apply Coupon.');
      return;
    }
    setApplyingCoupon(true);
    try {
      const res = await api.applicationAction({
        action: 'apply_coupon',
        token,
        coupon_code: couponCodeInput.trim().toUpperCase(),
        course_id: selectedCourseId ? Number(selectedCourseId) : undefined,
      });
      setOfferPreview(res.data?.offer_preview || null);
      setSession((prev: any) => (prev ? { ...prev, status: res.data?.status || 'Applied' } : prev));
      toast('success', 'Coupon Applied', res.message || 'Discount calculated successfully.');
    } catch (err) {
      toast('error', 'Unable to Apply Coupon', err instanceof ApiError ? err.message : 'Coupon validation failed.');
    } finally {
      setApplyingCoupon(false);
    }
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (offerDecision === 'accept' && !offerPreview) {
      toast('warning', 'Apply Coupon First', 'Please enter your coupon code and click Apply Coupon before accepting.');
      return;
    }
    if (offerDecision === 'accept' && !consentAccepted) {
      toast('warning', 'Consent Required', 'Please check "I accept this offer and its terms" to proceed.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.applicationAction({
        action: 'submit_application',
        token,
        offer_decision: offerDecision,
        consent_accepted: consentAccepted,
        rejection_reason: rejectionReason.trim(),
        full_name: fullName.trim(),
        email: email.trim(),
        city: city.trim(),
        preferred_training_mode: trainingMode,
        course_id: selectedCourseId ? Number(selectedCourseId) : undefined,
        remarks: remarks.trim(),
      });
      setSubmittedState({
        status: res.data?.status || (offerDecision === 'accept' ? 'Reserved' : 'Rejected'),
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

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
          <BrandMark branding={branding} variant="header" />
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <ShieldCheck className="h-4 w-4" /> Secure Admission Application
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-xs">
            Verifying your secure admission invitation link...
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-xs">
            <AlertTriangle className="mx-auto h-10 w-10 text-red-500" />
            <h1 className="mt-3 text-lg font-bold text-slate-900">Link Unavailable</h1>
            <p className="mt-1.5 text-sm text-slate-600">{loadError}</p>
          </div>
        ) : submittedState ? (
          <div className="rounded-2xl border border-emerald-200 bg-white p-8 shadow-xs space-y-5">
            <div className="flex items-start gap-3">
              {submittedState.decision === 'accept' ? (
                <CheckCircle2 className="h-8 w-8 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="h-8 w-8 shrink-0 text-amber-600" />
              )}
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  {submittedState.decision === 'accept' ? 'Application & Offer Reserved' : 'Application Recorded'}
                </h1>
                <p className="mt-1 text-sm text-slate-600">{submittedState.message}</p>
              </div>
            </div>

            {offerPreview && submittedState.decision === 'accept' && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Applied Coupon</span>
                  <span className="font-mono-tabular font-bold">{offerPreview.coupon_code}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Original Fee</span>
                  <span className="font-mono-tabular">₹{Number(offerPreview.original_fee).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>Discount Amount</span>
                  <span className="font-mono-tabular font-semibold">-₹{Number(offerPreview.discount_amount).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 font-bold text-base">
                  <span>Final Payable Fee</span>
                  <span className="font-mono-tabular text-[var(--crm-primary)]">
                    ₹{Number(offerPreview.final_payable).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="text-xs text-slate-500 pt-1">
                  Status: <strong>{submittedState.status}</strong> · Offer discount will be officially redeemed when admissions confirms your enrolment.
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Invitation Overview Banner */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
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
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                  <Lock className="h-5 w-5 text-[var(--crm-primary)]" />
                  Step 1: Verify Your Mobile Number via OTP
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  To protect your personal fee offer, confirm the mobile number associated with this invitation ({session.mobile_masked}) and verify the 6-digit OTP before entering your coupon code.
                </p>

                <form onSubmit={handleSendOtp} className="flex flex-wrap gap-2">
                  <input
                    required
                    value={mobileInput}
                    onChange={(e) => setMobileInput(e.target.value)}
                    placeholder={`Enter full mobile (${session.mobile_masked})`}
                    className="flex-1 min-w-[220px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono-tabular"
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
                      <div className="relative flex-1 min-w-[200px]">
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
                {/* Step 2: Explicit Manual Coupon Entry & Apply Button */}
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                      <Tag className="h-5 w-5 text-[var(--crm-primary)]" />
                      Step 2: Apply Your Assigned Coupon Code
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Mobile Verified
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Course Selection</label>
                      <select
                        value={selectedCourseId}
                        onChange={(e) => {
                          setSelectedCourseId(e.target.value);
                          setOfferPreview(null);
                        }}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">-- Select Course --</option>
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Coupon Code</label>
                      <div className="flex gap-2">
                        <input
                          value={couponCodeInput}
                          onChange={(e) => setCouponCodeInput(e.target.value.toUpperCase())}
                          placeholder="Enter coupon code"
                          className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-tabular uppercase"
                        />
                        <button
                          type="button"
                          onClick={handleApplyCoupon}
                          disabled={applyingCoupon}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-50"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          {applyingCoupon ? 'Validating...' : 'Apply Coupon'}
                        </button>
                      </div>
                    </div>
                  </div>

                  {offerPreview && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2 text-sm">
                      <div className="flex items-center justify-between font-bold text-emerald-950">
                        <span>{offerPreview.coupon_name}</span>
                        <span className="font-mono-tabular rounded border border-emerald-300 bg-white px-2 py-0.5 text-xs">
                          {offerPreview.coupon_code}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                        <div>
                          <div className="text-slate-500">Original Fee</div>
                          <div className="font-mono-tabular font-semibold text-slate-900">
                            ₹{Number(offerPreview.original_fee).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Discount</div>
                          <div className="font-mono-tabular font-bold text-emerald-700">
                            -₹{Number(offerPreview.discount_amount).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Final Payable</div>
                          <div className="font-mono-tabular font-bold text-[var(--crm-primary)] text-sm">
                            ₹{Number(offerPreview.final_payable).toLocaleString('en-IN')}
                          </div>
                        </div>
                      </div>
                      {offerPreview.offer_terms && (
                        <div className="border-t border-emerald-200/80 pt-2 text-xs text-slate-700">
                          <strong>Offer Terms:</strong> {offerPreview.offer_terms}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Step 3: Student Application & Consent */}
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Step 3: Applicant Details &amp; Confirmation</h2>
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

                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <div className="flex flex-wrap gap-3 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer font-semibold">
                        <input
                          type="radio"
                          name="offerDecision"
                          checked={offerDecision === 'accept'}
                          onChange={() => setOfferDecision('accept')}
                        />
                        Accept Applied Offer &amp; Submit Application
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-600">
                        <input
                          type="radio"
                          name="offerDecision"
                          checked={offerDecision === 'reject'}
                          onChange={() => setOfferDecision('reject')}
                        />
                        Decline Offer (Proceed with Standard Enquiry)
                      </label>
                    </div>

                    {offerDecision === 'accept' ? (
                      <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={consentAccepted}
                          onChange={(e) => setConsentAccepted(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          <strong>I accept this offer and its terms.</strong> I understand this offer discount is reserved for my application and becomes officially redeemed only when my enrolment is confirmed by the institute.
                        </span>
                      </label>
                    ) : (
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

                    <div className="flex justify-end pt-2">
                      <button
                        type="submit"
                        disabled={submitting || (offerDecision === 'accept' && (!offerPreview || !consentAccepted))}
                        className="rounded-xl bg-[var(--crm-btn-bg)] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-50"
                      >
                        {submitting
                          ? 'Submitting...'
                          : offerDecision === 'accept'
                          ? 'Accept Offer & Submit Application'
                          : 'Submit Without Offer'}
                      </button>
                    </div>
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
