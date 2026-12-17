import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  GraduationCap,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  Phone,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { resolveBranding } from '../utils/branding';
import { BrandMark } from '../components/BrandMark';
import { CouponApplicationFlow } from '../components/CouponApplicationFlow';
import {
  api,
  ApiError,
  getLoginPath,
  isInternalAppRoute,
  resolveInternalUrl,
  stripBasePath,
} from '../services/api';
import {
  captureUtmAndReferrer,
  isValidEmail,
  isValidIndianMobile,
  normalizeIndianMobile,
  PROFESSIONAL_SUBTYPES,
  STUDENT_SUBTYPES,
} from '../utils/validation';

interface EnquiryFormState {
  profile_type: 'Student' | 'Working Professional';
  profile_subtype: string;
  full_name: string;
  mobile_number: string;
  whatsapp_same: boolean;
  whatsapp_number: string;
  email: string;
  interests: string[];
  education_level: string;
  college_institution: string;
  department_stream: string;
  year_of_study: string;
  interested_in_internship: boolean;
  current_job_role: string;
  industry: string;
  total_experience: string;
  current_skills: string;
  career_goal: string;
  preferred_training_mode: string;
  preferred_location: string;
  additional_message: string;
}

const INITIAL_FORM: EnquiryFormState = {
  profile_type: 'Student',
  profile_subtype: 'College Student',
  full_name: '',
  mobile_number: '',
  whatsapp_same: true,
  whatsapp_number: '',
  email: '',
  interests: [],
  education_level: '',
  college_institution: '',
  department_stream: '',
  year_of_study: '',
  interested_in_internship: false,
  current_job_role: '',
  industry: '',
  total_experience: '',
  current_skills: '',
  career_goal: '',
  preferred_training_mode: 'Hybrid',
  preferred_location: '',
  additional_message: '',
};

interface PublicEnquiryPageProps {
  referralCode?: string;
  applicationToken?: string;
}

export const PublicEnquiryPage: React.FC<PublicEnquiryPageProps> = ({ referralCode, applicationToken }) => {
  const { publicBundle, navigate, authLoading, apiAvailable, dbConnected, previewMode, apiWarning, refreshAuth, toast } = useApp();
  const [step, setStep] = useState<number>(1);
  const [form, setForm] = useState<EnquiryFormState>(INITIAL_FORM);
  const [courseSearch, setCourseSearch] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [referralInfo, setReferralInfo] = useState<{
    valid: boolean;
    referral_code: string | null;
    owner_name: string | null;
    owner_type: string | null;
  } | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    enquiry_code: string;
    courses: string[];
  } | null>(null);

  // Autosave session state held strictly in React memory/refs (never localStorage)
  const [autosaveState, setAutosaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [autosaveCode, setAutosaveCode] = useState<string>('');
  const autosaveCodeRef = useRef<string>('');
  const autosaveTokenRef = useRef<string>('');
  const autosaveInFlightRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const trackingRef = useRef(captureUtmAndReferrer());

  const general = publicBundle.settings.general || {};
  const headerCfg = publicBundle.settings.header || {};
  const footerCfg = publicBundle.settings.footer || {};
  const formCfg = publicBundle.settings.enquiry_form || {};
  const autosaveCfg = publicBundle.settings.autosave || {};
  const socialCfg = publicBundle.settings.social || {};

  const primaryMenuItems = useMemo(() => {
    const firstMenu = Array.isArray(publicBundle.menus) ? publicBundle.menus[0] : null;
    const primary = Array.isArray(firstMenu?.items) ? firstMenu.items : [];
    const active = primary.filter((item) => item && item.is_active !== false);
    const roots = active.filter((i) => !i.parent_id);
    return roots.map((root) => ({
      ...root,
      children: active.filter((c) => c.parent_id && c.parent_id === root.id),
    }));
  }, [publicBundle.menus]);

  const availableCategories = useMemo(() => {
    const list = Array.isArray(publicBundle.categories)
      ? publicBundle.categories.filter((c) => c && typeof c.name === 'string' && c.name.trim() !== '')
      : [];
    const q = courseSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.name.toLowerCase().includes(q));
  }, [publicBundle.categories, courseSearch]);

  useEffect(() => {
    if (applicationToken !== undefined) return;
    const cleanCode = (referralCode || '').trim().toUpperCase();
    if (!cleanCode || previewMode || !apiAvailable) {
      setReferralInfo(null);
      return;
    }
    let active = true;
    api
      .resolvePublicReferral(cleanCode, {
        landing_url: typeof window !== 'undefined' ? window.location.href : undefined,
        referrer_url: typeof document !== 'undefined' ? document.referrer : undefined,
      })
      .then((res) => {
        if (active && res.data?.valid) {
          setReferralInfo(res.data);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [referralCode, previewMode, apiAvailable, applicationToken]);

  // Autosave / application branch guard
  const buildPayload = useCallback(
    (current: EnquiryFormState) => ({
      enquiry_code: autosaveCodeRef.current || undefined,
      autosave_token: autosaveTokenRef.current || undefined,
      referral_code: referralCode ? referralCode.trim().toUpperCase() : undefined,
      profile_type: current.profile_type,
      profile_subtype: current.profile_subtype,
      full_name: current.full_name.trim(),
      mobile_number: normalizeIndianMobile(current.mobile_number),
      whatsapp_number: current.whatsapp_same
        ? normalizeIndianMobile(current.mobile_number)
        : normalizeIndianMobile(current.whatsapp_number),
      email: current.email.trim(),
      interests: current.interests,
      education_level: current.education_level,
      college_institution: current.college_institution,
      department_stream: current.department_stream,
      year_of_study: current.year_of_study,
      interested_in_internship: current.interested_in_internship,
      current_job_role: current.current_job_role,
      industry: current.industry,
      total_experience: current.total_experience,
      current_skills: current.current_skills,
      career_goal: current.career_goal,
      preferred_training_mode: current.preferred_training_mode,
      preferred_location: current.preferred_location,
      additional_message: current.additional_message,
      ...trackingRef.current,
    }),
    [referralCode]
  );

  // Real PHP AJAX Autosave triggered when BOTH valid Full Name & valid Indian Mobile Number exist
  const triggerAutosave = useCallback(
    async (snapshot: EnquiryFormState) => {
      if (submittedResult) return;
      if (autosaveCfg.autosave_enabled === false) return;
      if (previewMode || !apiAvailable || !dbConnected) return;
      if (snapshot.full_name.trim().length < 2 || !isValidIndianMobile(snapshot.mobile_number)) {
        return;
      }
      if (autosaveInFlightRef.current) return;

      autosaveInFlightRef.current = true;
      setAutosaveState('saving');
      try {
        const res = await api.autosaveEnquiry(buildPayload(snapshot));
        if (res.data?.enquiry_code) {
          autosaveCodeRef.current = res.data.enquiry_code;
          setAutosaveCode(res.data.enquiry_code);
        }
        if (res.data?.autosave_token) {
          autosaveTokenRef.current = res.data.autosave_token;
        }
        setAutosaveState('saved');
      } catch {
        setAutosaveState('error');
      } finally {
        autosaveInFlightRef.current = false;
      }
    },
    [apiAvailable, autosaveCfg.autosave_enabled, buildPayload, dbConnected, previewMode, submittedResult]
  );

  // Debounced autosave (default 1000ms)
  useEffect(() => {
    if (applicationToken !== undefined) return;
    if (submittedResult) return;
    if (form.full_name.trim().length < 2 || !isValidIndianMobile(form.mobile_number)) return;

    const delay = Number(autosaveCfg.autosave_debounce_ms) || 1000;
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      triggerAutosave(form);
    }, Math.max(800, Math.min(2000, delay)));

    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [form, autosaveCfg.autosave_debounce_ms, triggerAutosave, submittedResult]);

  const updateField = <K extends keyof EnquiryFormState>(key: K, value: EnquiryFormState[K]) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'profile_type') {
        next.profile_subtype =
          value === 'Student' ? STUDENT_SUBTYPES[0] : PROFESSIONAL_SUBTYPES[0];
      }
      return next;
    });
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  const toggleInterest = (label: string) => {
    setForm((prev) => {
      const exists = prev.interests.includes(label);
      const next = exists
        ? prev.interests.filter((i) => i !== label)
        : [...prev.interests, label];
      return { ...prev, interests: next };
    });
    setFieldErrors((prev) => {
      if (!prev.interests) return prev;
      const copy = { ...prev };
      delete copy.interests;
      return copy;
    });
  };

  const validateStep = (targetStep: number): boolean => {
    const errs: Record<string, string> = {};
    if (targetStep === 1) {
      if (!form.profile_subtype) errs.profile_subtype = 'Please choose the option that best describes you.';
    }
    if (targetStep === 2) {
      if (form.full_name.trim().length < 2) {
        errs.full_name = 'Please enter your full name (minimum 2 characters).';
      }
      if (!isValidIndianMobile(form.mobile_number)) {
        errs.mobile_number = 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
      }
      if (!form.whatsapp_same && form.whatsapp_number.trim() && !isValidIndianMobile(form.whatsapp_number)) {
        errs.whatsapp_number = 'Enter a valid 10-digit WhatsApp number.';
      }
      if (form.email.trim() && !isValidEmail(form.email)) {
        errs.email = 'Please enter a valid email address.';
      }
    }
    if (targetStep === 3) {
      if (form.interests.length === 0) {
        errs.interests = 'Select at least one course or skill area you are interested in.';
      }
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleNextStep = () => {
    if (!validateStep(step)) return;
    if (step >= 2) {
      triggerAutosave(form);
    }
    setStep((s) => Math.min(5, s + 1));
  };

  const handlePrevStep = () => {
    setStep((s) => Math.max(1, s - 1));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateStep(2) || !validateStep(3)) {
      if (!validateStep(2)) setStep(2);
      else setStep(3);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api.createEnquiry(buildPayload(form));
      setSubmittedResult({
        enquiry_code: res.data.enquiry_code,
        courses: res.data.courses || form.interests,
      });
      toast('success', 'Enquiry Submitted', `Reference ID: ${res.data.enquiry_code}`);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Unable to submit enquiry. Please check your connection and try again.';
      setSubmitError(msg);
      if (err instanceof ApiError && err.errors) {
        setFieldErrors(err.errors);
      }
      toast('error', 'Submission Failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForm = () => {
    setForm(INITIAL_FORM);
    setStep(1);
    setSubmittedResult(null);
    setSubmitError(null);
    setFieldErrors({});
    setAutosaveCode('');
    setAutosaveState('idle');
    autosaveCodeRef.current = '';
    autosaveTokenRef.current = '';
  };

  const whatsappDigits = String(general.whatsapp_number || '919876543210').replace(/\D+/g, '');
  const whatsappLink = submittedResult
    ? `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
        `Hello ${general.institute_name || 'Admissions Team'}, I just submitted an enquiry (Ref: ${submittedResult.enquiry_code}) for ${submittedResult.courses.join(', ')}.`
      )}`
    : `https://wa.me/${whatsappDigits}`;

  const stepsMeta = [
    { num: 1, label: 'Profile' },
    { num: 2, label: 'Contact' },
    { num: 3, label: 'Courses' },
    { num: 4, label: form.profile_type === 'Student' ? 'Education' : 'Career' },
    { num: 5, label: 'Review & Submit' },
  ];

  const branding = resolveBranding(publicBundle);
  const footerLogo = publicBundle.media?.footer_logo;

  if (applicationToken !== undefined) {
    return <CouponApplicationFlow token={applicationToken} />;
  }

  return (
    <div id="top" className="min-h-screen flex flex-col bg-slate-50 text-slate-700 dark:bg-slate-950 dark:text-slate-300">
      {/* Dynamic Header (3-Zone Top Bar Contract) */}
      {headerCfg.header_enabled !== false && (
        <header
          className={`${
            headerCfg.sticky_header !== false ? 'sticky top-0 z-30' : ''
          } border-b border-slate-200 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95`}
        >
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 sm:gap-6 px-4 sm:px-6 py-3.5">
            {/* Zone 1: Single Brand Wordmark / Logo */}
            <a
              href="#top"
              className="flex min-w-0 max-w-[210px] sm:max-w-[320px] items-center shrink"
            >
              <BrandMark branding={branding} variant="header" showTagline={Boolean(branding.tagline)} />
            </a>

            {/* Zone 2: Clean Single-Line Nav Links */}
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
              {primaryMenuItems.slice(0, 5).map((item, idx) => (
                <div key={item.id ?? idx} className="relative group">
                  <a
                    href={resolveInternalUrl(item.url)}
                    target={item.open_new_tab ? '_blank' : undefined}
                    rel={item.open_new_tab ? 'noopener noreferrer' : undefined}
                    onClick={(e) => {
                      if (!item.open_new_tab && isInternalAppRoute(item.url)) {
                        e.preventDefault();
                        navigate(stripBasePath(item.url));
                      }
                    }}
                    className="inline-flex items-center gap-1 py-1 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    {item.label}
                    {item.children && item.children.length > 0 && <ChevronDown className="h-3.5 w-3.5" />}
                  </a>
                  {item.children && item.children.length > 0 && (
                    <div className="invisible absolute left-0 top-full pt-2 opacity-0 transition-all group-hover:visible group-hover:opacity-100">
                      <div className="min-w-[180px] rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-800 dark:bg-slate-900">
                        {item.children.map((sub, sIdx) => (
                          <a
                            key={sub.id ?? sIdx}
                            href={resolveInternalUrl(sub.url)}
                            target={sub.open_new_tab ? '_blank' : undefined}
                            rel={sub.open_new_tab ? 'noopener noreferrer' : undefined}
                            onClick={(e) => {
                              if (!sub.open_new_tab && isInternalAppRoute(sub.url)) {
                                e.preventDefault();
                                navigate(stripBasePath(sub.url));
                              }
                            }}
                            className="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            {sub.label}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </nav>

            {/* Zone 3: Single Primary Action */}
            <div className="flex items-center gap-3 shrink-0">
              <a
                href="#enquiry-form"
                className="hidden sm:inline-flex items-center justify-center rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-sm font-semibold text-[var(--crm-btn-text)] transition-colors hover:bg-[var(--crm-primary-hover)] whitespace-nowrap shrink-0"
              >
                Enquire Now
              </a>
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Toggle navigation menu"
                className="inline-flex md:hidden items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <div className="border-t border-slate-200 bg-white px-4 py-4 md:hidden dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col gap-3">
                {primaryMenuItems.map((item, idx) => (
                  <a
                    key={item.id ?? idx}
                    href={resolveInternalUrl(item.url)}
                    target={item.open_new_tab ? '_blank' : undefined}
                    rel={item.open_new_tab ? 'noopener noreferrer' : undefined}
                    onClick={(e) => {
                      setMobileMenuOpen(false);
                      if (!item.open_new_tab && isInternalAppRoute(item.url)) {
                        e.preventDefault();
                        navigate(stripBasePath(item.url));
                      }
                    }}
                    className="py-1.5 text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    {item.label}
                  </a>
                ))}
                <a
                  href="#enquiry-form"
                  onClick={() => setMobileMenuOpen(false)}
                  className="mt-2 inline-flex justify-center rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2.5 text-sm font-semibold text-white"
                >
                  Enquire Now
                </a>
              </div>
            </div>
          )}
        </header>
      )}

      {/* Strict Environment Notice: Static Preview Mode ONLY in Preview; Genuine API/DB Error in Hostinger Production */}
      {previewMode && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 sm:px-6 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Static Preview Mode:</strong> The PHP 8.2+ REST API and Hostinger MariaDB database activate when deployed to{' '}
              <code className="font-mono-tabular">https://enroll.codilearn.com/</code>. No simulated writes are performed here.
            </span>
            <button
              type="button"
              onClick={() => navigate(getLoginPath())}
              className="font-semibold underline underline-offset-2 whitespace-nowrap shrink-0"
            >
              Open Admin Portal
            </button>
          </div>
        </div>
      )}

      {!previewMode && !authLoading && (!apiAvailable || !dbConnected) && (
        <div className="border-b border-red-200 bg-red-50 px-4 sm:px-6 py-2.5 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <span>
              <strong>Hostinger Production API / Database Error:</strong>{' '}
              {apiWarning || 'Unable to verify the live PHP REST API (/backend/api/health.php) or Hostinger MariaDB connection.'}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => refreshAuth()}
                className="font-semibold underline underline-offset-2 whitespace-nowrap"
              >
                Retry Connection
              </button>
              <button
                type="button"
                onClick={() => navigate(getLoginPath())}
                className="font-semibold underline underline-offset-2 whitespace-nowrap"
              >
                Admin Login
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Hero + Step-Based Enquiry Form */}
      <main className="flex-1">
        <section id="enquiry-form" className="mx-auto max-w-6xl px-4 sm:px-6 py-10 sm:py-12 lg:py-16">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 items-start">
            {/* Left Editorial Intro Column */}
            <div className="lg:col-span-5 space-y-6">
              <div>
                {referralInfo?.valid && (
                  <div className="mb-3 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-2xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                    <span className="font-semibold text-[var(--crm-primary)]">
                      Referred by {referralInfo.owner_name} ({referralInfo.owner_type})
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono-tabular">Code: {referralInfo.referral_code}</span>
                  </div>
                )}
                <p className="text-sm font-semibold text-[var(--crm-primary)]">
                  {general.institute_name || branding.crmName} · Admissions Counselling
                </p>
                <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl lg:text-[42px] lg:leading-[1.15] dark:text-white">
                  {formCfg.hero_heading || 'Start Your Learning Journey With Us'}
                </h1>
                <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300">
                  {formCfg.hero_subheading ||
                    "Tell us what you're interested in. Our team will contact you with the right course details."}
                </p>
              </div>

              <div className="space-y-4 border-t border-slate-200 pt-6 dark:border-slate-800">
                <div className="flex items-start gap-3">
                  <GraduationCap className="h-5 w-5 text-[var(--crm-primary)] mt-0.5 shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Personalized Career &amp; Curriculum Guidance
                    </h2>
                    <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
                      Tailored batch schedules for college students, fresh graduates, and working IT/non-IT professionals.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <BookOpen className="h-5 w-5 text-[var(--crm-primary)] mt-0.5 shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      22+ Job-Ready Specializations
                    </h2>
                    <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
                      Full Stack, Python, Java, Data Science, AI/ML, Cyber Security, Cloud (AWS/Azure), DevOps, and Internships.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <ShieldCheck className="h-5 w-5 text-[var(--crm-primary)] mt-0.5 shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Direct Counsellor Support
                    </h2>
                    <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
                      Receive an instant enquiry reference ID and speak directly with an admissions advisor via phone or WhatsApp.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Interactive Multi-Step Enquiry Card */}
            <div className="lg:col-span-7">
              <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
                {submittedResult ? (
                  <div className="py-6 text-center space-y-5">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
                      <CheckCircle2 className="h-7 w-7" />
                    </div>
                    <div>
                      <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                        Enquiry Submitted Successfully
                      </h2>
                      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                        {formCfg.success_message ||
                          'Thank you! Your enquiry has been received. Our admissions counsellor will reach out shortly.'}
                      </p>
                    </div>

                    <div className="mx-auto max-w-md rounded-lg border border-slate-200 bg-slate-50 p-4 text-left dark:border-slate-800 dark:bg-slate-800/50">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>Enquiry Reference ID</span>
                        <span className="font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white">
                          {submittedResult.enquiry_code}
                        </span>
                      </div>
                      <div className="mt-2.5 border-t border-slate-200 pt-2.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
                        <span className="font-medium text-slate-900 dark:text-white">Selected Courses: </span>
                        {submittedResult.courses.join(', ')}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      <a
                        href={whatsappLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
                      >
                        <MessageCircle className="h-4 w-4" />
                        Chat on WhatsApp
                      </a>
                      <button
                        type="button"
                        onClick={handleResetForm}
                        className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                      >
                        Submit Another Enquiry
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit} noValidate>
                    {/* Step Progress Header */}
                    <div className="mb-6">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          Step {step} of 5 · {stepsMeta[step - 1].label}
                        </span>
                        <span className="font-mono-tabular">
                          {autosaveState === 'saving' && 'Saving draft...'}
                          {autosaveState === 'saved' && autosaveCode && `Draft saved · ${autosaveCode}`}
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-5 gap-1.5">
                        {stepsMeta.map((s) => (
                          <button
                            key={s.num}
                            type="button"
                            onClick={() => {
                              if (s.num < step) setStep(s.num);
                            }}
                            disabled={s.num > step}
                            className={`h-1.5 rounded-full transition-colors ${
                              s.num <= step
                                ? 'bg-[var(--crm-primary)]'
                                : 'bg-slate-200 dark:bg-slate-800'
                            }`}
                            aria-label={`Step ${s.num}: ${s.label}`}
                          />
                        ))}
                      </div>
                    </div>

                    {submitError && (
                      <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                        {submitError}
                      </div>
                    )}

                    {/* STEP 1: Profile Selection */}
                    {step === 1 && (
                      <div className="space-y-6">
                        <div>
                          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                            Who are you?
                          </h2>
                          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            Select your current profile so we can recommend the right program format.
                          </p>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() => updateField('profile_type', 'Student')}
                            className={`flex items-start gap-3 rounded-lg border p-4 text-left transition-colors ${
                              form.profile_type === 'Student'
                                ? 'border-[var(--crm-primary)] bg-blue-50/50 dark:bg-blue-950/20'
                                : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                            }`}
                          >
                            <GraduationCap className="h-5 w-5 text-[var(--crm-primary)] mt-0.5 shrink-0" />
                            <div>
                              <div className="text-sm font-semibold text-slate-900 dark:text-white">Student</div>
                              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                College, school, fresh graduate, or internship seeker
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => updateField('profile_type', 'Working Professional')}
                            className={`flex items-start gap-3 rounded-lg border p-4 text-left transition-colors ${
                              form.profile_type === 'Working Professional'
                                ? 'border-[var(--crm-primary)] bg-blue-50/50 dark:bg-blue-950/20'
                                : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                            }`}
                          >
                            <Briefcase className="h-5 w-5 text-[var(--crm-primary)] mt-0.5 shrink-0" />
                            <div>
                              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                Working Professional
                              </div>
                              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                IT/non-IT professional upskilling or switching careers
                              </div>
                            </div>
                          </button>
                        </div>

                        <div>
                          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2.5">
                            Which best describes you?
                          </label>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {(form.profile_type === 'Student' ? STUDENT_SUBTYPES : PROFESSIONAL_SUBTYPES).map(
                              (opt) => {
                                const selected = form.profile_subtype === opt;
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() => updateField('profile_subtype', opt)}
                                    className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors ${
                                      selected
                                        ? 'border-[var(--crm-primary)] bg-blue-50/60 text-[var(--crm-primary)] dark:bg-blue-950/30 dark:text-blue-300'
                                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    <span>{opt}</span>
                                    {selected && <Check className="h-4 w-4 shrink-0" />}
                                  </button>
                                );
                              }
                            )}
                          </div>
                          {fieldErrors.profile_subtype && (
                            <p className="mt-1.5 text-xs text-red-600">{fieldErrors.profile_subtype}</p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* STEP 2: Basic Details (Triggers Automatic Autosave) */}
                    {step === 2 && (
                      <div className="space-y-5">
                        <div>
                          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                            Your Contact Details
                          </h2>
                          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            Provide your active Indian mobile number so our counsellor can share syllabus and batch timings.
                          </p>
                        </div>

                        <div>
                          <label htmlFor="enq_full_name" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                            Full Name <span className="text-red-600">*</span>
                          </label>
                          <input
                            id="enq_full_name"
                            type="text"
                            value={form.full_name}
                            onChange={(e) => updateField('full_name', e.target.value)}
                            onBlur={() => triggerAutosave(form)}
                            placeholder="Enter your full name"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                          {fieldErrors.full_name && (
                            <p className="mt-1 text-xs text-red-600">{fieldErrors.full_name}</p>
                          )}
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <div>
                            <label htmlFor="enq_mobile" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                              Mobile Number (India) <span className="text-red-600">*</span>
                            </label>
                            <div className="flex">
                              <span className="inline-flex items-center rounded-l-lg border border-r-0 border-slate-300 bg-slate-50 px-3 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                                +91
                              </span>
                              <input
                                id="enq_mobile"
                                type="tel"
                                maxLength={15}
                                value={form.mobile_number}
                                onChange={(e) => updateField('mobile_number', e.target.value)}
                                onBlur={() => triggerAutosave(form)}
                                placeholder="9876543210"
                                className="w-full rounded-r-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono-tabular text-slate-900 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </div>
                            {fieldErrors.mobile_number && (
                              <p className="mt-1 text-xs text-red-600">{fieldErrors.mobile_number}</p>
                            )}
                          </div>

                          <div>
                            <label htmlFor="enq_email" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                              Email Address (Optional)
                            </label>
                            <input
                              id="enq_email"
                              type="email"
                              value={form.email}
                              onChange={(e) => updateField('email', e.target.value)}
                              onBlur={() => triggerAutosave(form)}
                              placeholder="you@example.com"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                            {fieldErrors.email && (
                              <p className="mt-1 text-xs text-red-600">{fieldErrors.email}</p>
                            )}
                          </div>
                        </div>

                        <div className="space-y-3">
                          <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={form.whatsapp_same}
                              onChange={(e) => updateField('whatsapp_same', e.target.checked)}
                              className="h-4 w-4 rounded border-slate-300 text-[var(--crm-primary)]"
                            />
                            WhatsApp number is the same as mobile number
                          </label>

                          {!form.whatsapp_same && (
                            <div>
                              <label htmlFor="enq_wa" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                WhatsApp Number
                              </label>
                              <input
                                id="enq_wa"
                                type="tel"
                                value={form.whatsapp_number}
                                onChange={(e) => updateField('whatsapp_number', e.target.value)}
                                onBlur={() => triggerAutosave(form)}
                                placeholder="10-digit WhatsApp number"
                                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono-tabular text-slate-900 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                              {fieldErrors.whatsapp_number && (
                                <p className="mt-1 text-xs text-red-600">{fieldErrors.whatsapp_number}</p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* STEP 3: Course Interests (Multi-select) */}
                    {step === 3 && (
                      <div className="space-y-5">
                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <div>
                            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                              Select Course Interests
                            </h2>
                            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                              Choose one or more areas you want to learn ({form.interests.length} selected).
                            </p>
                          </div>
                          <div className="relative w-full sm:w-56">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                            <input
                              type="text"
                              value={courseSearch}
                              onChange={(e) => setCourseSearch(e.target.value)}
                              placeholder="Filter courses..."
                              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-[var(--crm-primary)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-72 overflow-y-auto pr-1">
                          {availableCategories.map((cat) => {
                            const selected = form.interests.includes(cat.name);
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => toggleInterest(cat.name)}
                                className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                                  selected
                                    ? 'border-[var(--crm-primary)] bg-blue-50/70 text-[var(--crm-primary)] dark:bg-blue-950/30 dark:text-blue-300'
                                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                                }`}
                              >
                                <span className="truncate">{cat.name}</span>
                                <span
                                  className={`ml-2 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                    selected
                                      ? 'border-[var(--crm-primary)] bg-[var(--crm-primary)] text-white'
                                      : 'border-slate-300 dark:border-slate-600'
                                  }`}
                                >
                                  {selected && <Check className="h-3 w-3" />}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {fieldErrors.interests && (
                          <p className="text-xs text-red-600">{fieldErrors.interests}</p>
                        )}
                      </div>
                    )}

                    {/* STEP 4: Dynamic Student or Working Professional Details */}
                    {step === 4 && (
                      <div className="space-y-5">
                        <div>
                          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                            {form.profile_type === 'Student'
                              ? 'Student Background & Preferences'
                              : 'Professional Background & Career Goals'}
                          </h2>
                          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            Helps our counsellor recommend the ideal batch level and schedule.
                          </p>
                        </div>

                        {form.profile_type === 'Student' ? (
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Education Level
                              </label>
                              <select
                                value={form.education_level}
                                onChange={(e) => updateField('education_level', e.target.value)}
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              >
                                <option value="">Select education level</option>
                                <option value="High School / 12th">High School / 12th</option>
                                <option value="Diploma">Diploma</option>
                                <option value="Undergraduate (B.E / B.Tech / B.Sc / BCA)">Undergraduate (B.E / B.Tech / B.Sc / BCA)</option>
                                <option value="Postgraduate (M.Tech / MCA / M.Sc / MBA)">Postgraduate (M.Tech / MCA / M.Sc / MBA)</option>
                                <option value="Other">Other</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                College / Institution
                              </label>
                              <input
                                type="text"
                                value={form.college_institution}
                                onChange={(e) => updateField('college_institution', e.target.value)}
                                onBlur={() => triggerAutosave(form)}
                                placeholder="Institution name"
                                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Department / Stream
                              </label>
                              <input
                                type="text"
                                value={form.department_stream}
                                onChange={(e) => updateField('department_stream', e.target.value)}
                                placeholder="e.g. CSE, ECE, IT, Commerce"
                                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Year of Study
                              </label>
                              <select
                                value={form.year_of_study}
                                onChange={(e) => updateField('year_of_study', e.target.value)}
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              >
                                <option value="">Select year</option>
                                <option value="1st Year">1st Year</option>
                                <option value="2nd Year">2nd Year</option>
                                <option value="3rd Year">3rd Year</option>
                                <option value="Final Year">Final Year</option>
                                <option value="Graduated">Graduated</option>
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={form.interested_in_internship}
                                  onChange={(e) => updateField('interested_in_internship', e.target.checked)}
                                  className="h-4 w-4 rounded border-slate-300"
                                />
                                I am also interested in project internship opportunities
                              </label>
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Current Job Role
                              </label>
                              <input
                                type="text"
                                value={form.current_job_role}
                                onChange={(e) => updateField('current_job_role', e.target.value)}
                                onBlur={() => triggerAutosave(form)}
                                placeholder="e.g. Software Engineer, Analyst"
                                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Industry
                              </label>
                              <input
                                type="text"
                                value={form.industry}
                                onChange={(e) => updateField('industry', e.target.value)}
                                placeholder="e.g. IT Services, Finance, Healthcare"
                                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Total Experience
                              </label>
                              <select
                                value={form.total_experience}
                                onChange={(e) => updateField('total_experience', e.target.value)}
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              >
                                <option value="">Select experience</option>
                                <option value="0–1 Years">0–1 Years</option>
                                <option value="1–3 Years">1–3 Years</option>
                                <option value="3–5 Years">3–5 Years</option>
                                <option value="5–10 Years">5–10 Years</option>
                                <option value="10+ Years">10+ Years</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Career Goal
                              </label>
                              <input
                                type="text"
                                value={form.career_goal}
                                onChange={(e) => updateField('career_goal', e.target.value)}
                                placeholder="e.g. Transition to Cloud / AI role"
                                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                                Current Skills
                              </label>
                              <input
                                type="text"
                                value={form.current_skills}
                                onChange={(e) => updateField('current_skills', e.target.value)}
                                placeholder="e.g. SQL, Excel, JavaScript, Linux"
                                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2 dark:border-slate-800">
                          <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                              Preferred Training Mode
                            </label>
                            <select
                              value={form.preferred_training_mode}
                              onChange={(e) => updateField('preferred_training_mode', e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            >
                              <option value="Online">Online (Live Instructor-Led)</option>
                              <option value="Offline">Classroom / Offline</option>
                              <option value="Hybrid">Hybrid (Online + Classroom)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                              Preferred City / Location
                            </label>
                            <input
                              type="text"
                              value={form.preferred_location}
                              onChange={(e) => updateField('preferred_location', e.target.value)}
                              placeholder="e.g. Bengaluru, Hyderabad, Online"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                              Additional Message or Questions
                            </label>
                            <textarea
                              rows={3}
                              value={form.additional_message}
                              onChange={(e) => updateField('additional_message', e.target.value)}
                              onBlur={() => triggerAutosave(form)}
                              placeholder="Preferred callback timing, weekend/weekday batch preference, or specific questions..."
                              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* STEP 5: Review & Submit */}
                    {step === 5 && (
                      <div className="space-y-5">
                        <div>
                          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                            Review Your Enquiry
                          </h2>
                          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            Confirm your details below before submitting to our admissions team.
                          </p>
                        </div>

                        <dl className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/70 text-sm dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/50">
                          <div className="grid grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-2 px-4 py-3">
                            <dt className="text-slate-500 dark:text-slate-400">Profile</dt>
                            <dd className="sm:col-span-2 font-medium text-slate-900 dark:text-white">
                              {form.profile_type} · {form.profile_subtype}
                            </dd>
                          </div>
                          <div className="grid grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-2 px-4 py-3">
                            <dt className="text-slate-500 dark:text-slate-400">Full Name</dt>
                            <dd className="sm:col-span-2 font-medium text-slate-900 dark:text-white break-words">{form.full_name}</dd>
                          </div>
                          <div className="grid grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-2 px-4 py-3">
                            <dt className="text-slate-500 dark:text-slate-400">Mobile / Email</dt>
                            <dd className="sm:col-span-2 font-mono-tabular text-slate-900 dark:text-white break-all">
                              +91 {normalizeIndianMobile(form.mobile_number)}
                              {form.email ? ` · ${form.email}` : ''}
                            </dd>
                          </div>
                          <div className="grid grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-2 px-4 py-3">
                            <dt className="text-slate-500 dark:text-slate-400">Courses</dt>
                            <dd className="sm:col-span-2 font-medium text-slate-900 dark:text-white break-words">
                              {form.interests.join(', ')}
                            </dd>
                          </div>
                          <div className="grid grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-2 px-4 py-3">
                            <dt className="text-slate-500 dark:text-slate-400">Mode / Location</dt>
                            <dd className="sm:col-span-2 text-slate-900 dark:text-white break-words">
                              {form.preferred_training_mode}
                              {form.preferred_location ? ` · ${form.preferred_location}` : ''}
                            </dd>
                          </div>
                        </dl>
                      </div>
                    )}

                    {/* Form Step Actions */}
                    <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-5 dark:border-slate-800">
                      {step > 1 ? (
                        <button
                          type="button"
                          onClick={handlePrevStep}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                        >
                          <ArrowLeft className="h-4 w-4" />
                          Back
                        </button>
                      ) : (
                        <div />
                      )}

                      {step < 5 ? (
                        <button
                          type="button"
                          onClick={handleNextStep}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--crm-btn-text)] transition-colors hover:bg-[var(--crm-primary-hover)] whitespace-nowrap shrink-0"
                        >
                          Continue
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={submitting}
                          className="inline-flex items-center gap-2 rounded-lg bg-[var(--crm-btn-bg)] px-6 py-2.5 text-sm font-semibold text-[var(--crm-btn-text)] transition-colors hover:bg-[var(--crm-primary-hover)] disabled:opacity-60 whitespace-nowrap shrink-0"
                        >
                          {submitting
                            ? 'Submitting...'
                            : formCfg.submit_button_text || 'Submit My Enquiry'}
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Courses Overview Section */}
        <section id="courses" className="border-t border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                Explore Training Programs
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                All course categories are managed dynamically through the admissions CRM. Click any track to pre-select it in the enquiry form.
              </p>
            </div>
            <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {(publicBundle.categories || []).slice(0, 16).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    if (!form.interests.includes(cat.name)) {
                      toggleInterest(cat.name);
                    }
                    document.getElementById('enquiry-form')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-left transition-colors hover:border-[var(--crm-primary)] hover:bg-white dark:border-slate-800 dark:bg-slate-950/60 dark:hover:bg-slate-800"
                >
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{cat.name}</div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Online · Offline · Hybrid
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* About & Contact Section */}
        <section id="about" className="border-t border-slate-200 py-16 dark:border-slate-800">
          <div id="contact" className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-4 sm:px-6 md:grid-cols-2">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                About {general.institute_name || branding.crmName}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {footerCfg.footer_description ||
                  'Industry-aligned software engineering, cloud, data science, and career upskilling programs designed with hands-on mentorship and placement guidance.'}
              </p>
            </div>
            <div className="space-y-3 text-sm">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">Admissions Desk</h2>
              {general.contact_phone && (
                <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-300">
                  <Phone className="h-4 w-4 text-[var(--crm-primary)]" />
                  <span className="font-mono-tabular">{general.contact_phone}</span>
                </div>
              )}
              {general.contact_email && (
                <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-300">
                  <Mail className="h-4 w-4 text-[var(--crm-primary)]" />
                  <span>{general.contact_email}</span>
                </div>
              )}
              {general.address && (
                <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-300">
                  <MapPin className="h-4 w-4 text-[var(--crm-primary)]" />
                  <span>{general.address}</span>
                </div>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Dynamic Database-Driven Footer */}
      <footer
        className="border-t border-slate-800 bg-slate-900 text-slate-300"
        style={{
          backgroundColor: footerCfg.footer_bg || '#0f172a',
          color: footerCfg.footer_text_color || '#e2e8f0',
        }}
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-12">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
            <div className="md:col-span-2 space-y-3">
              {footerLogo?.url ? (
                <div className="flex items-center gap-3">
                  <img
                    src={footerLogo.url}
                    alt={footerCfg.footer_institute_name || branding.crmName}
                    referrerPolicy="no-referrer"
                    style={{
                      maxWidth: `${branding.logoMaxWidth}px`,
                      maxHeight: `${branding.logoMaxHeight}px`,
                      objectFit: branding.logoDisplayMode,
                    }}
                    className="shrink-0"
                  />
                  <div className="text-base font-bold text-white truncate">
                    {footerCfg.footer_institute_name || branding.crmName}
                  </div>
                </div>
              ) : (
                <BrandMark branding={branding} variant="footer" darkSurface />
              )}
              <p className="max-w-md text-sm opacity-80 leading-relaxed">
                {footerCfg.footer_description}
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs opacity-80">
                {socialCfg.instagram_url && (
                  <a href={socialCfg.instagram_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    Instagram
                  </a>
                )}
                {socialCfg.facebook_url && (
                  <a href={socialCfg.facebook_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    Facebook
                  </a>
                )}
                {socialCfg.linkedin_url && (
                  <a href={socialCfg.linkedin_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    LinkedIn
                  </a>
                )}
                {socialCfg.youtube_url && (
                  <a href={socialCfg.youtube_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    YouTube
                  </a>
                )}
              </div>
            </div>

            {(Array.isArray(publicBundle.footer_sections) ? publicBundle.footer_sections : [])
              .filter((s) => s && s.is_active !== false)
              .map((sec, idx) => (
                <div key={sec.id ?? idx}>
                  <h3 className="text-sm font-semibold text-white">{sec.title}</h3>
                  <ul className="mt-3 space-y-2 text-sm opacity-80">
                    {(Array.isArray(sec.links) ? sec.links : [])
                      .filter((l) => l && l.is_active !== false)
                      .map((lnk, lIdx) => (
                        <li key={lnk.id ?? lIdx}>
                          <a
                            href={resolveInternalUrl(lnk.url)}
                            target={lnk.open_new_tab ? '_blank' : undefined}
                            rel={lnk.open_new_tab ? 'noopener noreferrer' : undefined}
                            onClick={(e) => {
                              if (!lnk.open_new_tab && isInternalAppRoute(lnk.url)) {
                                e.preventDefault();
                                navigate(stripBasePath(lnk.url));
                              }
                            }}
                            className="hover:underline"
                          >
                            {lnk.label}
                          </a>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-6 text-xs opacity-75">
            <span>{footerCfg.footer_copyright || `© 2026 ${branding.crmName}. All rights reserved.`}</span>
            <div className="flex flex-wrap items-center gap-4">
              {footerCfg.privacy_policy_url && (
                <a href={resolveInternalUrl(footerCfg.privacy_policy_url)} className="hover:underline">
                  Privacy Policy
                </a>
              )}
              {footerCfg.terms_url && (
                <a href={resolveInternalUrl(footerCfg.terms_url)} className="hover:underline">
                  Terms &amp; Conditions
                </a>
              )}
              <button
                type="button"
                onClick={() => navigate(getLoginPath())}
                className="hover:underline"
              >
                Staff Login
              </button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
