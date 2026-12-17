import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, Mail, Plus, RotateCcw, Save, Shield, Trash2, Upload, X } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { DEFAULT_THEME, useApp } from '../../contexts/AppContext';
import { api, ApiError } from '../../services/api';
import type { FooterSection, MenuItem, ThemeSettings } from '../../types/crm';
import { applyThemeVariables, formatDateTime } from '../../utils/validation';
import { DEFAULT_BRANDING, resolveBranding } from '../../utils/branding';
import { BrandMark } from '../../components/BrandMark';
import { DiagnosticsPanel } from './DiagnosticsPage';

const SETTINGS_TABS = [
  { id: 'general', label: 'General Settings' },
  { id: 'branding', label: 'Branding & Identity' },
  { id: 'header', label: 'Header Settings' },
  { id: 'menu', label: 'Menu Management' },
  { id: 'footer', label: 'Footer Settings' },
  { id: 'logos', label: 'Logo Management' },
  { id: 'theme', label: 'Theme Customization' },
  { id: 'enquiry_form', label: 'Enquiry Form Settings' },
  { id: 'student_portal', label: 'Student Portal Settings' },
  { id: 'autosave', label: 'Autosave Settings' },
  { id: 'email', label: 'Email Settings' },
  { id: 'social', label: 'Social Media Settings' },
  { id: 'users', label: 'User Management' },
  { id: 'diagnostics', label: 'Database Diagnostics' },
] as const;

type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

const STUDENT_PORTAL_FIELD_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'full_name', label: 'Full Name' },
  { key: 'date_of_birth', label: 'Date of Birth' },
  { key: 'gender', label: 'Gender' },
  { key: 'nationality', label: 'Nationality' },
  { key: 'preferred_language', label: 'Preferred Language' },
  { key: 'primary_mobile', label: 'Primary Mobile Number' },
  { key: 'alternate_mobile', label: 'Alternate Mobile Number' },
  { key: 'email', label: 'Email Address' },
  { key: 'current_address', label: 'Current Address' },
  { key: 'permanent_address', label: 'Permanent Address' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'postal_code', label: 'Postal Code' },
  { key: 'education_records', label: 'At Least One Education Record' },
  { key: 'employment_status', label: 'Employment Status' },
  { key: 'emergency_contact_name', label: 'Emergency Contact Name' },
  { key: 'emergency_relationship', label: 'Emergency Contact Relationship' },
  { key: 'emergency_mobile', label: 'Emergency Contact Mobile' },
];

const STUDENT_PORTAL_DOC_CATEGORIES: string[] = [
  'Student Photograph',
  'Education Certificates',
  'Identity Proof',
  'Address Proof',
  'Resume',
  'Other Supporting Documents',
];

const DEFAULT_STUDENT_PORTAL_SETTINGS = {
  portal_enabled: true,
  link_validity_days: 7,
  allow_doc_replace_before_submit: true,
  show_gender_field: true,
  mandatory_fields_json: [
    'full_name',
    'date_of_birth',
    'primary_mobile',
    'email',
    'current_address',
    'city',
    'state',
    'postal_code',
    'education_records',
    'employment_status',
    'emergency_contact_name',
    'emergency_relationship',
    'emergency_mobile',
  ],
  mandatory_docs_json: ['Student Photograph', 'Identity Proof'],
  course_doc_requirements_json: {} as Record<string, string[]>,
  instructions_text:
    'Please complete all sections accurately and upload clear scans or photos of your supporting documents. You can save a draft at any point and resume later using this private link before submitting.',
  privacy_notice_text:
    'I confirm that all information and supporting documents submitted in this form are accurate and genuine. I consent to the institute securely storing and verifying these details solely for academic admission, regulatory compliance, and student support.',
  whatsapp_invite_template:
    'Hello {Student Name},\n\nCongratulations on your admission to {Course Name} ({Admission Number}) at {Institute Name}!\n\nPlease complete your Student Information & Document Verification Form using your private portal link below (valid until {Expiry Date}):\n{Portal Link}\n\nThank you,\nAdmissions Team',
  email_invite_subject: 'Complete Your Student Information Form — {Admission Number} | {Institute Name}',
  email_invite_template:
    'Dear {Student Name},\n\nWelcome to {Institute Name}! Your admission reference is {Admission Number} for {Course Name}.\n\nPlease complete your Student Information & Document Upload form at your earliest convenience using your personal link:\n{Portal Link}\n\nThis secure link expires on {Expiry Date}. You may save your progress as a draft and resume before final submission.\n\nWarm regards,\nAdmissions Team',
  correction_request_template:
    'Dear {Student Name},\n\nOur admissions team reviewed your Student Information Form ({Admission Number}) and requests corrections on the following items:\n{Correction Note}\n\nPlease update your details and re-submit using your private link:\n{Portal Link}\n\nThank you,\nAdmissions Team',
};

const THEME_PRESETS: Array<{ id: string; label: string; values: Partial<ThemeSettings> }> = [
  {
    id: 'corporate-blue',
    label: 'Corporate Blue',
    values: { mode: 'light', primary_color: '#1d4ed8', accent_color: '#0284c7', button_background: '#1d4ed8', hover_color: '#1e40af', link_color: '#1d4ed8' },
  },
  {
    id: 'emerald-academic',
    label: 'Academic Emerald',
    values: { mode: 'light', primary_color: '#047857', accent_color: '#0d9488', button_background: '#047857', hover_color: '#065f46', link_color: '#047857' },
  },
  {
    id: 'slate-executive',
    label: 'Executive Slate',
    values: { mode: 'light', primary_color: '#0f172a', accent_color: '#334155', button_background: '#0f172a', hover_color: '#1e293b', link_color: '#0f172a' },
  },
  {
    id: 'midnight-dark',
    label: 'Midnight Dark',
    values: { mode: 'dark', primary_color: '#2563eb', accent_color: '#38bdf8', button_background: '#2563eb', hover_color: '#1d4ed8', link_color: '#60a5fa' },
  },
];

const MEDIA_SLOTS = [
  { slot: 'main_logo', label: 'Main Header Logo', hint: 'PNG, JPG, WebP, or sanitized SVG (max 2 MB)' },
  { slot: 'login_logo', label: 'Login Page Logo', hint: 'Optional; defaults to Main Logo when unset' },
  { slot: 'admin_logo', label: 'Sidebar Logo', hint: 'Optional admin navigation mark; defaults to Main Logo' },
  { slot: 'footer_logo', label: 'Footer Logo', hint: 'Light/monochrome version for dark footer' },
  { slot: 'mobile_logo', label: 'Mobile Logo', hint: 'Compact icon for mobile header' },
  { slot: 'favicon', label: 'Browser Favicon', hint: 'PNG, SVG, or ICO (32x32 / 64x64)' },
];

const BRANDING_LOGO_SLOTS = [
  { slot: 'main_logo', label: 'Main Logo', hint: 'Used in public header, receipts & fallback across CRM (PNG, JPG, WebP, SVG · max 2 MB)', accept: '.png,.jpg,.jpeg,.webp,.svg' },
  { slot: 'login_logo', label: 'Login Page Logo (Optional)', hint: 'Shown on Sign In page; falls back to Main Logo', accept: '.png,.jpg,.jpeg,.webp,.svg' },
  { slot: 'admin_logo', label: 'Sidebar Logo (Optional)', hint: 'Shown in admin navigation sidebar; falls back to Main Logo', accept: '.png,.jpg,.jpeg,.webp,.svg' },
  { slot: 'favicon', label: 'Browser Favicon', hint: 'Displayed in browser tab (PNG, SVG, ICO · max 2 MB)', accept: '.png,.svg,.ico' },
] as const;

type BrandingSlot = (typeof BRANDING_LOGO_SLOTS)[number]['slot'];

export const SettingsPage: React.FC<{ initialTab?: SettingsTabId }> = ({ initialTab = 'general' }) => {
  const { user, publicBundle, hasPermission, toast, refreshPublicBundle } = useApp();
  const canManageAllSettings = hasPermission('settings.manage');
  const canManageBranding = canManageAllSettings || hasPermission('branding.manage');
  const isReadOnly = user?.role_slug === 'management_readonly';

  const [activeTab, setActiveTab] = useState<SettingsTabId>(() => {
    if (initialTab === 'general' && !canManageAllSettings && canManageBranding) {
      return 'branding';
    }
    return initialTab;
  });

  useEffect(() => {
    if (initialTab === 'general' && !canManageAllSettings && canManageBranding) {
      setActiveTab('branding');
    } else {
      setActiveTab(initialTab);
    }
  }, [initialTab, canManageAllSettings, canManageBranding]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [groups, setGroups] = useState<Record<string, Record<string, any>>>({});
  const [theme, setTheme] = useState<ThemeSettings>(DEFAULT_THEME);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [footerSections, setFooterSections] = useState<FooterSection[]>([]);
  const [media, setMedia] = useState<Record<string, any>>({});
  const [coursesList, setCoursesList] = useState<Array<{ id: number; code?: string | null; name: string }>>([]);

  // Branding local staged files/removals for real-time pre-save preview
  const [pendingLogoFiles, setPendingLogoFiles] = useState<Partial<Record<BrandingSlot, File>>>({});
  const [pendingLogoPreviews, setPendingLogoPreviews] = useState<Partial<Record<BrandingSlot, string>>>({});
  const [pendingLogoRemovals, setPendingLogoRemovals] = useState<Partial<Record<BrandingSlot, boolean>>>({});
  const [previewSurface, setPreviewSurface] = useState<'light' | 'dark'>('light');
  const previewUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Email testing & logs
  const [testEmailTo, setTestEmailTo] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [emailLogs, setEmailLogs] = useState<any[]>([]);

  // Users & Roles
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [permissions, setPermissions] = useState<any[]>([]);
  const [userOverrides, setUserOverrides] = useState<Array<{ admin_id: number; permission_id: number; effect: 'allow' | 'deny'; slug: string }>>([]);
  const [overrideUser, setOverrideUser] = useState<any | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<Record<number, 'inherit' | 'allow' | 'deny'>>({});
  const [savingOverrides, setSavingOverrides] = useState(false);
  const [createRoleOpen, setCreateRoleOpen] = useState(false);
  const [newRoleForm, setNewRoleForm] = useState<{ name: string; description: string; permission_ids: number[] }>({
    name: '',
    description: '',
    permission_ids: [],
  });
  const [userForm, setUserForm] = useState({
    id: 0,
    full_name: '',
    username: '',
    email: '',
    phone: '',
    role_id: 2,
    password: '',
    is_active: true,
  });

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminSettings();
      const loadedSettings = res.data.settings || {};
      setGroups({
        ...loadedSettings,
        branding: {
          ...DEFAULT_BRANDING,
          ...(loadedSettings.branding || {}),
        },
        admissions: {
          require_advance_for_enrolment: false,
          auto_confirm_on_advance_payment: true,
          require_tx_ref_for_non_cash: true,
          ...(loadedSettings.admissions || {}),
        },
        student_portal: {
          ...DEFAULT_STUDENT_PORTAL_SETTINGS,
          ...(loadedSettings.student_portal || {}),
        },
      });
      setTheme(res.data.theme || DEFAULT_THEME);
      setMedia(res.data.media || {});
      setCoursesList(Array.isArray(res.data.courses) ? res.data.courses : []);

      // Flatten/nest primary menu items cleanly
      const rawItems: MenuItem[] = res.data.menus?.[0]?.items || [];
      const roots = rawItems.filter((i) => !i.parent_id);
      setMenuItems(
        roots.map((r) => ({
          ...r,
          children: rawItems.filter((c) => c.parent_id && c.parent_id === r.id),
        }))
      );
      setFooterSections(res.data.footer_sections || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load CRM settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (activeTab === 'email') {
      api.getEmailLogs().then((r) => setEmailLogs(r.data.logs || [])).catch(() => null);
    }
    if (activeTab === 'users' && hasPermission('users.manage')) {
      Promise.all([api.listUsers(false), api.getRolesMatrix()])
        .then(([uRes, rRes]) => {
          setUsers(uRes.data.users || []);
          setRoles(rRes.data.roles || []);
          setPermissions(rRes.data.permissions || []);
          setUserOverrides(rRes.data.user_overrides || []);
        })
        .catch(() => null);
    }
  }, [activeTab, hasPermission]);

  const setGroupField = (group: string, key: string, value: any) => {
    setGroups((prev) => ({
      ...prev,
      [group]: { ...(prev[group] || {}), [key]: value },
    }));
  };

  const handleSaveGroup = async (group: string) => {
    if (isReadOnly) {
      toast('error', 'Permission Denied', 'Read-only roles cannot modify settings.');
      return;
    }
    setSaving(true);
    try {
      await api.updateSettingsGroup(group, groups[group] || {});
      toast('success', 'Settings Saved', `Updated ${group.replace('_', ' ')} settings in MySQL.`);
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save settings');
    } finally {
      setSaving(false);
    }
  };

  const clearPendingBrandingMedia = () => {
    Object.values(pendingLogoPreviews).forEach((url) => {
      if (url && url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
    });
    setPendingLogoFiles({});
    setPendingLogoPreviews({});
    setPendingLogoRemovals({});
  };

  const handleStageBrandingFile = (slot: BrandingSlot, file?: File) => {
    if (!file || isReadOnly) return;
    if (file.size > 2 * 1024 * 1024) {
      toast('error', 'File Too Large', 'Logo files must be 2 MB or smaller.');
      return;
    }
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const allowed = slot === 'favicon' ? ['png', 'svg', 'ico'] : ['png', 'jpg', 'jpeg', 'webp', 'svg'];
    if (!allowed.includes(ext)) {
      toast('error', 'Unsupported Format', `Please upload ${allowed.join(', ').toUpperCase()} for this slot.`);
      return;
    }
    const prevUrl = pendingLogoPreviews[slot];
    if (prevUrl && prevUrl.startsWith('blob:')) {
      URL.revokeObjectURL(prevUrl);
    }
    const objectUrl = URL.createObjectURL(file);
    previewUrlsRef.current.push(objectUrl);
    setPendingLogoFiles((prev) => ({ ...prev, [slot]: file }));
    setPendingLogoPreviews((prev) => ({ ...prev, [slot]: objectUrl }));
    setPendingLogoRemovals((prev) => {
      const copy = { ...prev };
      delete copy[slot];
      return copy;
    });
  };

  const handleStageBrandingRemove = (slot: BrandingSlot) => {
    if (isReadOnly) return;
    const prevUrl = pendingLogoPreviews[slot];
    if (prevUrl && prevUrl.startsWith('blob:')) {
      URL.revokeObjectURL(prevUrl);
    }
    setPendingLogoFiles((prev) => {
      const copy = { ...prev };
      delete copy[slot];
      return copy;
    });
    setPendingLogoPreviews((prev) => {
      const copy = { ...prev };
      delete copy[slot];
      return copy;
    });
    setPendingLogoRemovals((prev) => ({ ...prev, [slot]: true }));
  };

  const handleSaveBranding = async () => {
    if (isReadOnly) {
      toast('error', 'Permission Denied', 'Read-only roles cannot modify CRM branding.');
      return;
    }
    const brandingPayload = { ...DEFAULT_BRANDING, ...(groups.branding || {}) };
    if (!String(brandingPayload.crm_name || '').trim()) {
      toast('error', 'CRM Name Required', 'Please enter a valid CRM / Website Name.');
      return;
    }

    setSaving(true);
    try {
      // 1. Process staged removals
      let latestMedia = { ...media };
      for (const slot of Object.keys(pendingLogoRemovals) as BrandingSlot[]) {
        if (pendingLogoRemovals[slot] && latestMedia[slot]) {
          const rmRes = await api.removeMedia(slot);
          latestMedia = rmRes.data.media || {};
        }
      }
      // 2. Process staged logo uploads
      for (const slot of Object.keys(pendingLogoFiles) as BrandingSlot[]) {
        const file = pendingLogoFiles[slot];
        if (file) {
          const upRes = await api.uploadMedia(slot, file);
          latestMedia = upRes.data.media || {};
        }
      }
      setMedia(latestMedia);

      // 3. Persist branding configuration fields
      const res = await api.updateSettingsGroup('branding', brandingPayload);
      const savedSettings = (res.data as { settings?: Record<string, any> } | undefined)?.settings;
      if (savedSettings?.branding) {
        setGroups((prev) => ({
          ...prev,
          branding: { ...DEFAULT_BRANDING, ...savedSettings.branding },
        }));
      }
      clearPendingBrandingMedia();
      await refreshPublicBundle();
      toast('success', 'Branding Updated', 'CRM title, page titles, favicon, and logos updated across the platform.');
    } catch (err) {
      toast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save branding configuration');
    } finally {
      setSaving(false);
    }
  };

  const handleResetBrandingDefaults = async () => {
    if (isReadOnly) return;
    setGroups((prev) => ({
      ...prev,
      branding: { ...DEFAULT_BRANDING },
    }));
    clearPendingBrandingMedia();
    toast('info', 'Reset to Default Values', 'Preview updated to default branding. Click "Save Changes" to persist.');
  };

  const livePreviewBranding = useMemo(() => {
    const mediaUrls: Partial<Record<'main_logo' | 'admin_logo' | 'login_logo' | 'footer_logo' | 'favicon', string>> = {};
    (['main_logo', 'admin_logo', 'login_logo', 'favicon'] as BrandingSlot[]).forEach((slot) => {
      if (pendingLogoRemovals[slot]) {
        mediaUrls[slot] = '';
      } else if (pendingLogoPreviews[slot]) {
        mediaUrls[slot] = pendingLogoPreviews[slot];
      } else if (media[slot]?.url) {
        mediaUrls[slot] = media[slot].url;
      } else {
        mediaUrls[slot] = '';
      }
    });
    return resolveBranding(
      {
        ...publicBundle,
        settings: {
          ...publicBundle.settings,
          general: groups.general || publicBundle.settings.general,
          header: groups.header || publicBundle.settings.header,
          branding: groups.branding || publicBundle.settings.branding,
        },
        media,
      },
      {
        branding: groups.branding || DEFAULT_BRANDING,
        mediaUrls,
      }
    );
  }, [groups.branding, groups.general, groups.header, media, pendingLogoPreviews, pendingLogoRemovals, publicBundle]);

  const handleSaveMenu = async () => {
    setSaving(true);
    try {
      await api.saveMenus(menuItems);
      toast('success', 'Navigation Menu Saved');
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save menu');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveFooterAll = async () => {
    setSaving(true);
    try {
      await api.updateSettingsGroup('footer', groups.footer || {});
      await api.saveFooter(footerSections);
      toast('success', 'Footer Settings & Columns Saved');
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save footer');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTheme = async () => {
    setSaving(true);
    try {
      await api.saveTheme(theme);
      applyThemeVariables(theme, theme.mode === 'dark');
      toast('success', 'Theme Applied & Saved');
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save theme');
    } finally {
      setSaving(false);
    }
  };

  const handleMediaUpload = async (slot: string, file?: File) => {
    if (!file) return;
    setSaving(true);
    try {
      const res = await api.uploadMedia(slot, file);
      setMedia(res.data.media || {});
      toast('success', 'Media Uploaded', `Updated ${slot.replace('_', ' ')}`);
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Upload Failed', err instanceof Error ? err.message : 'Unable to upload asset');
    } finally {
      setSaving(false);
    }
  };

  const handleMediaRemove = async (slot: string) => {
    setSaving(true);
    try {
      const res = await api.removeMedia(slot);
      setMedia(res.data.media || {});
      toast('info', 'Media Removed');
      refreshPublicBundle();
    } catch (err) {
      toast('error', 'Remove Failed', err instanceof Error ? err.message : 'Unable to remove asset');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmailTo.trim()) return;
    setSendingTest(true);
    try {
      const res = await api.sendTestEmail(testEmailTo.trim());
      toast('success', 'Test Email Sent', res.message);
      api.getEmailLogs().then((r) => setEmailLogs(r.data.logs || [])).catch(() => null);
    } catch (err) {
      toast('error', 'SMTP Test Failed', err instanceof Error ? err.message : 'Email failed');
      api.getEmailLogs().then((r) => setEmailLogs(r.data.logs || [])).catch(() => null);
    } finally {
      setSendingTest(false);
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.saveUser(userForm);
      toast('success', userForm.id > 0 ? 'User Updated' : 'Administrator Created');
      setUserForm({ id: 0, full_name: '', username: '', email: '', phone: '', role_id: roles[1]?.id || 2, password: '', is_active: true });
      const uRes = await api.listUsers(false);
      setUsers(uRes.data.users || []);
    } catch (err) {
      toast('error', 'User Save Failed', err instanceof Error ? err.message : 'Unable to save user');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRolePerm = async (roleId: number, permId: number, currentIds: number[]) => {
    const next = currentIds.includes(permId)
      ? currentIds.filter((id) => id !== permId)
      : [...currentIds, permId];
    try {
      await api.saveRolePermissions(roleId, next);
      setRoles((prev) => prev.map((r) => (r.id === roleId ? { ...r, permission_ids: next } : r)));
      toast('success', 'Role Permissions Updated');
    } catch (err) {
      toast('error', 'Permission Update Failed', err instanceof Error ? err.message : 'Error');
    }
  };

  const handleCreateCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleForm.name.trim()) return;
    setSaving(true);
    try {
      await api.createCustomRole({
        name: newRoleForm.name.trim(),
        description: newRoleForm.description.trim(),
        permission_ids: newRoleForm.permission_ids,
      });
      toast('success', 'Custom Role Created', `${newRoleForm.name.trim()} is now available for assignment.`);
      setNewRoleForm({ name: '', description: '', permission_ids: [] });
      setCreateRoleOpen(false);
      const rRes = await api.getRolesMatrix();
      setRoles(rRes.data.roles || []);
      setPermissions(rRes.data.permissions || []);
      setUserOverrides(rRes.data.user_overrides || []);
    } catch (err) {
      toast('error', 'Role Creation Failed', err instanceof Error ? err.message : 'Unable to create custom role');
    } finally {
      setSaving(false);
    }
  };

  const openUserOverridesModal = (u: any) => {
    const draft: Record<number, 'inherit' | 'allow' | 'deny'> = {};
    userOverrides
      .filter((o) => Number(o.admin_id) === Number(u.id))
      .forEach((o) => {
        draft[Number(o.permission_id)] = o.effect;
      });
    setOverrideDraft(draft);
    setOverrideUser(u);
  };

  const handleSaveUserOverrides = async () => {
    if (!overrideUser) return;
    setSavingOverrides(true);
    try {
      const overrides: Array<{ permission_id: number; effect: 'allow' | 'deny' }> = Object.entries(overrideDraft)
        .filter(([, mode]) => mode === 'allow' || mode === 'deny')
        .map(([permId, mode]) => ({
          permission_id: Number(permId),
          effect: mode as 'allow' | 'deny',
        }));
      await api.saveUserPermissions(Number(overrideUser.id), overrides);
      toast('success', 'User Permissions Updated', `Saved per-user access rules for ${overrideUser.full_name}.`);
      const rRes = await api.getRolesMatrix();
      setUserOverrides(rRes.data.user_overrides || []);
      setOverrideUser(null);
    } catch (err) {
      toast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to update user overrides');
    } finally {
      setSavingOverrides(false);
    }
  };

  const moveItem = <T,>(arr: T[], idx: number, dir: -1 | 1): T[] => {
    const target = idx + dir;
    if (target < 0 || target >= arr.length) return arr;
    const copy = [...arr];
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    return copy;
  };

  const g = (grp: string) => groups[grp] || {};

  return (
    <AdminLayout title="Website & System Settings" breadcrumb="Settings">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Vertical Tab Navigation (Horizontal scrollable tab bar below lg) */}
        <aside className="lg:col-span-3 min-w-0">
          <div className="flex gap-1 overflow-x-auto no-scrollbar rounded-xl border border-slate-200 bg-white p-2 lg:flex-col dark:border-slate-800 dark:bg-slate-900">
            {SETTINGS_TABS.filter((t) => {
              if (t.id === 'users') return hasPermission('users.manage');
              if (t.id === 'diagnostics') return hasPermission('diagnostics.view');
              if (t.id === 'branding' || t.id === 'logos') return canManageBranding;
              return canManageAllSettings;
            }).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex shrink-0 whitespace-nowrap lg:w-full items-center rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                  activeTab === t.id
                    ? 'bg-blue-50 text-[var(--crm-primary)] dark:bg-blue-950/40 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </aside>

        {/* Right Active Tab Content */}
        <div className="lg:col-span-9">
          {error && activeTab !== 'diagnostics' && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          {loading && activeTab !== 'diagnostics' ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-slate-900">
              Loading settings from MySQL...
            </div>
          ) : (
            <>
              {/* 1. General Settings & Admissions Rules */}
              {activeTab === 'general' && (
                <div className="space-y-6">
                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">General Institute Settings</h2>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {[
                        ['institute_name', 'Institute Name'],
                        ['website_url', 'Website URL'],
                        ['contact_email', 'Contact Email'],
                        ['contact_phone', 'Contact Phone'],
                        ['whatsapp_number', 'WhatsApp Number (digits with country code)'],
                        ['address', 'Address'],
                      ].map(([k, lbl]) => (
                        <div key={k}>
                          <label className="block text-xs font-medium mb-1">{lbl}</label>
                          <input
                            value={g('general')[k] ?? ''}
                            onChange={(e) => setGroupField('general', k, e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSaveGroup('general')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save General Settings
                    </button>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">Admissions &amp; Advance Payment Rules</h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Control advance collection requirements, automatic Admission Pending confirmation, and transaction reference enforcement across Enrolment and Fee modules.
                      </p>
                    </div>
                    <div className="space-y-3 text-xs">
                      <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={Boolean(g('admissions').require_advance_for_enrolment ?? false)}
                          onChange={(e) => setGroupField('admissions', 'require_advance_for_enrolment', e.target.checked)}
                        />
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            Require Advance Payment for Immediate Enrolment Confirmation
                          </div>
                          <div className="text-slate-500">
                            When enabled, creating an enrolment without an advance payment requires saving as Admission Pending until a verified payment is recorded.
                          </div>
                        </div>
                      </label>

                      <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={Boolean(g('admissions').auto_confirm_on_advance_payment ?? true)}
                          onChange={(e) => setGroupField('admissions', 'auto_confirm_on_advance_payment', e.target.checked)}
                        />
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            Auto-Confirm Admission Pending When Verified Payment Is Collected
                          </div>
                          <div className="text-slate-500">
                            Automatically promotes a student from Admission Pending to Enrolled as soon as a verified advance or fee payment is recorded or gateway-verified.
                          </div>
                        </div>
                      </label>

                      <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={Boolean(g('admissions').require_tx_ref_for_non_cash ?? true)}
                          onChange={(e) => setGroupField('admissions', 'require_tx_ref_for_non_cash', e.target.checked)}
                        />
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            Require Transaction Reference / UTR for Electronic &amp; Cheque Payments
                          </div>
                          <div className="text-slate-500">
                            Enforces a non-empty UTR, transaction ID, card approval code, or cheque number for UPI, Bank Transfer, Card, and Cheque receipts.
                          </div>
                        </div>
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSaveGroup('admissions')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save Admissions Rules
                    </button>
                  </div>
                </div>
              )}

              {/* 1b. Branding & Identity */}
              {activeTab === 'branding' && (
                <div className="space-y-6">
                  {isReadOnly && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                      Read-only role access: you can preview branding settings, but changes cannot be saved.
                    </div>
                  )}

                  {/* Website Identity */}
                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold text-slate-900 dark:text-white">
                          Website Identity &amp; Dynamic Titles
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Configure the centralized CRM name, browser tab suffix, public landing title, and login title used across all pages, receipts, and exports.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={saving || isReadOnly}
                        onClick={handleResetBrandingDefaults}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset to Default
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium mb-1">CRM / Website Name</label>
                        <input
                          value={g('branding').crm_name ?? ''}
                          onChange={(e) => setGroupField('branding', 'crm_name', e.target.value)}
                          placeholder="e.g. Acme Admissions CRM"
                          disabled={isReadOnly}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Browser Tab Title Suffix</label>
                        <input
                          value={g('branding').browser_tab_title ?? ''}
                          onChange={(e) => setGroupField('branding', 'browser_tab_title', e.target.value)}
                          placeholder="e.g. Acme Admissions"
                          disabled={isReadOnly}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        />
                        <p className="mt-1 text-[11px] text-slate-400">
                          Shown after page names (e.g. Dashboard | {g('branding').browser_tab_title || g('branding').crm_name || 'Student Enquiry CRM'})
                        </p>
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Default Public Page Title</label>
                        <input
                          value={g('branding').default_page_title ?? ''}
                          onChange={(e) => setGroupField('branding', 'default_page_title', e.target.value)}
                          placeholder="e.g. Student Enquiry & Course Admissions"
                          disabled={isReadOnly}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Login Page Title</label>
                        <input
                          value={g('branding').login_page_title ?? ''}
                          onChange={(e) => setGroupField('branding', 'login_page_title', e.target.value)}
                          placeholder="Administrator Sign In"
                          disabled={isReadOnly}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium mb-1">Tagline (Optional)</label>
                        <input
                          value={g('branding').tagline ?? ''}
                          onChange={(e) => setGroupField('branding', 'tagline', e.target.value)}
                          placeholder="Admissions & Lead Management"
                          disabled={isReadOnly}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Logo Uploads & Layout Sizing */}
                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Logo Management &amp; Sizing Rules
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Upload logos and preview sizing/alignment changes immediately before clicking Save Changes.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {BRANDING_LOGO_SLOTS.map((slotCfg) => {
                        const isRemoved = Boolean(pendingLogoRemovals[slotCfg.slot]);
                        const stagedUrl = pendingLogoPreviews[slotCfg.slot];
                        const storedAsset = media[slotCfg.slot];
                        const activeUrl = isRemoved ? '' : stagedUrl || storedAsset?.url || '';
                        const hasPending = Boolean(stagedUrl) || (isRemoved && Boolean(storedAsset?.url));

                        return (
                          <div
                            key={slotCfg.slot}
                            className="rounded-lg border border-slate-200 p-4 space-y-3 dark:border-slate-800"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {slotCfg.label}
                                </div>
                                <div className="text-[11px] text-slate-500">{slotCfg.hint}</div>
                              </div>
                              {hasPending && (
                                <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  Unsaved
                                </span>
                              )}
                            </div>

                            <div className="flex h-16 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-950">
                              {activeUrl ? (
                                <img
                                  src={activeUrl}
                                  alt={slotCfg.label}
                                  referrerPolicy="no-referrer"
                                  className="max-h-12 max-w-full object-contain"
                                />
                              ) : (
                                <span className="text-xs text-slate-400">
                                  {slotCfg.slot === 'login_logo' || slotCfg.slot === 'admin_logo'
                                    ? 'Falls back to Main Logo'
                                    : 'No asset uploaded'}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <label
                                className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium dark:border-slate-700 ${
                                  isReadOnly ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                <Upload className="h-3.5 w-3.5" />
                                {activeUrl ? 'Replace' : 'Choose File'}
                                <input
                                  type="file"
                                  accept={slotCfg.accept}
                                  disabled={isReadOnly}
                                  onChange={(e) => {
                                    handleStageBrandingFile(slotCfg.slot, e.target.files?.[0]);
                                    e.currentTarget.value = '';
                                  }}
                                  className="hidden"
                                />
                              </label>
                              {activeUrl && (
                                <button
                                  type="button"
                                  disabled={isReadOnly}
                                  onClick={() => handleStageBrandingRemove(slotCfg.slot)}
                                  className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/50 dark:hover:bg-red-950/30"
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-3 dark:border-slate-800">
                      <div>
                        <label className="block text-xs font-medium mb-1">Logo Width (px)</label>
                        <input
                          type="number"
                          min={20}
                          max={400}
                          disabled={isReadOnly}
                          value={g('branding').logo_width ?? 140}
                          onChange={(e) => setGroupField('branding', 'logo_width', Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Logo Height (px)</label>
                        <input
                          type="number"
                          min={16}
                          max={200}
                          disabled={isReadOnly}
                          value={g('branding').logo_height ?? 36}
                          onChange={(e) => setGroupField('branding', 'logo_height', Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Logo Display Mode</label>
                        <select
                          disabled={isReadOnly}
                          value={g('branding').logo_display_mode ?? 'contain'}
                          onChange={(e) => setGroupField('branding', 'logo_display_mode', e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="contain">Contain (Preserve Aspect Ratio)</option>
                          <option value="cover">Cover (Crop to Box)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Max Logo Width (px)</label>
                        <input
                          type="number"
                          min={20}
                          max={500}
                          disabled={isReadOnly}
                          value={g('branding').logo_max_width ?? 200}
                          onChange={(e) => setGroupField('branding', 'logo_max_width', Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Max Logo Height (px)</label>
                        <input
                          type="number"
                          min={16}
                          max={240}
                          disabled={isReadOnly}
                          value={g('branding').logo_max_height ?? 48}
                          onChange={(e) => setGroupField('branding', 'logo_max_height', Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1">Logo Alignment</label>
                        <select
                          disabled={isReadOnly}
                          value={g('branding').logo_alignment ?? 'left'}
                          onChange={(e) => setGroupField('branding', 'logo_alignment', e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="left">Left Aligned</option>
                          <option value="center">Center Aligned</option>
                          <option value="right">Right Aligned</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Interactive Live Preview (Before Saving) */}
                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Eye className="h-4 w-4 text-[var(--crm-primary)]" />
                        <div>
                          <h2 className="text-base font-bold text-slate-900 dark:text-white">
                            Live Brand Preview (Real-Time)
                          </h2>
                          <p className="text-xs text-slate-500">
                            Shows how your Sidebar, Top Header, Browser Tab, and Login Page will appear before saving.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                        {(['light', 'dark'] as const).map((surf) => (
                          <button
                            key={surf}
                            type="button"
                            onClick={() => setPreviewSurface(surf)}
                            className={`rounded px-2.5 py-1 text-xs font-medium capitalize ${
                              previewSurface === surf
                                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {surf} Preview
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Browser Tab Preview */}
                    <div className="rounded-lg border border-slate-200 bg-slate-100/80 p-3 dark:border-slate-700 dark:bg-slate-950">
                      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 mb-2">
                        Browser Tab &amp; Top Header Preview
                      </div>
                      <div className="inline-flex max-w-xs items-center gap-2 rounded-t-lg border border-b-0 border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                        {livePreviewBranding.faviconUrl ? (
                          <img
                            src={livePreviewBranding.faviconUrl}
                            alt="Favicon"
                            className="h-4 w-4 shrink-0 object-contain"
                          />
                        ) : (
                          <span className="h-3.5 w-3.5 shrink-0 rounded-sm bg-[var(--crm-primary)]" />
                        )}
                        <span className="truncate">
                          Dashboard | {livePreviewBranding.browserTabTitle}
                        </span>
                      </div>

                      <div
                        className={`flex items-center justify-between gap-4 rounded-lg border px-4 py-3 ${
                          previewSurface === 'dark'
                            ? 'border-slate-700 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-900'
                        }`}
                      >
                        <div className="min-w-0 max-w-[300px]">
                          <BrandMark
                            branding={livePreviewBranding}
                            variant="header"
                            showTagline={Boolean(livePreviewBranding.tagline)}
                            darkSurface={previewSurface === 'dark'}
                          />
                        </div>
                        <div className="hidden sm:flex items-center gap-4 text-xs opacity-75">
                          <span>Home</span>
                          <span>Courses</span>
                          <span>Enquiry</span>
                        </div>
                      </div>
                    </div>

                    {/* Sidebar & Login Previews */}
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {/* Sidebar Preview */}
                      <div
                        className={`rounded-lg border p-4 space-y-3 ${
                          previewSurface === 'dark'
                            ? 'border-slate-700 bg-slate-900 text-slate-200'
                            : 'border-slate-200 bg-white text-slate-800'
                        }`}
                      >
                        <div className="text-[11px] font-medium uppercase tracking-wide opacity-60">
                          Sidebar Preview (256px width)
                        </div>
                        <div
                          className={`mx-auto w-60 rounded-lg border ${
                            previewSurface === 'dark' ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-slate-50/70'
                          }`}
                        >
                          <div
                            className={`flex h-16 items-center border-b px-4 ${
                              previewSurface === 'dark' ? 'border-slate-800' : 'border-slate-200'
                            }`}
                          >
                            <BrandMark
                              branding={livePreviewBranding}
                              variant="sidebar"
                              darkSurface={previewSurface === 'dark'}
                            />
                          </div>
                          <div className="space-y-1 p-3 text-xs">
                            <div className="rounded bg-blue-600/10 px-2.5 py-1.5 font-semibold text-blue-600 dark:text-blue-400">
                              Dashboard
                            </div>
                            <div className="px-2.5 py-1.5 opacity-70">Student Enquiries</div>
                            <div className="px-2.5 py-1.5 opacity-70">Student Enrolment</div>
                          </div>
                        </div>
                      </div>

                      {/* Login Page Preview */}
                      <div
                        className={`rounded-lg border p-4 space-y-3 ${
                          previewSurface === 'dark'
                            ? 'border-slate-700 bg-slate-950 text-slate-200'
                            : 'border-slate-200 bg-slate-50 text-slate-900'
                        }`}
                      >
                        <div className="text-[11px] font-medium uppercase tracking-wide opacity-60">
                          Login Page Preview
                        </div>
                        <div
                          className={`rounded-lg border p-4 space-y-3 ${
                            previewSurface === 'dark' ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <BrandMark
                            branding={livePreviewBranding}
                            variant="login"
                            showTagline
                            darkSurface={previewSurface === 'dark'}
                          />
                          <div className="text-sm font-bold">
                            {livePreviewBranding.loginPageTitle}
                          </div>
                          <div className="h-7 rounded border border-slate-300/60 bg-slate-100/60 dark:border-slate-700 dark:bg-slate-950" />
                          <div className="h-7 rounded bg-[var(--crm-btn-bg)] text-center text-xs font-semibold leading-7 text-white">
                            Sign In to CRM
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                      <button
                        type="button"
                        disabled={saving || isReadOnly}
                        onClick={handleResetBrandingDefaults}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset to Default
                      </button>
                      <button
                        type="button"
                        disabled={saving || isReadOnly}
                        onClick={handleSaveBranding}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--crm-primary-hover)] disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {saving ? 'Saving Branding...' : 'Save Changes'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 2. Header Settings */}
              {activeTab === 'header' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Public Header Configuration</h2>
                  <div className="flex flex-wrap gap-6">
                    <label className="inline-flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={Boolean(g('header').header_enabled ?? true)}
                        onChange={(e) => setGroupField('header', 'header_enabled', e.target.checked)}
                      />
                      Enable Public Header
                    </label>
                    <label className="inline-flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={Boolean(g('header').sticky_header ?? true)}
                        onChange={(e) => setGroupField('header', 'sticky_header', e.target.checked)}
                      />
                      Sticky Header
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Website Brand Text</label>
                      <input
                        value={g('header').website_name ?? ''}
                        onChange={(e) => setGroupField('header', 'website_name', e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Logo Width (px)</label>
                      <input
                        type="number"
                        value={g('header').logo_width ?? 140}
                        onChange={(e) => setGroupField('header', 'logo_width', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Logo Height (px)</label>
                      <input
                        type="number"
                        value={g('header').logo_height ?? 36}
                        onChange={(e) => setGroupField('header', 'logo_height', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Header Height (px)</label>
                      <input
                        type="number"
                        value={g('header').header_height ?? 72}
                        onChange={(e) => setGroupField('header', 'header_height', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Background Color</label>
                      <input
                        type="color"
                        value={g('header').header_bg || '#ffffff'}
                        onChange={(e) => setGroupField('header', 'header_bg', e.target.value)}
                        className="h-9 w-full rounded border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Text Color</label>
                      <input
                        type="color"
                        value={g('header').header_text_color || '#0f172a'}
                        onChange={(e) => setGroupField('header', 'header_text_color', e.target.value)}
                        className="h-9 w-full rounded border border-slate-300"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSaveGroup('header')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Header Settings
                  </button>
                </div>
              )}

              {/* 3. Menu Management */}
              {activeTab === 'menu' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">Header Menu Management</h2>
                      <p className="text-xs text-slate-500">Add, edit, reorder, enable/disable navigation links and dropdown submenus.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setMenuItems((prev) => [
                          ...prev,
                          { label: 'New Link', url: '#enquiry-form', link_type: 'internal', open_new_tab: false, is_active: true, sort_order: prev.length + 1, children: [] },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Item
                    </button>
                  </div>

                  <div className="space-y-3">
                    {menuItems.map((item, idx) => (
                      <div key={idx} className="rounded-lg border border-slate-200 p-3 space-y-2 dark:border-slate-800">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                          <input
                            value={item.label}
                            onChange={(e) => setMenuItems((prev) => prev.map((m, i) => (i === idx ? { ...m, label: e.target.value } : m)))}
                            placeholder="Label"
                            className="sm:col-span-3 rounded border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            value={item.url}
                            onChange={(e) => setMenuItems((prev) => prev.map((m, i) => (i === idx ? { ...m, url: e.target.value } : m)))}
                            placeholder="#courses or https://..."
                            className="sm:col-span-4 rounded border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <label className="sm:col-span-2 inline-flex items-center gap-1 text-xs">
                            <input
                              type="checkbox"
                              checked={item.open_new_tab}
                              onChange={(e) => setMenuItems((prev) => prev.map((m, i) => (i === idx ? { ...m, open_new_tab: e.target.checked } : m)))}
                            />
                            New Tab
                          </label>
                          <div className="sm:col-span-3 flex items-center justify-end gap-1">
                            <button type="button" onClick={() => setMenuItems((prev) => moveItem(prev, idx, -1))} className="rounded border border-slate-200 p-1 dark:border-slate-700"><ArrowUp className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => setMenuItems((prev) => moveItem(prev, idx, 1))} className="rounded border border-slate-200 p-1 dark:border-slate-700"><ArrowDown className="h-3.5 w-3.5" /></button>
                            <button
                              type="button"
                              onClick={() =>
                                setMenuItems((prev) =>
                                  prev.map((m, i) =>
                                    i === idx
                                      ? { ...m, children: [...(m.children || []), { label: 'Submenu Item', url: '#courses', link_type: 'internal', open_new_tab: false, is_active: true, sort_order: (m.children?.length || 0) + 1 }] }
                                      : m
                                  )
                                )
                              }
                              className="rounded border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700"
                            >
                              + Sub
                            </button>
                            <button type="button" onClick={() => setMenuItems((prev) => prev.filter((_, i) => i !== idx))} className="rounded p-1 text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </div>

                        {item.children && item.children.length > 0 && (
                          <div className="ml-2 sm:ml-6 space-y-1.5 border-l border-slate-200 pl-3 dark:border-slate-800">
                            {item.children.map((sub, sIdx) => (
                              <div key={sIdx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                <input
                                  value={sub.label}
                                  onChange={(e) =>
                                    setMenuItems((prev) =>
                                      prev.map((m, i) =>
                                        i === idx
                                          ? { ...m, children: m.children!.map((c, j) => (j === sIdx ? { ...c, label: e.target.value } : c)) }
                                          : m
                                      )
                                    )
                                  }
                                  className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                                />
                                <input
                                  value={sub.url}
                                  onChange={(e) =>
                                    setMenuItems((prev) =>
                                      prev.map((m, i) =>
                                        i === idx
                                          ? { ...m, children: m.children!.map((c, j) => (j === sIdx ? { ...c, url: e.target.value } : c)) }
                                          : m
                                      )
                                    )
                                  }
                                  className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMenuItems((prev) =>
                                      prev.map((m, i) =>
                                        i === idx ? { ...m, children: m.children!.filter((_, j) => j !== sIdx) } : m
                                      )
                                    )
                                  }
                                  className="text-red-600 p-1"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveMenu}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Navigation Menu
                  </button>
                </div>
              )}

              {/* 4. Footer Settings */}
              {activeTab === 'footer' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Footer Settings &amp; Columns</h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium mb-1">Institute Footer Heading</label>
                      <input value={g('footer').footer_institute_name ?? ''} onChange={(e) => setGroupField('footer', 'footer_institute_name', e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Copyright Notice</label>
                      <input value={g('footer').footer_copyright ?? ''} onChange={(e) => setGroupField('footer', 'footer_copyright', e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium mb-1">Description</label>
                      <textarea rows={2} value={g('footer').footer_description ?? ''} onChange={(e) => setGroupField('footer', 'footer_description', e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Privacy Policy URL</label>
                      <input value={g('footer').privacy_policy_url ?? ''} onChange={(e) => setGroupField('footer', 'privacy_policy_url', e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Terms &amp; Conditions URL</label>
                      <input value={g('footer').terms_url ?? ''} onChange={(e) => setGroupField('footer', 'terms_url', e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Footer Background</label>
                      <input type="color" value={g('footer').footer_bg || '#0f172a'} onChange={(e) => setGroupField('footer', 'footer_bg', e.target.value)} className="h-9 w-full rounded border border-slate-300" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Footer Text Color</label>
                      <input type="color" value={g('footer').footer_text_color || '#e2e8f0'} onChange={(e) => setGroupField('footer', 'footer_text_color', e.target.value)} className="h-9 w-full rounded border border-slate-300" />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4 space-y-3 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Footer Link Columns</h3>
                      <button
                        type="button"
                        onClick={() => setFooterSections((prev) => [...prev, { title: 'New Column', sort_order: prev.length + 1, is_active: true, links: [] }])}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs dark:border-slate-700"
                      >
                        + Add Column
                      </button>
                    </div>
                    {footerSections.map((sec, sIdx) => (
                      <div key={sIdx} className="rounded-lg border border-slate-200 p-3 space-y-2 dark:border-slate-800">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <input
                            value={sec.title}
                            onChange={(e) => setFooterSections((prev) => prev.map((s, i) => (i === sIdx ? { ...s, title: e.target.value } : s)))}
                            className="min-w-0 flex-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setFooterSections((prev) =>
                                  prev.map((s, i) =>
                                    i === sIdx ? { ...s, links: [...s.links, { label: 'Link', url: '#', open_new_tab: false, sort_order: s.links.length + 1, is_active: true }] } : s
                                  )
                                )
                              }
                              className="rounded border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700"
                            >
                              + Link
                            </button>
                            <button type="button" onClick={() => setFooterSections((prev) => prev.filter((_, i) => i !== sIdx))} className="text-red-600 p-1">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {sec.links.map((lnk, lIdx) => (
                          <div key={lIdx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                            <input
                              value={lnk.label}
                              onChange={(e) => setFooterSections((prev) => prev.map((s, i) => (i === sIdx ? { ...s, links: s.links.map((l, j) => (j === lIdx ? { ...l, label: e.target.value } : l)) } : s)))}
                              className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                            <input
                              value={lnk.url}
                              onChange={(e) => setFooterSections((prev) => prev.map((s, i) => (i === sIdx ? { ...s, links: s.links.map((l, j) => (j === lIdx ? { ...l, url: e.target.value } : l)) } : s)))}
                              className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                            <button
                              type="button"
                              onClick={() => setFooterSections((prev) => prev.map((s, i) => (i === sIdx ? { ...s, links: s.links.filter((_, j) => j !== lIdx) } : s)))}
                              className="text-red-600 p-1"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>

                  <button type="button" disabled={saving} onClick={handleSaveFooterAll} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                    <Save className="h-3.5 w-3.5" />
                    Save Footer Configuration
                  </button>
                </div>
              )}

              {/* 5. Logo & Media Management */}
              {activeTab === 'logos' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Logo &amp; Brand Media Management</h2>
                  <p className="text-xs text-slate-500">Supports PNG, JPG, JPEG, WebP, ICO, and server-sanitized SVG up to 2 MB.</p>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {MEDIA_SLOTS.map((m) => {
                      const asset = media[m.slot];
                      return (
                        <div key={m.slot} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">{m.label}</div>
                          <div className="text-xs text-slate-500">{m.hint}</div>
                          <div className="my-3 flex h-16 items-center justify-center rounded bg-slate-50 p-2 dark:bg-slate-950">
                            {asset?.url ? (
                              <img src={asset.url} alt={m.label} referrerPolicy="no-referrer" className="max-h-12 object-contain" />
                            ) : (
                              <span className="text-xs text-slate-400">No asset uploaded</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700">
                              <Upload className="h-3.5 w-3.5" />
                              {asset ? 'Replace' : 'Upload'}
                              <input
                                type="file"
                                accept=".png,.jpg,.jpeg,.webp,.svg,.ico"
                                onChange={(e) => handleMediaUpload(m.slot, e.target.files?.[0])}
                                className="hidden"
                              />
                            </label>
                            {asset && (
                              <button
                                type="button"
                                onClick={() => handleMediaRemove(m.slot)}
                                className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 6. Theme Customization */}
              {activeTab === 'theme' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">Visual Theme Editor</h2>
                      <p className="text-xs text-slate-500">Changes preview immediately via CSS variables and persist in MySQL.</p>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                      {(['light', 'dark', 'custom'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            const next = { ...theme, mode: m };
                            setTheme(next);
                            applyThemeVariables(next, m === 'dark');
                          }}
                          className={`rounded px-3 py-1 text-xs font-medium capitalize ${
                            theme.mode === m ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {THEME_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          const next = { ...theme, ...p.values, preset_name: p.id };
                          setTheme(next);
                          applyThemeVariables(next, next.mode === 'dark');
                        }}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:border-[var(--crm-primary)] dark:border-slate-700"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    {([
                      ['primary_color', 'Primary'],
                      ['secondary_color', 'Secondary'],
                      ['accent_color', 'Accent'],
                      ['background_color', 'Background'],
                      ['card_background', 'Card Surface'],
                      ['heading_color', 'Heading Text'],
                      ['body_text_color', 'Body Text'],
                      ['button_background', 'Button Fill'],
                      ['button_text_color', 'Button Text'],
                      ['hover_color', 'Button Hover'],
                      ['input_border_color', 'Input Border'],
                      ['link_color', 'Link Color'],
                      ['success_color', 'Success'],
                      ['warning_color', 'Warning'],
                      ['error_color', 'Error'],
                    ] as const).map(([key, label]) => (
                      <div key={key} className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                          {label}
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={theme[key]}
                            onChange={(e) => {
                              const next = { ...theme, [key]: e.target.value };
                              setTheme(next);
                              applyThemeVariables(next, next.mode === 'dark');
                            }}
                            className="h-7 w-9 cursor-pointer rounded border border-slate-300"
                          />
                          <span className="font-mono-tabular text-[11px]">{theme[key]}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button type="button" disabled={saving} onClick={handleSaveTheme} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                    <Save className="h-3.5 w-3.5" />
                    Save Theme Settings
                  </button>
                </div>
              )}

              {/* 7. Enquiry Form Settings */}
              {activeTab === 'enquiry_form' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Enquiry Form Copy &amp; Messages</h2>
                  {[
                    ['hero_heading', 'Hero Main Heading'],
                    ['hero_subheading', 'Hero Subheading'],
                    ['submit_button_text', 'Submit Button Label'],
                    ['success_message', 'Confirmation Message'],
                  ].map(([k, lbl]) => (
                    <div key={k}>
                      <label className="block text-xs font-medium mb-1">{lbl}</label>
                      <input
                        value={g('enquiry_form')[k] ?? ''}
                        onChange={(e) => setGroupField('enquiry_form', k, e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  ))}
                  <button type="button" disabled={saving} onClick={() => handleSaveGroup('enquiry_form')} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                    <Save className="h-3.5 w-3.5" />
                    Save Form Settings
                  </button>
                </div>
              )}

              {/* 7b. Student Portal Settings */}
              {activeTab === 'student_portal' && (() => {
                const sp = {
                  ...DEFAULT_STUDENT_PORTAL_SETTINGS,
                  ...g('student_portal'),
                };
                const mandatoryFields: string[] = Array.isArray(sp.mandatory_fields_json)
                  ? sp.mandatory_fields_json
                  : DEFAULT_STUDENT_PORTAL_SETTINGS.mandatory_fields_json;
                const mandatoryDocs: string[] = Array.isArray(sp.mandatory_docs_json)
                  ? sp.mandatory_docs_json
                  : DEFAULT_STUDENT_PORTAL_SETTINGS.mandatory_docs_json;
                const courseDocReqs: Record<string, string[]> =
                  sp.course_doc_requirements_json && typeof sp.course_doc_requirements_json === 'object'
                    ? sp.course_doc_requirements_json
                    : {};

                const togglePortalField = (fieldKey: string) => {
                  const next = mandatoryFields.includes(fieldKey)
                    ? mandatoryFields.filter((f) => f !== fieldKey)
                    : [...mandatoryFields, fieldKey];
                  setGroupField('student_portal', 'mandatory_fields_json', next);
                };

                const toggleMandatoryDoc = (cat: string) => {
                  const next = mandatoryDocs.includes(cat)
                    ? mandatoryDocs.filter((c) => c !== cat)
                    : [...mandatoryDocs, cat];
                  setGroupField('student_portal', 'mandatory_docs_json', next);
                };

                const toggleCourseDoc = (courseId: number, cat: string) => {
                  const key = String(courseId);
                  const current = Array.isArray(courseDocReqs[key]) ? courseDocReqs[key] : [];
                  const updated = current.includes(cat) ? current.filter((c) => c !== cat) : [...current, cat];
                  const nextMap = { ...courseDocReqs };
                  if (updated.length > 0) {
                    nextMap[key] = updated;
                  } else {
                    delete nextMap[key];
                  }
                  setGroupField('student_portal', 'course_doc_requirements_json', nextMap);
                };

                return (
                  <div className="space-y-6">
                    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                      <div>
                        <h2 className="text-base font-bold text-slate-900 dark:text-white">
                          Student Information Collection Portal
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Configure secure student registration links (<code className="font-mono-tabular">/student-registration/{'{token}'}</code>), expiration, mandatory fields, required documents, and invitation templates.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-2.5 text-xs">
                          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={Boolean(sp.portal_enabled)}
                              onChange={(e) => setGroupField('student_portal', 'portal_enabled', e.target.checked)}
                            />
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-white">Enable Student Information Portal</div>
                              <div className="text-slate-500">When disabled, public registration links temporarily pause student submissions.</div>
                            </div>
                          </label>

                          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={Boolean(sp.allow_doc_replace_before_submit)}
                              onChange={(e) => setGroupField('student_portal', 'allow_doc_replace_before_submit', e.target.checked)}
                            />
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-white">Allow Document Replacement Before Submission</div>
                              <div className="text-slate-500">Students can remove or replace uploaded files while in Draft or Correction Required status.</div>
                            </div>
                          </label>

                          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={Boolean(sp.show_gender_field)}
                              onChange={(e) => setGroupField('student_portal', 'show_gender_field', e.target.checked)}
                            />
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-white">Show Gender Field in Personal Details</div>
                              <div className="text-slate-500">Controls visibility of the Gender selector in Step 1 of the student portal.</div>
                            </div>
                          </label>
                        </div>

                        <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <label className="block text-xs font-semibold text-slate-900 dark:text-white mb-1">
                            Default Portal Link Validity (Days)
                          </label>
                          <p className="text-[11px] text-slate-500 mb-3">
                            New student form links expire automatically after this number of days (1–90 days). Admins can override per student when generating a link.
                          </p>
                          <input
                            type="number"
                            min={1}
                            max={90}
                            value={sp.link_validity_days ?? 7}
                            onChange={(e) => setGroupField('student_portal', 'link_validity_days', Number(e.target.value))}
                            className="w-36 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Mandatory Fields */}
                    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">Mandatory Student Form Fields</h3>
                        <p className="text-xs text-slate-500">Selected fields are required before the student can complete final submission.</p>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 text-xs">
                        {STUDENT_PORTAL_FIELD_OPTIONS.map((f) => (
                          <label
                            key={f.key}
                            className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/50"
                          >
                            <input
                              type="checkbox"
                              checked={mandatoryFields.includes(f.key)}
                              onChange={() => togglePortalField(f.key)}
                            />
                            <span className="text-slate-700 dark:text-slate-200">{f.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* Mandatory Documents (Global + Per-Course) */}
                    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">Mandatory Document Uploads</h3>
                        <p className="text-xs text-slate-500">Choose default required document categories globally and optional per-course overrides.</p>
                      </div>
                      <div>
                        <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">Default Global Mandatory Documents</div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 text-xs">
                          {STUDENT_PORTAL_DOC_CATEGORIES.map((cat) => (
                            <label
                              key={cat}
                              className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/50"
                            >
                              <input
                                type="checkbox"
                                checked={mandatoryDocs.includes(cat)}
                                onChange={() => toggleMandatoryDoc(cat)}
                              />
                              <span className="text-slate-700 dark:text-slate-200">{cat}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      {coursesList.length > 0 && (
                        <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                          <div className="mb-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Per-Course Document Overrides (Optional)
                          </div>
                          <p className="mb-3 text-[11px] text-slate-500">
                            Leave unchecked for a course to inherit the global mandatory document list above.
                          </p>
                          <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                            {coursesList.map((course) => {
                              const selectedForCourse = Array.isArray(courseDocReqs[String(course.id)])
                                ? courseDocReqs[String(course.id)]
                                : [];
                              return (
                                <div key={course.id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                                  <div className="flex items-center justify-between gap-2 mb-2">
                                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                      {course.name} {course.code ? `(${course.code})` : ''}
                                    </span>
                                    {selectedForCourse.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextMap = { ...courseDocReqs };
                                          delete nextMap[String(course.id)];
                                          setGroupField('student_portal', 'course_doc_requirements_json', nextMap);
                                        }}
                                        className="text-[11px] font-medium text-rose-600 hover:underline"
                                      >
                                        Reset to Global
                                      </button>
                                    ) : (
                                      <span className="text-[11px] text-slate-400">Using Global Defaults</span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap gap-2 text-[11px]">
                                    {STUDENT_PORTAL_DOC_CATEGORIES.map((cat) => (
                                      <label key={cat} className="inline-flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 cursor-pointer dark:border-slate-700">
                                        <input
                                          type="checkbox"
                                          checked={selectedForCourse.includes(cat)}
                                          onChange={() => toggleCourseDoc(course.id, cat)}
                                        />
                                        <span>{cat}</span>
                                      </label>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Instructions, Privacy Notice & Notification Templates */}
                    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          Portal Copy, Privacy Notice &amp; Invitation Templates
                        </h3>
                        <p className="text-xs text-slate-500">
                          Supported placeholders:{' '}
                          <code className="font-mono-tabular">{'{Student Name}'}</code>,{' '}
                          <code className="font-mono-tabular">{'{Admission Number}'}</code>,{' '}
                          <code className="font-mono-tabular">{'{Course Name}'}</code>,{' '}
                          <code className="font-mono-tabular">{'{Institute Name}'}</code>,{' '}
                          <code className="font-mono-tabular">{'{Portal Link}'}</code>,{' '}
                          <code className="font-mono-tabular">{'{Expiry Date}'}</code>,{' '}
                          <code className="font-mono-tabular">{'{Correction Note}'}</code>
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-4">
                        <div>
                          <label className="block text-xs font-medium mb-1">Portal Welcome Instructions</label>
                          <textarea
                            rows={2}
                            value={sp.instructions_text ?? ''}
                            onChange={(e) => setGroupField('student_portal', 'instructions_text', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium mb-1">Privacy &amp; Declaration Consent Notice</label>
                          <textarea
                            rows={2}
                            value={sp.privacy_notice_text ?? ''}
                            onChange={(e) => setGroupField('student_portal', 'privacy_notice_text', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium mb-1">WhatsApp Invitation Message Template</label>
                          <textarea
                            rows={4}
                            value={sp.whatsapp_invite_template ?? ''}
                            onChange={(e) => setGroupField('student_portal', 'whatsapp_invite_template', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium mb-1">Email Invitation Subject</label>
                          <input
                            value={sp.email_invite_subject ?? ''}
                            onChange={(e) => setGroupField('student_portal', 'email_invite_subject', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium mb-1">Email Invitation Body Template</label>
                          <textarea
                            rows={4}
                            value={sp.email_invite_template ?? ''}
                            onChange={(e) => setGroupField('student_portal', 'email_invite_template', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium mb-1">Correction Request Notification Template</label>
                          <textarea
                            rows={4}
                            value={sp.correction_request_template ?? ''}
                            onChange={(e) => setGroupField('student_portal', 'correction_request_template', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={saving || isReadOnly}
                        onClick={() => handleSaveGroup('student_portal')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save Student Portal Settings
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* 8. Autosave Settings */}
              {activeTab === 'autosave' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Automatic Enquiry Autosave Settings</h2>
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={Boolean(g('autosave').autosave_enabled ?? true)}
                      onChange={(e) => setGroupField('autosave', 'autosave_enabled', e.target.checked)}
                    />
                    Enable automatic partial enquiry saving once Name + valid Indian Mobile are entered
                  </label>
                  <div className="max-w-xs">
                    <label className="block text-xs font-medium mb-1">AJAX Debounce Delay (800–2000 ms)</label>
                    <input
                      type="number"
                      min={800}
                      max={2000}
                      value={g('autosave').autosave_debounce_ms ?? 1000}
                      onChange={(e) => setGroupField('autosave', 'autosave_debounce_ms', Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <button type="button" disabled={saving} onClick={() => handleSaveGroup('autosave')} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                    <Save className="h-3.5 w-3.5" />
                    Save Autosave Settings
                  </button>
                </div>
              )}

              {/* 9. Email / SMTP Settings & Logs */}
              {activeTab === 'email' && (
                <div className="space-y-6">
                  <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">SMTP Email Notifications (PHPMailer)</h2>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {[
                        ['smtp_host', 'SMTP Host (e.g. smtp.hostinger.com)', 'text'],
                        ['smtp_port', 'SMTP Port (465 SSL / 587 TLS)', 'number'],
                        ['smtp_username', 'SMTP Username', 'text'],
                        ['smtp_password', 'SMTP Password (leave masked to keep existing)', 'password'],
                        ['sender_name', 'Sender Display Name', 'text'],
                        ['sender_email', 'Sender Email Address', 'email'],
                        ['admin_notification_email', 'Admin Notification Email', 'email'],
                      ].map(([k, lbl, type]) => (
                        <div key={k}>
                          <label className="block text-xs font-medium mb-1">{lbl}</label>
                          <input
                            type={type}
                            value={g('email')[k] ?? ''}
                            onChange={(e) => setGroupField('email', k, type === 'number' ? Number(e.target.value) : e.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      ))}
                      <div>
                        <label className="block text-xs font-medium mb-1">Encryption</label>
                        <select
                          value={g('email').smtp_encryption ?? 'ssl'}
                          onChange={(e) => setGroupField('email', 'smtp_encryption', e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="ssl">SSL (Port 465)</option>
                          <option value="tls">STARTTLS (Port 587)</option>
                          <option value="none">None</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                      <button type="button" disabled={saving} onClick={() => handleSaveGroup('email')} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                        <Save className="h-3.5 w-3.5" />
                        Save SMTP Settings
                      </button>

                      <form onSubmit={handleSendTestEmail} className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <input
                          type="email"
                          required
                          value={testEmailTo}
                          onChange={(e) => setTestEmailTo(e.target.value)}
                          placeholder="Test recipient email..."
                          className="w-full sm:w-auto rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <button type="submit" disabled={sendingTest} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700">
                          <Mail className="h-3.5 w-3.5" />
                          {sendingTest ? 'Sending...' : 'Send Test Email'}
                        </button>
                      </form>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Recent Email Delivery Logs</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                            <th className="py-2">Recipient</th>
                            <th className="py-2">Type / Subject</th>
                            <th className="py-2">Status</th>
                            <th className="py-2">Timestamp</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {emailLogs.length === 0 ? (
                            <tr><td colSpan={4} className="py-6 text-center text-slate-400">No email logs recorded yet.</td></tr>
                          ) : (
                            emailLogs.map((l) => (
                              <tr key={l.id}>
                                <td className="py-2">{l.recipient_email}</td>
                                <td className="py-2">
                                  <div className="font-medium">{l.subject}</div>
                                  {l.error_message && <div className="text-red-600">{l.error_message}</div>}
                                </td>
                                <td className={`py-2 font-semibold ${l.status === 'Sent' ? 'text-emerald-600' : 'text-red-600'}`}>{l.status}</td>
                                <td className="py-2 font-mono-tabular text-slate-500">{formatDateTime(l.created_at)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* 10. Social Media Settings */}
              {activeTab === 'social' && (
                <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Social Media Links</h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {[
                      ['instagram_url', 'Instagram URL'],
                      ['facebook_url', 'Facebook URL'],
                      ['linkedin_url', 'LinkedIn URL'],
                      ['youtube_url', 'YouTube URL'],
                    ].map(([k, lbl]) => (
                      <div key={k}>
                        <label className="block text-xs font-medium mb-1">{lbl}</label>
                        <input
                          type="url"
                          value={g('social')[k] ?? ''}
                          onChange={(e) => setGroupField('social', k, e.target.value)}
                          placeholder="https://..."
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                    ))}
                  </div>
                  <button type="button" disabled={saving} onClick={() => handleSaveGroup('social')} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                    <Save className="h-3.5 w-3.5" />
                    Save Social Links
                  </button>
                </div>
              )}

              {/* 11. User Management & Role Permissions */}
              {activeTab === 'users' && (
                <div className="space-y-6">
                  <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        {userForm.id > 0 ? 'Edit Staff / User Account' : 'Create Staff / User Account'}
                      </h2>
                      {userForm.id > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setUserForm({
                              id: 0,
                              full_name: '',
                              username: '',
                              email: '',
                              phone: '',
                              role_id: roles[1]?.id || 2,
                              password: '',
                              is_active: true,
                            })
                          }
                          className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>
                    <form onSubmit={handleSaveUser} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <input required placeholder="Full Name *" value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                      <input required placeholder="Username *" value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                      <input required type="email" placeholder="Email *" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                      <select value={userForm.role_id} onChange={(e) => setUserForm({ ...userForm, role_id: Number(e.target.value) })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                        {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                      <input type="password" placeholder={userForm.id > 0 ? 'New Password (optional)' : 'Password (min 8 chars) *'} required={userForm.id === 0} minLength={8} value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                      <div className="flex items-center gap-3">
                        {userForm.id > 0 && (
                          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={userForm.is_active}
                              onChange={(e) => setUserForm({ ...userForm, is_active: e.target.checked })}
                            />
                            Active
                          </label>
                        )}
                        <button type="submit" disabled={saving} className="flex-1 rounded-lg bg-[var(--crm-btn-bg)] px-4 py-2 text-xs font-semibold text-white">
                          {userForm.id > 0 ? 'Update User' : 'Create User'}
                        </button>
                      </div>
                    </form>

                    <div className="mt-6 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                            <th className="py-2">Name</th>
                            <th className="py-2">Username / Email</th>
                            <th className="py-2">Role</th>
                            <th className="py-2">Status</th>
                            <th className="py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {users.map((u) => {
                            const overrideCount = userOverrides.filter((o) => Number(o.admin_id) === Number(u.id)).length;
                            return (
                              <tr key={u.id}>
                                <td className="py-2.5 font-medium text-slate-900 dark:text-white">{u.full_name}</td>
                                <td className="py-2.5">{u.username} · {u.email}</td>
                                <td className="py-2.5">{u.role_name}</td>
                                <td className="py-2.5">
                                  <span className={u.is_active ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                                    {u.is_active ? 'Active' : 'Inactive'}
                                  </span>
                                </td>
                                <td className="py-2.5 text-right space-x-3">
                                  {u.role_slug !== 'super_admin' && (
                                    <button
                                      type="button"
                                      onClick={() => openUserOverridesModal(u)}
                                      className="inline-flex items-center gap-1 font-medium text-amber-700 hover:underline dark:text-amber-400"
                                    >
                                      <Shield className="h-3 w-3" />
                                      Permissions{overrideCount > 0 ? ` (${overrideCount})` : ''}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setUserForm({
                                        id: u.id,
                                        full_name: u.full_name,
                                        username: u.username,
                                        email: u.email,
                                        phone: u.phone || '',
                                        role_id: u.role_id,
                                        password: '',
                                        is_active: Boolean(u.is_active),
                                      })
                                    }
                                    className="text-[var(--crm-primary)] hover:underline font-medium"
                                  >
                                    Edit
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Role Permission Matrix + Create Custom Role */}
                  <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">Role-Based Permission Matrix</h3>
                        <p className="text-xs text-slate-500">
                          Configure module, action, and financial access per role. Use per-user Permissions above to override individual accounts.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCreateRoleOpen((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {createRoleOpen ? 'Close Role Builder' : 'Create Custom Role'}
                      </button>
                    </div>

                    {createRoleOpen && (
                      <form
                        onSubmit={handleCreateCustomRole}
                        className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/60"
                      >
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-medium mb-1">Role Name *</label>
                            <input
                              required
                              value={newRoleForm.name}
                              onChange={(e) => setNewRoleForm({ ...newRoleForm, name: e.target.value })}
                              placeholder="e.g., Senior Counsellor / Coordinator"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium mb-1">Description</label>
                            <input
                              value={newRoleForm.description}
                              onChange={(e) => setNewRoleForm({ ...newRoleForm, description: e.target.value })}
                              placeholder="Short summary of responsibilities"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                        </div>
                        <div>
                          <div className="text-xs font-medium mb-2">Initial Permissions</div>
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                            {permissions.map((p) => {
                              const selected = newRoleForm.permission_ids.includes(p.id);
                              return (
                                <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={() =>
                                      setNewRoleForm((prev) => ({
                                        ...prev,
                                        permission_ids: selected
                                          ? prev.permission_ids.filter((id) => id !== p.id)
                                          : [...prev.permission_ids, p.id],
                                      }))
                                    }
                                  />
                                  <span className="truncate">{p.name}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setCreateRoleOpen(false)}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={saving}
                            className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            Save Custom Role
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                            <th className="py-2 pr-3">Permission</th>
                            {roles.map((r) => (
                              <th key={r.id} className="py-2 px-2 text-center whitespace-nowrap">
                                {r.name}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {permissions.map((p, idx) => {
                            const prevMod = idx > 0 ? permissions[idx - 1]?.module : null;
                            const showGroupHeader = p.module && p.module !== prevMod;
                            return (
                              <React.Fragment key={p.id}>
                                {showGroupHeader && (
                                  <tr className="bg-slate-50 dark:bg-slate-800/50">
                                    <td
                                      colSpan={roles.length + 1}
                                      className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                                    >
                                      {String(p.module).replace('_', ' ')}
                                    </td>
                                  </tr>
                                )}
                                <tr>
                                  <td className="py-2 pr-3">
                                    <div className="font-medium text-slate-800 dark:text-slate-200">{p.name}</div>
                                    <div className="font-mono-tabular text-[10px] text-slate-400">{p.slug || p.permission_key}</div>
                                  </td>
                                  {roles.map((r) => {
                                    const checked = r.slug === 'super_admin' || (r.permission_ids || []).includes(p.id);
                                    return (
                                      <td key={r.id} className="py-2 px-2 text-center">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          disabled={r.slug === 'super_admin'}
                                          onChange={() => handleToggleRolePerm(r.id, p.id, r.permission_ids || [])}
                                        />
                                      </td>
                                    );
                                  })}
                                </tr>
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Per-User Permission Overrides Modal */}
                  {overrideUser && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
                      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 sm:px-5 sm:py-4 dark:border-slate-800">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                              Per-User Permission Overrides · {overrideUser.full_name}
                            </h3>
                            <p className="text-xs text-slate-500">
                              Base Role: {overrideUser.role_name}. Override specific permissions to Allow or Deny regardless of role defaults.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setOverrideUser(null)}
                            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5">
                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {permissions.map((p) => {
                              const roleObj = roles.find((r) => Number(r.id) === Number(overrideUser.role_id));
                              const roleGrants = (roleObj?.permission_ids || []).includes(p.id);
                              const mode = overrideDraft[p.id] || 'inherit';
                              return (
                                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                                  <div>
                                    <div className="font-medium text-slate-900 dark:text-white">{p.name}</div>
                                    <div className="text-[11px] text-slate-500">
                                      {p.slug || p.permission_key} · Role default:{' '}
                                      <span className={roleGrants ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                                        {roleGrants ? 'Allowed' : 'Denied'}
                                      </span>
                                    </div>
                                  </div>
                                  <select
                                    value={mode}
                                    onChange={(e) =>
                                      setOverrideDraft((prev) => ({
                                        ...prev,
                                        [p.id]: e.target.value as 'inherit' | 'allow' | 'deny',
                                      }))
                                    }
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                                  >
                                    <option value="inherit">Inherit ({roleGrants ? 'Allow' : 'Deny'})</option>
                                    <option value="allow">Force Allow</option>
                                    <option value="deny">Force Deny</option>
                                  </select>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => setOverrideUser(null)}
                            className="rounded-lg border border-slate-300 px-4 py-1.5 text-xs dark:border-slate-700"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingOverrides}
                            onClick={handleSaveUserOverrides}
                            className="rounded-lg bg-[var(--crm-btn-bg)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            {savingOverrides ? 'Saving...' : 'Save User Overrides'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 12. Database Diagnostics */}
              {activeTab === 'diagnostics' && <DiagnosticsPanel />}
            </>
          )}
        </div>
      </div>
    </AdminLayout>
  );
};
