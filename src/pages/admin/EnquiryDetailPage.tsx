import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CalendarPlus,
  CheckSquare,
  GraduationCap,
  Mail,
  MessageCircle,
  MessageSquarePlus,
  Play,
  Save,
  Send,
  Video,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { Course, EnquiryDetail, EnquiryStatus, MessageTemplate } from '../../types/crm';
import { formatDateOnly, formatDateTime, INTERACTION_TYPES } from '../../utils/validation';
import {
  buildCourseDetailsMessage,
  buildMailtoUrl,
  buildWhatsAppUrl,
  formatDurationMinutes,
  getPriorityBadgeClass,
  interpolateTemplate,
} from '../../utils/crmHelpers';

interface EnquiryDetailPageProps {
  enquiryId: number;
}

export const EnquiryDetailPage: React.FC<EnquiryDetailPageProps> = ({ enquiryId }) => {
  const { navigate, hasPermission, toast } = useApp();
  const [enquiry, setEnquiry] = useState<EnquiryDetail | null>(null);
  const [statuses, setStatuses] = useState<EnquiryStatus[]>([]);
  const [counsellors, setCounsellors] = useState<any[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <AdminLayout
      title={enquiry ? `${enquiry.full_name} (${enquiry.enquiry_code})` : 'Enquiry Details'}
      breadcrumb="Enquiries / Details"
      actions={
        <div className="flex items-center gap-2">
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
                  <dd className="mt-0.5 text-slate-900 dark:text-white">{enquiry.email || '—'}</dd>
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
              <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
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
                <div className="col-span-2 sm:col-span-3">
                  <dt className="text-slate-500">Landing Page / Referrer</dt>
                  <dd className="mt-0.5 break-all text-slate-600 dark:text-slate-400">
                    {enquiry.landing_page || '—'} {enquiry.referring_url ? `(Ref: ${enquiry.referring_url})` : ''}
                  </dd>
                </div>
                {enquiry.referral_attribution && (
                  <div className="col-span-2 sm:col-span-3 rounded-lg border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-900/60 dark:bg-sky-950/30">
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-300">
                      Referral Attribution (Tracking Only)
                    </dt>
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
                )}
              </dl>
            </div>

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

              <div className="grid grid-cols-2 gap-2">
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
                <div className="grid grid-cols-2 gap-2.5">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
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
              <div className="grid grid-cols-2 gap-3">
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
    </AdminLayout>
  );
};
