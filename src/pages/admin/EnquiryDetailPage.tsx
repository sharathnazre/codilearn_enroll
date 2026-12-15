import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Award, CalendarPlus, MessageSquarePlus, Save } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { EnquiryDetail, EnquiryStatus } from '../../types/crm';
import { formatDateOnly, formatDateTime, INTERACTION_TYPES } from '../../utils/validation';

interface EnquiryDetailPageProps {
  enquiryId: number;
}

export const EnquiryDetailPage: React.FC<EnquiryDetailPageProps> = ({ enquiryId }) => {
  const { navigate, hasPermission, toast } = useApp();
  const [enquiry, setEnquiry] = useState<EnquiryDetail | null>(null);
  const [statuses, setStatuses] = useState<EnquiryStatus[]>([]);
  const [counsellors, setCounsellors] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
      const [eRes, stRes, uRes] = await Promise.all([
        api.viewEnquiry(enquiryId),
        api.listStatuses().catch(() => null),
        api.listUsers(true).catch(() => null),
      ]);
      setEnquiry(eRes.data);
      setAdmCourse(eRes.data?.interests?.[0]?.interest_label || '');
      if (stRes?.data) setStatuses(stRes.data.statuses || []);
      if (uRes?.data) setCounsellors(uRes.data.users || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load enquiry details.');
    } finally {
      setLoading(false);
    }
  }, [enquiryId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleStatusChange = async (newStatus: string) => {
    if (!enquiry) return;
    try {
      await api.changeEnquiryStatus(enquiry.id, newStatus);
      toast('success', 'Status Updated', `Changed to ${newStatus}`);
      loadDetail();
    } catch (err) {
      toast('error', 'Failed', err instanceof Error ? err.message : 'Could not change status');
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
          {enquiry && !enquiry.admission && hasPermission('enquiries.convert') && (
            <button
              type="button"
              onClick={() => setConvertOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Award className="h-3.5 w-3.5" />
              Convert to Admission
            </button>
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
            {enquiry.admission && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                <div className="font-semibold">
                  Converted to Admission · Ref: <span className="font-mono-tabular">{enquiry.admission.admission_reference}</span>
                </div>
                <div className="mt-1 text-xs">
                  Course: {enquiry.admission.selected_course_name} · Converted by{' '}
                  {enquiry.admission.converted_by_name || 'Admin'} on {formatDateTime(enquiry.admission.conversion_date)}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">{enquiry.full_name}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {enquiry.profile_type} · {enquiry.profile_subtype || 'General'} · {enquiry.completion_status}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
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

          {/* Right Column: Counsellor Interactions & Follow-up Scheduling */}
          <div className="space-y-6 lg:col-span-5">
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
