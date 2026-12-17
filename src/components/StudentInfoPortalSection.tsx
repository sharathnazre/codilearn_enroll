import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FileCheck2,
  FileText,
  History,
  Link2,
  Mail,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { api, ApiError } from '../services/api';
import { formatDateOnly, formatDateTime } from '../utils/validation';
import type {
  StudentInfoStatusType,
  StudentPortalBundle,
  StudentPortalDocument,
} from '../types/crm';

export function getStudentInfoStatusBadgeClass(status?: StudentInfoStatusType | string | null): string {
  switch (status) {
    case 'Verified':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'Submitted':
    case 'Under Review':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    case 'Correction Required':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'Rejected':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900';
    case 'Draft':
    case 'Opened':
    case 'Link Sent':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

const CORRECTION_SECTION_OPTIONS = [
  { key: 'personal', label: 'Personal Information (Name, DOB, Gender, Nationality)' },
  { key: 'contact', label: 'Contact & Address Details' },
  { key: 'education', label: 'Education / Academic History' },
  { key: 'employment', label: 'Employment Details' },
  { key: 'emergency', label: 'Emergency Contact Details' },
];

const DOC_CATEGORIES = [
  'Student Photograph',
  'Education Certificates',
  'Identity Proof',
  'Address Proof',
  'Resume',
  'Other Supporting Documents',
];

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface StudentInfoLinkModalProps {
  open: boolean;
  onClose: () => void;
  enrolment: {
    id: number;
    admission_number: string;
    full_name: string;
    email?: string | null;
    mobile_number: string;
    alternate_phone?: string | null;
    course_name: string;
  };
  initialPortalUrl?: string | null;
  initialExpiresAt?: string | null;
  defaultValidityDays?: number;
  onUpdated?: () => void;
}

export const StudentInfoLinkModal: React.FC<StudentInfoLinkModalProps> = ({
  open,
  onClose,
  enrolment,
  initialPortalUrl = null,
  initialExpiresAt = null,
  defaultValidityDays = 7,
  onUpdated,
}) => {
  const { toast } = useApp();
  const [portalUrl, setPortalUrl] = useState(initialPortalUrl || '');
  const [expiresAt, setExpiresAt] = useState(initialExpiresAt || '');
  const [validityDays, setValidityDays] = useState(defaultValidityDays);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Email invite state
  const [emailTo, setEmailTo] = useState(enrolment.email || '');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');

  // WhatsApp invite state
  const [waPhone, setWaPhone] = useState(enrolment.alternate_phone || enrolment.mobile_number || '');
  const [waUrl, setWaUrl] = useState('');
  const [waMessage, setWaMessage] = useState('');

  const [confirmRegen, setConfirmRegen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPortalUrl(initialPortalUrl || '');
    setExpiresAt(initialExpiresAt || '');
    setValidityDays(defaultValidityDays);
    setEmailTo(enrolment.email || '');
    setWaPhone(enrolment.alternate_phone || enrolment.mobile_number || '');
    setWaUrl('');
    setWaMessage('');
    setConfirmRegen(false);
    setCopied(false);

    if (!initialPortalUrl) {
      setBusyAction('generate');
      api
        .manageStudentInfoLink({
          enrolment_id: enrolment.id,
          action: 'generate',
          validity_days: defaultValidityDays,
        })
        .then((res) => {
          setPortalUrl(res.data?.portal_url || '');
          setExpiresAt(res.data?.expires_at || '');
          onUpdated?.();
        })
        .catch((err) => {
          toast('error', 'Link Error', err instanceof ApiError ? err.message : 'Unable to generate link.');
        })
        .finally(() => setBusyAction(null));
    }
  }, [
    defaultValidityDays,
    enrolment.alternate_phone,
    enrolment.email,
    enrolment.id,
    enrolment.mobile_number,
    initialExpiresAt,
    initialPortalUrl,
    onUpdated,
    open,
    toast,
  ]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!portalUrl) return;
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopied(true);
      toast('success', 'Link Copied', 'Private student form link copied to clipboard.');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      toast('info', 'Copy Link', 'Select and copy the URL from the box.');
    }
  };

  const handleRegenerate = async () => {
    setBusyAction('regenerate');
    try {
      const res = await api.manageStudentInfoLink({
        enrolment_id: enrolment.id,
        action: 'regenerate',
        validity_days: validityDays,
      });
      setPortalUrl(res.data?.portal_url || '');
      setExpiresAt(res.data?.expires_at || '');
      setConfirmRegen(false);
      toast('success', 'New Link Generated', 'Previous registration link has been invalidated.');
      onUpdated?.();
    } catch (err) {
      toast('error', 'Regenerate Failed', err instanceof ApiError ? err.message : 'Unable to regenerate link.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevoke = async () => {
    setBusyAction('revoke');
    try {
      await api.manageStudentInfoLink({ enrolment_id: enrolment.id, action: 'revoke' });
      setPortalUrl('');
      setExpiresAt('');
      toast('info', 'Link Revoked', 'Active student registration link has been revoked.');
      onUpdated?.();
    } catch (err) {
      toast('error', 'Revoke Failed', err instanceof ApiError ? err.message : 'Unable to revoke link.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('send_email');
    try {
      const res = await api.manageStudentInfoLink({
        enrolment_id: enrolment.id,
        action: 'send_email',
        validity_days: validityDays,
        recipient: emailTo.trim(),
        subject: emailSubject.trim() || undefined,
        message: emailBody.trim() || undefined,
      });
      if (res.data?.portal_url) setPortalUrl(res.data.portal_url);
      if (res.data?.expires_at) setExpiresAt(res.data.expires_at);
      if (res.data?.sent) {
        toast('success', 'Email Sent', res.message);
      } else {
        toast('warning', 'Email Not Sent', res.message || 'SMTP is not configured.');
      }
      onUpdated?.();
    } catch (err) {
      toast('error', 'Email Failed', err instanceof ApiError ? err.message : 'Unable to send email.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrepareWhatsApp = async () => {
    setBusyAction('log_whatsapp');
    try {
      const res = await api.manageStudentInfoLink({
        enrolment_id: enrolment.id,
        action: 'log_whatsapp',
        validity_days: validityDays,
        recipient: waPhone.trim(),
        message: waMessage.trim() || undefined,
      });
      if (res.data?.portal_url) setPortalUrl(res.data.portal_url);
      if (res.data?.expires_at) setExpiresAt(res.data.expires_at);
      setWaUrl(res.data?.whatsapp_url || '');
      if (res.data?.whatsapp_message && !waMessage) {
        setWaMessage(res.data.whatsapp_message);
      }
      toast('success', 'WhatsApp Invitation Ready', 'Click "Open WhatsApp Chat" below to send.');
      onUpdated?.();
    } catch (err) {
      toast('error', 'WhatsApp Error', err instanceof ApiError ? err.message : 'Unable to prepare message.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Send Student Information Form · {enrolment.admission_number}
            </h3>
            <p className="text-xs text-slate-500">
              {enrolment.full_name} · {enrolment.course_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* Private Link Box */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Link2 className="h-4 w-4 text-[var(--crm-primary)]" />
                Private Student Registration Link
              </div>
              {expiresAt && (
                <span className="text-[11px] text-slate-500">
                  Expires: {formatDateTime(expiresAt)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                readOnly
                value={busyAction === 'generate' ? 'Generating secure link...' : portalUrl || 'No active link'}
                className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="button"
                disabled={!portalUrl}
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-3 py-2 font-semibold text-white disabled:opacity-50"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy Link'}
              </button>
              {portalUrl && (
                <a
                  href={portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-slate-500">Validity (days):</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={validityDays}
                  onChange={(e) => setValidityDays(Math.max(1, Math.min(90, Number(e.target.value) || 7)))}
                  className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-center font-mono-tabular dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!confirmRegen ? (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmRegen(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Regenerate Link
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-900">
                    <span>Invalidate old link?</span>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleRegenerate}
                      className="font-bold text-amber-800 underline"
                    >
                      Confirm
                    </button>
                    <button type="button" onClick={() => setConfirmRegen(false)} className="text-slate-500">
                      Cancel
                    </button>
                  </div>
                )}
                {portalUrl && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleRevoke}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    Revoke
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* WhatsApp Invite */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3 dark:border-slate-800">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <MessageSquare className="h-4 w-4 text-emerald-600" />
              Send via WhatsApp
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value)}
                placeholder="WhatsApp number"
                className="rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handlePrepareWhatsApp}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busyAction === 'log_whatsapp' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  Prepare WhatsApp Invite
                </button>
                {waUrl && (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    Open WhatsApp Chat <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
            <textarea
              rows={2}
              value={waMessage}
              onChange={(e) => setWaMessage(e.target.value)}
              placeholder="Optional custom WhatsApp message (leave blank to use default Student Portal template)..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          {/* Email Invite */}
          <form onSubmit={handleSendEmail} className="rounded-xl border border-slate-200 p-4 space-y-3 dark:border-slate-800">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <Mail className="h-4 w-4 text-[var(--crm-primary)]" />
              Send via Email (SMTP)
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="email"
                required
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="Student Email Address *"
                className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Subject (leave blank for default template)"
                className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <textarea
              rows={2}
              value={emailBody}
              onChange={(e) => setEmailBody(e.target.value)}
              placeholder="Optional custom email message (leave blank to use default Student Portal email template)..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 font-semibold text-white disabled:opacity-50"
              >
                {busyAction === 'send_email' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                Send Email Invitation
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

interface StudentInfoPortalSectionProps {
  enrolment: {
    id: number;
    admission_number: string;
    full_name: string;
    email?: string | null;
    mobile_number: string;
    alternate_phone?: string | null;
    course_name: string;
  };
  studentInfo?: StudentPortalBundle;
  canManageLinks: boolean;
  canVerify: boolean;
  onRefresh: () => void;
}

export const StudentInfoPortalSection: React.FC<StudentInfoPortalSectionProps> = ({
  enrolment,
  studentInfo,
  canManageLinks,
  canVerify,
  onRefresh,
}) => {
  const { toast } = useApp();
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [remarksDraft, setRemarksDraft] = useState(studentInfo?.submission?.admin_remarks || '');
  const [savingRemarks, setSavingRemarks] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Document rejection modal state
  const [rejectDocTarget, setRejectDocTarget] = useState<StudentPortalDocument | null>(null);
  const [rejectDocReason, setRejectDocReason] = useState('');

  // Verify confirmation modal
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [approvePendingDocs, setApprovePendingDocs] = useState(true);

  // Request corrections modal
  const [correctionModalOpen, setCorrectionModalOpen] = useState(false);
  const [correctionFields, setCorrectionFields] = useState<string[]>(['personal', 'contact']);
  const [correctionDocs, setCorrectionDocs] = useState<string[]>([]);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionSendEmail, setCorrectionSendEmail] = useState(Boolean(enrolment.email));

  // Reject submission modal
  const [rejectSubOpen, setRejectSubOpen] = useState(false);
  const [rejectSubReason, setRejectSubReason] = useState('');

  useEffect(() => {
    setRemarksDraft(studentInfo?.submission?.admin_remarks || '');
  }, [studentInfo?.submission?.admin_remarks]);

  if (!studentInfo || studentInfo.migration_required) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
        Student Information Collection Portal database tables are pending migration (<code className="font-mono">v2026_12_16_0011</code>). Run database migrations in Settings → Database Diagnostics.
      </div>
    );
  }

  const status = studentInfo.status || 'Not Sent';
  const activeToken = studentInfo.active_token;
  const sub = studentInfo.submission;
  const p = studentInfo.personal;
  const edu = studentInfo.education || [];
  const emp = studentInfo.employment;
  const emg = studentInfo.emergency;
  const docs = studentInfo.documents || [];
  const photoDoc = docs.find((d) => d.doc_category === 'Student Photograph');

  const handleSaveRemarks = async () => {
    setSavingRemarks(true);
    try {
      await api.reviewStudentInfo({
        enrolment_id: enrolment.id,
        action: 'update_remarks',
        admin_remarks: remarksDraft.trim(),
      });
      toast('success', 'Verification Remarks Saved');
      onRefresh();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Unable to save remarks.');
    } finally {
      setSavingRemarks(false);
    }
  };

  const handleMarkUnderReview = async () => {
    setBusyAction('under_review');
    try {
      await api.reviewStudentInfo({ enrolment_id: enrolment.id, action: 'mark_under_review' });
      toast('success', 'Moved to Under Review');
      onRefresh();
    } catch (err) {
      toast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Unable to update status.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDocumentDecision = async (
    doc: StudentPortalDocument,
    decision: 'Approved' | 'Rejected' | 'Pending',
    reason = ''
  ) => {
    setBusyAction(`doc_${doc.id}`);
    try {
      await api.reviewStudentInfo({
        enrolment_id: enrolment.id,
        action: 'review_document',
        doc_id: doc.id,
        decision,
        rejection_reason: reason,
      });
      setRejectDocTarget(null);
      setRejectDocReason('');
      toast('success', `Document ${decision}`);
      onRefresh();
    } catch (err) {
      toast('error', 'Document Review Failed', err instanceof ApiError ? err.message : 'Unable to review document.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyAll = async () => {
    setBusyAction('verify_all');
    try {
      const res = await api.reviewStudentInfo({
        enrolment_id: enrolment.id,
        action: 'verify_all',
        approve_pending_docs: approvePendingDocs,
        admin_remarks: remarksDraft.trim(),
      });
      setVerifyModalOpen(false);
      toast('success', 'Student Verified & Synced', res.message);
      onRefresh();
    } catch (err) {
      toast('error', 'Verification Failed', err instanceof ApiError ? err.message : 'Unable to verify submission.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestCorrections = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctionNote.trim()) return;
    setBusyAction('corrections');
    try {
      const res = await api.reviewStudentInfo({
        enrolment_id: enrolment.id,
        action: 'request_corrections',
        correction_fields: correctionFields,
        correction_docs: correctionDocs,
        correction_note: correctionNote.trim(),
        send_email: correctionSendEmail,
      });
      setCorrectionModalOpen(false);
      setCorrectionNote('');
      toast('success', 'Corrections Requested', res.message);
      onRefresh();
    } catch (err) {
      toast('error', 'Correction Request Failed', err instanceof ApiError ? err.message : 'Unable to request corrections.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectSubmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectSubReason.trim()) return;
    setBusyAction('reject_sub');
    try {
      await api.reviewStudentInfo({
        enrolment_id: enrolment.id,
        action: 'reject_submission',
        reason: rejectSubReason.trim(),
      });
      setRejectSubOpen(false);
      setRejectSubReason('');
      toast('info', 'Submission Rejected');
      onRefresh();
    } catch (err) {
      toast('error', 'Reject Failed', err instanceof ApiError ? err.message : 'Unable to reject submission.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Status & Link Lifecycle Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {photoDoc && (
              <img
                src={api.buildStudentPortalDocUrl(photoDoc.id, { inline: true })}
                alt={enrolment.full_name}
                className="h-14 w-14 rounded-xl border border-slate-200 object-cover dark:border-slate-700"
              />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Student Information Collection Portal
                </h3>
                <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getStudentInfoStatusBadgeClass(status)}`}>
                  {status}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>Opened: <strong>{activeToken?.opened_count ?? studentInfo.token_history?.[0]?.opened_count ?? 0}</strong> time(s)</span>
                {sub?.draft_saved_at && <span>Draft saved: {formatDateTime(sub.draft_saved_at)}</span>}
                {sub?.submitted_at && <span>Submitted: {formatDateTime(sub.submitted_at)}</span>}
                {sub?.verified_by_name && <span>Verified by: {sub.verified_by_name}</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManageLinks && (
              <button
                type="button"
                onClick={() => setLinkModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <Send className="h-3.5 w-3.5 text-[var(--crm-primary)]" />
                {activeToken ? 'Manage / Resend Link' : 'Send Student Information Form'}
              </button>
            )}
            {canVerify && status === 'Submitted' && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleMarkUnderReview}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100"
              >
                Mark Under Review
              </button>
            )}
            {canVerify && ['Submitted', 'Under Review', 'Draft', 'Correction Required'].includes(status) && (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setCorrectionModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  <AlertTriangle className="h-3.5 w-3.5" /> Request Corrections
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setVerifyModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Verify &amp; Sync to Profile
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setRejectSubOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject
                </button>
              </>
            )}
          </div>
        </div>

        {activeToken?.portal_url && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
            <div className="min-w-0 flex-1 truncate font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
              Active Link: {activeToken.portal_url}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] text-slate-400">Expires {formatDateTime(activeToken.expires_at)}</span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(activeToken.portal_url || '');
                    toast('success', 'Link Copied');
                  } catch {
                    toast('info', 'Copy Link', activeToken.portal_url || '');
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <ClipboardCopy className="h-3 w-3" /> Copy
              </button>
            </div>
          </div>
        )}

        {sub?.status === 'Correction Required' && sub.correction_note && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <strong>Pending Student Correction:</strong> {sub.correction_note}
            {(sub.correction_fields.length > 0 || sub.correction_docs.length > 0) && (
              <div className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                Requested: {[...sub.correction_fields, ...sub.correction_docs].join(', ')}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Structured Submitted Details */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Personal, Contact &amp; Address
          </h4>
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div><dt className="text-slate-500">Full Name</dt><dd className="font-semibold text-slate-900 dark:text-white">{p.full_name || '—'}</dd></div>
            <div><dt className="text-slate-500">Date of Birth</dt><dd>{p.date_of_birth ? formatDateOnly(p.date_of_birth) : '—'}</dd></div>
            <div><dt className="text-slate-500">Gender</dt><dd>{p.gender || '—'}</dd></div>
            <div><dt className="text-slate-500">Nationality / Language</dt><dd>{[p.nationality, p.preferred_language].filter(Boolean).join(' · ') || '—'}</dd></div>
            <div><dt className="text-slate-500">Primary Mobile</dt><dd className="font-mono-tabular font-semibold">{p.primary_mobile || '—'}</dd></div>
            <div><dt className="text-slate-500">Alternate Mobile</dt><dd className="font-mono-tabular">{p.alternate_mobile || '—'}</dd></div>
            <div className="sm:col-span-2"><dt className="text-slate-500">Email</dt><dd className="break-all">{p.email || '—'}</dd></div>
            <div className="sm:col-span-2"><dt className="text-slate-500">Current Address</dt><dd className="break-words">{[p.current_address, p.city, p.state, p.postal_code].filter(Boolean).join(', ') || '—'}</dd></div>
            <div className="sm:col-span-2"><dt className="text-slate-500">Permanent Address</dt><dd className="break-words">{p.permanent_address || '—'}</dd></div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Education History ({edu.length})
            </h4>
            {edu.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">No education records submitted yet.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {edu.map((ed, i) => (
                  <div key={i} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {ed.qualification} {ed.course_specialization ? `· ${ed.course_specialization}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {ed.institution_college} ({ed.university_board}) {ed.year_of_passing ? `· ${ed.year_of_passing}` : ''}
                      {ed.score_percentage ? ` · ${ed.score_percentage}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Employment &amp; Emergency Contact
            </h4>
            <dl className="mt-2 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div><dt className="text-slate-500">Employment Status</dt><dd className="font-semibold text-slate-900 dark:text-white">{emp.employment_status}</dd></div>
              {(emp.employment_status === 'Employed' || emp.employment_status === 'Self-employed') && (
                <div>
                  <dt className="text-slate-500">Organization &amp; Role</dt>
                  <dd className="break-words">{[emp.job_designation, emp.company_name].filter(Boolean).join(' at ') || '—'}</dd>
                </div>
              )}
              {(emp.employment_status === 'Employed' || emp.employment_status === 'Self-employed') && (
                <div className="sm:col-span-2">
                  <dt className="text-slate-500">Industry &amp; Experience</dt>
                  <dd>{[emp.industry, emp.total_experience ? `Total: ${emp.total_experience}` : '', emp.current_experience ? `Current: ${emp.current_experience}` : ''].filter(Boolean).join(' · ') || '—'}</dd>
                </div>
              )}
              <div className="sm:col-span-2">
                <dt className="text-slate-500">Emergency Contact</dt>
                <dd className="font-medium text-slate-900 dark:text-white break-words">
                  {emg.contact_name
                    ? `${emg.contact_name} (${emg.relationship}) · ${emg.mobile_number}${emg.alternate_contact ? ` / ${emg.alternate_contact}` : ''}`
                    : '—'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      {/* Document Verification Vault */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Student Portal Document Verification ({docs.length})
            </h4>
            <p className="text-xs text-slate-500">
              Review each uploaded document. Approved documents are synced into the enrolment vault on final verification.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {studentInfo.portal_config.effective_mandatory_docs.map((reqCat) => {
              const ok = docs.some((d) => d.doc_category === reqCat && d.verification_status !== 'Rejected');
              return (
                <span
                  key={reqCat}
                  className={`rounded border px-2 py-0.5 font-medium ${
                    ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {reqCat}: {ok ? 'Uploaded' : 'Missing'}
                </span>
              );
            })}
          </div>
        </div>

        {docs.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">
            No documents uploaded through the Student Portal yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {docs.map((doc) => (
              <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="flex min-w-0 items-center gap-3">
                  <FileText className="h-4 w-4 shrink-0 text-[var(--crm-primary)]" />
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {doc.doc_category} · <span className="font-normal">{doc.original_name}</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatFileSize(doc.file_size)} · Uploaded {formatDateTime(doc.created_at)}
                    </div>
                    {doc.rejection_reason && (
                      <div className="mt-1 text-[11px] font-medium text-rose-600">
                        Rejection reason: {doc.rejection_reason}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                      doc.verification_status === 'Approved'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : doc.verification_status === 'Rejected'
                        ? 'border-rose-200 bg-rose-50 text-rose-700'
                        : 'border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {doc.verification_status}
                  </span>
                  <a
                    href={api.buildStudentPortalDocUrl(doc.id, { inline: true })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 font-medium text-[var(--crm-primary)] hover:bg-slate-50 dark:border-slate-700"
                  >
                    Preview <ExternalLink className="h-3 w-3" />
                  </a>
                  {canVerify && (
                    <>
                      {doc.verification_status !== 'Approved' && (
                        <button
                          type="button"
                          disabled={busyAction === `doc_${doc.id}`}
                          onClick={() => handleDocumentDecision(doc, 'Approved')}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Approve
                        </button>
                      )}
                      {doc.verification_status !== 'Rejected' && (
                        <button
                          type="button"
                          disabled={busyAction === `doc_${doc.id}`}
                          onClick={() => {
                            setRejectDocTarget(doc);
                            setRejectDocReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Internal Remarks & Audit Timeline */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
            Internal Verification Remarks
          </h4>
          <p className="text-[11px] text-slate-500">
            Strictly internal CRM notes. Students cannot view these remarks on the public portal.
          </p>
          <textarea
            rows={4}
            disabled={!canVerify}
            value={remarksDraft}
            onChange={(e) => setRemarksDraft(e.target.value)}
            placeholder="Record verification observations, discrepancy checks, or staff notes..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          {canVerify && (
            <button
              type="button"
              disabled={savingRemarks}
              onClick={handleSaveRemarks}
              className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {savingRemarks ? 'Saving...' : 'Save Verification Remarks'}
            </button>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white mb-3">
            <History className="h-4 w-4 text-[var(--crm-primary)]" />
            Student Portal Audit History
          </h4>
          {studentInfo.audit_logs.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">No portal events recorded yet.</p>
          ) : (
            <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-slate-800">
              {studentInfo.audit_logs.map((log) => (
                <div key={log.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {log.summary}
                    </span>
                    <span className="shrink-0 font-mono-tabular text-[11px] text-slate-400">
                      {formatDateTime(log.created_at)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Actor: {log.actor_type === 'student' ? 'Student' : log.actor_admin_name || 'System'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      <StudentInfoLinkModal
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        enrolment={enrolment}
        initialPortalUrl={activeToken?.portal_url}
        initialExpiresAt={activeToken?.expires_at}
        defaultValidityDays={studentInfo.portal_config.link_validity_days}
        onUpdated={onRefresh}
      />

      {rejectDocTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Reject Document · {rejectDocTarget.doc_category}
            </h4>
            <p className="mt-1 text-xs text-slate-500">{rejectDocTarget.original_name}</p>
            <textarea
              rows={3}
              required
              value={rejectDocReason}
              onChange={(e) => setRejectDocReason(e.target.value)}
              placeholder="Explain why this document is rejected (e.g., blurry scan, expired ID)..."
              className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setRejectDocTarget(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!rejectDocReason.trim() || busyAction !== null}
                onClick={() => handleDocumentDecision(rejectDocTarget, 'Rejected', rejectDocReason.trim())}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 font-semibold text-white disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {verifyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 text-xs">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <UserCheck className="h-4 w-4 text-emerald-600" />
              Verify &amp; Sync Student Submission
            </div>
            <p className="mt-2 leading-relaxed text-slate-600 dark:text-slate-300">
              Verifying marks the student submission as <strong>Verified</strong>, updates the core enrolment record&apos;s verified contact/address details (archiving original values in the audit log), and copies approved documents into the enrolment vault.
            </p>
            <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
              <input
                type="checkbox"
                checked={approvePendingDocs}
                onChange={(e) => setApprovePendingDocs(e.target.checked)}
              />
              <span>Automatically approve all Pending uploaded documents</span>
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyModalOpen(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'verify_all'}
                onClick={handleVerifyAll}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                {busyAction === 'verify_all' ? 'Verifying...' : 'Confirm & Sync'}
              </button>
            </div>
          </div>
        </div>
      )}

      {correctionModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleRequestCorrections}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 text-xs space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Request Corrections from Student
              </h4>
              <button type="button" onClick={() => setCorrectionModalOpen(false)} className="text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                Sections to Re-open for Editing
              </div>
              <div className="space-y-1.5">
                {CORRECTION_SECTION_OPTIONS.map((opt) => {
                  const checked = correctionFields.includes(opt.key);
                  return (
                    <label key={opt.key} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setCorrectionFields((prev) =>
                            checked ? prev.filter((k) => k !== opt.key) : [...prev, opt.key]
                          )
                        }
                      />
                      <span>{opt.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                Documents Requiring Re-upload (Optional)
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {DOC_CATEGORIES.map((cat) => {
                  const checked = correctionDocs.includes(cat);
                  return (
                    <label key={cat} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setCorrectionDocs((prev) =>
                            checked ? prev.filter((c) => c !== cat) : [...prev, cat]
                          )
                        }
                      />
                      <span>{cat}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-800 dark:text-slate-200 mb-1">
                Correction Instructions for Student *
              </label>
              <textarea
                rows={3}
                required
                value={correctionNote}
                onChange={(e) => setCorrectionNote(e.target.value)}
                placeholder="Describe clearly what the student needs to fix or re-upload..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            {enrolment.email && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={correctionSendEmail}
                  onChange={(e) => setCorrectionSendEmail(e.target.checked)}
                />
                <span>Send correction request email to {enrolment.email}</span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCorrectionModalOpen(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction === 'corrections'}
                className="rounded-lg bg-amber-600 px-4 py-2 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {busyAction === 'corrections' ? 'Sending...' : 'Re-open Portal for Corrections'}
              </button>
            </div>
          </form>
        </div>
      )}

      {rejectSubOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleRejectSubmission}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 text-xs space-y-3"
          >
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">Reject Student Submission</h4>
            <p className="text-slate-500">
              Rejecting locks and revokes active student tokens for this submission.
            </p>
            <textarea
              rows={3}
              required
              value={rejectSubReason}
              onChange={(e) => setRejectSubReason(e.target.value)}
              placeholder="Reason for rejecting submission (required)..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectSubOpen(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction === 'reject_sub'}
                className="rounded-lg bg-rose-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
              >
                Confirm Reject
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
