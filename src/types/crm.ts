export type RoleSlug =
  | 'super_admin'
  | 'admin'
  | 'counsellor'
  | 'admission_officer'
  | 'accountant'
  | 'trainer'
  | 'management_readonly'
  | (string & {});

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
  kind?: 'followup' | 'meeting' | 'task' | 'reminder';
  source_id: number;
  record_id?: number;
  enquiry_id?: number | null;
  enquiry_code?: string | null;
  title: string;
  followup_type?: string | null;
  task_type?: 'Task' | 'Reminder' | string | null;
  learner_name?: string | null;
  learner_phone?: string | null;
  learner_email?: string | null;
  course_name?: string | null;
  lead_stage?: string | null;
  counsellor_id?: number | null;
  counsellor_name?: string | null;
  date: string;
  time: string;
  end_time?: string;
  is_all_day?: boolean;
  duration_minutes: number;
  status: string;
  display_status?: string;
  is_overdue?: boolean;
  is_confirmed?: boolean;
  priority?: string;
  outcome?: string | null;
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
  enrolment?: {
    id: number;
    admission_number: string;
    course_id?: number | null;
    course_name: string;
    enrolment_status: string;
    payment_status?: string | null;
    final_fee?: number | string | null;
    admission_date: string;
  } | null;
  referral_code?: string | null;
  referral_profile_id?: number | null;
  referral_attribution?: ReferralAttribution | null;
  coupon_invitations?: CouponInvitation[];
  permissions_context?: {
    can_view_offers?: boolean;
    can_assign_offers?: boolean;
    can_revoke_offers?: boolean;
    can_reverse_redeemed?: boolean;
    can_reverse_with_payments?: boolean;
  };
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

export interface BrandingConfig {
  crm_name: string;
  browser_tab_title: string;
  default_page_title: string;
  login_page_title: string;
  tagline: string;
  logo_width: number;
  logo_height: number;
  logo_max_width: number;
  logo_max_height: number;
  logo_display_mode: 'contain' | 'cover';
  logo_alignment: 'left' | 'center' | 'right';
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
  enrolments_total?: number | null;
  enrolments_active?: number | null;
  enrolments_completed?: number | null;
  fees_collected_month?: number | null;
  fees_outstanding?: number | null;
  fees_overdue_accounts?: number | null;
  coupons_active?: number | null;
  offers_redeemed?: number | null;
  offers_pending_acceptance?: number | null;
  coupon_discount_total?: number | null;
  referral_enquiries_total?: number | null;
  referral_confirmed_total?: number | null;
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
  enrolments?: {
    total: number;
    active: number;
    completed: number;
    cancelled: number;
    by_course: Array<{ course: string; total: number; active: number; completed: number }>;
  } | null;
  fees?: {
    total_expected: number;
    net_collected: number;
    total_refunded: number;
    total_outstanding: number;
    overdue_amount: number;
    month_collections: number;
    course_collections: Array<{
      course: string;
      accounts: number;
      expected_total: number;
      net_collected: number;
      outstanding_total: number;
    }>;
  } | null;
  coupons?: {
    total_assigned: number;
    applied_count?: number;
    accepted_or_redeemed: number;
    redeemed: number;
    rejected: number;
    redeemed_discount_value: number;
    revenue_with_coupons: number;
  } | null;
  referrals?: {
    total_attributed: number;
    pending_enrolments: number;
    confirmed_enrolments: number;
    cancelled: number;
  } | null;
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

export type EnrolmentStatusType =
  | 'Admission Pending'
  | 'Enrolled'
  | 'Active'
  | 'On Hold'
  | 'Completed'
  | 'Cancelled'
  | 'Dropped Out';

export type FeeStatusType =
  | 'Unpaid'
  | 'Partially Paid'
  | 'Paid'
  | 'Paid in Full'
  | 'Overdue'
  | 'Refund Pending'
  | 'Partially Refunded'
  | 'Refunded'
  | 'Cancelled';

export interface AdmissionRules {
  require_advance_for_enrolment: boolean;
  auto_confirm_on_advance_payment: boolean;
  require_tx_ref_for_non_cash: boolean;
}

export type InstallmentPlanType =
  | 'Full Payment'
  | '2 Installments'
  | '3 Installments'
  | '4 Installments'
  | '5 Installments'
  | '6 Installments'
  | '7 Installments'
  | '8 Installments'
  | '9 Installments'
  | '10 Installments'
  | '11 Installments'
  | '12 Installments'
  | 'Custom';

export interface EnrolmentSummary {
  id: number;
  admission_number: string;
  enquiry_id?: number | null;
  enquiry_code?: string | null;
  admission_id?: number | null;
  full_name: string;
  email?: string | null;
  mobile_number: string;
  alternate_phone?: string | null;
  address?: string | null;
  course_id?: number | null;
  course_name: string;
  course_code?: string | null;
  course_duration?: string | null;
  course_description?: string | null;
  batch_name?: string | null;
  training_mode: 'Online' | 'Offline' | 'Hybrid';
  admission_date: string;
  start_date?: string | null;
  end_date?: string | null;
  duration_label?: string | null;
  counsellor_admin_id?: number | null;
  counsellor_name?: string | null;
  counsellor_email?: string | null;
  trainer_admin_id?: number | null;
  trainer_name?: string | null;
  trainer_email?: string | null;
  enrolment_status: EnrolmentStatusType;
  total_fee?: number | string | null;
  discount_amount?: number | string | null;
  final_fee?: number | string | null;
  payment_status?: FeeStatusType | null;
  student_fee_id?: number | null;
  final_payable?: number | string | null;
  total_paid?: number | string | null;
  total_refunded?: number | string | null;
  outstanding_balance?: number | string | null;
  fee_status?: FeeStatusType | null;
  installment_plan?: string | null;
  student_info_status?: StudentInfoStatusType | null;
  remarks?: string | null;
  created_by_admin_id?: number | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface EnrolmentDocument {
  id: number;
  enrolment_id: number;
  document_type: 'Photo' | 'ID Proof' | 'Educational Certificate' | 'Admission Form' | 'Other';
  title: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  uploaded_by_admin_id?: number | null;
  uploaded_by_name?: string | null;
  created_at: string;
}

export interface FeeStructure {
  id?: number | null;
  course_id: number;
  course_name: string;
  course_code?: string | null;
  duration?: string | null;
  training_mode?: string | null;
  standard_fee: number | string;
  registration_fee: number | string;
  admission_fee: number | string;
  additional_charges: number | string;
  tax_percent: number | string;
  discount_eligible: number | boolean;
  max_discount_percent: number | string;
  installments_allowed: number | boolean;
  default_installments: number;
  is_active: number | boolean;
  updated_at?: string | null;
}

export interface StudentFeeAccount {
  id: number;
  enrolment_id: number;
  admission_number?: string;
  full_name?: string;
  mobile_number?: string;
  email?: string | null;
  course_id?: number | null;
  course_name?: string;
  batch_name?: string | null;
  admission_date?: string;
  enrolment_status?: EnrolmentStatusType;
  counsellor_name?: string | null;
  course_fee: number | string;
  registration_fee: number | string;
  admission_fee: number | string;
  additional_charges: number | string;
  scholarship_discount?: number | string;
  coupon_discount?: number | string;
  other_discount?: number | string;
  discount_amount: number | string;
  tax_percent: number | string;
  tax_amount: number | string;
  final_payable: number | string;
  total_paid: number | string;
  total_advance_paid?: number | string;
  subsequent_paid?: number | string;
  total_refunded: number | string;
  net_collected?: number | string;
  outstanding_balance: number | string;
  fee_status: FeeStatusType;
  installment_plan: InstallmentPlanType;
  notes?: string | null;
  next_due_date?: string | null;
  overdue_installments_count?: number;
  created_at?: string;
}

export interface FeeInstallment {
  id: number;
  student_fee_id: number;
  installment_number: number;
  title: string;
  amount_due: number | string;
  amount_paid: number | string;
  due_date: string;
  paid_date?: string | null;
  status: 'Pending' | 'Partially Paid' | 'Paid' | 'Overdue' | 'Waived';
  notes?: string | null;
  enrolment_id?: number;
  admission_number?: string;
  full_name?: string;
  mobile_number?: string;
  course_name?: string;
  remaining_due?: number | string;
}

export type PaymentType = 'Advance' | 'Installment' | 'Full' | 'Other';

export interface PaymentRecord {
  id: number;
  student_fee_id: number;
  enrolment_id: number;
  installment_id?: number | null;
  payment_type?: PaymentType;
  receipt_number: string;
  amount: number | string;
  payment_date: string;
  payment_method: 'Cash' | 'UPI' | 'Bank Transfer' | 'Card' | 'Payment Gateway' | 'Cheque' | 'Other';
  transaction_reference?: string | null;
  verification_status: 'Verified' | 'Pending Verification' | 'Failed' | 'Reversed';
  is_reversed: number | boolean;
  received_by_admin_id?: number | null;
  received_by_name?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface FeeAdjustment {
  id: number;
  student_fee_id: number;
  enrolment_id: number;
  admission_number?: string;
  student_name?: string;
  course_name?: string;
  adjustment_type: 'Fixed Discount' | 'Percentage Discount' | 'Scholarship' | 'Concession';
  calculation_mode?: 'Fixed' | 'Percentage';
  source_type?: 'manual' | 'scholarship' | 'coupon';
  input_value: number | string;
  calculated_amount: number | string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Removed' | 'Revoked';
  requested_by_name?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  updated_by_name?: string | null;
  revoked_by_name?: string | null;
  revoked_at?: string | null;
  removed_by_name?: string | null;
  removed_at?: string | null;
  revoke_reason?: string | null;
  revoke_reason_clean?: string | null;
  created_at: string;
}

export interface RefundRecord {
  id: number;
  student_fee_id: number;
  enrolment_id: number;
  admission_number?: string;
  student_name?: string;
  course_name?: string;
  payment_id?: number | null;
  amount: number | string;
  refund_method: string;
  transaction_reference?: string | null;
  reason: string;
  status: 'Requested' | 'Approved' | 'Processed' | 'Rejected';
  requested_by_name?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  created_at: string;
}

export interface AuditLogItem {
  id: number;
  user_id?: number | null;
  user_name?: string | null;
  module: string;
  action: string;
  record_id?: number | null;
  previous_value_json?: string | null;
  new_value_json?: string | null;
  reason?: string | null;
  created_at: string;
}

export type StudentInfoStatusType =
  | 'Not Sent'
  | 'Link Sent'
  | 'Opened'
  | 'Draft'
  | 'Submitted'
  | 'Under Review'
  | 'Correction Required'
  | 'Verified'
  | 'Rejected';

export type StudentPortalDocCategory =
  | 'Student Photograph'
  | 'Education Certificates'
  | 'Identity Proof'
  | 'Address Proof'
  | 'Resume'
  | 'Other Supporting Documents';

export interface StudentRegistrationTokenSummary {
  id: number;
  enrolment_id: number;
  status: 'Active' | 'Expired' | 'Revoked' | 'Submitted';
  effective_status: string;
  expires_at: string;
  opened_count: number;
  first_opened_at?: string | null;
  last_opened_at?: string | null;
  sent_via?: string | null;
  sent_at?: string | null;
  revoked_at?: string | null;
  created_at: string;
  created_by_name?: string | null;
  portal_url?: string | null;
}

export interface StudentPersonalDetails {
  full_name: string;
  date_of_birth: string;
  gender: string;
  nationality: string;
  preferred_language: string;
  primary_mobile: string;
  alternate_mobile: string;
  email: string;
  current_address: string;
  permanent_address: string;
  city: string;
  state: string;
  postal_code: string;
  profile_photo_doc_id?: number | null;
}

export interface StudentEducationRecord {
  id?: number | null;
  qualification: string;
  course_specialization: string;
  institution_college: string;
  university_board: string;
  year_of_passing?: number | string | null;
  score_percentage: string;
  certificate_doc_id?: number | null;
  sort_order?: number;
}

export interface StudentPreviousEmployment {
  company_name: string;
  designation: string;
  duration: string;
}

export interface StudentEmploymentRecord {
  employment_status:
    | 'Currently Studying'
    | 'Employed'
    | 'Self-employed'
    | 'Not Currently Working'
    | 'Other';
  company_name: string;
  job_designation: string;
  industry: string;
  total_experience: string;
  current_experience: string;
  previous_employment: StudentPreviousEmployment[];
}

export interface StudentEmergencyContact {
  contact_name: string;
  relationship: string;
  mobile_number: string;
  alternate_contact: string;
}

export interface StudentPortalDocument {
  id: number;
  enrolment_id: number;
  doc_category: StudentPortalDocCategory | string;
  title: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  verification_status: 'Pending' | 'Approved' | 'Rejected';
  rejection_reason?: string | null;
  uploaded_by: 'student' | 'admin';
  created_at: string;
  updated_at?: string;
}

export interface StudentInfoAuditLog {
  id: number;
  enrolment_id: number;
  actor_type: 'student' | 'admin' | 'system';
  actor_admin_id?: number | null;
  actor_admin_name?: string | null;
  action: string;
  summary: string;
  previous_json?: string | null;
  new_json?: string | null;
  created_at: string;
}

export interface StudentPortalConfig {
  portal_enabled: boolean;
  link_validity_days: number;
  allow_doc_replace_before_submit: boolean;
  show_gender_field: boolean;
  mandatory_fields: string[];
  mandatory_docs: string[];
  effective_mandatory_docs: string[];
  course_doc_requirements?: Record<string, string[]>;
  all_doc_categories?: string[];
  instructions_text: string;
  privacy_notice_text: string;
  whatsapp_invite_template?: string;
  email_invite_subject?: string;
  email_invite_template?: string;
  correction_request_template?: string;
}

export interface StudentPortalBundle {
  migration_required?: boolean;
  status: StudentInfoStatusType;
  submission: {
    id: number;
    status: StudentInfoStatusType;
    current_step: number;
    consent_accepted: boolean;
    consent_accepted_at?: string | null;
    correction_fields: string[];
    correction_docs: string[];
    correction_note?: string | null;
    admin_remarks?: string | null;
    draft_saved_at?: string | null;
    submitted_at?: string | null;
    reviewed_at?: string | null;
    verified_by_name?: string | null;
    applied_to_enrolment_at?: string | null;
  } | null;
  active_token: StudentRegistrationTokenSummary | null;
  token_history: StudentRegistrationTokenSummary[];
  personal: StudentPersonalDetails;
  education: StudentEducationRecord[];
  employment: StudentEmploymentRecord;
  emergency: StudentEmergencyContact;
  documents: StudentPortalDocument[];
  audit_logs: StudentInfoAuditLog[];
  portal_config: StudentPortalConfig;
}

export interface StudentPortalFeeSummary {
  course_fee: number;
  registration_fee: number;
  admission_fee: number;
  additional_charges: number;
  sub_total_gross: number;
  scholarship_discount?: number;
  other_discount?: number;
  manual_discount: number;
  tax_percent: number;
  tax_amount: number;
  original_total_fee: number;
  coupon_discount_amount: number;
  final_payable: number;
}

export interface StudentPortalPublicSession {
  valid: boolean;
  reason: 'ok' | 'disabled' | 'not_found' | 'revoked' | 'expired' | 'unavailable';
  message?: string;
  csrf_token?: string;
  branding: Record<string, any>;
  theme: ThemeSettings;
  portal_config?: StudentPortalConfig;
  enrolment_summary?: {
    admission_number: string;
    course_name: string;
    training_mode: string;
    batch_name?: string;
    duration_label?: string;
    admission_date: string;
  };
  submission?: {
    status: StudentInfoStatusType;
    current_step: number;
    consent_accepted: boolean;
    correction_fields: string[];
    correction_docs: string[];
    correction_note?: string;
    draft_saved_at?: string | null;
    submitted_at?: string | null;
    expires_at?: string;
    is_locked: boolean;
    is_correction_mode: boolean;
  };
  assigned_offer?: StudentPortalOffer | null;
  fee_summary?: StudentPortalFeeSummary;
  referral_attribution?: {
    referral_profile_id?: number;
    referral_code: string;
    owner_name: string;
    owner_type: string;
  } | null;
  data?: {
    personal: StudentPersonalDetails;
    education: StudentEducationRecord[];
    employment: StudentEmploymentRecord;
    emergency: StudentEmergencyContact;
    documents: StudentPortalDocument[];
  };
}

export type CouponCategory = 'Campaign' | 'Individual' | 'Referral';
export type CouponDiscountType = 'Fixed Amount' | 'Percentage';
export type CouponMasterStatus = 'Draft' | 'Active' | 'Expired' | 'Disabled';
export type CouponAssignmentStatus =
  | 'Assigned'
  | 'Viewed'
  | 'Applied'
  | 'Removed'
  | 'Pending Enrolment'
  | 'Accepted'
  | 'Rejected'
  | 'Redeemed'
  | 'Expired'
  | 'Revoked'
  | 'Reversed';
export type ReferralOwnerType = 'Trainer' | 'Counsellor' | 'Employee' | 'Partner' | 'Other';
export type ReferralStatus = 'Active' | 'Inactive' | 'Expired' | 'Disabled';

export interface CouponRecord {
  id: number;
  coupon_code: string;
  coupon_name: string;
  category: CouponCategory;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount?: number | null;
  min_eligible_fee: number;
  applicable_course_ids_json?: string | null;
  applicable_course_ids?: number[];
  referral_profile_id?: number | null;
  linked_referral_code?: string | null;
  referral_owner_name?: string | null;
  referral_owner_type?: string | null;
  target_enquiry_id?: number | null;
  target_student_mobile?: string | null;
  target_student_email?: string | null;
  valid_from?: string | null;
  valid_until?: string | null;
  usage_limit?: number | null;
  max_usage_per_student?: number | null;
  used_count: number;
  total_assigned_count?: number;
  pending_assigned_count?: number;
  total_redeemed_discount?: number;
  combinable_with_other_discounts: boolean;
  status: CouponMasterStatus;
  terms_conditions?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export interface CouponAssignment {
  id: number;
  coupon_id: number;
  enrolment_id: number;
  student_fee_id?: number | null;
  enquiry_id?: number | null;
  coupon_code_snapshot: string;
  coupon_name_snapshot: string;
  category_snapshot: CouponCategory;
  original_course_fee: number | string;
  original_total_fee: number | string;
  discount_type_snapshot: CouponDiscountType;
  discount_value_snapshot: number | string;
  discount_amount: number | string;
  final_payable_snapshot: number | string;
  accepted_final_fee?: boolean | number | null;
  offer_terms_snapshot?: string | null;
  status: CouponAssignmentStatus;
  coupon_applied?: boolean;
  application_status?: string;
  redemption_status?: string;
  valid_from?: string | null;
  expires_at?: string | null;
  assigned_by_admin_id?: number | null;
  assigned_by_name?: string | null;
  assigned_at: string;
  viewed_at?: string | null;
  applied_at?: string | null;
  removed_at?: string | null;
  pending_enrolment_at?: string | null;
  accepted_at?: string | null;
  rejected_at?: string | null;
  rejection_reason?: string | null;
  redeemed_at?: string | null;
  revoked_by_name?: string | null;
  revoked_at?: string | null;
  revoke_reason?: string | null;
  revoke_reason_clean?: string | null;
  reversed_by_name?: string | null;
  reversed_at?: string | null;
  reversal_reason?: string | null;
  reversal_reason_clean?: string | null;
  admission_number?: string;
  student_name?: string;
  course_name?: string;
  enrolment_status?: string;
  referral_profile_id?: number | null;
  referral_code?: string | null;
  referral_owner_name?: string | null;
  referral_owner_type?: string | null;
}

export interface StudentPortalOffer {
  assignment_id: number;
  coupon_code: string;
  coupon_name: string;
  category: CouponCategory;
  original_course_fee: number;
  original_total_fee: number;
  discount_type: CouponDiscountType;
  discount_value: number;
  discount_amount: number;
  final_payable: number;
  accepted_final_fee?: boolean | number | null;
  offer_terms?: string;
  status: CouponAssignmentStatus;
  valid_from?: string | null;
  expires_at?: string | null;
  viewed_at?: string | null;
  applied_at?: string | null;
  removed_at?: string | null;
  pending_enrolment_at?: string | null;
  accepted_at?: string | null;
  rejected_at?: string | null;
  redeemed_at?: string | null;
  has_assigned_coupon?: boolean;
  coupon_applied?: boolean;
  can_apply?: boolean;
  can_remove?: boolean;
  can_confirm?: boolean;
  can_respond: boolean;
  referral_profile_id?: number | null;
  referral_code?: string | null;
  referral_owner_name?: string | null;
  referral_owner_type?: string | null;
}

export type CouponInvitationStatus =
  | 'Assigned'
  | 'Link Generated'
  | 'Link Sent'
  | 'Viewed'
  | 'Pending Application'
  | 'Applied'
  | 'Removed'
  | 'Pending Enrolment'
  | 'Accepted'
  | 'Rejected'
  | 'Reserved'
  | 'Redeemed'
  | 'Expired'
  | 'Revoked'
  | 'Reversed';

export interface CouponInvitation {
  id: number;
  coupon_id: number;
  enquiry_id?: number | null;
  enrolment_id?: number | null;
  assignment_id?: number | null;
  course_id?: number | null;
  course_name?: string | null;
  enquiry_code?: string | null;
  enquiry_status?: string | null;
  student_name: string;
  mobile_number: string;
  email?: string | null;
  coupon_code_snapshot: string;
  coupon_name_snapshot: string;
  category_snapshot: CouponCategory;
  original_fee_snapshot: number | string;
  discount_type_snapshot: CouponDiscountType;
  discount_value_snapshot: number | string;
  discount_amount_snapshot: number | string;
  final_payable_snapshot: number | string;
  terms_snapshot?: string | null;
  require_otp: boolean;
  otp_verified: boolean;
  otp_verified_at?: string | null;
  status: CouponInvitationStatus;
  coupon_applied?: boolean;
  application_status?: string;
  redemption_status?: string;
  expires_at: string;
  link_sent_at?: string | null;
  viewed_at?: string | null;
  applied_at?: string | null;
  removed_at?: string | null;
  pending_enrolment_at?: string | null;
  accepted_at?: string | null;
  rejected_at?: string | null;
  rejection_reason?: string | null;
  reserved_until?: string | null;
  redeemed_at?: string | null;
  revoked_at?: string | null;
  revoke_reason?: string | null;
  revoke_reason_clean?: string | null;
  reversed_at?: string | null;
  reversal_reason?: string | null;
  reversal_reason_clean?: string | null;
  last_reminder_sent_at?: string | null;
  application_url?: string;
  whatsapp_message?: string;
  created_by_name?: string | null;
  created_at: string;
  referral_profile_id?: number | null;
  referral_code?: string | null;
  referral_owner_name?: string | null;
  referral_owner_type?: string | null;
}

export interface ReferralProfile {
  id: number;
  referral_code: string;
  owner_name: string;
  owner_type: ReferralOwnerType;
  owner_admin_id?: number | null;
  owner_admin_name?: string | null;
  owner_email?: string | null;
  owner_phone?: string | null;
  eligible_course_ids?: number[];
  status: ReferralStatus;
  valid_from?: string | null;
  valid_until?: string | null;
  max_referrals?: number | null;
  successful_enrolments_count: number;
  link_visits_count?: number;
  total_enquiries_count?: number;
  coupons_assigned_count?: number;
  coupons_applied_count?: number;
  applications_accepted_count?: number;
  converted_enrolments_count?: number;
  confirmed_count?: number;
  redeemed_coupons_count?: number;
  total_discount_granted?: number;
  linked_coupons?: CouponRecord[];
  referral_url?: string;
  notes?: string | null;
  created_at: string;
}

export interface ReferralAttribution {
  id: number;
  referral_profile_id: number;
  referral_code: string;
  owner_name?: string;
  owner_type?: ReferralOwnerType;
  enquiry_id?: number | null;
  enrolment_id?: number | null;
  enquiry_code?: string | null;
  enquiry_name?: string | null;
  enquiry_mobile?: string | null;
  enquiry_status?: string | null;
  admission_number?: string | null;
  student_name?: string | null;
  course_name?: string | null;
  enrolment_status?: string | null;
  status: 'Enquired' | 'Converted' | 'Enrolled' | 'Confirmed' | 'Cancelled';
  coupon_code?: string | null;
  coupon_status?: string | null;
  redeemed_discount?: number | string | null;
  attributed_at: string;
  confirmed_at?: string | null;
}

export interface OfferHistoryEvent {
  key: string;
  timestamp: string;
  event_type: string;
  title: string;
  coupon_code: string;
  status: string;
  amount?: number | null;
  reason?: string | null;
  actor_name?: string | null;
}

export interface RedemptionReversalImpact {
  assignment_id?: number | null;
  invitation_id?: number | null;
  enrolment_id?: number | null;
  student_fee_id?: number | null;
  coupon_id: number;
  coupon_code: string;
  coupon_name: string;
  category: string;
  status: string;
  already_reversed: boolean;
  is_redeemed: boolean;
  redeemed_at?: string | null;
  original_fee: number;
  scholarship_discount: number;
  other_discount: number;
  coupon_discount: number;
  current_final_payable: number;
  projected_final_payable: number;
  net_paid: number;
  total_refunded: number;
  current_outstanding: number;
  projected_outstanding: number;
  additional_amount_due: number;
  is_fully_paid_before_reversal: boolean;
  has_dependent_payments: boolean;
  verified_payment_count: number;
  receipt_numbers: string[];
  requires_financial_permission: boolean;
  user_can_reverse_with_payments: boolean;
  is_single_use_restricted: boolean;
  single_use_notice: string;
}

export interface EnrolmentOfferBundle {
  assignments: CouponAssignment[];
  active_assignment: CouponAssignment | null;
  referral_attribution: ReferralAttribution | null;
  offer_history?: OfferHistoryEvent[];
}

export interface EnrolmentDetailBundle {
  enrolment: EnrolmentSummary;
  fee_account: StudentFeeAccount | null;
  installments: FeeInstallment[];
  payments: PaymentRecord[];
  adjustments: FeeAdjustment[];
  refunds: RefundRecord[];
  documents: EnrolmentDocument[];
  student_info?: StudentPortalBundle;
  offer_bundle?: EnrolmentOfferBundle;
  followups: FollowUpItem[];
  communications: CommunicationLog[];
  meetings: MeetingItem[];
  activity_logs: Array<{ id: number; action: string; description: string; admin_name?: string | null; created_at: string }>;
  audit_logs: AuditLogItem[];
  attendance: { available: boolean; summary: any; note: string };
  admission_rules?: AdmissionRules;
  permissions_context: {
    can_edit_profile: boolean;
    can_edit_status: boolean;
    can_manage_documents: boolean;
    can_manage_student_info?: boolean;
    can_verify_student_info?: boolean;
    can_view_fees: boolean;
    can_collect_fees: boolean;
    can_manage_discounts: boolean;
    can_manage_refunds: boolean;
    can_view_coupons?: boolean;
    can_assign_coupons?: boolean;
    can_create_coupons?: boolean;
    can_manage_coupons?: boolean;
    can_revoke_offers?: boolean;
    can_reverse_redeemed?: boolean;
    can_reverse_with_payments?: boolean;
  };
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

export type StaffDatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'custom'
  | 'all_time';

export type CollectionAttributionPolicy =
  | 'current_enrolment_counsellor'
  | 'original_enrolment_counsellor'
  | 'payment_collector';

export type StaffLeadBucketKey =
  | 'new_assigned'
  | 'attempted'
  | 'followups'
  | 'enrolled'
  | 'lost'
  | 'junk';

export interface StaffMetrics {
  total_assigned_leads: number;
  new_leads: number;
  attempted_leads: number;
  followups_completed: number;
  followups_pending: number;
  overdue_followups: number;
  today_followups?: number;
  upcoming_followups?: number;
  enrolled_students: number;
  pending_enrolments?: number;
  lost_leads: number;
  junk_leads: number;
  conversion_rate: number;
  eligible_leads_denominator?: number;
  total_collected_amount: number;
  advance_collected_amount: number;
  subsequent_collected_amount: number;
  total_refunded_amount: number;
  outstanding_amount: number;
  gross_enrolment_value: number;
  total_discount_granted: number;
  final_payable_total: number;
}

export interface StaffTargetConfig {
  id: number;
  admin_id: number;
  period_type: 'monthly' | 'custom';
  period_label: string;
  start_date: string;
  end_date: string;
  lead_assignment_target: number | null;
  enrolment_target: number | null;
  collection_target: number | null;
  followup_completion_target: number | null;
  is_enabled: boolean;
  notes?: string | null;
  created_by_name?: string | null;
  updated_by_name?: string | null;
}

export interface StaffTargetMetricProgress {
  target: number | null;
  actual: number;
  percent: number | null;
}

export interface StaffTargetAchievement {
  target_id: number;
  period_type: 'monthly' | 'custom';
  period_label: string;
  start_date: string;
  end_date: string;
  lead_assignment: StaffTargetMetricProgress;
  enrolment: StaffTargetMetricProgress;
  collection: StaffTargetMetricProgress;
  followup_completion: StaffTargetMetricProgress;
}

export interface StaffDirectoryEntry {
  id: number;
  full_name: string;
  username: string;
  email: string;
  phone?: string | null;
  avatar_url?: string | null;
  is_active: boolean;
  last_login_at?: string | null;
  created_at?: string;
  role_id: number;
  role_slug: RoleSlug;
  role_name: string;
  specialization?: string | null;
  max_active_leads?: number | null;
  is_available?: boolean;
  metrics: StaffMetrics;
  active_target: StaffTargetConfig | null;
  target_achievement: StaffTargetAchievement | null;
}

export interface StaffDirectoryResponse {
  migration_required?: boolean;
  date_range: {
    preset: StaffDatePreset;
    date_from: string | null;
    date_to: string | null;
    label: string;
  };
  attribution_policy: CollectionAttributionPolicy;
  roles: Array<{ id: number; slug: string; name: string }>;
  staff: StaffDirectoryEntry[];
  team_summary: {
    total_staff: number;
    active_staff: number;
    total_leads: number;
    unassigned_leads_all_time: number;
    unassigned_in_range: number;
    enrolled_students: number;
    lost_leads: number;
    junk_leads: number;
    team_conversion_rate: number;
    total_collected: number;
    total_outstanding: number;
  };
  permissions_context: {
    can_assign: boolean;
    can_manage_targets: boolean;
  };
}

export interface StaffAssignmentHistoryItem {
  id: number;
  enquiry_id: number;
  previous_counsellor_admin_id?: number | null;
  previous_counsellor_name?: string | null;
  counsellor_admin_id: number;
  new_counsellor_name?: string | null;
  assigned_by_admin_id?: number | null;
  assigned_by_name?: string | null;
  assignment_type: 'assign' | 'reassign' | 'bulk_assign';
  assignment_date?: string | null;
  remarks?: string | null;
  assigned_at: string;
  enquiry_code: string;
  student_name: string;
  mobile_number: string;
  status_name: string;
}

export interface StaffProfileResponse {
  migration_required?: boolean;
  date_range: {
    preset: StaffDatePreset;
    date_from: string | null;
    date_to: string | null;
    label: string;
  };
  attribution_policy: CollectionAttributionPolicy;
  staff: Omit<StaffDirectoryEntry, 'metrics' | 'active_target' | 'target_achievement'>;
  kpis: StaffMetrics;
  bucket_counts: Record<StaffLeadBucketKey, number>;
  active_bucket: {
    bucket: StaffLeadBucketKey;
    items: any[];
    sub_counts?: {
      all: number;
      today: number;
      upcoming: number;
      overdue: number;
      completed: number;
      missed: number;
    };
  };
  targets: StaffTargetConfig[];
  active_target: StaffTargetConfig | null;
  target_achievement: StaffTargetAchievement | null;
  assignment_history: StaffAssignmentHistoryItem[];
  active_staff_options: Array<{
    id: number;
    full_name: string;
    role_name: string;
    role_slug: string;
  }>;
  permissions_context: {
    can_assign: boolean;
    can_manage_targets: boolean;
  };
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
