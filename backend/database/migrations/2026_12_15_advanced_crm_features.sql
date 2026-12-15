-- Student Enquiry CRM — Additive Advanced CRM Enhancement Migration (v2026_12_15_0006)
-- Strictly non-destructive: NEVER drops, truncates, or modifies existing records.
-- Compatible with Hostinger MariaDB 10.4+ and MySQL 8+ (utf8mb4, InnoDB, Asia/Kolkata).

SET NAMES utf8mb4;
SET time_zone = '+05:30';

-- 1. Lost Reasons lookup table
CREATE TABLE IF NOT EXISTS crm_lost_reasons (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Google Meet & Counselling Meetings table
CREATE TABLE IF NOT EXISTS crm_meetings (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL,
    course_id INT UNSIGNED NULL,
    counsellor_admin_id INT UNSIGNED NULL,
    title VARCHAR(180) NOT NULL,
    learner_name VARCHAR(150) NOT NULL,
    learner_email VARCHAR(160) NULL,
    learner_phone VARCHAR(25) NULL,
    meeting_date DATE NOT NULL,
    meeting_time TIME NOT NULL,
    duration_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 30,
    meet_url VARCHAR(500) NULL,
    status ENUM('Scheduled','In Progress','Completed','Cancelled','Rescheduled') NOT NULL DEFAULT 'Scheduled',
    confirmed_at DATETIME NULL,
    outcome VARCHAR(100) NULL,
    notes TEXT NULL,
    reminder_minutes_before SMALLINT UNSIGNED NOT NULL DEFAULT 15,
    reminder_sent_at DATETIME NULL,
    created_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_meet_enquiry (enquiry_id),
    INDEX idx_crm_meet_schedule (status, meeting_date, meeting_time),
    INDEX idx_crm_meet_counsellor (counsellor_admin_id),
    CONSTRAINT fk_crm_meet_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_meet_course FOREIGN KEY (course_id) REFERENCES crm_courses(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_meet_counsellor FOREIGN KEY (counsellor_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_meet_creator FOREIGN KEY (created_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Live Session Timing & History table
CREATE TABLE IF NOT EXISTS crm_sessions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL,
    meeting_id BIGINT UNSIGNED NULL,
    counsellor_admin_id INT UNSIGNED NULL,
    course_name VARCHAR(160) NULL,
    started_at DATETIME NOT NULL,
    ended_at DATETIME NULL,
    duration_minutes INT UNSIGNED NOT NULL DEFAULT 0,
    status ENUM('In Progress','Completed','Cancelled') NOT NULL DEFAULT 'In Progress',
    outcome VARCHAR(100) NULL,
    notes TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_sess_enquiry (enquiry_id),
    INDEX idx_crm_sess_counsellor (counsellor_admin_id),
    INDEX idx_crm_sess_status (status, started_at),
    CONSTRAINT fk_crm_sess_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_sess_meeting FOREIGN KEY (meeting_id) REFERENCES crm_meetings(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_sess_counsellor FOREIGN KEY (counsellor_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Tasks & Reminders table
CREATE TABLE IF NOT EXISTS crm_tasks (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NULL,
    counsellor_admin_id INT UNSIGNED NULL,
    task_type ENUM('Task','Reminder') NOT NULL DEFAULT 'Task',
    title VARCHAR(180) NOT NULL,
    due_date DATE NOT NULL,
    due_time TIME NULL,
    duration_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 30,
    priority ENUM('High','Medium','Low') NOT NULL DEFAULT 'Medium',
    status ENUM('Pending','In Progress','Completed','Rescheduled','Cancelled') NOT NULL DEFAULT 'Pending',
    notes TEXT NULL,
    reminder_minutes_before SMALLINT UNSIGNED NOT NULL DEFAULT 10,
    reminder_sent_at DATETIME NULL,
    completed_at DATETIME NULL,
    created_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_task_schedule (status, due_date, due_time),
    INDEX idx_crm_task_counsellor (counsellor_admin_id),
    INDEX idx_crm_task_enquiry (enquiry_id),
    CONSTRAINT fk_crm_task_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_task_counsellor FOREIGN KEY (counsellor_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_task_creator FOREIGN KEY (created_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Reusable WhatsApp & Email Message Templates
CREATE TABLE IF NOT EXISTS crm_message_templates (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    channel ENUM('WhatsApp','Email') NOT NULL DEFAULT 'WhatsApp',
    category VARCHAR(64) NOT NULL DEFAULT 'General',
    course_id INT UNSIGNED NULL,
    name VARCHAR(140) NOT NULL,
    subject VARCHAR(255) NULL,
    body LONGTEXT NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    created_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_tpl_channel (channel, is_active, sort_order),
    INDEX idx_crm_tpl_course (course_id),
    CONSTRAINT fk_crm_tpl_course FOREIGN KEY (course_id) REFERENCES crm_courses(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_tpl_creator FOREIGN KEY (created_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Communication Audit Logs (honest Prepared / Triggered / Sent / Failed tracking)
CREATE TABLE IF NOT EXISTS crm_communication_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL,
    admin_id INT UNSIGNED NULL,
    template_id INT UNSIGNED NULL,
    channel ENUM('WhatsApp','Email','Call','SMS') NOT NULL DEFAULT 'WhatsApp',
    recipient VARCHAR(180) NOT NULL,
    subject VARCHAR(255) NULL,
    message_preview TEXT NOT NULL,
    action_status ENUM('Prepared','Triggered','Sent','Delivered','Failed') NOT NULL DEFAULT 'Prepared',
    external_reference VARCHAR(160) NULL,
    error_message TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_comm_enquiry (enquiry_id, created_at),
    INDEX idx_crm_comm_channel (channel, action_status),
    CONSTRAINT fk_crm_comm_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_comm_admin FOREIGN KEY (admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_comm_tpl FOREIGN KEY (template_id) REFERENCES crm_message_templates(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Course Attachments (PDFs, Images, Videos, External Links)
CREATE TABLE IF NOT EXISTS crm_attachments (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    course_id INT UNSIGNED NOT NULL,
    title VARCHAR(180) NOT NULL,
    original_name VARCHAR(255) NULL,
    stored_path VARCHAR(255) NULL,
    external_url VARCHAR(500) NULL,
    mime_type VARCHAR(120) NULL,
    file_type ENUM('image','pdf','video','document','link') NOT NULL DEFAULT 'document',
    file_size INT UNSIGNED NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    uploaded_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_att_course (course_id, sort_order),
    CONSTRAINT fk_crm_att_course FOREIGN KEY (course_id) REFERENCES crm_courses(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_att_admin FOREIGN KEY (uploaded_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Additive columns on existing tables (MariaDB 10.4+ safe IF NOT EXISTS syntax)
ALTER TABLE crm_enquiries
    ADD COLUMN IF NOT EXISTS priority ENUM('High','Medium','Low') NOT NULL DEFAULT 'Medium' AFTER status_name,
    ADD COLUMN IF NOT EXISTS lead_score SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER priority,
    ADD COLUMN IF NOT EXISTS retention_keep_active TINYINT(1) NOT NULL DEFAULT 1 AFTER lead_score,
    ADD COLUMN IF NOT EXISTS retention_off_at DATETIME NULL AFTER retention_keep_active,
    ADD COLUMN IF NOT EXISTS lost_reason_id INT UNSIGNED NULL AFTER retention_off_at,
    ADD COLUMN IF NOT EXISTS lost_reason_note VARCHAR(255) NULL AFTER lost_reason_id,
    ADD COLUMN IF NOT EXISTS next_followup_date DATE NULL AFTER lost_reason_note,
    ADD COLUMN IF NOT EXISTS next_followup_time TIME NULL AFTER next_followup_date,
    ADD COLUMN IF NOT EXISTS custom_fields_json LONGTEXT NULL AFTER additional_message;

ALTER TABLE crm_courses
    ADD COLUMN IF NOT EXISTS curriculum LONGTEXT NULL AFTER short_description,
    ADD COLUMN IF NOT EXISTS batch_dates VARCHAR(255) NULL AFTER duration,
    ADD COLUMN IF NOT EXISTS whatsapp_template TEXT NULL AFTER fee_amount,
    ADD COLUMN IF NOT EXISTS email_template TEXT NULL AFTER whatsapp_template,
    ADD COLUMN IF NOT EXISTS extra_links_json TEXT NULL AFTER email_template;

ALTER TABLE crm_followups
    ADD COLUMN IF NOT EXISTS priority ENUM('High','Medium','Low') NOT NULL DEFAULT 'Medium' AFTER followup_type,
    ADD COLUMN IF NOT EXISTS reminder_minutes_before SMALLINT UNSIGNED NOT NULL DEFAULT 10 AFTER status,
    ADD COLUMN IF NOT EXISTS missed_at DATETIME NULL AFTER completed_at;

-- 9. Seed Lost Reasons, Additional Lead Tracker Statuses, Templates & Automation Settings (INSERT IGNORE preserves existing data)
INSERT IGNORE INTO crm_lost_reasons (slug, name, sort_order, is_active) VALUES
    ('price', 'Price / Budget Constraint', 1, 1),
    ('course-mismatch', 'Course Mismatch', 2, 1),
    ('no-response', 'No Response / Unreachable', 3, 1),
    ('competitor', 'Joined Competitor', 4, 1),
    ('not-interested', 'Not Interested / Timing', 5, 1),
    ('other', 'Other', 6, 1);

INSERT IGNORE INTO crm_enquiry_statuses (slug, name, color_hex, is_default, is_terminal, is_active, sort_order) VALUES
    ('prospect', 'Prospect', '#2f5bd0', 0, 0, 1, 2),
    ('callback', 'Callback', '#d97706', 0, 0, 1, 3);

INSERT IGNORE INTO crm_permissions (slug, name, module) VALUES
    ('calendar.manage', 'Manage Calendar & Schedule', 'calendar'),
    ('meetings.manage', 'Manage Google Meets & Sessions', 'meetings'),
    ('tasks.manage', 'Manage Tasks & Reminders', 'tasks'),
    ('templates.manage', 'Manage WhatsApp & Email Templates', 'templates');

INSERT IGNORE INTO crm_settings (setting_group, setting_key, setting_value, value_type) VALUES
    ('automation', 'auto_lost_enabled', '0', 'boolean'),
    ('automation', 'prospect_retention_days', '15', 'integer'),
    ('automation', 'callback_inactivity_days', '5', 'integer'),
    ('automation', 'meet_reminder_minutes', '15', 'integer'),
    ('automation', 'followup_reminder_minutes', '10', 'integer'),
    ('automation', 'task_reminder_minutes', '10', 'integer'),
    ('communication', 'whatsapp_greeting', 'Hi {Learner Name},', 'string'),
    ('communication', 'default_meet_url', '', 'string'),
    ('communication', 'default_meet_message', 'Hi {Learner Name}, kindly join the Google Meet link for {Course Name} on {Date} at {Time}:\n{Meeting Link}', 'string');

INSERT IGNORE INTO crm_migrations (version, description)
VALUES ('2026_12_15_0006_advanced_crm_features', 'Add meetings, sessions, tasks, templates, communication logs, attachments, lost reasons, priority, retention, and lead scoring');
