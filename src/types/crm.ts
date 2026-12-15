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

export interface Course {
  id: number;
  category_id: number;
  category_name?: string;
  code?: string | null;
  slug: string;
  name: string;
  short_description?: string | null;
  duration?: string | null;
  training_mode: 'Online' | 'Offline' | 'Hybrid';
  fee_amount?: number | string | null;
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
  completion_status: 'Partial' | 'Complete';
  assigned_counsellor_id?: number | null;
  counsellor_name?: string | null;
  course_interests?: string | null;
  preferred_training_mode?: string | null;
  preferred_location?: string | null;
  created_at: string;
  completed_at?: string | null;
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
  notes?: string | null;
  outcome?: string | null;
  status: 'Pending' | 'Completed' | 'Rescheduled' | 'Cancelled';
  completed_at?: string | null;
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
