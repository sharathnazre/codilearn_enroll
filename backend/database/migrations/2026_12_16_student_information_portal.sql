-- Additive, Non-Destructive Student Information Collection Portal Migration (v2026_12_16_0011)
-- Preserves all existing tables, enrolments, enquiries, fees, and admin users.

CREATE TABLE IF NOT EXISTS crm_student_registration_tokens (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    token_encrypted TEXT NULL,
    status ENUM('Active','Submitted','Revoked','Expired') NOT NULL DEFAULT 'Active',
    expires_at DATETIME NOT NULL,
    opened_count INT UNSIGNED NOT NULL DEFAULT 0,
    first_opened_at DATETIME NULL,
    last_opened_at DATETIME NULL,
    last_opened_ip VARCHAR(45) NULL,
    sent_via VARCHAR(40) NULL,
    sent_at DATETIME NULL,
    revoked_at DATETIME NULL,
    revoked_by_admin_id INT UNSIGNED NULL,
    created_by_admin_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_srt_enrol (enrolment_id, status),
    INDEX idx_crm_srt_expires (expires_at),
    CONSTRAINT fk_crm_srt_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_student_information_submissions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL UNIQUE,
    token_id BIGINT UNSIGNED NULL,
    status ENUM('Not Sent','Link Sent','Opened','Draft','Submitted','Under Review','Correction Required','Verified','Rejected') NOT NULL DEFAULT 'Not Sent',
    current_step TINYINT UNSIGNED NOT NULL DEFAULT 1,
    consent_accepted TINYINT(1) NOT NULL DEFAULT 0,
    consent_accepted_at DATETIME NULL,
    consent_ip VARCHAR(45) NULL,
    correction_fields_json LONGTEXT NULL,
    correction_docs_json LONGTEXT NULL,
    correction_note TEXT NULL,
    admin_remarks TEXT NULL,
    draft_saved_at DATETIME NULL,
    submitted_at DATETIME NULL,
    reviewed_at DATETIME NULL,
    verified_by_admin_id INT UNSIGNED NULL,
    applied_to_enrolment_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_sis_status (status),
    CONSTRAINT fk_crm_sis_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_student_personal_details (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL UNIQUE,
    full_name VARCHAR(150) NOT NULL DEFAULT '',
    date_of_birth DATE NULL,
    gender VARCHAR(30) NULL,
    profile_photo_doc_id BIGINT UNSIGNED NULL,
    nationality VARCHAR(80) NULL,
    preferred_language VARCHAR(80) NULL,
    primary_mobile VARCHAR(20) NOT NULL DEFAULT '',
    alternate_mobile VARCHAR(20) NULL,
    email VARCHAR(160) NULL,
    current_address TEXT NULL,
    permanent_address TEXT NULL,
    city VARCHAR(100) NULL,
    state VARCHAR(100) NULL,
    postal_code VARCHAR(20) NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_crm_spd_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_student_education_records (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL,
    qualification VARCHAR(120) NOT NULL,
    course_specialization VARCHAR(160) NULL,
    institution_college VARCHAR(180) NOT NULL,
    university_board VARCHAR(180) NOT NULL,
    year_of_passing SMALLINT UNSIGNED NULL,
    score_percentage VARCHAR(40) NULL,
    certificate_doc_id BIGINT UNSIGNED NULL,
    sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_ser_enrol (enrolment_id, sort_order),
    CONSTRAINT fk_crm_ser_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_student_employment_records (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL UNIQUE,
    employment_status ENUM('Currently Studying','Employed','Self-employed','Not Currently Working','Other') NOT NULL DEFAULT 'Currently Studying',
    company_name VARCHAR(160) NULL,
    job_designation VARCHAR(160) NULL,
    industry VARCHAR(120) NULL,
    total_experience VARCHAR(60) NULL,
    current_experience VARCHAR(60) NULL,
    previous_employment_json LONGTEXT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_crm_semp_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_student_emergency_contacts (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL UNIQUE,
    contact_name VARCHAR(150) NOT NULL DEFAULT '',
    relationship VARCHAR(80) NOT NULL DEFAULT '',
    mobile_number VARCHAR(20) NOT NULL DEFAULT '',
    alternate_contact VARCHAR(20) NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_crm_sec_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_student_documents (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL,
    token_id BIGINT UNSIGNED NULL,
    doc_category ENUM('Student Photograph','Education Certificates','Identity Proof','Address Proof','Resume','Other Supporting Documents') NOT NULL,
    title VARCHAR(180) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    stored_path VARCHAR(500) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size BIGINT UNSIGNED NOT NULL DEFAULT 0,
    verification_status ENUM('Pending','Approved','Rejected') NOT NULL DEFAULT 'Pending',
    rejection_reason VARCHAR(255) NULL,
    verified_by_admin_id INT UNSIGNED NULL,
    verified_at DATETIME NULL,
    uploaded_by ENUM('student','admin') NOT NULL DEFAULT 'student',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_crm_sdoc_enrol_cat (enrolment_id, doc_category),
    CONSTRAINT fk_crm_sdoc_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_student_info_audit_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    enrolment_id BIGINT UNSIGNED NOT NULL,
    actor_type ENUM('student','admin','system') NOT NULL DEFAULT 'system',
    actor_admin_id INT UNSIGNED NULL,
    action VARCHAR(100) NOT NULL,
    summary VARCHAR(500) NOT NULL,
    previous_json LONGTEXT NULL,
    new_json LONGTEXT NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_crm_sia_enrol (enrolment_id, created_at),
    CONSTRAINT fk_crm_sia_enrolment FOREIGN KEY (enrolment_id) REFERENCES crm_enrolments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed default Student Information Portal settings cleanly (non-destructive)
INSERT IGNORE INTO crm_settings (setting_group, setting_key, setting_value, value_type) VALUES
('student_portal', 'portal_enabled', '1', 'boolean'),
('student_portal', 'link_validity_days', '7', 'integer'),
('student_portal', 'allow_doc_replace_before_submit', '1', 'boolean'),
('student_portal', 'show_gender_field', '1', 'boolean'),
('student_portal', 'mandatory_fields_json', '["full_name","date_of_birth","primary_mobile","email","current_address","city","state","postal_code","education_records","employment_status","emergency_contact_name","emergency_relationship","emergency_mobile"]', 'json'),
('student_portal', 'mandatory_docs_json', '["Student Photograph","Identity Proof"]', 'json'),
('student_portal', 'course_doc_requirements_json', '{}', 'json'),
('student_portal', 'instructions_text', 'Please complete all sections accurately and upload clear scans or photos of your supporting documents. You can save a draft at any point and resume later using this private link before submitting.', 'string'),
('student_portal', 'privacy_notice_text', 'I confirm that all information and supporting documents submitted in this form are accurate and genuine. I consent to the institute securely storing and verifying these details solely for academic admission, regulatory compliance, and student support.', 'string'),
('student_portal', 'whatsapp_invite_template', 'Hello {Student Name},\n\nCongratulations on your admission to {Course Name} ({Admission Number}) at {Institute Name}!\n\nPlease complete your Student Information & Document Verification Form using your private portal link below (valid until {Expiry Date}):\n{Portal Link}\n\nThank you,\nAdmissions Team', 'string'),
('student_portal', 'email_invite_subject', 'Complete Your Student Information Form — {Admission Number} | {Institute Name}', 'string'),
('student_portal', 'email_invite_template', 'Dear {Student Name},\n\nWelcome to {Institute Name}! Your admission reference is {Admission Number} for {Course Name}.\n\nPlease complete your Student Information & Document Upload form at your earliest convenience using your personal link:\n{Portal Link}\n\nThis secure link expires on {Expiry Date}. You may save your progress as a draft and resume before final submission.\n\nWarm regards,\nAdmissions Team', 'string'),
('student_portal', 'correction_request_template', 'Dear {Student Name},\n\nOur admissions team reviewed your Student Information Form ({Admission Number}) and requests corrections on the following items:\n{Correction Note}\n\nPlease update your details and re-submit using your private link:\n{Portal Link}\n\nThank you,\nAdmissions Team', 'string');

-- Seed additive permissions for Student Information Portal
INSERT IGNORE INTO crm_permissions (slug, name, module) VALUES
('student_info.view', 'View Student Info Submissions & Docs', 'student_info'),
('student_info.manage', 'Generate & Send Student Info Links', 'student_info'),
('student_info.verify', 'Verify Student Info & Request Corrections', 'student_info');

INSERT IGNORE INTO crm_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM crm_roles r
INNER JOIN crm_permissions p ON (
    (r.slug IN ('super_admin', 'admin', 'admission_officer') AND p.slug IN ('student_info.view', 'student_info.manage', 'student_info.verify'))
    OR (r.slug = 'counsellor' AND p.slug IN ('student_info.view', 'student_info.manage'))
    OR (r.slug = 'management_readonly' AND p.slug IN ('student_info.view'))
);
