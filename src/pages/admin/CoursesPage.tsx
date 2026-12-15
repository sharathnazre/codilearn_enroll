import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { Course, CourseCategory, EnquiryStatus } from '../../types/crm';

export const CoursesPage: React.FC = () => {
  const { hasPermission, toast, refreshPublicBundle } = useApp();
  const [tab, setTab] = useState<'courses' | 'categories' | 'statuses'>('courses');
  const [courses, setCourses] = useState<Course[]>([]);
  const [categories, setCategories] = useState<CourseCategory[]>([]);
  const [statuses, setStatuses] = useState<EnquiryStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // New Course form
  const [courseForm, setCourseForm] = useState({
    id: 0,
    name: '',
    category_id: 0,
    code: '',
    duration: '12 Weeks',
    training_mode: 'Hybrid' as 'Online' | 'Offline' | 'Hybrid',
    fee_amount: '',
    is_active: true,
  });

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

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (courseForm.id > 0) {
        await api.updateCourse(courseForm);
        toast('success', 'Course Updated');
      } else {
        await api.createCourse(courseForm);
        toast('success', 'Course Created');
      }
      setCourseForm({
        id: 0,
        name: '',
        category_id: categories[0]?.id || 0,
        code: '',
        duration: '12 Weeks',
        training_mode: 'Hybrid',
        fee_amount: '',
        is_active: true,
      });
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
        duration: c.duration || '',
        training_mode: c.training_mode,
        fee_amount: c.fee_amount,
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

  return (
    <AdminLayout title="Courses, Categories & Statuses" breadcrumb="Catalog">
      <div className="mb-5 flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit dark:bg-slate-800">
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

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {tab === 'courses' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {courseForm.id > 0 ? 'Edit Course' : 'Add New Course'}
            </h2>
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
              <div className="grid grid-cols-2 gap-3">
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
              <div className="grid grid-cols-2 gap-3">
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
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white"
              >
                <Save className="h-3.5 w-3.5" />
                {courseForm.id > 0 ? 'Update Course' : 'Save Course'}
              </button>
            </form>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-medium">Course</th>
                  <th className="px-3 py-3 font-medium">Category</th>
                  <th className="px-3 py-3 font-medium">Duration / Mode</th>
                  <th className="px-3 py-3 font-medium">State</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">Loading courses...</td></tr>
                ) : (
                  courses.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-white">{c.name}</div>
                        {c.code && <div className="font-mono-tabular text-xs text-slate-500">{c.code}</div>}
                      </td>
                      <td className="px-3 py-3 text-xs">{c.category_name}</td>
                      <td className="px-3 py-3 text-xs">{c.duration || '—'} · {c.training_mode}</td>
                      <td className="px-3 py-3 text-xs">{c.is_active ? 'Active' : 'Inactive'}</td>
                      <td className="px-4 py-3 text-right text-xs space-x-3">
                        <button
                          type="button"
                          onClick={() =>
                            setCourseForm({
                              id: c.id,
                              name: c.name,
                              category_id: c.category_id,
                              code: c.code || '',
                              duration: c.duration || '',
                              training_mode: c.training_mode,
                              fee_amount: c.fee_amount ? String(c.fee_amount) : '',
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
                  ))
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

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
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

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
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
    </AdminLayout>
  );
};
