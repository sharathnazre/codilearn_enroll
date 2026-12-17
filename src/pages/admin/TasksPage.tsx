import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, CheckSquare, Plus, Trash2 } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api } from '../../services/api';
import type { EnquirySummary, TaskItem } from '../../types/crm';
import { getPriorityBadgeClass, todayIsoDate } from '../../utils/crmHelpers';

const BUCKETS = [
  { key: 'all', label: 'All' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Due Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'completed', label: 'Completed' },
] as const;

export const TasksPage: React.FC = () => {
  const { navigate, toast, hasPermission } = useApp();
  const [bucket, setBucket] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [counsellorFilter, setCounsellorFilter] = useState<string>('');
  const [items, setItems] = useState<TaskItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [counsellors, setCounsellors] = useState<any[]>([]);
  const [leads, setLeads] = useState<EnquirySummary[]>([]);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [taskType, setTaskType] = useState<'Task' | 'Reminder'>('Task');
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(todayIsoDate());
  const [dueTime, setDueTime] = useState('11:00');
  const [priority, setPriority] = useState<'High' | 'Medium' | 'Low'>('Medium');
  const [status, setStatus] = useState<TaskItem['status']>('Pending');
  const [enquiryId, setEnquiryId] = useState<string>('');
  const [counsellorId, setCounsellorId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTasks({
        bucket,
        priority: priorityFilter || undefined,
        task_type: typeFilter || undefined,
        counsellor_id: counsellorFilter || undefined,
      });
      setMigrationRequired(Boolean(res.data?.migration_required));
      setItems(res.data?.items || []);
      setCounts(res.data?.counts || {});
    } catch (err: any) {
      toast('error', 'Load Failed', err?.message || 'Unable to load tasks.');
    } finally {
      setLoading(false);
    }
  }, [bucket, counsellorFilter, priorityFilter, toast, typeFilter]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    Promise.all([
      hasPermission('enquiries.view') ? api.listUsers(true).catch(() => ({ data: { users: [] } })) : Promise.resolve({ data: { users: [] } }),
      api.listEnquiries({ page: 1, per_page: 80 }).catch(() => ({ data: { items: [] } })),
    ]).then(([uRes, eRes]) => {
      setCounsellors(uRes.data?.users || []);
      setLeads(eRes.data?.items || []);
    });
  }, [hasPermission]);

  const openModal = (item?: TaskItem) => {
    if (item) {
      setEditingId(item.id);
      setTaskType(item.task_type);
      setTitle(item.title);
      setDueDate(item.due_date);
      setDueTime(item.due_time?.slice(0, 5) || '');
      setPriority(item.priority);
      setStatus(item.status);
      setEnquiryId(item.enquiry_id ? String(item.enquiry_id) : '');
      setCounsellorId(item.counsellor_admin_id ? String(item.counsellor_admin_id) : '');
      setNotes(item.notes || '');
    } else {
      setEditingId(null);
      setTaskType('Task');
      setTitle('');
      setDueDate(todayIsoDate());
      setDueTime('11:00');
      setPriority('Medium');
      setStatus('Pending');
      setEnquiryId('');
      setCounsellorId('');
      setNotes('');
    }
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.saveTask({
        id: editingId || undefined,
        task_type: taskType,
        title,
        due_date: dueDate,
        due_time: dueTime || null,
        priority,
        status,
        enquiry_id: enquiryId ? Number(enquiryId) : null,
        counsellor_admin_id: counsellorId ? Number(counsellorId) : undefined,
        notes,
      });
      toast('success', editingId ? 'Task Updated' : 'Task Created', `${taskType} saved successfully.`);
      setModalOpen(false);
      loadTasks();
    } catch (err: any) {
      toast('error', 'Save Failed', err?.message || 'Unable to save task.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatus = async (item: TaskItem, nextStatus: TaskItem['status']) => {
    try {
      await api.saveTask({ id: item.id, action: 'status', status: nextStatus });
      toast('success', 'Status Updated', `"${item.title}" marked ${nextStatus}.`);
      loadTasks();
    } catch (err: any) {
      toast('error', 'Update Failed', err?.message || 'Unable to update task.');
    }
  };

  const handleDelete = async (item: TaskItem) => {
    try {
      await api.saveTask({ id: item.id, action: 'delete' });
      toast('success', 'Task Deleted', `"${item.title}" removed.`);
      loadTasks();
    } catch (err: any) {
      toast('error', 'Delete Failed', err?.message || 'Unable to delete task.');
    }
  };

  return (
    <AdminLayout
      title="Tasks & Reminders"
      breadcrumb="Tasks"
      actions={
        <button
          type="button"
          onClick={() => openModal()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
        >
          <Plus className="h-4 w-4" />
          New Task / Reminder
        </button>
      }
    >
      {migrationRequired && (
        <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>Run additive migration v2026_12_15_0006 in Database Diagnostics to persist Tasks & Reminders.</span>
          <button
            type="button"
            onClick={() => navigate('/diagnostics/')}
            className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white"
          >
            Open Diagnostics
          </button>
        </div>
      )}

      {/* Tabs + Filters */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap gap-1.5">
          {BUCKETS.map((b) => (
            <button
              key={b.key}
              type="button"
              onClick={() => setBucket(b.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                bucket === b.key
                  ? 'bg-[var(--crm-primary)] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {b.label} ({counts[b.key] ?? 0})
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">All Types</option>
            <option value="Task">Tasks</option>
            <option value="Reminder">Reminders</option>
          </select>
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">All Priorities</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
          {counsellors.length > 0 && (
            <select
              value={counsellorFilter}
              onChange={(e) => setCounsellorFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">All Counsellors</option>
              {counsellors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Task List */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading tasks...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No tasks or reminders match the current filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.map((item) => {
              const isOverdue = item.status !== 'Completed' && item.status !== 'Cancelled' && item.due_date < todayIsoDate();
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => handleQuickStatus(item, item.status === 'Completed' ? 'Pending' : 'Completed')}
                      className={`mt-0.5 rounded-md p-1 ${
                        item.status === 'Completed'
                          ? 'text-emerald-600'
                          : 'text-slate-400 hover:text-emerald-600'
                      }`}
                      title={item.status === 'Completed' ? 'Reopen' : 'Mark Completed'}
                    >
                      {item.task_type === 'Reminder' ? (
                        <Bell className="h-4 w-4" />
                      ) : (
                        <CheckSquare className="h-4 w-4" />
                      )}
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm font-semibold ${
                            item.status === 'Completed'
                              ? 'line-through text-slate-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${getPriorityBadgeClass(item.priority)}`}>
                          {item.priority}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {item.task_type}
                        </span>
                        {isOverdue && (
                          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                            Overdue
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        <span>
                          Due: <strong>{item.due_date}</strong> {item.due_time ? `at ${item.due_time.slice(0, 5)}` : ''}
                        </span>
                        {item.counsellor_name && <span>Assigned: {item.counsellor_name}</span>}
                        {item.enquiry_id && (
                          <button
                            type="button"
                            onClick={() => navigate(`/enquiries/${item.enquiry_id}`)}
                            className="font-semibold text-[var(--crm-primary)] hover:underline"
                          >
                            {item.learner_name || item.enquiry_code}
                          </button>
                        )}
                      </div>
                      {item.notes && <p className="mt-1 text-xs text-slate-500">{item.notes}</p>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={item.status}
                      onChange={(e) => handleQuickStatus(item, e.target.value as TaskItem['status'])}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="Pending">Pending</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Rescheduled">Rescheduled</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                    {item.status !== 'Completed' && (
                      <button
                        type="button"
                        onClick={() => handleQuickStatus(item, 'Completed')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Done
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openModal(item)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                      title="Delete task"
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

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingId ? 'Edit Task / Reminder' : 'New Task / Reminder'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-xs text-slate-500">
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Type</label>
                <select
                  value={taskType}
                  onChange={(e) => setTaskType(e.target.value as 'Task' | 'Reminder')}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="Task">Task</option>
                  <option value="Reminder">Reminder</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'High' | 'Medium' | 'Low')}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Send brochure & batch schedule"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Due Date *</label>
                <input
                  type="date"
                  required
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Due Time</label>
                <input
                  type="time"
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Link to Enquiry (Optional)</label>
              <select
                value={enquiryId}
                onChange={(e) => setEnquiryId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">— Standalone task —</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.full_name} ({l.enquiry_code} · {l.mobile_number})
                  </option>
                ))}
              </select>
            </div>
            {counsellors.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1">Assign Counsellor</label>
                <select
                  value={counsellorId}
                  onChange={(e) => setCounsellorId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">Myself</option>
                  {counsellors.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[var(--crm-primary)] px-4 py-2 text-xs font-semibold text-white"
              >
                {saving ? 'Saving...' : 'Save Task'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
};
