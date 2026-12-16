export type RoleSlug = 'super_admin' | 'admin' | 'counsellor';

export interface AdminUser {
  id: number;
  full_name: string;
  username: string;
  email: string;
  phone?: string | null;
  is_active: number | boolean;
  last_login_at?: string | null;
  role_id: number;
  role_slug: RoleSlug;
  role_name: string;
  permissions: string[];
}

export interface CourseCategory {
  id: number;
  slug: string;
  name: string;
  description?: string | null;
  sort_order: number;
  is_active: number | boolean;
}

export interface CourseAttachment {
  id: number;
  course_id: number;
  title: string;
  original_name?: string | null;
  stored_path?: string | null;
  external_url?: string | null;
  mime_type?: string | null;
  file_type: 'image' | 'pdf' | 'video' | 'document' | 'link';
  file_size: number;
  created_at?: string;
}

export interface Course {
  id: number;
  category_id: number;
  category_name?: string;
  code?: string | null;
  slug: string;
  name: string;
  short_description?: string | null;
  curriculum?: string | null;
  duration?: string | null;
  batch_dates?: string | null;
  training_mode: 'Online' | 'Offline' | 'Hybrid';
  fee_amount?: number | string | null;
  whatsapp_template?: string | null;
  email_template?: string | null;
  extra_links_json?: string | null;
  attachments?: CourseAttachment[];
  sort_order: number;
  is_active: number | boolean;
}

export interface EnquiryStatus {
  id: number;
  slug: string;
  name: string;
  color_hex: string;
  is_default: number;
  is_terminal: number;
  is_active: number;
  sort_order: number;
}

export interface LostReason {
  id: number;
  slug: string;
  name: string;
  sort_order: number;
  is_active: number;
}

export interface EnquirySource {
  id: number;
  slug: string;
  name: string;
  is_active: number;
  sort_order: number;
}

export interface EnquirySummary {
  id: number;
  enquiry_code: string;
  profile_type: 'Student' | 'Working Professional';
  profile_subtype?: string | null;
  full_name: string;
  mobile_number: string;
  whatsapp_number?: string | null;
  email?: string | null;
  source_name: string;
  status_id?: number | null;
  status_name: string;
  priority?: 'High' | 'Medium' | 'Low';
  lead_score?: number;
  retention_keep_active?: number | boolean;
  retention_off_at?: string | null;
  lost_reason_id?: number | null;
  lost_reason_name?: string | null;
  lost_reason_note?: string | null;
  next_followup_date?: string | null;
  next_followup_time?: string | null;
  duplicate_count?: number;
  completion_status: 'Partial' | 'Complete';
  assigned_counsellor_id?: number | null;
  counsellor_name?: string | null;
  course_interests?: string | null;
  preferred_training_mode?: string | null;
  preferred_location?: string | null;
  created_at: string;
  completed_at?: string | null;
  deleted_at?: string | null;
}

export interface MeetingItem {
  id: number;
  enquiry_id: number;
  enquiry_code?: string;
  lead_status?: string | null;
  learner_profile_type?: string | null;
  preferred_training_mode?: string | null;
  course_id?: number | null;
  course_name?: string | null;
  counsellor_admin_id?: number | null;
  counsellor_name?: string | null;
  title: string;
  learner_name: string;
  learner_email?: string | null;
  learner_phone?: string | null;
  meeting_date: string;
  meeting_time: string;
  duration_minutes: number;
  meet_url?: string | null;
  status: 'Scheduled' | 'In Progress' | 'Completed' | 'Cancelled' | 'Rescheduled';
  confirmed_at?: string | null;
  outcome?: string | null;
  notes?: string | null;
  reminder_minutes_before?: number;
  created_at?: string;
}

export interface SessionItem {
  id: number;
  enquiry_id: number;
  enquiry_code?: string;
  learner_name?: string;
  learner_mobile?: string;
  meeting_id?: number | null;
  counsellor_admin_id?: number | null;
  counsellor_name?: string | null;
  course_name?: string | null;
  started_at: string;
  ended_at?: string | null;
  duration_minutes: number;
  status: 'In Progress' | 'Completed' | 'Cancelled';
  outcome?: string | null;
  notes?: string | null;
}

export interface TaskItem {
  id: number;
  enquiry_id?: number | null;
  enquiry_code?: string | null;
  learner_name?: string | null;
  learner_mobile?: string | null;
  counsellor_admin_id?: number | null;
  counsellor_name?: string | null;
  task_type: 'Task' | 'Reminder';
  title: string;
  due_date: string;
  due_time?: string | null;
  duration_minutes: number;
  priority: 'High' | 'Medium' | 'Low';
  status: 'Pending' | 'In Progress' | 'Completed' | 'Rescheduled' | 'Cancelled';
  notes?: string | null;
  reminder_minutes_before?: number;
  completed_at?: string | null;
  created_at?: string;
}

export interface MessageTemplate {
  id: number;
  channel: 'WhatsApp' | 'Email';
  category: string;
  course_id?: number | null;
  course_name?: string | null;
  name: string;
  subject?: string | null;
  body: string;
  is_active: number | boolean;
  sort_order: number;
}

export interface CommunicationLog {
  id: number;
  enquiry_id: number;
  admin_id?: number | null;
  admin_name?: string | null;
  template_id?: number | null;
  template_name?: string | null;
  channel: 'WhatsApp' | 'Email' | 'Call' | 'SMS';
  recipient: string;
  subject?: string | null;
  message_preview: string;
  action_status: 'Prepared' | 'Triggered' | 'Sent' | 'Delivered' | 'Failed';
  error_message?: string | null;
  created_at: string;
}

export interface CalendarEvent {
  uid: string;
  source_type: 'followup' | 'meeting' | 'task';
  source_id: number;
  enquiry_id?: number | null;
  enquiry_code?: string | null;
  title: string;
  learner_name?: string | null;
  learner_phone?: string | null;
  counsellor_id?: number | null;
  counsellor_name?: string | null;
  date: string;
  time: string;
  duration_minutes: number;
  status: string;
  priority?: string;
  meet_url?: string | null;
  notes?: string | null;
}

export interface EnquiryDetail extends EnquirySummary {
  education_level?: string | null;
  college_institution?: string | null;
  department_stream?: string | null;
  year_of_study?: string | null;
  interested_in_internship: number | boolean;
  current_job_role?: string | null;
  industry?: string | null;
  total_experience?: string | null;
  current_skills?: string | null;
  career_goal?: string | null;
  additional_message?: string | null;
  custom_fields_json?: string | null;
  landing_page?: string | null;
  referring_url?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_term?: string | null;
  utm_content?: string | null;
  interests: Array<{ id: number; course_id?: number | null; category_id?: number | null; interest_label: string }>;
  notes: Array<{
    id: number;
    admin_id?: number | null;
    admin_name?: string | null;
    interaction_type: string;
    note: string;
    created_at: string;
  }>;
  followups: FollowUpItem[];
  meetings?: MeetingItem[];
  sessions?: SessionItem[];
  tasks?: TaskItem[];
  communications?: CommunicationLog[];
  lost_reasons?: LostReason[];
  duplicates?: Array<{
    id: number;
    enquiry_code: string;
    full_name: string;
    mobile_number: string;
    email?: string | null;
    status_name: string;
    created_at: string;
  }>;
  activity_logs: Array<{
    id: number;
    action: string;
    description: string;
    admin_name?: string | null;
    created_at: string;
  }>;
  admission?: {
    id: number;
    admission_reference: string;
    selected_course_name: string;
    fee_quoted?: number | string | null;
    converted_by_name?: string | null;
    conversion_date: string;
    remarks?: string | null;
  } | null;
}

export interface FollowUpItem {
  id: number;
  enquiry_id: number;
  enquiry_code?: string;
  full_name?: string;
  mobile_number?: string;
  status_name?: string;
  counsellor_admin_id?: number | null;
  counsellor_name?: string | null;
  scheduled_date: string;
  scheduled_time?: string | null;
  followup_type: string;
  priority?: 'High' | 'Medium' | 'Low';
  notes?: string | null;
  outcome?: string | null;
  status: 'Pending' | 'Completed' | 'Rescheduled' | 'Cancelled';
  completed_at?: string | null;
  missed_at?: string | null;
  created_at?: string;
}

export interface MenuItem {
  id?: number;
  menu_id?: number;
  parent_id?: number | null;
  label: string;
  url: string;
  link_type: 'internal' | 'external';
  open_new_tab: boolean;
  is_active: boolean;
  sort_order: number;
  children?: MenuItem[];
}

export interface FooterSection {
  id?: number;
  title: string;
  sort_order: number;
  is_active: boolean;
  links: Array<{
    id?: number;
    label: string;
    url: string;
    open_new_tab: boolean;
    sort_order: number;
    is_active: boolean;
  }>;
}

export interface ThemeSettings {
  mode: 'light' | 'dark' | 'custom';
  preset_name: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  background_color: string;
  card_background: string;
  heading_color: string;
  body_text_color: string;
  button_background: string;
  button_text_color: string;
  hover_color: string;
  input_border_color: string;
  link_color: string;
  success_color: string;
  warning_color: string;
  error_color: string;
}

export interface MediaAsset {
  id: number;
  slot: string;
  original_name: string;
  stored_path: string;
  url: string;
  mime_type: string;
  file_size: number;
  width_px?: number | null;
  height_px?: number | null;
  alt_text?: string | null;
}

export interface PublicSiteBundle {
  settings: Record<string, Record<string, any>>;
  theme: ThemeSettings;
  menus: Array<{ id: number; location: string; name: string; items: MenuItem[] }>;
  footer_sections: FooterSection[];
  media: Record<string, MediaAsset>;
  categories: CourseCategory[];
  courses: Course[];
  csrf_token?: string;
}

export interface DashboardStats {
  total: number;
  today: number;
  this_week: number;
  this_month: number;
  status_new: number;
  status_prospect?: number;
  status_callback?: number;
  status_contacted: number;
  status_interested: number;
  status_followup_required: number;
  status_counselling_scheduled: number;
  status_converted: number;
  status_not_interested: number;
  status_lost: number;
  complete_count: number;
  incomplete_count: number;
  conversion_rate: number;
  followups_today: number;
  followups_overdue: number;
  followups_upcoming: number;
  pending_tasks?: number;
  overdue_tasks?: number;
  upcoming_meetings?: number;
  completed_meetings?: number;
  sessions_count?: number;
  sessions_total_minutes?: number;
  approaching_retention_count?: number;
}

export interface DashboardCharts {
  growth: Array<{ date: string; total: number; complete_count: number; converted_count: number }>;
  by_course: Array<{ name: string; count: number }>;
  by_source: Array<{ name: string; count: number }>;
  by_profile: Array<{ name: string; count: number }>;
  counsellor_performance: Array<{
    counsellor: string;
    assigned_count: number;
    converted_count: number;
    conversion_rate: number;
  }>;
}

export interface AnalyticsReport {
  pipeline: Array<{ stage: string; count: number }>;
  priority_breakdown: Array<{ priority: string; count: number }>;
  by_course: Array<{ course: string; total: number; converted: number; lost: number }>;
  by_source: Array<{ source: string; total: number; converted: number; lost: number }>;
  by_counsellor: Array<{
    counsellor_id: number;
    counsellor: string;
    total_assigned: number;
    converted: number;
    lost: number;
    active_pipeline: number;
  }>;
  lost_reasons: Array<{ reason: string; count: number }>;
  followups: {
    total: number;
    completed: number;
    overdue: number;
    due_today: number;
    upcoming: number;
    rescheduled: number;
    cancelled: number;
  };
  meetings: {
    total: number;
    scheduled: number;
    completed: number;
    cancelled: number;
    confirmed: number;
  };
  sessions: {
    total_sessions: number;
    total_minutes: number;
    avg_minutes: number;
    by_counsellor: Array<{
      counsellor: string;
      session_count: number;
      total_minutes: number;
      avg_minutes: number;
    }>;
  };
  tasks: {
    total: number;
    pending: number;
    in_progress: number;
    completed: number;
    overdue: number;
  };
  admissions: {
    total_admissions: number;
    total_fee_quoted: number;
  };
  import_history: Array<{
    id: number;
    filename: string;
    duplicate_strategy: string;
    total_rows: number;
    imported_rows: number;
    skipped_rows: number;
    failed_rows: number;
    created_at: string;
    imported_by_name?: string | null;
  }>;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

declare global {
  interface Window {
    __CRM_CONFIG__?: {
      appUrl: string;
      basePath: string;
      apiBase: string;
      loginPath?: string;
      dashboardPath?: string;
      loginUrl?: string;
      dashboardUrl?: string;
      installed: boolean;
      dbPasswordConfigured: boolean;
    };
  }
}
