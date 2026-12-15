-- Student Enquiry & Lead Management CRM
-- Normalized MariaDB / MySQL 8+ Schema (utf8mb4, InnoDB)
-- Uses dedicated crm_ table prefix to preserve unrelated tables in u732498060_enroll
-- Non-destructive: CREATE TABLE IF NOT EXISTS only (never drops or truncates)

SET NAMES utf8mb4;
SET time_zone = '+05:30';

CREATE TABLE IF NOT EXISTS crm_migrations (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    version VARCHAR(64) NOT NULL UNIQUE,
    description VARCHAR(255) NOT NULL,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_roles (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(255) NULL,
    is_system TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_permissions (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(100) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    module VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_role_permissions (
    role_id INT UNSIGNED NOT NULL,
    permission_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (role_id, permission_id),
    CONSTRAINT fk_crm_rp_role FOREIGN KEY (role_id) REFERENCES crm_roles(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_rp_perm FOREIGN KEY (permission_id) REFERENCES crm_permissions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_admins (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    role_id INT UNSIGNED NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    username VARCHAR(80) NOT NULL UNIQUE,
    email VARCHAR(160) NOT NULL UNIQUE,
    phone VARCHAR(25) NULL,
    password_hash VARCHAR(255) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    last_login_at DATETIME NULL,
    last_login_ip VARCHAR(45) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at DATETIME NULL,
    INDEX idx_crm_admins_role (role_id),
    INDEX idx_crm_admins_active (is_active),
    CONSTRAINT fk_crm_admins_role FOREIGN KEY (role_id) REFERENCES crm_roles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_counsellors (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    admin_id INT UNSIGNED NOT NULL UNIQUE,
    specialization VARCHAR(160) NULL,
    max_active_leads INT UNSIGNED NOT NULL DEFAULT 100,
    is_available TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_crm_counsellors_admin FOREIGN KEY (admin_id) REFERENCES crm_admins(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_course_categories (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(100) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    description TEXT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_cc_active_order (is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_courses (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    category_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NULL,
    slug VARCHAR(120) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    short_description VARCHAR(255) NULL,
    duration VARCHAR(80) NULL,
    training_mode ENUM('Online','Offline','Hybrid') NOT NULL DEFAULT 'Hybrid',
    fee_amount DECIMAL(10,2) NULL,
    sort_order INT NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at DATETIME NULL,
    INDEX idx_crm_courses_cat (category_id),
    INDEX idx_crm_courses_active (is_active, sort_order),
    CONSTRAINT fk_crm_courses_cat FOREIGN KEY (category_id) REFERENCES crm_course_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_enquiry_sources (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_enquiry_statuses (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    color_hex VARCHAR(16) NOT NULL DEFAULT '#1d4ed8',
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    is_terminal TINYINT(1) NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_enquiries (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_code VARCHAR(40) NOT NULL UNIQUE,
    autosave_token_hash CHAR(64) NULL,
    profile_type ENUM('Student','Working Professional') NOT NULL DEFAULT 'Student',
    profile_subtype VARCHAR(100) NULL,
    full_name VARCHAR(150) NOT NULL,
    mobile_number VARCHAR(20) NOT NULL,
    whatsapp_number VARCHAR(20) NULL,
    email VARCHAR(160) NULL,
    education_level VARCHAR(120) NULL,
    college_institution VARCHAR(180) NULL,
    department_stream VARCHAR(120) NULL,
    year_of_study VARCHAR(60) NULL,
    interested_in_internship TINYINT(1) NOT NULL DEFAULT 0,
    current_job_role VARCHAR(140) NULL,
    industry VARCHAR(120) NULL,
    total_experience VARCHAR(60) NULL,
    current_skills TEXT NULL,
    career_goal VARCHAR(200) NULL,
    preferred_training_mode VARCHAR(60) NULL,
    preferred_location VARCHAR(120) NULL,
    additional_message TEXT NULL,
    source_id INT UNSIGNED NULL,
    source_name VARCHAR(100) NOT NULL DEFAULT 'Website',
    landing_page VARCHAR(500) NULL,
    referring_url VARCHAR(500) NULL,
    utm_source VARCHAR(120) NULL,
    utm_medium VARCHAR(120) NULL,
    utm_campaign VARCHAR(160) NULL,
    utm_term VARCHAR(160) NULL,
    utm_content VARCHAR(160) NULL,
    status_id INT UNSIGNED NULL,
    status_name VARCHAR(100) NOT NULL DEFAULT 'New - Incomplete',
    completion_status ENUM('Partial','Complete') NOT NULL DEFAULT 'Partial',
    assigned_counsellor_id INT UNSIGNED NULL,
    admin_notified_at DATETIME NULL,
    student_notified_at DATETIME NULL,
    completed_at DATETIME NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at DATETIME NULL,
    INDEX idx_crm_enq_mobile (mobile_number),
    INDEX idx_crm_enq_email (email),
    INDEX idx_crm_enq_token (autosave_token_hash),
    INDEX idx_crm_enq_status (status_id),
    INDEX idx_crm_enq_completion (completion_status),
    INDEX idx_crm_enq_counsellor (assigned_counsellor_id),
    INDEX idx_crm_enq_created (created_at),
    INDEX idx_crm_enq_source (source_name),
    INDEX idx_crm_enq_deleted (deleted_at),
    CONSTRAINT fk_crm_enq_source FOREIGN KEY (source_id) REFERENCES crm_enquiry_sources(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_enq_status FOREIGN KEY (status_id) REFERENCES crm_enquiry_statuses(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_enq_counsellor FOREIGN KEY (assigned_counsellor_id) REFERENCES crm_admins(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_enq_created_by FOREIGN KEY (created_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_enquiry_interests (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL,
    course_id INT UNSIGNED NULL,
    category_id INT UNSIGNED NULL,
    interest_label VARCHAR(160) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_ei_enquiry (enquiry_id),
    INDEX idx_crm_ei_course (course_id),
    INDEX idx_crm_ei_category (category_id),
    CONSTRAINT fk_crm_ei_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_ei_course FOREIGN KEY (course_id) REFERENCES crm_courses(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_ei_category FOREIGN KEY (category_id) REFERENCES crm_course_categories(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_enquiry_assignments (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL,
    counsellor_admin_id INT UNSIGNED NOT NULL,
    assigned_by_admin_id INT UNSIGNED NULL,
    remarks VARCHAR(255) NULL,
    assigned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_ea_enquiry (enquiry_id),
    INDEX idx_crm_ea_counsellor (counsellor_admin_id),
    CONSTRAINT fk_crm_ea_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_ea_counsellor FOREIGN KEY (counsellor_admin_id) REFERENCES crm_admins(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_ea_assigned_by FOREIGN KEY (assigned_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_followups (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL,
    counsellor_admin_id INT UNSIGNED NULL,
    scheduled_date DATE NOT NULL,
    scheduled_time TIME NULL,
    followup_type VARCHAR(64) NOT NULL DEFAULT 'Call',
    notes TEXT NULL,
    outcome TEXT NULL,
    status ENUM('Pending','Completed','Rescheduled','Cancelled') NOT NULL DEFAULT 'Pending',
    reminder_sent_at DATETIME NULL,
    completed_at DATETIME NULL,
    created_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_fu_enquiry (enquiry_id),
    INDEX idx_crm_fu_schedule (status, scheduled_date, scheduled_time),
    INDEX idx_crm_fu_counsellor (counsellor_admin_id),
    CONSTRAINT fk_crm_fu_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_fu_counsellor FOREIGN KEY (counsellor_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_fu_created_by FOREIGN KEY (created_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_enquiry_notes (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL,
    admin_id INT UNSIGNED NULL,
    interaction_type VARCHAR(80) NOT NULL DEFAULT 'Note',
    note TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_en_enquiry (enquiry_id),
    CONSTRAINT fk_crm_en_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_en_admin FOREIGN KEY (admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_activity_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NULL,
    admin_id INT UNSIGNED NULL,
    action VARCHAR(100) NOT NULL,
    description TEXT NOT NULL,
    metadata_json LONGTEXT NULL,
    ip_address VARCHAR(45) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_al_enquiry (enquiry_id),
    INDEX idx_crm_al_admin (admin_id),
    INDEX idx_crm_al_created (created_at),
    CONSTRAINT fk_crm_al_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_al_admin FOREIGN KEY (admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_admissions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NOT NULL UNIQUE,
    admission_reference VARCHAR(64) NOT NULL UNIQUE,
    selected_course_id INT UNSIGNED NULL,
    selected_course_name VARCHAR(160) NOT NULL,
    fee_quoted DECIMAL(10,2) NULL,
    converted_by_admin_id INT UNSIGNED NULL,
    conversion_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    remarks TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_crm_adm_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_adm_course FOREIGN KEY (selected_course_id) REFERENCES crm_courses(id) ON DELETE SET NULL,
    CONSTRAINT fk_crm_adm_admin FOREIGN KEY (converted_by_admin_id) REFERENCES crm_admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_email_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enquiry_id BIGINT UNSIGNED NULL,
    recipient_email VARCHAR(160) NOT NULL,
    recipient_name VARCHAR(140) NULL,
    email_type VARCHAR(64) NOT NULL,
    subject VARCHAR(255) NOT NULL,
    status ENUM('Sent','Failed','Queued') NOT NULL DEFAULT 'Queued',
    error_message TEXT NULL,
    sent_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_el_enquiry (enquiry_id),
    INDEX idx_crm_el_status (status, created_at),
    CONSTRAINT fk_crm_el_enquiry FOREIGN KEY (enquiry_id) REFERENCES crm_enquiries(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_settings (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    setting_group VARCHAR(64) NOT NULL,
    setting_key VARCHAR(120) NOT NULL UNIQUE,
    setting_value LONGTEXT NULL,
    value_type ENUM('string','boolean','integer','json','secret') NOT NULL DEFAULT 'string',
    updated_by_admin_id INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_settings_group (setting_group)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_menus (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    location VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_menu_items (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    menu_id INT UNSIGNED NOT NULL,
    parent_id INT UNSIGNED NULL,
    label VARCHAR(100) NOT NULL,
    url VARCHAR(300) NOT NULL,
    link_type ENUM('internal','external') NOT NULL DEFAULT 'internal',
    open_new_tab TINYINT(1) NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_mi_menu (menu_id, sort_order),
    CONSTRAINT fk_crm_mi_menu FOREIGN KEY (menu_id) REFERENCES crm_menus(id) ON DELETE CASCADE,
    CONSTRAINT fk_crm_mi_parent FOREIGN KEY (parent_id) REFERENCES crm_menu_items(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_footer_sections (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(100) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_footer_links (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    section_id INT UNSIGNED NOT NULL,
    label VARCHAR(120) NOT NULL,
    url VARCHAR(300) NOT NULL,
    open_new_tab TINYINT(1) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_fl_section (section_id, sort_order),
    CONSTRAINT fk_crm_fl_section FOREIGN KEY (section_id) REFERENCES crm_footer_sections(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_theme_settings (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mode ENUM('light','dark','custom') NOT NULL DEFAULT 'light',
    preset_name VARCHAR(64) NOT NULL DEFAULT 'corporate-blue',
    primary_color VARCHAR(20) NOT NULL DEFAULT '#1d4ed8',
    secondary_color VARCHAR(20) NOT NULL DEFAULT '#0f172a',
    accent_color VARCHAR(20) NOT NULL DEFAULT '#0284c7',
    background_color VARCHAR(20) NOT NULL DEFAULT '#f8fafc',
    card_background VARCHAR(20) NOT NULL DEFAULT '#ffffff',
    heading_color VARCHAR(20) NOT NULL DEFAULT '#0f172a',
    body_text_color VARCHAR(20) NOT NULL DEFAULT '#334155',
    button_background VARCHAR(20) NOT NULL DEFAULT '#1d4ed8',
    button_text_color VARCHAR(20) NOT NULL DEFAULT '#ffffff',
    hover_color VARCHAR(20) NOT NULL DEFAULT '#1e40af',
    input_border_color VARCHAR(20) NOT NULL DEFAULT '#cbd5e1',
    link_color VARCHAR(20) NOT NULL DEFAULT '#1d4ed8',
    success_color VARCHAR(20) NOT NULL DEFAULT '#16a34a',
    warning_color VARCHAR(20) NOT NULL DEFAULT '#d97706',
    error_color VARCHAR(20) NOT NULL DEFAULT '#dc2626',
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_media (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slot VARCHAR(64) NOT NULL UNIQUE,
    original_name VARCHAR(255) NOT NULL,
    stored_path VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size INT UNSIGNED NOT NULL DEFAULT 0,
    width_px INT UNSIGNED NULL,
    height_px INT UNSIGNED NULL,
    alt_text VARCHAR(200) NULL,
    uploaded_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_import_batches (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    filename VARCHAR(255) NOT NULL,
    duplicate_strategy ENUM('skip','update','create') NOT NULL DEFAULT 'skip',
    total_rows INT UNSIGNED NOT NULL DEFAULT 0,
    imported_rows INT UNSIGNED NOT NULL DEFAULT 0,
    skipped_rows INT UNSIGNED NOT NULL DEFAULT 0,
    failed_rows INT UNSIGNED NOT NULL DEFAULT 0,
    imported_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_import_errors (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    batch_id BIGINT UNSIGNED NOT NULL,
    row_number INT UNSIGNED NOT NULL,
    raw_row_json TEXT NULL,
    error_message VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_ie_batch (batch_id),
    CONSTRAINT fk_crm_ie_batch FOREIGN KEY (batch_id) REFERENCES crm_import_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_database_diagnostics (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    test_token VARCHAR(120) NOT NULL UNIQUE,
    payload VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_login_attempts (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    identifier VARCHAR(160) NOT NULL,
    ip_address VARCHAR(45) NOT NULL,
    attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_la_lookup (identifier, ip_address, attempted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_password_resets (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    admin_id INT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_crm_pr_admin FOREIGN KEY (admin_id) REFERENCES crm_admins(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
