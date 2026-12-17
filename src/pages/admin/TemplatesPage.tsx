import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Mail,
  MessageCircle,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { useApp } from '../../contexts/AppContext';
import { api } from '../../services/api';
import type { Course, MessageTemplate } from '../../types/crm';
import { TEMPLATE_PLACEHOLDERS } from '../../utils/crmHelpers';

export const TemplatesPage: React.FC = () => {
  const { navigate, toast } = useApp();
  const [tab, setTab] = useState<'templates' | 'automation'>('templates');
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [migrationRequired, setMigrationRequired] = useState(false);

  // Communication Defaults
  const [whatsappGreeting, setWhatsappGreeting] = useState('Hi {Learner Name},');
  const [defaultMeetUrl, setDefaultMeetUrl] = useState('');
  const [defaultMeetMessage, setDefaultMeetMessage] = useState('');
  const [savingDefaults, setSavingDefaults] = useState(false);

  // Template Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [tplChannel, setTplChannel] = useState<'WhatsApp' | 'Email'>('WhatsApp');
  const [tplCategory, setTplCategory] = useState('Course Details');
  const [tplCourseId, setTplCourseId] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplSubject, setTplSubject] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  // Retention & Auto-Lost Automation State
  const [rules, setRules] = useState({
    auto_lost_enabled: false,
    prospect_retention_days: 15,
    callback_inactivity_days: 5,
    meet_reminder_minutes: 15,
    followup_reminder_minutes: 10,
    task_reminder_minutes: 10,
  });
  const [candidates, setCandidates] = useState<any[]>([]);
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<number[]>([]);
  const [savingRules, setSavingRules] = useState(false);
  const [applyingAutoLost, setApplyingAutoLost] = useState(false);

  const loadTemplates = useCallback(async () => {
    try {
      const [tplRes, crsRes] = await Promise.all([
        api.listTemplates(),
        api.listCourses(true).catch(() => ({ data: { courses: [] } })),
      ]);
      setMigrationRequired(Boolean(tplRes.data?.migration_required));
      setTemplates(tplRes.data?.templates || []);
      setCourses(crsRes.data?.courses || []);
      const cfg = tplRes.data?.communication_settings || {};
      setWhatsappGreeting(cfg.whatsapp_greeting || 'Hi {Learner Name},');
      setDefaultMeetUrl(cfg.default_meet_url || '');
      setDefaultMeetMessage(
        cfg.default_meet_message ||
          'Hi {Learner Name}, kindly join the Google Meet link for {Course Name} on {Date} at {Time}:\n{Meeting Link}'
      );
    } catch (err: any) {
      toast('error', 'Failed to Load Templates', err?.message || 'Unable to load templates.');
    }
  }, [toast]);

  const loadAutomation = useCallback(async () => {
    try {
      const res = await api.getFollowupAutomation();
      if (res.data?.rules) {
        setRules({
          auto_lost_enabled: Boolean(res.data.rules.auto_lost_enabled),
          prospect_retention_days: Number(res.data.rules.prospect_retention_days || 15),
          callback_inactivity_days: Number(res.data.rules.callback_inactivity_days || 5),
          meet_reminder_minutes: Number(res.data.rules.meet_reminder_minutes || 15),
          followup_reminder_minutes: Number(res.data.rules.followup_reminder_minutes || 10),
          task_reminder_minutes: Number(res.data.rules.task_reminder_minutes || 10),
        });
      }
      setCandidates(res.data?.candidates || []);
      setSelectedCandidateIds([]);
    } catch (err: any) {
      toast('error', 'Automation Load Failed', err?.message || 'Unable to load retention rules.');
    }
  }, [toast]);

  useEffect(() => {
    loadTemplates();
    loadAutomation();
  }, [loadTemplates, loadAutomation]);

  const openModal = (tpl?: MessageTemplate) => {
    if (tpl) {
      setEditId(tpl.id);
      setTplChannel(tpl.channel);
      setTplCategory(tpl.category);
      setTplCourseId(tpl.course_id ? String(tpl.course_id) : '');
      setTplName(tpl.name);
      setTplSubject(tpl.subject || '');
      setTplBody(tpl.body);
    } else {
      setEditId(null);
      setTplChannel('WhatsApp');
      setTplCategory('Follow-up');
      setTplCourseId('');
      setTplName('');
      setTplSubject('');
      setTplBody('Hi {Learner Name},\n\nFollowing up regarding {Course Name}. Let us know if you have any questions!');
    }
    setModalOpen(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTpl(true);
    try {
      await api.saveTemplate({
        id: editId || undefined,
        channel: tplChannel,
        category: tplCategory,
        course_id: tplCourseId ? Number(tplCourseId) : null,
        name: tplName,
        subject: tplChannel === 'Email' ? tplSubject : '',
        body: tplBody,
      });
      toast('success', 'Template Saved', 'Message template saved to database.');
      setModalOpen(false);
      loadTemplates();
    } catch (err: any) {
      toast('error', 'Save Failed', err?.message || 'Unable to save template.');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDeleteTemplate = async (tpl: MessageTemplate) => {
    try {
      await api.saveTemplate({ action: 'delete', id: tpl.id });
      toast('success', 'Template Deleted', `"${tpl.name}" removed.`);
      loadTemplates();
    } catch (err: any) {
      toast('error', 'Delete Failed', err?.message || 'Unable to delete template.');
    }
  };

  const handleSaveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDefaults(true);
    try {
      await api.saveTemplate({
        action: 'save_settings',
        whatsapp_greeting: whatsappGreeting,
        default_meet_url: defaultMeetUrl,
        default_meet_message: defaultMeetMessage,
      });
      toast('success', 'Defaults Saved', 'Communication defaults updated.');
    } catch (err: any) {
      toast('error', 'Save Failed', err?.message || 'Unable to save communication defaults.');
    } finally {
      setSavingDefaults(false);
    }
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRules(true);
    try {
      await api.saveFollowupAutomation({ action: 'save_rules', ...rules });
      toast('success', 'Automation Rules Saved', 'Retention & reminder settings updated.');
      loadAutomation();
    } catch (err: any) {
      toast('error', 'Save Failed', err?.message || 'Unable to update automation rules.');
    } finally {
      setSavingRules(false);
    }
  };

  const handleApproveAutoLost = async () => {
    if (selectedCandidateIds.length === 0) {
      toast('warning', 'Select Leads', 'Select at least one overdue retention lead to approve moving to Lost.');
      return;
    }
    setApplyingAutoLost(true);
    try {
      const res = await api.saveFollowupAutomation({
        action: 'run_auto_lost',
        confirm_approval: true,
        enquiry_ids: selectedCandidateIds,
      });
      toast(
        'success',
        'Approved Transitions Applied',
        `${res.data?.transitioned ?? 0} lead(s) moved to Lost with audit trail entries.`
      );
      loadAutomation();
    } catch (err: any) {
      toast('error', 'Transition Failed', err?.message || 'Unable to apply retention transition.');
    } finally {
      setApplyingAutoLost(false);
    }
  };

  const toggleCandidate = (id: number) => {
    setSelectedCandidateIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <AdminLayout
      title="Templates & Retention Automation"
      breadcrumb="Templates & Rules"
      actions={
        tab === 'templates' ? (
          <button
            type="button"
            onClick={() => openModal()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            <Plus className="h-4 w-4" />
            New Template
          </button>
        ) : undefined
      }
    >
      {migrationRequired && (
        <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>Run additive migration v2026_12_15_0006 in Database Diagnostics to enable saved WhatsApp & Email Templates.</span>
          <button
            type="button"
            onClick={() => navigate('/diagnostics/')}
            className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white"
          >
            Open Diagnostics
          </button>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="mb-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('templates')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold ${
            tab === 'templates'
              ? 'bg-[var(--crm-primary)] text-white'
              : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          WhatsApp & Email Templates ({templates.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('automation')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold ${
            tab === 'automation'
              ? 'bg-[var(--crm-primary)] text-white'
              : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          Retention & Auto-Lost Governance ({candidates.length})
        </button>
      </div>

      {tab === 'templates' ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          {/* Templates List */}
          <div className="xl:col-span-2 space-y-3">
            {templates.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                No message templates yet. Click "New Template" to create WhatsApp or Email templates with placeholders.
              </div>
            ) : (
              templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {tpl.channel === 'WhatsApp' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800 dark:bg-green-950/60 dark:text-green-200">
                          <MessageCircle className="h-3 w-3" /> WhatsApp
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
                          <Mail className="h-3 w-3" /> Email
                        </span>
                      )}
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{tpl.name}</h3>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {tpl.category}
                      </span>
                      {tpl.course_name && (
                        <span className="text-[11px] text-slate-500">· {tpl.course_name}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openModal(tpl)}
                        className="rounded border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(tpl)}
                        className="rounded p-1 text-red-500 hover:bg-red-50"
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {tpl.subject && (
                    <div className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                      <strong>Subject:</strong> {tpl.subject}
                    </div>
                  )}
                  <pre className="mt-2 whitespace-pre-wrap break-words overflow-x-auto rounded-lg bg-slate-50 p-3 font-sans text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {tpl.body}
                  </pre>
                </div>
              ))
            )}
          </div>

          {/* Defaults Card */}
          <form
            onSubmit={handleSaveDefaults}
            className="h-fit rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Communication Defaults</h3>
            <div>
              <label className="block text-xs font-semibold mb-1">Default WhatsApp Greeting</label>
              <input
                type="text"
                value={whatsappGreeting}
                onChange={(e) => setWhatsappGreeting(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Default Google Meet Link (Fallback)</label>
              <input
                type="url"
                value={defaultMeetUrl}
                onChange={(e) => setDefaultMeetUrl(e.target.value)}
                placeholder="https://meet.google.com/xxx-yyyy-zzz"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Default Google Meet WhatsApp Message</label>
              <textarea
                rows={4}
                value={defaultMeetMessage}
                onChange={(e) => setDefaultMeetMessage(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-500 dark:bg-slate-800">
              <strong>Supported Placeholders:</strong> {TEMPLATE_PLACEHOLDERS.join(', ')}
            </div>
            <button
              type="submit"
              disabled={savingDefaults}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-4 py-2 text-xs font-semibold text-white"
            >
              <Save className="h-3.5 w-3.5" />
              {savingDefaults ? 'Saving...' : 'Save Defaults'}
            </button>
          </form>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          {/* Governance Rules Form */}
          <form
            onSubmit={handleSaveRules}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--crm-primary)]" />
              Retention & Reminder Rules (IST)
            </h3>
            <p className="text-xs text-slate-500">
              Leads with <strong>Retention OFF</strong> or inactive Callbacks are surfaced in the review queue below. Automatic Cron transition to Lost stays <strong>disabled by default</strong> unless explicitly enabled here.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">Prospect Retention Countdown (Days)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={rules.prospect_retention_days}
                onChange={(e) => setRules({ ...rules, prospect_retention_days: Number(e.target.value) || 15 })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Callback Inactivity Window (Days)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={rules.callback_inactivity_days}
                onChange={(e) => setRules({ ...rules, callback_inactivity_days: Number(e.target.value) || 5 })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Meet (m)</label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={rules.meet_reminder_minutes}
                  onChange={(e) => setRules({ ...rules, meet_reminder_minutes: Number(e.target.value) || 15 })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Follow-up (m)</label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={rules.followup_reminder_minutes}
                  onChange={(e) => setRules({ ...rules, followup_reminder_minutes: Number(e.target.value) || 10 })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Task (m)</label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={rules.task_reminder_minutes}
                  onChange={(e) => setRules({ ...rules, task_reminder_minutes: Number(e.target.value) || 10 })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>

            <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <input
                type="checkbox"
                checked={rules.auto_lost_enabled}
                onChange={(e) => setRules({ ...rules, auto_lost_enabled: e.target.checked })}
                className="mt-0.5"
              />
              <span>
                Allow Hostinger Cron to automatically mark expired Retention-OFF leads as Lost (leave unchecked to require manual admin approval below).
              </span>
            </label>

            <button
              type="submit"
              disabled={savingRules}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--crm-primary)] px-4 py-2 text-xs font-semibold text-white"
            >
              <Save className="h-3.5 w-3.5" />
              {savingRules ? 'Saving...' : 'Save Automation Rules'}
            </button>
          </form>

          {/* Pending Admin Approval Queue */}
          <div className="xl:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  Retention Review Queue ({candidates.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Review leads approaching or past retention expiry. Select leads and explicitly approve to mark as Lost (every change is audited).
                </p>
              </div>
              {candidates.length > 0 && (
                <button
                  type="button"
                  disabled={applyingAutoLost || selectedCandidateIds.length === 0}
                  onClick={handleApproveAutoLost}
                  className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {applyingAutoLost
                    ? 'Applying...'
                    : `Approve Auto-Lost (${selectedCandidateIds.length})`}
                </button>
              )}
            </div>

            {candidates.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No leads are currently eligible for retention review.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800/60">
                    <tr>
                      <th className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={selectedCandidateIds.length === candidates.length}
                          onChange={(e) =>
                            setSelectedCandidateIds(e.target.checked ? candidates.map((c) => c.id) : [])
                          }
                        />
                      </th>
                      <th className="px-3 py-2">Learner</th>
                      <th className="px-3 py-2">Stage</th>
                      <th className="px-3 py-2">Reason</th>
                      <th className="px-3 py-2 text-right">Countdown</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {candidates.map((c) => (
                      <tr key={c.id}>
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={selectedCandidateIds.includes(c.id)}
                            onChange={() => toggleCandidate(c.id)}
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => navigate(`/enquiries/${c.id}`)}
                            className="font-bold text-slate-900 hover:text-[var(--crm-primary)] dark:text-white"
                          >
                            {c.full_name}
                          </button>
                          <div className="text-[11px] text-slate-500">
                            {c.enquiry_code} · {c.mobile_number}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">{c.status_name}</td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{c.reason}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">
                          {c.is_expired ? (
                            <span className="text-red-600">Expired ({c.days_elapsed}d)</span>
                          ) : (
                            <span className="text-amber-600">{c.days_remaining}d left</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Template Create/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <form
            onSubmit={handleSaveTemplate}
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editId ? 'Edit Message Template' : 'Create Message Template'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-xs text-slate-500">
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Channel</label>
                <select
                  value={tplChannel}
                  onChange={(e) => setTplChannel(e.target.value as 'WhatsApp' | 'Email')}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Email">Email</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Category</label>
                <select
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="Course Details">Course Details</option>
                  <option value="Follow-up">Follow-up</option>
                  <option value="Meeting Invite">Meeting Invite</option>
                  <option value="Admission">Admission Confirmation</option>
                  <option value="Payment Reminder">Payment Reminder</option>
                  <option value="General">General</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Template Name *</label>
                <input
                  type="text"
                  required
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="Course Fee & Syllabus Follow-up"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Link to Course (Optional)</label>
                <select
                  value={tplCourseId}
                  onChange={(e) => setTplCourseId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">All Courses</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {tplChannel === 'Email' && (
              <div>
                <label className="block text-xs font-semibold mb-1">Email Subject *</label>
                <input
                  type="text"
                  required
                  value={tplSubject}
                  onChange={(e) => setTplSubject(e.target.value)}
                  placeholder="Course Details for {Course Name}"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            )}
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                <label className="text-xs font-semibold">Message Body *</label>
                <div className="flex flex-wrap gap-1">
                  {TEMPLATE_PLACEHOLDERS.slice(0, 6).map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => setTplBody((prev) => `${prev}${prev.endsWith(' ') || prev === '' ? '' : ' '}${ph}`)}
                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {ph}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={5}
                required
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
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
                disabled={savingTpl}
                className="rounded-lg bg-[var(--crm-primary)] px-4 py-2 text-xs font-semibold text-white"
              >
                {savingTpl ? 'Saving...' : 'Save Template'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
};
