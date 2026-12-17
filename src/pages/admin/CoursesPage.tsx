import React, { useCallback, useEffect, useState } from 'react';
import {
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Paperclip,
  Plus,
  Save,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import { isSafeHttpUrl, TEMPLATE_PLACEHOLDERS } from '../../utils/crmHelpers';
import type { Course, CourseAttachment, CourseCategory, EnquiryStatus } from '../../types/crm';

interface ExtraLinkItem {
  label: string;
  url: string;
}

function parseExtraLinks(raw?: string | null): ExtraLinkItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.url === 'string' && x.url.trim() !== '')
      .map((x) => ({ label: String(x.label || x.url), url: String(x.url) }));
  } catch {
    return [];
  }
}

export const CoursesPage: React.FC = () => {
  const { hasPermission, toast, refreshPublicBundle, navigate } = useApp();
  const [tab, setTab] = useState<'courses' | 'categories' | 'statuses'>('courses');
  const [courses, setCourses] = useState<Course[]>([]);
  const [categories, setCategories] = useState<CourseCategory[]>([]);
  const [statuses, setStatuses] = useState<EnquiryStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Course form (with curriculum, batch dates, WhatsApp/email templates, extra links)
  const [courseForm, setCourseForm] = useState({
    id: 0,
    name: '',
    category_id: 0,
    code: '',
    short_description: '',
    duration: '12 Weeks',
    batch_dates: '',
    training_mode: 'Hybrid' as 'Online' | 'Offline' | 'Hybrid',
    fee_amount: '',
    curriculum: '',
    whatsapp_template: '',
    email_template: '',
    extra_links: [] as ExtraLinkItem[],
    is_active: true,
  });
  const [newExtraLabel, setNewExtraLabel] = useState('');
  const [newExtraUrl, setNewExtraUrl] = useState('');

  // Course Attachments modal
  const [attachmentsCourse, setAttachmentsCourse] = useState<Course | null>(null);
  const [attachmentsList, setAttachmentsList] = useState<CourseAttachment[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(false);
  const [attachmentsMigrationNeeded, setAttachmentsMigrationNeeded] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [savingLink, setSavingLink] = useState(false);

  // New Category form
  const [catName, setCatName] = useState('');
  const [catOrder, setCatOrder] = useState(25);

  // New Status form
  const [statusName, setStatusName] = useState('');
  const [statusColor, setStatusColor] = useState('#1d4ed8');
  const [statusOrder, setStatusOrder] = useState(10);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, stRes] = await Promise.all([
        api.listCourses(true),
        api.listStatuses(),
      ]);
      setCourses(cRes.data.courses || []);
      setCategories(cRes.data.categories || []);
      setStatuses(stRes.data.statuses || []);
      if (cRes.data.categories?.[0] && courseForm.category_id === 0) {
        setCourseForm((prev) => ({ ...prev, category_id: cRes.data.categories[0].id }));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load courses and statuses.');
    } finally {
      setLoading(false);
    }
  }, [courseForm.category_id]);

  useEffect(() => {
    load();
  }, [load]);

  const resetCourseForm = () => {
    setCourseForm({
      id: 0,
      name: '',
      category_id: categories[0]?.id || 0,
      code: '',
      short_description: '',
      duration: '12 Weeks',
      batch_dates: '',
      training_mode: 'Hybrid',
      fee_amount: '',
      curriculum: '',
      whatsapp_template: '',
      email_template: '',
      extra_links: [],
      is_active: true,
    });
    setNewExtraLabel('');
    setNewExtraUrl('');
  };

  const handleAddExtraLinkToForm = () => {
    const trimmedUrl = newExtraUrl.trim();
    if (!isSafeHttpUrl(trimmedUrl)) {
      toast('error', 'Invalid URL', 'Enter a valid http:// or https:// resource link.');
      return;
    }
    setCourseForm((prev) => ({
      ...prev,
      extra_links: [
        ...prev.extra_links,
        { label: newExtraLabel.trim() || trimmedUrl, url: trimmedUrl },
      ],
    }));
    setNewExtraLabel('');
    setNewExtraUrl('');
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...courseForm,
        extra_links: courseForm.extra_links,
      };
      if (courseForm.id > 0) {
        await api.updateCourse(payload);
        toast('success', 'Course Updated');
      } else {
        await api.createCourse(payload);
        toast('success', 'Course Created');
      }
      resetCourseForm();
      load();
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Failed', err instanceof Error ? err.message : 'Could not save course');
    }
  };

  const handleToggleCourse = async (c: Course) => {
    try {
      await api.updateCourse({
        id: c.id,
        category_id: c.category_id,
        code: c.code || '',
        name: c.name,
        short_description: c.short_description || '',
        duration: c.duration || '',
        batch_dates: c.batch_dates || '',
        training_mode: c.training_mode,
        fee_amount: c.fee_amount,
        curriculum: c.curriculum || '',
        whatsapp_template: c.whatsapp_template || '',
        email_template: c.email_template || '',
        extra_links: parseExtraLinks(c.extra_links_json),
        sort_order: c.sort_order,
        is_active: !c.is_active,
      });
      toast('success', c.is_active ? 'Course Deactivated' : 'Course Activated');
      load();
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Error', err instanceof Error ? err.message : 'Unable to update course');
    }
  };

  const openAttachmentsModal = async (course: Course) => {
    setAttachmentsCourse(course);
    setAttachmentsList(course.attachments || []);
    setAttachmentsLoading(true);
    setAttachmentsMigrationNeeded(false);
    setUploadTitle('');
    setLinkTitle('');
    setLinkUrl('');
    try {
      const res = await api.listCourseAttachments(course.id);
      setAttachmentsList(res.data.items || []);
      setAttachmentsMigrationNeeded(Boolean(res.data.migration_required));
    } catch (err) {
      toast('error', 'Attachments Error', err instanceof ApiError ? err.message : 'Unable to load attachments');
    } finally {
      setAttachmentsLoading(false);
    }
  };

  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !attachmentsCourse) return;
    if (file.size > 10 * 1024 * 1024) {
      toast('error', 'File Too Large', 'Course attachments must be 10 MB or smaller.');
      return;
    }
    setUploadingFile(true);
    try {
      await api.uploadCourseAttachment(attachmentsCourse.id, file, uploadTitle.trim());
      setUploadTitle('');
      toast('success', 'Attachment Uploaded');
      const res = await api.listCourseAttachments(attachmentsCourse.id);
      setAttachmentsList(res.data.items || []);
      load();
    } catch (err) {
      toast('error', 'Upload Failed', err instanceof ApiError ? err.message : 'Could not upload file');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleAddAttachmentLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attachmentsCourse) return;
    if (!isSafeHttpUrl(linkUrl.trim())) {
      toast('error', 'Invalid URL', 'Provide a valid http:// or https:// URL.');
      return;
    }
    setSavingLink(true);
    try {
      await api.addCourseLink(
        attachmentsCourse.id,
        linkTitle.trim() || linkUrl.trim(),
        linkUrl.trim()
      );
      setLinkTitle('');
      setLinkUrl('');
      toast('success', 'External Link Added');
      const res = await api.listCourseAttachments(attachmentsCourse.id);
      setAttachmentsList(res.data.items || []);
      load();
    } catch (err) {
      toast('error', 'Link Failed', err instanceof ApiError ? err.message : 'Could not add link');
    } finally {
      setSavingLink(false);
    }
  };

  const handleDeleteAttachment = async (attId: number) => {
    if (!attachmentsCourse) return;
    try {
      await api.deleteCourseAttachment(attId);
      toast('success', 'Attachment Deleted');
      const res = await api.listCourseAttachments(attachmentsCourse.id);
      setAttachmentsList(res.data.items || []);
      load();
    } catch (err) {
      toast('error', 'Delete Failed', err instanceof ApiError ? err.message : 'Could not delete attachment');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    try {
      await api.saveCategory({ name: catName.trim(), sort_order: catOrder, is_active: true });
      setCatName('');
      toast('success', 'Category Created');
      load();
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Error', err instanceof Error ? err.message : 'Could not create category');
    }
  };

  const handleToggleCategory = async (cat: CourseCategory) => {
    try {
      await api.saveCategory({
        id: cat.id,
        name: cat.name,
        description: cat.description || '',
        sort_order: cat.sort_order,
        is_active: !cat.is_active,
      });
      toast('success', 'Category Updated');
      load();
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Error', err instanceof Error ? err.message : 'Could not update category');
    }
  };

  const handleAddStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusName.trim()) return;
    try {
      await api.saveStatus({ name: statusName.trim(), color_hex: statusColor, sort_order: statusOrder, is_active: true });
      setStatusName('');
      toast('success', 'Status Created');
      load();
    } catch (err) {
      toast('error', 'Error', err instanceof Error ? err.message : 'Could not save status');
    }
  };

  const handleToggleStatus = async (st: EnquiryStatus) => {
    try {
      await api.saveStatus({
        id: st.id,
        name: st.name,
        color_hex: st.color_hex,
        sort_order: st.sort_order,
        is_active: !st.is_active,
      });
      toast('success', 'Status Updated');
      load();
    } catch (err) {
      toast('error', 'Error', err instanceof Error ? err.message : 'Could not update status');
    }
  };

  const renderAttachmentIcon = (ft: CourseAttachment['file_type']) => {
    if (ft === 'image') return <ImageIcon className="h-4 w-4 text-emerald-600 shrink-0" />;
    if (ft === 'video') return <Film className="h-4 w-4 text-purple-600 shrink-0" />;
    if (ft === 'link') return <Link2 className="h-4 w-4 text-blue-600 shrink-0" />;
    return <FileText className="h-4 w-4 text-red-600 shrink-0" />;
  };

  return (
    <AdminLayout title="Courses, Curriculum, Attachments & Statuses" breadcrumb="Catalog">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-full sm:w-fit dark:bg-slate-800">
          {(['courses', 'categories', 'statuses'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                tab === t
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              {t === 'statuses' ? 'Enquiry Statuses' : t}
            </button>
          ))}
        </div>
        {(hasPermission('fees.configure') || hasPermission('fees.view')) && (
          <button
            type="button"
            onClick={() => navigate('/fees/')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Wallet className="h-3.5 w-3.5 text-indigo-600" />
            Configure Fee Structures →
          </button>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {tab === 'courses' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {courseForm.id > 0 ? 'Edit Course Details' : 'Add New Course'}
              </h2>
              {courseForm.id > 0 && (
                <button
                  type="button"
                  onClick={resetCourseForm}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400"
                >
                  Cancel Edit
                </button>
              )}
            </div>
            <form onSubmit={handleSaveCourse} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Course Title *</label>
                <input
                  required
                  value={courseForm.name}
                  onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Category *</label>
                <select
                  value={courseForm.category_id}
                  onChange={(e) => setCourseForm({ ...courseForm, category_id: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Code</label>
                  <input
                    value={courseForm.code}
                    onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })}
                    placeholder="PY-101"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Duration</label>
                  <input
                    value={courseForm.duration}
                    onChange={(e) => setCourseForm({ ...courseForm, duration: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Mode</label>
                  <select
                    value={courseForm.training_mode}
                    onChange={(e) => setCourseForm({ ...courseForm, training_mode: e.target.value as any })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="Hybrid">Hybrid</option>
                    <option value="Online">Online</option>
                    <option value="Offline">Offline</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Fee (INR)</label>
                  <input
                    type="number"
                    value={courseForm.fee_amount}
                    onChange={(e) => setCourseForm({ ...courseForm, fee_amount: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Upcoming Batch Dates</label>
                <input
                  value={courseForm.batch_dates}
                  onChange={(e) => setCourseForm({ ...courseForm, batch_dates: e.target.value })}
                  placeholder="e.g. Weekday Batch: 5th May | Weekend: 10th May"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Short Summary</label>
                <input
                  value={courseForm.short_description}
                  onChange={(e) => setCourseForm({ ...courseForm, short_description: e.target.value })}
                  placeholder="Brief one-line overview for counselling"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Curriculum / Syllabus Modules</label>
                <textarea
                  rows={3}
                  value={courseForm.curriculum}
                  onChange={(e) => setCourseForm({ ...courseForm, curriculum: e.target.value })}
                  placeholder="Module 1: Fundamentals&#10;Module 2: Live Projects&#10;Module 3: Placement Prep"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Course-Specific WhatsApp Template</label>
                <textarea
                  rows={3}
                  value={courseForm.whatsapp_template}
                  onChange={(e) => setCourseForm({ ...courseForm, whatsapp_template: e.target.value })}
                  placeholder="Hi {Learner Name}, details for {Course Name} (Fee: {Course Fee}, Duration: {Duration}, Batches: {Batch Dates})..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Placeholders: {TEMPLATE_PLACEHOLDERS.slice(0, 5).join(', ')}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Course-Specific Email Template</label>
                <textarea
                  rows={3}
                  value={courseForm.email_template}
                  onChange={(e) => setCourseForm({ ...courseForm, email_template: e.target.value })}
                  placeholder="Dear {Learner Name}, thank you for enquiring about {Course Name}..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              {/* Extra Resource Links */}
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <label className="block text-xs font-semibold mb-2">Extra Resource Links (Brochure / Demo Video)</label>
                <div className="space-y-1.5 mb-2">
                  {courseForm.extra_links.map((lnk, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-950">
                      <a
                        href={lnk.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate text-[var(--crm-primary)] hover:underline"
                      >
                        {lnk.label}
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          setCourseForm((prev) => ({
                            ...prev,
                            extra_links: prev.extra_links.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-slate-400 hover:text-red-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    value={newExtraLabel}
                    onChange={(e) => setNewExtraLabel(e.target.value)}
                    placeholder="Link label (e.g. Syllabus PDF)"
                    className="rounded border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    value={newExtraUrl}
                    onChange={(e) => setNewExtraUrl(e.target.value)}
                    placeholder="https://..."
                    className="rounded border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddExtraLinkToForm}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Plus className="h-3 w-3" /> Add Link
                </button>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white"
              >
                <Save className="h-3.5 w-3.5" />
                {courseForm.id > 0 ? 'Update Course' : 'Save Course'}
              </button>
            </form>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-medium">Course &amp; Batches</th>
                  <th className="px-3 py-3 font-medium">Category</th>
                  <th className="px-3 py-3 font-medium">Duration / Fee</th>
                  <th className="px-3 py-3 font-medium">Files</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">Loading courses...</td></tr>
                ) : (
                  courses.map((c) => {
                    const attCount = c.attachments?.length ?? 0;
                    const extraLinksCount = parseExtraLinks(c.extra_links_json).length;
                    return (
                      <tr key={c.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900 dark:text-white flex items-center gap-2">
                            <span>{c.name}</span>
                            {!c.is_active && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800">
                                Inactive
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 flex flex-wrap gap-2 mt-0.5">
                            {c.code && <span className="font-mono-tabular">{c.code}</span>}
                            {c.batch_dates && <span>Batches: {c.batch_dates}</span>}
                            {c.curriculum && <span className="text-emerald-600">Syllabus ready</span>}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs">{c.category_name}</td>
                        <td className="px-3 py-3 text-xs">
                          <div>{c.duration || '—'} · {c.training_mode}</div>
                          {c.fee_amount && (
                            <div className="font-mono-tabular text-slate-500">
                              ₹{Number(c.fee_amount).toLocaleString('en-IN')}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <button
                            type="button"
                            onClick={() => openAttachmentsModal(c)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Paperclip className="h-3 w-3 text-[var(--crm-primary)]" />
                            {attCount + extraLinksCount}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right text-xs space-x-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setCourseForm({
                                id: c.id,
                                name: c.name,
                                category_id: c.category_id,
                                code: c.code || '',
                                short_description: c.short_description || '',
                                duration: c.duration || '',
                                batch_dates: c.batch_dates || '',
                                training_mode: c.training_mode,
                                fee_amount: c.fee_amount ? String(c.fee_amount) : '',
                                curriculum: c.curriculum || '',
                                whatsapp_template: c.whatsapp_template || '',
                                email_template: c.email_template || '',
                                extra_links: parseExtraLinks(c.extra_links_json),
                                is_active: Boolean(c.is_active),
                              })
                            }
                            className="font-medium text-[var(--crm-primary)] hover:underline"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCourse(c)}
                            className="text-slate-600 hover:underline dark:text-slate-400"
                          >
                            {c.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'categories' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Add Course Category</h2>
            <form onSubmit={handleAddCategory} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Category Name *</label>
                <input
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="e.g. Embedded Systems"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Sort Order</label>
                <input
                  type="number"
                  value={catOrder}
                  onChange={(e) => setCatOrder(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" />
                Add Category
              </button>
            </form>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-3 py-3 font-medium">Category Name</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categories.map((cat) => (
                  <tr key={cat.id}>
                    <td className="px-4 py-2.5 font-mono-tabular text-xs">{cat.sort_order}</td>
                    <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-white">{cat.name}</td>
                    <td className="px-3 py-2.5 text-xs">{cat.is_active ? 'Visible on Form' : 'Hidden'}</td>
                    <td className="px-4 py-2.5 text-right text-xs">
                      <button type="button" onClick={() => handleToggleCategory(cat)} className="text-[var(--crm-primary)] hover:underline">
                        {cat.is_active ? 'Hide' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'statuses' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {hasPermission('statuses.manage') && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Add Enquiry Status</h2>
              <form onSubmit={handleAddStatus} className="mt-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Status Label *</label>
                  <input
                    required
                    value={statusName}
                    onChange={(e) => setStatusName(e.target.value)}
                    placeholder="e.g. Demo Attended"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Accent Hex</label>
                    <input
                      type="color"
                      value={statusColor}
                      onChange={(e) => setStatusColor(e.target.value)}
                      className="h-9 w-full rounded border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Order</label>
                    <input
                      type="number"
                      value={statusOrder}
                      onChange={(e) => setStatusOrder(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </div>
                <button type="submit" className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                  Add Status
                </button>
              </form>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-3 py-3 font-medium">Status Name</th>
                  <th className="px-3 py-3 font-medium">Color</th>
                  <th className="px-3 py-3 font-medium">State</th>
                  <th className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {statuses.map((st) => (
                  <tr key={st.id}>
                    <td className="px-4 py-2.5 font-mono-tabular text-xs">{st.sort_order}</td>
                    <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-white">{st.name}</td>
                    <td className="px-3 py-2.5 font-mono-tabular text-xs">{st.color_hex}</td>
                    <td className="px-3 py-2.5 text-xs">{st.is_active ? 'Active' : 'Disabled'}</td>
                    <td className="px-4 py-2.5 text-right text-xs">
                      {hasPermission('statuses.manage') && (
                        <button type="button" onClick={() => handleToggleStatus(st)} className="text-[var(--crm-primary)] hover:underline">
                          {st.is_active ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Course Attachments & Resource Links Modal */}
      {attachmentsCourse && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Attachments &amp; Resources — {attachmentsCourse.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload syllabus PDFs, images, or promo videos (max 10 MB) or attach external links.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttachmentsCourse(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {attachmentsMigrationNeeded && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                The <code>crm_attachments</code> table has not been created yet. Ask a Super Admin to run the additive database migration in Diagnostics.
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Upload File */}
              <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">Upload File (PDF / Image / Video)</h4>
                <input
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Document title (optional)"
                  className="mb-2.5 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <label className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--crm-btn-bg)] px-3 py-2 text-xs font-semibold text-white">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploadingFile ? 'Uploading...' : 'Select & Upload File (<= 10 MB)'}</span>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.mp4,.webm,.doc,.docx"
                    disabled={uploadingFile}
                    onChange={handleUploadAttachment}
                    className="hidden"
                  />
                </label>
              </div>

              {/* Add External Link */}
              <form onSubmit={handleAddAttachmentLink} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">Add External Resource Link</h4>
                <input
                  required
                  value={linkTitle}
                  onChange={(e) => setLinkTitle(e.target.value)}
                  placeholder="Title (e.g. YouTube Course Intro)"
                  className="mb-2 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  required
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="mb-2.5 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={savingLink}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {savingLink ? 'Saving...' : 'Save External Link'}
                </button>
              </form>
            </div>

            <div className="mt-5">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Saved Attachments ({attachmentsList.length})
              </h4>
              {attachmentsLoading ? (
                <p className="py-6 text-center text-xs text-slate-400">Loading attachments...</p>
              ) : attachmentsList.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">No files or external links attached to this course yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {attachmentsList.map((att) => {
                    const href = att.external_url
                      ? isSafeHttpUrl(att.external_url)
                        ? att.external_url
                        : '#'
                      : att.stored_path
                      ? `/${String(att.stored_path).replace(/^\/+/, '')}`
                      : '#';
                    return (
                      <div key={att.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {renderAttachmentIcon(att.file_type)}
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-white truncate">{att.title}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {att.file_type.toUpperCase()}
                              {att.file_size > 0 ? ` · ${(att.file_size / 1024).toFixed(1)} KB` : ''}
                              {att.original_name ? ` · ${att.original_name}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {href !== '#' && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-[var(--crm-primary)] hover:bg-slate-50 dark:border-slate-700"
                            >
                              <ExternalLink className="h-3 w-3" /> Open
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteAttachment(att.id)}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Delete attachment"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
