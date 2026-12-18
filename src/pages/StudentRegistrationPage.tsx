import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  FileText,
  GraduationCap,
  HeartHandshake,
  Lock,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  User,
  XCircle,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { BrandMark } from '../components/BrandMark';
import { api, ApiError } from '../services/api';
import { resolveBranding } from '../utils/branding';
import { applyThemeVariables, formatDateOnly, formatDateTime } from '../utils/validation';
import type {
  StudentEducationRecord,
  StudentEmergencyContact,
  StudentEmploymentRecord,
  StudentInfoStatusType,
  StudentPersonalDetails,
  StudentPortalDocument,
  StudentPortalPublicSession,
} from '../types/crm';

interface StudentRegistrationPageProps {
  token?: string;
}

const STEPS = [
  { id: 1, short: 'Personal', title: 'Personal Information', icon: User },
  { id: 2, short: 'Contact', title: 'Contact & Address', icon: MapPin },
  { id: 3, short: 'Education', title: 'Education History', icon: GraduationCap },
  { id: 4, short: 'Employment', title: 'Employment Details', icon: Briefcase },
  { id: 5, short: 'Emergency', title: 'Emergency Contact', icon: HeartHandshake },
  { id: 6, short: 'Documents', title: 'Document Upload', icon: Upload },
  { id: 7, short: 'Review', title: 'Review & Submit', icon: FileCheck2 },
] as const;

const QUALIFICATION_SUGGESTIONS = [
  '10th / Secondary School',
  '12th / Higher Secondary',
  'Diploma',
  "Bachelor's Degree",
  "Master's Degree",
  'Post Graduate Diploma',
  'PhD / Doctorate',
  'Certification / Other',
];

const EMPLOYMENT_STATUSES: StudentEmploymentRecord['employment_status'][] = [
  'Currently Studying',
  'Employed',
  'Self-employed',
  'Not Currently Working',
  'Other',
];

const DOC_CATEGORIES_DEFAULT = [
  'Student Photograph',
  'Education Certificates',
  'Identity Proof',
  'Address Proof',
  'Resume',
  'Other Supporting Documents',
];

const DOC_CATEGORY_HINTS: Record<string, string> = {
  'Student Photograph': 'Clear passport-size colour photo (JPG, PNG, or WebP, max 10 MB).',
  'Education Certificates': 'Marksheets, provisional certificates, or degree transcripts (PDF or image, max 10 MB).',
  'Identity Proof': 'Aadhaar Card, Passport, PAN Card, Voter ID, or Driving Licence (PDF or image, max 10 MB).',
  'Address Proof': 'Passport, Aadhaar, Utility Bill, or Rental Agreement showing current address (PDF or image, max 10 MB).',
  Resume: 'Latest CV or Resume if applicable (PDF preferred, max 10 MB).',
  'Other Supporting Documents': 'Experience letters, scholarship proof, or other supporting files (PDF or image, max 10 MB).',
};

const EMPTY_PERSONAL: StudentPersonalDetails = {
  full_name: '',
  date_of_birth: '',
  gender: '',
  nationality: '',
  preferred_language: '',
  primary_mobile: '',
  alternate_mobile: '',
  email: '',
  current_address: '',
  permanent_address: '',
  city: '',
  state: '',
  postal_code: '',
  profile_photo_doc_id: null,
};

const EMPTY_EDUCATION_ROW = (): StudentEducationRecord => ({
  qualification: '',
  course_specialization: '',
  institution_college: '',
  university_board: '',
  year_of_passing: '',
  score_percentage: '',
  certificate_doc_id: null,
});

const EMPTY_EMPLOYMENT: StudentEmploymentRecord = {
  employment_status: 'Currently Studying',
  company_name: '',
  job_designation: '',
  industry: '',
  total_experience: '',
  current_experience: '',
  previous_employment: [],
};

const EMPTY_EMERGENCY: StudentEmergencyContact = {
  contact_name: '',
  relationship: '',
  mobile_number: '',
  alternate_contact: '',
};

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getStatusBadgeTone(status: StudentInfoStatusType | string): string {
  switch (status) {
    case 'Verified':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Submitted':
    case 'Under Review':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'Correction Required':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Rejected':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export const StudentRegistrationPage: React.FC<StudentRegistrationPageProps> = ({ token = '' }) => {
  const { publicBundle, previewMode, toast } = useApp();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadRequestId, setLoadRequestId] = useState<string | null>(null);
  const [session, setSession] = useState<StudentPortalPublicSession | null>(null);

  const [step, setStep] = useState<number>(1);
  const [personal, setPersonal] = useState<StudentPersonalDetails>(EMPTY_PERSONAL);
  const [education, setEducation] = useState<StudentEducationRecord[]>([EMPTY_EDUCATION_ROW()]);
  const [employment, setEmployment] = useState<StudentEmploymentRecord>(EMPTY_EMPLOYMENT);
  const [emergency, setEmergency] = useState<StudentEmergencyContact>(EMPTY_EMERGENCY);
  const [documents, setDocuments] = useState<StudentPortalDocument[]>([]);
  const [sameAsCurrentAddress, setSameAsCurrentAddress] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingCategory, setUploadingCategory] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<number | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [draftSavedLabel, setDraftSavedLabel] = useState<string | null>(null);
  const [respondingOffer, setRespondingOffer] = useState(false);
  const [applyingOffer, setApplyingOffer] = useState(false);
  const [removingOffer, setRemovingOffer] = useState(false);
  const [portalCouponCode, setPortalCouponCode] = useState('');
  const [portalCouponError, setPortalCouponError] = useState<string | null>(null);
  const [portalSuccessMessage, setPortalSuccessMessage] = useState<string | null>(null);
  const [declinePromptOpen, setDeclinePromptOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState('');

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const hydrateFromSession = useCallback((res: StudentPortalPublicSession) => {
    setSession(res);
    if (res.theme) {
      applyThemeVariables(res.theme, false);
    }
    if (!res.valid || !res.data) {
      return;
    }

    const p = { ...EMPTY_PERSONAL, ...(res.data.personal || {}) };
    setPersonal(p);
    setSameAsCurrentAddress(
      Boolean(p.current_address && p.permanent_address && p.current_address.trim() === p.permanent_address.trim())
    );
    setEducation(
      Array.isArray(res.data.education) && res.data.education.length > 0
        ? res.data.education.map((r) => ({ ...EMPTY_EDUCATION_ROW(), ...r, year_of_passing: r.year_of_passing ?? '' }))
        : [EMPTY_EDUCATION_ROW()]
    );
    setEmployment({
      ...EMPTY_EMPLOYMENT,
      ...(res.data.employment || {}),
      previous_employment: Array.isArray(res.data.employment?.previous_employment)
        ? res.data.employment.previous_employment
        : [],
    });
    setEmergency({ ...EMPTY_EMERGENCY, ...(res.data.emergency || {}) });
    setDocuments(Array.isArray(res.data.documents) ? res.data.documents : []);
    setConsentAccepted(Boolean(res.submission?.consent_accepted));
    setStep(Math.max(1, Math.min(7, Number(res.submission?.current_step || 1))));
    if (res.submission?.draft_saved_at) {
      setDraftSavedLabel(formatDateTime(res.submission.draft_saved_at));
    }
    setPortalCouponError(null);
    if (res.assigned_offer?.coupon_applied) {
      setPortalCouponCode(res.assigned_offer.coupon_code || '');
      setPortalSuccessMessage(
        `Coupon successfully applied. Your final payable amount is ₹${Number(
          res.assigned_offer.final_payable ?? res.assigned_offer.original_total_fee ?? 0
        ).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
      );
    } else {
      setPortalCouponCode('');
      setPortalSuccessMessage(null);
    }
  }, []);

  const loadSession = useCallback(async () => {
    if (!token.trim()) {
      setLoading(false);
      setSession({
        valid: false,
        reason: 'not_found',
        message: 'No student registration token was provided in this link.',
        branding: publicBundle.settings?.branding || {},
        theme: publicBundle.theme,
      });
      return;
    }

    if (previewMode) {
      setLoading(false);
      setLoadError(
        'Static Preview Mode: The Student Information Collection Portal connects to the live PHP REST API and MariaDB database once deployed to Hostinger.'
      );
      return;
    }

    setLoading(true);
    setLoadError(null);
    setLoadRequestId(null);
    try {
      const res = await api.getStudentPortalSession(token.trim());
      hydrateFromSession(res.data as StudentPortalPublicSession);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : 'Unable to load the student registration portal right now. Please try again shortly.';
      setLoadError(message);
      setLoadRequestId(err instanceof ApiError && err.requestId ? err.requestId : null);
    } finally {
      setLoading(false);
    }
  }, [hydrateFromSession, previewMode, publicBundle.settings?.branding, publicBundle.theme, token]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const branding = useMemo(() => {
    return resolveBranding(publicBundle, session?.branding ? { branding: session.branding } : undefined);
  }, [publicBundle, session?.branding]);

  const instituteName = String(
    session?.branding?.institute_name ||
      publicBundle.settings?.general?.institute_name ||
      branding.crmName ||
      'Admissions Portal'
  );
  const supportEmail = String(
    session?.branding?.contact_email || publicBundle.settings?.general?.contact_email || ''
  );
  const supportPhone = String(
    session?.branding?.contact_phone || publicBundle.settings?.general?.contact_phone || ''
  );

  const portalConfig = session?.portal_config;
  const submissionMeta = session?.submission;
  const isLocked = Boolean(submissionMeta?.is_locked);
  const isCorrectionMode = Boolean(submissionMeta?.is_correction_mode);
  const correctionFields = useMemo(() => submissionMeta?.correction_fields || [], [submissionMeta?.correction_fields]);
  const correctionDocs = useMemo(() => submissionMeta?.correction_docs || [], [submissionMeta?.correction_docs]);
  const mandatoryFields = useMemo(() => portalConfig?.mandatory_fields || [], [portalConfig?.mandatory_fields]);
  const mandatoryDocs = useMemo(
    () => portalConfig?.effective_mandatory_docs || portalConfig?.mandatory_docs || [],
    [portalConfig?.effective_mandatory_docs, portalConfig?.mandatory_docs]
  );
  const docCategories = useMemo(
    () =>
      portalConfig?.all_doc_categories && portalConfig.all_doc_categories.length > 0
        ? portalConfig.all_doc_categories
        : DOC_CATEGORIES_DEFAULT,
    [portalConfig?.all_doc_categories]
  );

  const isFieldRequired = useCallback(
    (key: string) => mandatoryFields.includes(key),
    [mandatoryFields]
  );

  const isFieldEditable = useCallback(
    (sectionKey: string, fieldKey: string) => {
      if (isLocked) return false;
      if (!isCorrectionMode || correctionFields.length === 0) return true;
      return correctionFields.includes(sectionKey) || correctionFields.includes(fieldKey);
    },
    [correctionFields, isCorrectionMode, isLocked]
  );

  const isSectionEditable = useCallback(
    (sectionKey: string, fieldKeys: string[] = []) => {
      if (isLocked) return false;
      if (!isCorrectionMode || correctionFields.length === 0) return true;
      if (correctionFields.includes(sectionKey)) return true;
      return fieldKeys.some((fk) => correctionFields.includes(fk));
    },
    [correctionFields, isCorrectionMode, isLocked]
  );

  const isCategoryUploadable = useCallback(
    (category: string) => {
      if (isLocked) return false;
      if (!isCorrectionMode || correctionDocs.length === 0) return true;
      return correctionDocs.includes(category);
    },
    [correctionDocs, isCorrectionMode, isLocked]
  );

  const validateBeforeSubmit = useCallback((): string[] => {
    const errs: string[] = [];
    const req = (key: string, val: string | number | null | undefined, label: string) => {
      if (isFieldRequired(key) && String(val ?? '').trim() === '') {
        errs.push(`${label} is required.`);
      }
    };

    req('full_name', personal.full_name, 'Full Name');
    req('date_of_birth', personal.date_of_birth, 'Date of Birth');
    if (portalConfig?.show_gender_field !== false) {
      req('gender', personal.gender, 'Gender');
    }
    req('nationality', personal.nationality, 'Nationality');
    req('preferred_language', personal.preferred_language, 'Preferred Language');
    req('primary_mobile', personal.primary_mobile, 'Primary Mobile Number');
    req('alternate_mobile', personal.alternate_mobile, 'Alternate Mobile Number');
    req('email', personal.email, 'Email Address');
    req('current_address', personal.current_address, 'Current Address');
    req('permanent_address', personal.permanent_address, 'Permanent Address');
    req('city', personal.city, 'City');
    req('state', personal.state, 'State');
    req('postal_code', personal.postal_code, 'Postal Code');

    if (personal.primary_mobile.replace(/\D+/g, '').length < 7) {
      errs.push('Primary Mobile Number must contain at least 7 digits.');
    }
    if (personal.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personal.email.trim())) {
      errs.push('Please enter a valid Email Address.');
    }

    const nonEmptyEdu = education.filter(
      (r) => r.qualification.trim() || r.institution_college.trim() || r.university_board.trim()
    );
    if (isFieldRequired('education_records') && nonEmptyEdu.length === 0) {
      errs.push('Please enter at least one Education record.');
    }
    nonEmptyEdu.forEach((ed, idx) => {
      if (!ed.qualification.trim() || !ed.institution_college.trim() || !ed.university_board.trim()) {
        errs.push(`Education record #${idx + 1} requires Qualification, Institution/College, and University/Board.`);
      }
    });

    if (isFieldRequired('employment_status') && !employment.employment_status) {
      errs.push('Employment Status is required.');
    }
    if (employment.employment_status === 'Employed' || employment.employment_status === 'Self-employed') {
      if (!employment.company_name.trim() || !employment.job_designation.trim()) {
        errs.push('Company / Organization Name and Job Role / Designation are required for Employed or Self-employed applicants.');
      }
    }

    req('emergency_contact_name', emergency.contact_name, 'Emergency Contact Person Name');
    req('emergency_relationship', emergency.relationship, 'Emergency Contact Relationship');
    req('emergency_mobile', emergency.mobile_number, 'Emergency Contact Mobile Number');
    if (emergency.mobile_number.trim() && emergency.mobile_number.replace(/\D+/g, '').length < 7) {
      errs.push('Emergency Contact Mobile Number must contain at least 7 digits.');
    }

    for (const cat of mandatoryDocs) {
      const validDoc = documents.find((d) => d.doc_category === cat && d.verification_status !== 'Rejected');
      if (!validDoc) {
        errs.push(`Required document missing (or needs replacement): ${cat}.`);
      }
    }

    if (!consentAccepted) {
      errs.push('Please accept the declaration & privacy consent before submitting.');
    }

    return errs;
  }, [
    consentAccepted,
    documents,
    education,
    emergency,
    employment,
    isFieldRequired,
    mandatoryDocs,
    personal,
    portalConfig?.show_gender_field,
  ]);

  const handleSave = async (action: 'draft' | 'submit', targetStep = step) => {
    setFormErrors([]);
    if (action === 'submit') {
      const clientErrs = validateBeforeSubmit();
      if (clientErrs.length > 0) {
        setFormErrors(clientErrs);
        toast('warning', 'Please review required fields', clientErrs[0]);
        return;
      }
      setSubmitting(true);
    } else {
      setSavingDraft(true);
    }

    try {
      const res = await api.saveStudentPortalForm({
        token: token.trim(),
        action,
        current_step: targetStep,
        consent_accepted: consentAccepted,
        personal,
        education,
        employment,
        emergency,
      });

      if (res.data?.draft_saved_at) {
        setDraftSavedLabel(formatDateTime(res.data.draft_saved_at));
      }
      if (action === 'submit' && (res.data?.assigned_offer || res.data?.fee_summary)) {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                assigned_offer: res.data?.assigned_offer ?? prev.assigned_offer,
                fee_summary: res.data?.fee_summary ?? prev.fee_summary,
              }
            : prev
        );
      }
      toast(
        'success',
        action === 'submit' ? 'Information Submitted' : 'Draft Saved',
        res.message
      );
      if (action === 'submit') {
        await loadSession();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const list = Array.isArray((err.errors as any)?.validation_errors)
          ? ((err.errors as any).validation_errors as string[])
          : [err.message];
        setFormErrors(list);
        toast('error', action === 'submit' ? 'Submission Incomplete' : 'Save Failed', err.message);
      } else {
        toast('error', 'Network Error', 'Unable to save your information. Please try again.');
      }
    } finally {
      setSavingDraft(false);
      setSubmitting(false);
    }
  };

  const handleStepChange = (nextStep: number) => {
    const bounded = Math.max(1, Math.min(7, nextStep));
    setStep(bounded);
    setFormErrors([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFileSelected = async (category: string, file: File | null, replaceDocId = 0) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast('error', 'File Too Large', 'Maximum allowed file size is 10 MB.');
      return;
    }
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const allowed = category === 'Student Photograph' ? ['jpg', 'jpeg', 'png', 'webp'] : ['jpg', 'jpeg', 'png', 'webp', 'pdf'];
    if (!allowed.includes(ext)) {
      toast(
        'error',
        'Unsupported File Type',
        category === 'Student Photograph'
          ? 'Please upload a JPG, PNG, or WebP photograph.'
          : 'Allowed formats: JPG, JPEG, PNG, WebP, or PDF.'
      );
      return;
    }

    setUploadingCategory(category);
    try {
      const res = await api.uploadStudentPortalDocument(token.trim(), file, category, category, replaceDocId);
      const uploadedDoc = res.data?.document as StudentPortalDocument | undefined;
      if (uploadedDoc) {
        setDocuments((prev) => {
          const filtered =
            category === 'Student Photograph'
              ? prev.filter((d) => d.doc_category !== 'Student Photograph')
              : replaceDocId > 0
              ? prev.filter((d) => d.id !== replaceDocId)
              : prev;
          return [...filtered, uploadedDoc];
        });
        if (category === 'Student Photograph') {
          setPersonal((prev) => ({ ...prev, profile_photo_doc_id: uploadedDoc.id }));
        }
      }
      toast('success', 'Document Uploaded', `${file.name} uploaded securely.`);
    } catch (err) {
      toast('error', 'Upload Failed', err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUploadingCategory(null);
    }
  };

  const handleDeleteDocument = async (doc: StudentPortalDocument) => {
    setDeletingDocId(doc.id);
    try {
      await api.deleteStudentPortalDocument(token.trim(), doc.id);
      setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
      if (doc.doc_category === 'Student Photograph') {
        setPersonal((prev) => ({ ...prev, profile_photo_doc_id: null }));
      }
      toast('info', 'Document Removed', `${doc.original_name} removed.`);
    } catch (err) {
      toast('error', 'Remove Failed', err instanceof Error ? err.message : 'Unable to remove document.');
    } finally {
      setDeletingDocId(null);
    }
  };

  const photoDoc = useMemo(
    () => documents.find((d) => d.doc_category === 'Student Photograph') || null,
    [documents]
  );

  // Render Standalone Brand Header & Support Footer wrapper
  const renderShell = (children: React.ReactNode) => (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 sm:gap-4 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <BrandMark branding={branding} variant="header" showTagline />
          </div>
          <div className="flex shrink-0 items-center gap-3 text-xs text-slate-600">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Secure Student Portal
            </span>
            {supportPhone && (
              <a
                href={`tel:${supportPhone.replace(/[^+\d]/g, '')}`}
                className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-[var(--crm-primary)]"
              >
                <Phone className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{supportPhone}</span>
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-4 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <span className="font-semibold text-slate-700">{instituteName}</span> — Student Information &amp; Verification Portal
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {supportEmail && (
              <a href={`mailto:${supportEmail}`} className="inline-flex items-center gap-1 hover:text-slate-800">
                <Mail className="h-3.5 w-3.5" />
                {supportEmail}
              </a>
            )}
            {supportPhone && (
              <a href={`tel:${supportPhone.replace(/[^+\d]/g, '')}`} className="inline-flex items-center gap-1 hover:text-slate-800">
                <Phone className="h-3.5 w-3.5" />
                {supportPhone}
              </a>
            )}
          </div>
        </div>
      </footer>
    </div>
  );

  const handleApplyPortalCoupon = async () => {
    if (!session?.assigned_offer || applyingOffer) return;
    const code = portalCouponCode.trim().toUpperCase();
    if (!code) {
      const msg = 'Enter your assigned coupon code before clicking Apply Coupon.';
      setPortalCouponError(msg);
      toast('warning', 'Coupon Code Required', msg);
      return;
    }
    setApplyingOffer(true);
    setPortalCouponError(null);
    try {
      const res = await api.respondStudentPortalOffer({
        token: token.trim(),
        action: 'apply',
        coupon_code: code,
      });
      const updatedOffer = res.data?.assigned_offer ?? null;
      if (!updatedOffer || !updatedOffer.coupon_applied) {
        const errMsg = 'Coupon discount could not be confirmed by the server. Please retry.';
        setPortalCouponError(errMsg);
        toast('error', 'Coupon Not Applied', errMsg);
        return;
      }
      setSession((prev) =>
        prev
          ? {
              ...prev,
              assigned_offer: updatedOffer,
              fee_summary: res.data?.fee_summary ?? prev.fee_summary,
            }
          : prev
      );
      setPortalCouponCode(updatedOffer.coupon_code || code);
      const finalAmt = Number(updatedOffer.final_payable ?? updatedOffer.original_total_fee ?? 0);
      const msg =
        res.message ||
        `Coupon successfully applied. Your final payable amount is ₹${finalAmt.toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}.`;
      setPortalSuccessMessage(msg);
      setDeclinePromptOpen(false);
      toast('success', 'Coupon Applied', msg);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to apply coupon code.';
      setPortalCouponError(msg);
      toast('error', 'Invalid Coupon Code', msg);
    } finally {
      setApplyingOffer(false);
    }
  };

  const handleRemovePortalCoupon = async () => {
    if (!session?.assigned_offer || removingOffer) return;
    setRemovingOffer(true);
    setPortalCouponError(null);
    try {
      const res = await api.respondStudentPortalOffer({
        token: token.trim(),
        action: 'remove',
      });
      setSession((prev) =>
        prev
          ? {
              ...prev,
              assigned_offer: res.data?.assigned_offer ?? prev.assigned_offer,
              fee_summary: res.data?.fee_summary ?? prev.fee_summary,
            }
          : prev
      );
      setPortalCouponCode('');
      setPortalSuccessMessage(null);
      toast('info', 'Coupon Removed', res.message || 'Standard course fee has been restored.');
    } catch (err) {
      toast(
        'error',
        'Could Not Remove Coupon',
        err instanceof ApiError ? err.message : 'Unable to remove coupon right now.'
      );
    } finally {
      setRemovingOffer(false);
    }
  };

  const handleRespondAssignedOffer = async (decision: 'reject') => {
    if (!session?.assigned_offer || respondingOffer) return;
    setRespondingOffer(true);
    setPortalCouponError(null);
    try {
      const res = await api.respondStudentPortalOffer({
        token: token.trim(),
        action: decision,
        decision,
        reason: declineReason.trim() || undefined,
      });
      setSession((prev) =>
        prev
          ? {
              ...prev,
              assigned_offer: res.data?.assigned_offer ?? prev.assigned_offer,
              fee_summary: res.data?.fee_summary ?? prev.fee_summary,
            }
          : prev
      );
      setDeclinePromptOpen(false);
      setDeclineReason('');
      toast('info', 'Offer Declined', res.message || 'Your decision has been recorded with the admissions team.');
    } catch (err) {
      toast(
        'error',
        'Could Not Update Offer',
        err instanceof ApiError ? err.message : 'Unable to record your response right now.'
      );
    } finally {
      setRespondingOffer(false);
    }
  };

  const formatInr = (value: number | string | null | undefined) =>
    `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const formatPctLabel = (value: number | string | null | undefined) => {
    const num = Number(value || 0);
    return Number.isInteger(num) ? `${num}%` : `${num.toFixed(2).replace(/\.?0+$/, '')}%`;
  };

  const formatDiscountDisplay = (
    isApplied: boolean,
    discountType?: string | null,
    discountValue?: number | string | null,
    discountAmount?: number | string | null
  ) => {
    const amt = Number(discountAmount || 0);
    if (!isApplied || amt <= 0) return '₹0.00';
    if (discountType === 'Percentage' && Number(discountValue || 0) > 0) {
      return `${formatPctLabel(discountValue)} (-${formatInr(amt)})`;
    }
    return `-${formatInr(amt)}`;
  };

  const activeOriginalFee = Number(
    session?.assigned_offer?.original_total_fee ?? session?.fee_summary?.original_total_fee ?? 0
  );
  const activeOffer = session?.assigned_offer;
  const isOfferApplied = Boolean(
    activeOffer?.coupon_applied ||
      (activeOffer &&
        ['Applied', 'Accepted', 'Pending Enrolment', 'Redeemed'].includes(activeOffer.status) &&
        Number(activeOffer.discount_amount || 0) > 0)
  );
  const activeDiscountAmount = isOfferApplied ? Number(activeOffer?.discount_amount || 0) : 0;
  const activeFinalPayable = isOfferApplied
    ? Number(activeOffer?.final_payable ?? session?.fee_summary?.final_payable ?? activeOriginalFee)
    : activeOriginalFee;

  // Section 1b (Step 7): Fee Details inside Application Summary
  const renderReviewFeeDetails = () => {
    const fs = session?.fee_summary;
    const hasFeeData = activeOriginalFee > 0 || Number(fs?.course_fee || 0) > 0;
    if (!hasFeeData) return null;

    const courseFeeVal = Number(fs?.course_fee ?? activeOriginalFee);
    const regFee = Number(fs?.registration_fee || 0);
    const admFee = Number(fs?.admission_fee || 0);
    const addCharges = Number(fs?.additional_charges || 0);
    const taxPct = Number(fs?.tax_percent || 0);
    const scholarshipDisc = Number(fs?.scholarship_discount || 0);
    const otherDisc = Number(fs?.other_discount || 0);
    const manualDisc = Number(fs?.manual_discount ?? scholarshipDisc + otherDisc);
    const subTotalGross = Number(
      fs?.sub_total_gross ?? courseFeeVal + regFee + admFee + addCharges
    );
    const preCouponTaxAmt =
      taxPct > 0
        ? Math.round(Math.max(0, subTotalGross - manualDisc) * (taxPct / 100) * 100) / 100
        : Number(fs?.tax_amount || 0);

    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
          Admission &amp; Fee Details
        </div>
        <dl className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2 sm:text-sm">
          <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <dt className="text-slate-500">Program</dt>
            <dd className="font-semibold text-slate-900 sm:text-right">{enrolmentSummary?.course_name || '—'}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <dt className="text-slate-500">Standard Course Fee</dt>
            <dd className="font-mono-tabular font-semibold text-slate-900">{formatInr(courseFeeVal)}</dd>
          </div>
          {regFee > 0 && (
            <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
              <dt className="text-slate-500">Registration Fee</dt>
              <dd className="font-mono-tabular font-medium text-slate-900">{formatInr(regFee)}</dd>
            </div>
          )}
          {admFee > 0 && (
            <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
              <dt className="text-slate-500">Admission Fee</dt>
              <dd className="font-mono-tabular font-medium text-slate-900">{formatInr(admFee)}</dd>
            </div>
          )}
          {addCharges > 0 && (
            <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
              <dt className="text-slate-500">Additional Charges</dt>
              <dd className="font-mono-tabular font-medium text-slate-900">{formatInr(addCharges)}</dd>
            </div>
          )}
          {scholarshipDisc > 0 && (
            <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
              <dt className="text-slate-500">Approved Scholarship</dt>
              <dd className="font-mono-tabular font-semibold text-emerald-700">-{formatInr(scholarshipDisc)}</dd>
            </div>
          )}
          {(otherDisc > 0 || (manualDisc > 0 && scholarshipDisc === 0)) && (
            <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
              <dt className="text-slate-500">Authorized Adjustment</dt>
              <dd className="font-mono-tabular font-medium text-emerald-700">
                -{formatInr(otherDisc > 0 ? otherDisc : manualDisc)}
              </dd>
            </div>
          )}
          {preCouponTaxAmt > 0 && (
            <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
              <dt className="text-slate-500">Tax {taxPct > 0 ? `(${formatPctLabel(taxPct)})` : ''}</dt>
              <dd className="font-mono-tabular font-medium text-slate-900">{formatInr(preCouponTaxAmt)}</dd>
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 sm:col-span-2">
            <dt className="font-semibold text-slate-700">
              {manualDisc > 0 ? 'Fee After Scholarship / Adjustments (Before Coupon)' : 'Original Course / Payable Fee'}
            </dt>
            <dd className="font-mono-tabular font-bold text-slate-900">{formatInr(activeOriginalFee)}</dd>
          </div>
        </dl>
      </div>
    );
  };

  // Section 2 (Step 7): Coupon Code Section (Strictly shown ONLY when staff assigned a coupon to this student)
  const renderCouponCodeSection = () => {
    const offer = activeOffer;
    if (!offer || offer.has_assigned_coupon === false) return null;

    const statusBadge =
      offer.status === 'Redeemed' || offer.status === 'Accepted' || offer.status === 'Pending Enrolment'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : offer.status === 'Applied'
        ? 'border-sky-200 bg-sky-50 text-sky-700'
        : offer.status === 'Rejected' || offer.status === 'Revoked' || offer.status === 'Expired'
        ? 'border-rose-200 bg-rose-50 text-rose-700'
        : 'border-amber-200 bg-amber-50 text-amber-800';

    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <Tag className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 sm:text-base">
                  {isOfferApplied ? 'Applied Coupon Code' : 'Have a coupon code?'}
                </h3>
                <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadge}`}>
                  {offer.status}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                {isOfferApplied ? (
                  <>
                    <strong className="text-slate-800">{offer.coupon_name}</strong>{' '}
                    <span className="ml-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono-tabular text-[11px] text-slate-800">
                      {offer.coupon_code}
                    </span>
                  </>
                ) : (
                  <>
                    An offer has been assigned for your admission. Enter code{' '}
                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono-tabular font-semibold text-slate-800">
                      {offer.coupon_code}
                    </span>{' '}
                    and click <strong>Apply Coupon</strong> to calculate your discount.
                  </>
                )}
              </p>
              {(offer.referral_owner_name || session?.referral_attribution?.owner_name) && (
                <p className="mt-1 text-[11px] text-sky-800">
                  Referred by{' '}
                  <strong>{offer.referral_owner_name || session?.referral_attribution?.owner_name}</strong> (
                  <span className="font-mono-tabular">
                    {offer.referral_code || session?.referral_attribution?.referral_code}
                  </span>
                  )
                </p>
              )}
            </div>
          </div>

          {offer.expires_at && (
            <div className="text-xs text-slate-500">
              Valid until <strong className="text-slate-700">{formatDateOnly(offer.expires_at)}</strong>
            </div>
          )}
        </div>

        {(offer.can_apply || isOfferApplied) && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                value={portalCouponCode}
                onChange={(e) => {
                  setPortalCouponCode(e.target.value.toUpperCase());
                  if (portalCouponError) setPortalCouponError(null);
                }}
                disabled={applyingOffer || removingOffer || isOfferApplied}
                placeholder="Enter assigned coupon code"
                className="w-full sm:w-auto flex-1 sm:min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular uppercase disabled:bg-slate-100 disabled:text-slate-600"
              />
              {offer.can_apply && (
                <button
                  type="button"
                  disabled={applyingOffer || removingOffer}
                  onClick={handleApplyPortalCoupon}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {applyingOffer ? 'Applying...' : 'Apply Coupon'}
                </button>
              )}
              {isOfferApplied && offer.can_remove && (
                <button
                  type="button"
                  disabled={removingOffer || applyingOffer}
                  onClick={handleRemovePortalCoupon}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
                  {removingOffer ? 'Removing...' : 'Remove Coupon'}
                </button>
              )}
            </div>

            {portalCouponError && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{portalCouponError}</span>
              </div>
            )}

            {isOfferApplied && (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <span>
                  {portalSuccessMessage ||
                    `Coupon successfully applied. Your final payable amount is ${formatInr(activeFinalPayable)}.`}
                </span>
              </div>
            )}
          </div>
        )}

        {!isOfferApplied && offer.can_respond && offer.status !== 'Rejected' && offer.status !== 'Revoked' && offer.status !== 'Expired' && (
          <div className="border-t border-slate-100 pt-2.5">
            {!declinePromptOpen ? (
              <button
                type="button"
                disabled={respondingOffer}
                onClick={() => setDeclinePromptOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                <XCircle className="h-3.5 w-3.5" />
                Decline assigned offer (proceed with standard fee)
              </button>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label className="block text-xs font-semibold text-slate-700">
                  Optional reason for declining this offer
                </label>
                <input
                  value={declineReason}
                  onChange={(e) => setDeclineReason(e.target.value)}
                  placeholder="Optional note for admissions team..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={respondingOffer}
                    onClick={() => handleRespondAssignedOffer('reject')}
                    className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {respondingOffer ? 'Submitting...' : 'Confirm Decline'}
                  </button>
                  <button
                    type="button"
                    disabled={respondingOffer}
                    onClick={() => {
                      setDeclinePromptOpen(false);
                      setDeclineReason('');
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // Section 3 (Step 7): Updated Financial Summary
  const renderUpdatedFinancialSummary = () => {
    if (activeOriginalFee <= 0 && !activeOffer) return null;
    const taxPct = Number(session?.fee_summary?.tax_percent || 0);
    const updatedTaxAmt = Number(session?.fee_summary?.tax_amount || 0);
    const statusText = isOfferApplied
      ? activeOffer?.status === 'Redeemed'
        ? 'Redeemed on confirmed enrolment'
        : activeOffer?.status === 'Pending Enrolment'
        ? 'Pending enrolment confirmation'
        : 'Coupon applied successfully'
      : activeOffer
      ? 'No coupon applied yet'
      : 'Standard course fee';

    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Updated Financial Summary
          </div>
          {isOfferApplied && activeOffer && (
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
              Coupon Applied: {activeOffer.coupon_code}
            </span>
          )}
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {Number(session?.fee_summary?.scholarship_discount || 0) > 0
                ? 'Fee Before Coupon'
                : 'Original Fee'}
            </div>
            <div className="mt-1 font-mono-tabular text-sm font-semibold text-slate-900">
              {formatInr(activeOriginalFee)}
            </div>
            {Number(session?.fee_summary?.scholarship_discount || 0) > 0 && (
              <div className="mt-0.5 text-[11px] text-emerald-700">
                Includes -{formatInr(session?.fee_summary?.scholarship_discount)} scholarship
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
              Applied Coupon Discount
            </div>
            <div
              className={`mt-1 font-mono-tabular text-sm font-bold ${
                isOfferApplied && activeDiscountAmount > 0 ? 'text-emerald-700' : 'text-slate-600'
              }`}
            >
              {formatDiscountDisplay(
                isOfferApplied,
                activeOffer?.discount_type,
                activeOffer?.discount_value,
                activeDiscountAmount
              )}
            </div>
            <div className={`mt-0.5 text-[11px] ${isOfferApplied ? 'font-medium text-emerald-700' : 'text-slate-500'}`}>
              Status: {statusText}
            </div>
          </div>

          <div className="rounded-lg border border-slate-300 bg-white p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Final Payable Fee
            </div>
            <div className="mt-1 font-mono-tabular text-base font-bold text-slate-900">
              {formatInr(activeFinalPayable)}
            </div>
            {isOfferApplied && taxPct > 0 && (
              <div className="mt-0.5 text-[11px] text-slate-500">
                Includes {formatPctLabel(taxPct)} tax ({formatInr(updatedTaxAmt)}) after discount
              </div>
            )}
          </div>
        </div>

        {isOfferApplied && activeOffer?.offer_terms && (
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            <strong>Offer Terms:</strong> {activeOffer.offer_terms}
          </p>
        )}
        {isOfferApplied && (
          <p className="mt-2 text-[11px] text-slate-500">
            This coupon discount is locked with your application submission and officially redeemed once admissions confirms your enrolment.
          </p>
        )}
      </div>
    );
  };

  // Read-only Financial Summary shown on the Locked Confirmation view after submission
  const renderSubmittedFinancialSummary = () => {
    if (activeOriginalFee <= 0 && !activeOffer) return null;
    const offer = activeOffer;
    const statusBadge =
      offer?.status === 'Redeemed' || offer?.status === 'Accepted' || offer?.status === 'Pending Enrolment'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : offer?.status === 'Applied'
        ? 'border-sky-200 bg-sky-50 text-sky-700'
        : 'border-slate-200 bg-slate-100 text-slate-700';

    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tag className="h-4.5 w-4.5 text-emerald-700" />
            <h2 className="text-base font-bold text-slate-900">Submitted Financial &amp; Offer Summary</h2>
          </div>
          {offer && (
            <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadge}`}>
              {offer.coupon_code} · {offer.status}
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Original Fee</div>
            <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-800">
              {formatInr(activeOriginalFee)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">Applied Discount</div>
            <div className="mt-0.5 font-mono-tabular text-sm font-bold text-emerald-700">
              {formatDiscountDisplay(
                isOfferApplied,
                offer?.discount_type,
                offer?.discount_value,
                activeDiscountAmount
              )}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Final Payable Fee</div>
            <div className="mt-0.5 font-mono-tabular text-base font-bold text-slate-900">
              {formatInr(activeFinalPayable)}
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return renderShell(
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
        <RefreshCw className="mx-auto h-7 w-7 animate-spin text-[var(--crm-primary)]" />
        <h1 className="mt-4 text-lg font-bold text-slate-900">Loading Your Student Information Form</h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Verifying your secure link and loading your admission details…
        </p>
      </div>
    );
  }

  if (loadError) {
    return renderShell(
      <div className="mx-auto max-w-xl rounded-2xl border border-amber-200 bg-white p-7 shadow-xs">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" />
          <div>
            <h1 className="text-lg font-bold text-slate-900">Portal Connection Notice</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{loadError}</p>
            {loadRequestId && (
              <p className="mt-2 font-mono-tabular text-xs text-slate-500">
                Reference ID: {loadRequestId}
              </p>
            )}
            <button
              type="button"
              onClick={loadSession}
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-sm font-semibold text-[var(--crm-btn-text)] hover:opacity-95"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!session?.valid) {
    const reason = session?.reason || 'not_found';
    const heading =
      reason === 'expired'
        ? 'Registration Link Expired'
        : reason === 'revoked'
        ? 'Registration Link Revoked'
        : reason === 'disabled'
        ? 'Student Portal Currently Closed'
        : 'Invalid Registration Link';

    return renderShell(
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
            <Lock className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-slate-900">{heading}</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {session?.message || 'This student information portal link cannot be opened.'}
            </p>
            {(supportEmail || supportPhone) && (
              <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <div className="font-semibold text-slate-800">Need a new link? Contact Admissions:</div>
                <div className="mt-2 flex flex-col gap-1.5 text-slate-600">
                  {supportPhone && (
                    <a href={`tel:${supportPhone.replace(/[^+\d]/g, '')}`} className="inline-flex items-center gap-2 hover:text-slate-900">
                      <Phone className="h-4 w-4 text-[var(--crm-primary)]" />
                      {supportPhone}
                    </a>
                  )}
                  {supportEmail && (
                    <a href={`mailto:${supportEmail}`} className="inline-flex items-center gap-2 hover:text-slate-900">
                      <Mail className="h-4 w-4 text-[var(--crm-primary)]" />
                      {supportEmail}
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const enrolmentSummary = session.enrolment_summary;
  const status = submissionMeta?.status || 'Opened';

  // Read-only Confirmation State when submitted / under review / verified / rejected
  if (isLocked) {
    return renderShell(
      <div className="space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3.5">
              <div
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                  status === 'Rejected'
                    ? 'bg-rose-50 text-rose-600'
                    : status === 'Verified'
                    ? 'bg-emerald-50 text-emerald-600'
                    : 'bg-sky-50 text-sky-600'
                }`}
              >
                {status === 'Rejected' ? (
                  <AlertCircle className="h-6 w-6" />
                ) : (
                  <CheckCircle2 className="h-6 w-6" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
                    {status === 'Verified'
                      ? 'Student Information Verified'
                      : status === 'Rejected'
                      ? 'Submission Closed'
                      : 'Student Information Submitted'}
                  </h1>
                  <span className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${getStatusBadgeTone(status)}`}>
                    {status}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-slate-600">
                  {status === 'Verified'
                    ? 'Your details and documents have been verified by the admissions team.'
                    : status === 'Rejected'
                    ? 'This submission has been closed by the admissions team. Please reach out to support for assistance.'
                    : 'Thank you! Your student details and documents have been received and locked against duplicate edits while our team reviews them.'}
                </p>
              </div>
            </div>
            {photoDoc && (
              <img
                src={api.buildStudentPortalDocUrl(photoDoc.id, { token: token.trim(), inline: true })}
                alt={personal.full_name}
                className="h-20 w-20 rounded-xl border border-slate-200 object-cover"
              />
            )}
          </div>

          <div className="mt-6 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Admission Ref</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">{enrolmentSummary?.admission_number}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Course</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900">{enrolmentSummary?.course_name}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Training Mode</div>
              <div className="mt-0.5 text-sm font-medium text-slate-800">{enrolmentSummary?.training_mode}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Submitted On</div>
              <div className="mt-0.5 text-sm font-medium text-slate-800">
                {submissionMeta?.submitted_at ? formatDateTime(submissionMeta.submitted_at) : '—'}
              </div>
            </div>
          </div>
        </div>

        {renderSubmittedFinancialSummary()}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">Submitted Profile &amp; Contact</h2>
            <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-slate-500">Full Name</dt><dd className="font-medium text-slate-900">{personal.full_name || '—'}</dd></div>
              <div><dt className="text-xs text-slate-500">Date of Birth</dt><dd className="font-medium text-slate-900">{personal.date_of_birth ? formatDateOnly(personal.date_of_birth) : '—'}</dd></div>
              <div><dt className="text-xs text-slate-500">Primary Mobile</dt><dd className="font-medium text-slate-900">{personal.primary_mobile || '—'}</dd></div>
              <div><dt className="text-xs text-slate-500">Email</dt><dd className="font-medium text-slate-900 break-all">{personal.email || '—'}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Current Address</dt><dd className="font-medium text-slate-900">{[personal.current_address, personal.city, personal.state, personal.postal_code].filter(Boolean).join(', ') || '—'}</dd></div>
              <div><dt className="text-xs text-slate-500">Employment Status</dt><dd className="font-medium text-slate-900">{employment.employment_status}</dd></div>
              <div><dt className="text-xs text-slate-500">Emergency Contact</dt><dd className="font-medium text-slate-900">{emergency.contact_name ? `${emergency.contact_name} (${emergency.relationship}) — ${emergency.mobile_number}` : '—'}</dd></div>
            </dl>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">Uploaded Documents ({documents.length})</h2>
            <div className="mt-4 space-y-2.5">
              {documents.length === 0 ? (
                <p className="text-sm text-slate-500">No documents attached.</p>
              ) : (
                documents.map((doc) => (
                  <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900">{doc.doc_category}</div>
                      <div className="truncate text-xs text-slate-500">{doc.original_name} ({formatFileSize(doc.file_size)})</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          doc.verification_status === 'Approved'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : doc.verification_status === 'Rejected'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {doc.verification_status}
                      </span>
                      <a
                        href={api.buildStudentPortalDocUrl(doc.id, { token: token.trim(), inline: true })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        View
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isEmployedType = employment.employment_status === 'Employed' || employment.employment_status === 'Self-employed';

  return renderShell(
    <div className="space-y-6">
      {/* Admission Overview Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                Student Information Collection Form
              </h1>
              <span className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${getStatusBadgeTone(status)}`}>
                {status}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {portalConfig?.instructions_text || 'Please complete your academic, employment, and identity details for enrolment verification.'}
            </p>
          </div>
          {submissionMeta?.expires_at && (
            <div className="shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <Clock className="h-3.5 w-3.5 text-[var(--crm-primary)]" />
                Link Valid Until
              </div>
              <div className="mt-0.5">{formatDateTime(submissionMeta.expires_at)}</div>
            </div>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-2 md:grid-cols-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Admission Ref</div>
            <div className="mt-0.5 text-sm font-bold text-slate-900">{enrolmentSummary?.admission_number}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Enrolled Course</div>
            <div className="mt-0.5 text-sm font-semibold text-slate-900">{enrolmentSummary?.course_name}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Mode / Batch</div>
            <div className="mt-0.5 text-sm font-medium text-slate-800">
              {enrolmentSummary?.training_mode}
              {enrolmentSummary?.batch_name ? ` · ${enrolmentSummary.batch_name}` : ''}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Admission Date</div>
            <div className="mt-0.5 text-sm font-medium text-slate-800">
              {enrolmentSummary?.admission_date ? formatDateOnly(enrolmentSummary.admission_date) : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Correction Required Banner */}
      {isCorrectionMode && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950 shadow-xs">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold">Corrections Requested by Admissions Team</div>
              {submissionMeta?.correction_note && (
                <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-amber-900">
                  {submissionMeta.correction_note}
                </p>
              )}
              <div className="mt-2.5 flex flex-wrap gap-2 text-xs">
                {correctionFields.length > 0 && (
                  <span className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-900">
                    Editable Sections/Fields: {correctionFields.join(', ')}
                  </span>
                )}
                {correctionDocs.length > 0 && (
                  <span className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-900">
                    Documents to Update: {correctionDocs.join(', ')}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Stepper Bar */}
      <nav aria-label="Registration steps" className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs sm:p-4">
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {STEPS.map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            const visited = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => handleStepChange(s.id)}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center transition sm:flex-row sm:gap-2 sm:px-2.5 ${
                  active
                    ? 'border-[var(--crm-primary)] bg-blue-50/70 text-[var(--crm-primary)] shadow-2xs'
                    : visited
                    ? 'border-emerald-200 bg-emerald-50/60 text-emerald-700 hover:bg-emerald-50'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="hidden text-xs font-semibold lg:inline">{s.short}</span>
                <span className="text-[11px] font-semibold lg:hidden">{s.id}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
          <div className="font-semibold text-slate-800">
            Step {step} of 7: {STEPS[step - 1]?.title}
          </div>
          <div>{draftSavedLabel ? `Last draft saved: ${draftSavedLabel}` : 'Draft not saved yet'}</div>
        </div>
      </nav>

      {/* Validation Summary Errors */}
      {formErrors.length > 0 && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <div className="text-sm font-bold">Please fix the following before final submission:</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs sm:text-sm">
                {formErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Main Step Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7">
        {/* STEP 1: PERSONAL INFORMATION */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">1. Personal Information</h2>
                <p className="text-xs text-slate-500 sm:text-sm">
                  Verify your pre-filled name and complete your personal identity details.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {photoDoc ? (
                  <img
                    src={api.buildStudentPortalDocUrl(photoDoc.id, { token: token.trim(), inline: true })}
                    alt="Student photograph"
                    className="h-14 w-14 rounded-xl border border-slate-200 object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-slate-400">
                    <User className="h-6 w-6" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => handleStepChange(6)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {photoDoc ? 'Change Photo' : 'Upload Photo'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Full Name {isFieldRequired('full_name') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="text"
                  value={personal.full_name}
                  disabled={!isFieldEditable('personal', 'full_name')}
                  onChange={(e) => setPersonal((p) => ({ ...p, full_name: e.target.value }))}
                  placeholder="Enter your full name as on official documents"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Date of Birth {isFieldRequired('date_of_birth') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="date"
                  value={personal.date_of_birth}
                  disabled={!isFieldEditable('personal', 'date_of_birth')}
                  onChange={(e) => setPersonal((p) => ({ ...p, date_of_birth: e.target.value }))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              {portalConfig?.show_gender_field !== false && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Gender {isFieldRequired('gender') && <span className="text-rose-600">*</span>}
                  </label>
                  <select
                    value={personal.gender}
                    disabled={!isFieldEditable('personal', 'gender')}
                    onChange={(e) => setPersonal((p) => ({ ...p, gender: e.target.value }))}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">Select gender</option>
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Non-binary">Non-binary</option>
                    <option value="Prefer not to say">Prefer not to say</option>
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Nationality {isFieldRequired('nationality') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="text"
                  value={personal.nationality}
                  disabled={!isFieldEditable('personal', 'nationality')}
                  onChange={(e) => setPersonal((p) => ({ ...p, nationality: e.target.value }))}
                  placeholder="e.g., Indian"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Preferred Language {isFieldRequired('preferred_language') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="text"
                  value={personal.preferred_language}
                  disabled={!isFieldEditable('personal', 'preferred_language')}
                  onChange={(e) => setPersonal((p) => ({ ...p, preferred_language: e.target.value }))}
                  placeholder="e.g., English, Hindi, Tamil"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: CONTACT & ADDRESS */}
        {step === 2 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-lg font-bold text-slate-900">2. Contact &amp; Address Details</h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Provide accurate contact details and residential address for official correspondence.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Primary Mobile Number {isFieldRequired('primary_mobile') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="tel"
                  value={personal.primary_mobile}
                  disabled={!isFieldEditable('contact', 'primary_mobile')}
                  onChange={(e) => setPersonal((p) => ({ ...p, primary_mobile: e.target.value }))}
                  placeholder="+91 98765 43210"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Alternate Phone Number {isFieldRequired('alternate_mobile') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="tel"
                  value={personal.alternate_mobile}
                  disabled={!isFieldEditable('contact', 'alternate_mobile')}
                  onChange={(e) => setPersonal((p) => ({ ...p, alternate_mobile: e.target.value }))}
                  placeholder="Optional alternate phone"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Email Address {isFieldRequired('email') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="email"
                  value={personal.email}
                  disabled={!isFieldEditable('contact', 'email')}
                  onChange={(e) => setPersonal((p) => ({ ...p, email: e.target.value }))}
                  placeholder="student@example.com"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Current Residential Address {isFieldRequired('current_address') && <span className="text-rose-600">*</span>}
                </label>
                <textarea
                  rows={3}
                  value={personal.current_address}
                  disabled={!isFieldEditable('contact', 'current_address')}
                  onChange={(e) => {
                    const nextAddr = e.target.value;
                    setPersonal((p) => ({
                      ...p,
                      current_address: nextAddr,
                      permanent_address:
                        sameAsCurrentAddress && isFieldEditable('contact', 'permanent_address')
                          ? nextAddr
                          : p.permanent_address,
                    }));
                  }}
                  placeholder="House/Flat No., Street, Area, Landmark"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Permanent Address {isFieldRequired('permanent_address') && <span className="text-rose-600">*</span>}
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
                    <input
                      type="checkbox"
                      checked={sameAsCurrentAddress}
                      disabled={!isFieldEditable('contact', 'permanent_address')}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSameAsCurrentAddress(checked);
                        if (checked) {
                          setPersonal((p) => ({ ...p, permanent_address: p.current_address }));
                        }
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-[var(--crm-primary)]"
                    />
                    Same as Current Address
                  </label>
                </div>
                <textarea
                  rows={3}
                  value={personal.permanent_address}
                  disabled={!isFieldEditable('contact', 'permanent_address') || sameAsCurrentAddress}
                  onChange={(e) => setPersonal((p) => ({ ...p, permanent_address: e.target.value }))}
                  placeholder="Permanent home address"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  City {isFieldRequired('city') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="text"
                  value={personal.city}
                  disabled={!isFieldEditable('contact', 'city')}
                  onChange={(e) => setPersonal((p) => ({ ...p, city: e.target.value }))}
                  placeholder="City"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    State {isFieldRequired('state') && <span className="text-rose-600">*</span>}
                  </label>
                  <input
                    type="text"
                    value={personal.state}
                    disabled={!isFieldEditable('contact', 'state')}
                    onChange={(e) => setPersonal((p) => ({ ...p, state: e.target.value }))}
                    placeholder="State / Province"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Postal Code {isFieldRequired('postal_code') && <span className="text-rose-600">*</span>}
                  </label>
                  <input
                    type="text"
                    value={personal.postal_code}
                    disabled={!isFieldEditable('contact', 'postal_code')}
                    onChange={(e) => setPersonal((p) => ({ ...p, postal_code: e.target.value }))}
                    placeholder="PIN / ZIP"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: EDUCATION RECORDS */}
        {step === 3 && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  3. Education Details {isFieldRequired('education_records') && <span className="text-rose-600">*</span>}
                </h2>
                <p className="text-xs text-slate-500 sm:text-sm">
                  Add your academic qualifications starting with your highest or most recent qualification.
                </p>
              </div>
              {isSectionEditable('education', ['education_records']) && education.length < 12 && (
                <button
                  type="button"
                  onClick={() => setEducation((prev) => [...prev, EMPTY_EDUCATION_ROW()])}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--crm-primary)] bg-blue-50/70 px-4 py-2 text-xs font-semibold text-[var(--crm-primary)] hover:bg-blue-100/70"
                >
                  <Plus className="h-4 w-4" />
                  Add Qualification
                </button>
              )}
            </div>

            <div className="space-y-4">
              {education.map((rec, idx) => {
                const eduEditable = isSectionEditable('education', ['education_records']);
                return (
                  <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                        <BookOpen className="h-4 w-4 text-[var(--crm-primary)]" />
                        Qualification #{idx + 1}
                      </div>
                      {eduEditable && education.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setEducation((prev) => prev.filter((_, i) => i !== idx))}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Highest Qualification / Level <span className="text-rose-600">*</span>
                        </label>
                        <input
                          type="text"
                          list="qualification-suggestions"
                          value={rec.qualification}
                          disabled={!eduEditable}
                          onChange={(e) =>
                            setEducation((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, qualification: e.target.value } : row))
                            )
                          }
                          placeholder="e.g., Bachelor's Degree (B.Tech / B.Sc)"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Course / Stream / Specialization
                        </label>
                        <input
                          type="text"
                          value={rec.course_specialization}
                          disabled={!eduEditable}
                          onChange={(e) =>
                            setEducation((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, course_specialization: e.target.value } : row
                              )
                            )
                          }
                          placeholder="e.g., Computer Science, Commerce"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Institution / College / School <span className="text-rose-600">*</span>
                        </label>
                        <input
                          type="text"
                          value={rec.institution_college}
                          disabled={!eduEditable}
                          onChange={(e) =>
                            setEducation((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, institution_college: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Institution or School Name"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          University / Examination Board <span className="text-rose-600">*</span>
                        </label>
                        <input
                          type="text"
                          value={rec.university_board}
                          disabled={!eduEditable}
                          onChange={(e) =>
                            setEducation((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, university_board: e.target.value } : row))
                            )
                          }
                          placeholder="e.g., VTU, CBSE, Anna University"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">Year of Passing</label>
                        <input
                          type="number"
                          min={1950}
                          max={new Date().getFullYear() + 6}
                          value={rec.year_of_passing ?? ''}
                          disabled={!eduEditable}
                          onChange={(e) =>
                            setEducation((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, year_of_passing: e.target.value } : row))
                            )
                          }
                          placeholder="e.g., 2024"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Percentage / CGPA / Grade
                        </label>
                        <input
                          type="text"
                          value={rec.score_percentage}
                          disabled={!eduEditable}
                          onChange={(e) =>
                            setEducation((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, score_percentage: e.target.value } : row))
                            )
                          }
                          placeholder="e.g., 84.5% or 8.6 CGPA"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
              <datalist id="qualification-suggestions">
                {QUALIFICATION_SUGGESTIONS.map((q) => (
                  <option key={q} value={q} />
                ))}
              </datalist>
            </div>
          </div>
        )}

        {/* STEP 4: EMPLOYMENT DETAILS */}
        {step === 4 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-lg font-bold text-slate-900">
                4. Employment Details {isFieldRequired('employment_status') && <span className="text-rose-600">*</span>}
              </h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Select your current professional status. Work experience fields appear automatically if employed.
              </p>
            </div>

            <div>
              <label className="mb-2 block text-xs font-semibold text-slate-700">Current Employment Status</label>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                {EMPLOYMENT_STATUSES.map((opt) => {
                  const selected = employment.employment_status === opt;
                  const editable = isSectionEditable('employment', ['employment_status']);
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={!editable}
                      onClick={() => setEmployment((prev) => ({ ...prev, employment_status: opt }))}
                      className={`min-h-[44px] rounded-xl border px-3 py-2.5 text-xs font-semibold transition text-left sm:text-center ${
                        selected
                          ? 'border-[var(--crm-primary)] bg-blue-50/70 text-[var(--crm-primary)]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      } disabled:opacity-60`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>

            {isEmployedType ? (
              <div className="space-y-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <Building2 className="h-4 w-4 text-[var(--crm-primary)]" />
                  Current Organization &amp; Experience
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Company / Organization Name <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={employment.company_name}
                      disabled={!isFieldEditable('employment', 'company_name')}
                      onChange={(e) => setEmployment((p) => ({ ...p, company_name: e.target.value }))}
                      placeholder="Organization or Business Name"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Job Role / Designation <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={employment.job_designation}
                      disabled={!isFieldEditable('employment', 'job_designation')}
                      onChange={(e) => setEmployment((p) => ({ ...p, job_designation: e.target.value }))}
                      placeholder="e.g., Software Engineer, Analyst"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Industry / Domain</label>
                    <input
                      type="text"
                      value={employment.industry}
                      disabled={!isFieldEditable('employment', 'industry')}
                      onChange={(e) => setEmployment((p) => ({ ...p, industry: e.target.value }))}
                      placeholder="e.g., IT Services, Finance, Healthcare"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">Total Experience</label>
                      <input
                        type="text"
                        value={employment.total_experience}
                        disabled={!isFieldEditable('employment', 'total_experience')}
                        onChange={(e) => setEmployment((p) => ({ ...p, total_experience: e.target.value }))}
                        placeholder="e.g., 3.5 Years"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">Current Role Exp.</label>
                      <input
                        type="text"
                        value={employment.current_experience}
                        disabled={!isFieldEditable('employment', 'current_experience')}
                        onChange={(e) => setEmployment((p) => ({ ...p, current_experience: e.target.value }))}
                        placeholder="e.g., 1.5 Years"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Previous Employment History */}
                <div className="border-t border-slate-200 pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-700">Previous Employment History (Optional)</div>
                    {isSectionEditable('employment', ['employment_status']) &&
                      employment.previous_employment.length < 6 && (
                        <button
                          type="button"
                          onClick={() =>
                            setEmployment((p) => ({
                              ...p,
                              previous_employment: [
                                ...p.previous_employment,
                                { company_name: '', designation: '', duration: '' },
                              ],
                            }))
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Previous Role
                        </button>
                      )}
                  </div>
                  {employment.previous_employment.length > 0 && (
                    <div className="mt-3 space-y-2.5">
                      {employment.previous_employment.map((pj, idx) => (
                        <div key={idx} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-7">
                          <input
                            type="text"
                            placeholder="Company"
                            value={pj.company_name}
                            disabled={!isSectionEditable('employment', ['employment_status'])}
                            onChange={(e) =>
                              setEmployment((p) => ({
                                ...p,
                                previous_employment: p.previous_employment.map((item, i) =>
                                  i === idx ? { ...item, company_name: e.target.value } : item
                                ),
                              }))
                            }
                            className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Designation"
                            value={pj.designation}
                            disabled={!isSectionEditable('employment', ['employment_status'])}
                            onChange={(e) =>
                              setEmployment((p) => ({
                                ...p,
                                previous_employment: p.previous_employment.map((item, i) =>
                                  i === idx ? { ...item, designation: e.target.value } : item
                                ),
                              }))
                            }
                            className="sm:col-span-2 min-h-[40px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                          />
                          <div className="sm:col-span-2 flex items-center gap-1.5">
                            <input
                              type="text"
                              placeholder="Duration"
                              value={pj.duration}
                              disabled={!isSectionEditable('employment', ['employment_status'])}
                              onChange={(e) =>
                                setEmployment((p) => ({
                                  ...p,
                                  previous_employment: p.previous_employment.map((item, i) =>
                                    i === idx ? { ...item, duration: e.target.value } : item
                                  ),
                                }))
                              }
                              className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                            />
                            {isSectionEditable('employment', ['employment_status']) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEmployment((p) => ({
                                    ...p,
                                    previous_employment: p.previous_employment.filter((_, i) => i !== idx),
                                  }))
                                }
                                aria-label="Remove previous job"
                                className="rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"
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
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                No employment details are required for <strong className="text-slate-800">{employment.employment_status}</strong>. You may proceed to Emergency Contact.
              </div>
            )}
          </div>
        )}

        {/* STEP 5: EMERGENCY CONTACT */}
        {step === 5 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-lg font-bold text-slate-900">5. Emergency Contact Information</h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Provide details of a parent, guardian, or family contact reachable during emergencies.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Contact Person Name {isFieldRequired('emergency_contact_name') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="text"
                  value={emergency.contact_name}
                  disabled={!isFieldEditable('emergency', 'emergency_contact_name')}
                  onChange={(e) => setEmergency((em) => ({ ...em, contact_name: e.target.value }))}
                  placeholder="Parent / Guardian / Spouse Full Name"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Relationship {isFieldRequired('emergency_relationship') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="text"
                  value={emergency.relationship}
                  disabled={!isFieldEditable('emergency', 'emergency_relationship')}
                  onChange={(e) => setEmergency((em) => ({ ...em, relationship: e.target.value }))}
                  placeholder="e.g., Father, Mother, Spouse, Sibling"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Emergency Mobile Number {isFieldRequired('emergency_mobile') && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="tel"
                  value={emergency.mobile_number}
                  disabled={!isFieldEditable('emergency', 'emergency_mobile')}
                  onChange={(e) => setEmergency((em) => ({ ...em, mobile_number: e.target.value }))}
                  placeholder="+91 98765 43210"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Alternate Emergency Contact (Optional)
                </label>
                <input
                  type="tel"
                  value={emergency.alternate_contact}
                  disabled={!isFieldEditable('emergency', 'emergency_alternate')}
                  onChange={(e) => setEmergency((em) => ({ ...em, alternate_contact: e.target.value }))}
                  placeholder="Optional landline or secondary mobile"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 6: DOCUMENT UPLOADS */}
        {step === 6 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-lg font-bold text-slate-900">6. Document Upload &amp; Verification</h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Upload clear scans or photos (JPG, JPEG, PNG, WebP, or PDF up to 10 MB per file). Required categories are marked below.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {docCategories.map((cat) => {
                const isReq = mandatoryDocs.includes(cat);
                const catDocs = documents.filter((d) => d.doc_category === cat);
                const canUploadHere = isCategoryUploadable(cat);
                const isUploading = uploadingCategory === cat;
                const acceptStr = cat === 'Student Photograph' ? '.jpg,.jpeg,.png,.webp' : '.jpg,.jpeg,.png,.webp,.pdf';
                const hasApprovedOrPending = catDocs.some((d) => d.verification_status !== 'Rejected');

                return (
                  <div
                    key={cat}
                    className={`flex flex-col justify-between rounded-xl border p-4 ${
                      isReq && !hasApprovedOrPending
                        ? 'border-amber-200 bg-amber-50/30'
                        : 'border-slate-200 bg-slate-50/50'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            {cat}{' '}
                            {isReq ? (
                              <span className="ml-1 inline-flex rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-700 border border-rose-200">
                                Required
                              </span>
                            ) : (
                              <span className="ml-1 inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                                Optional
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            {DOC_CATEGORY_HINTS[cat] || 'PDF or Image file (max 10 MB).'}
                          </p>
                        </div>
                      </div>

                      {catDocs.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {catDocs.map((doc) => {
                            const isImg = doc.mime_type.startsWith('image/');
                            const canModify =
                              canUploadHere &&
                              (portalConfig?.allow_doc_replace_before_submit !== false ||
                                isCorrectionMode ||
                                doc.verification_status === 'Rejected');
                            return (
                              <div key={doc.id} className="rounded-lg border border-slate-200 bg-white p-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                    {isImg ? (
                                      <img
                                        src={api.buildStudentPortalDocUrl(doc.id, { token: token.trim(), inline: true })}
                                        alt={doc.original_name}
                                        className="h-10 w-10 shrink-0 rounded-md border border-slate-200 object-cover"
                                      />
                                    ) : (
                                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600">
                                        <FileText className="h-5 w-5" />
                                      </div>
                                    )}
                                    <div className="min-w-0">
                                      <div className="truncate text-xs font-semibold text-slate-800">{doc.original_name}</div>
                                      <div className="text-[11px] text-slate-500">{formatFileSize(doc.file_size)}</div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <a
                                      href={api.buildStudentPortalDocUrl(doc.id, { token: token.trim(), inline: true })}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                    >
                                      View
                                    </a>
                                    {canModify && (
                                      <button
                                        type="button"
                                        disabled={deletingDocId === doc.id}
                                        onClick={() => handleDeleteDocument(doc)}
                                        aria-label="Remove document"
                                        className="rounded-md border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {doc.verification_status === 'Rejected' && (
                                  <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                                    <strong>Rejected:</strong> {doc.rejection_reason || 'Please upload a clearer replacement file.'}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="mt-4">
                      <input
                        ref={(el) => {
                          fileInputRefs.current[cat] = el;
                        }}
                        type="file"
                        accept={acceptStr}
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          e.target.value = '';
                          handleFileSelected(cat, file, 0);
                        }}
                      />
                      {canUploadHere ? (
                        <button
                          type="button"
                          disabled={isUploading}
                          onClick={() => fileInputRefs.current[cat]?.click()}
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60"
                        >
                          {isUploading ? (
                            <>
                              <RefreshCw className="h-4 w-4 animate-spin text-[var(--crm-primary)]" />
                              Uploading…
                            </>
                          ) : (
                            <>
                              <Upload className="h-4 w-4 text-[var(--crm-primary)]" />
                              {cat === 'Student Photograph' && catDocs.length > 0
                                ? 'Replace Photograph'
                                : catDocs.length > 0
                                ? `Add Another ${cat}`
                                : `Upload ${cat}`}
                            </>
                          )}
                        </button>
                      ) : (
                        <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-center text-xs text-slate-500">
                          Locked during targeted correction
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 7: REVIEW & FINAL SUBMIT */}
        {step === 7 && (
          <div className="space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h2 className="text-lg font-bold text-slate-900">7. Review, Declaration &amp; Final Submit</h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Please double-check all your details below before submitting. Once submitted, duplicate submissions are prevented.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-600">Personal &amp; Contact</div>
                  <button
                    type="button"
                    onClick={() => handleStepChange(1)}
                    className="text-xs font-semibold text-[var(--crm-primary)] hover:underline"
                  >
                    Edit
                  </button>
                </div>
                <dl className="mt-3 space-y-1.5 text-xs sm:text-sm">
                  <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-500">Full Name</dt><dd className="font-semibold text-slate-900 sm:text-right">{personal.full_name || '—'}</dd></div>
                  <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-500">Date of Birth</dt><dd className="font-medium text-slate-900">{personal.date_of_birth || '—'}</dd></div>
                  {portalConfig?.show_gender_field !== false && (
                    <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-500">Gender</dt><dd className="font-medium text-slate-900">{personal.gender || '—'}</dd></div>
                  )}
                  <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-500">Mobile</dt><dd className="font-medium text-slate-900">{personal.primary_mobile || '—'}</dd></div>
                  <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-500">Email</dt><dd className="font-medium text-slate-900 break-all sm:text-right">{personal.email || '—'}</dd></div>
                  <div className="pt-1 text-slate-700">
                    <span className="text-slate-500">Address: </span>
                    {[personal.current_address, personal.city, personal.state, personal.postal_code].filter(Boolean).join(', ') || '—'}
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-600">Education &amp; Employment</div>
                  <button
                    type="button"
                    onClick={() => handleStepChange(3)}
                    className="text-xs font-semibold text-[var(--crm-primary)] hover:underline"
                  >
                    Edit
                  </button>
                </div>
                <div className="mt-3 space-y-2 text-xs sm:text-sm">
                  {education
                    .filter((e) => e.qualification.trim() || e.institution_college.trim())
                    .map((ed, i) => (
                      <div key={i} className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <div className="font-semibold text-slate-900">
                          {ed.qualification} {ed.course_specialization ? `— ${ed.course_specialization}` : ''}
                        </div>
                        <div className="text-xs text-slate-500">
                          {ed.institution_college} ({ed.university_board}) {ed.year_of_passing ? `· ${ed.year_of_passing}` : ''}
                          {ed.score_percentage ? ` · ${ed.score_percentage}` : ''}
                        </div>
                      </div>
                    ))}
                  <div className="pt-1 text-slate-700">
                    <span className="text-slate-500">Employment: </span>
                    <strong>{employment.employment_status}</strong>
                    {isEmployedType && employment.company_name ? ` — ${employment.job_designation} at ${employment.company_name}` : ''}
                  </div>
                  <div className="text-slate-700">
                    <span className="text-slate-500">Emergency Contact: </span>
                    {emergency.contact_name ? `${emergency.contact_name} (${emergency.relationship}) — ${emergency.mobile_number}` : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Mandatory Document Checklist */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-600">Document Checklist ({documents.length} uploaded)</div>
                <button
                  type="button"
                  onClick={() => handleStepChange(6)}
                  className="text-xs font-semibold text-[var(--crm-primary)] hover:underline"
                >
                  Manage Uploads
                </button>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {docCategories.map((cat) => {
                  const isReq = mandatoryDocs.includes(cat);
                  const validDocs = documents.filter((d) => d.doc_category === cat && d.verification_status !== 'Rejected');
                  const ok = validDocs.length > 0;
                  return (
                    <div
                      key={cat}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                        ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : isReq
                          ? 'border-rose-200 bg-rose-50 text-rose-800'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <span className="font-semibold">{cat}</span>
                      <span>{ok ? `${validDocs.length} ready` : isReq ? 'Missing' : 'Optional'}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 1b. Fee Details */}
            {renderReviewFeeDetails()}

            {/* 2. Coupon Code Section */}
            {renderCouponCodeSection()}

            {/* 3. Updated Financial Summary */}
            {renderUpdatedFinancialSummary()}

            {/* 4. Final Acceptance Checkbox & Privacy Notice */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Final Acceptance &amp; Privacy Notice
              </div>
              <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-600 sm:text-sm">
                {portalConfig?.privacy_notice_text}
              </p>
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-[var(--crm-primary)]"
                />
                <span className="text-xs font-medium leading-relaxed text-slate-800 sm:text-sm">
                  I hereby declare that all details and documents provided above are accurate and authentic, and I consent to {instituteName} verifying and storing these records for academic admission purposes.
                  {activeOriginalFee > 0 && (
                    <>
                      {' '}
                      I confirm the reviewed Final Payable Fee of{' '}
                      <strong className="font-mono-tabular text-slate-900">{formatInr(activeFinalPayable)}</strong>
                      {isOfferApplied && activeOffer ? ` (with coupon ${activeOffer.coupon_code} applied)` : ''}.
                    </>
                  )}
                </span>
              </label>
            </div>
          </div>
        )}

        {/* Footer Actions Bar */}
        <div className="mt-8 flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            {step > 1 && (
              <button
                type="button"
                onClick={() => handleStepChange(step - 1)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Previous
              </button>
            )}
            <button
              type="button"
              disabled={savingDraft || submitting}
              onClick={() => handleSave('draft', step)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {savingDraft ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Draft
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {step < 7 ? (
              <button
                type="button"
                onClick={() => handleStepChange(step + 1)}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--crm-btn-bg)] px-6 py-2.5 text-sm font-semibold text-[var(--crm-btn-text)] shadow-xs hover:opacity-95 sm:w-auto"
              >
                Next Step
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting || savingDraft}
                onClick={() => handleSave('submit', 7)}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60 sm:w-auto"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Submitting…
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    Submit Application
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
