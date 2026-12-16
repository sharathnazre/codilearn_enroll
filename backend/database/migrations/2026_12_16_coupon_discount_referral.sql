-- Coupon, Discount, Scholarship Offer & Referral Management (v2026_12_16_0012)
-- Strictly additive migration compatible with MariaDB 10.4-12.x and MySQL 8.0+.

CREATE TABLE IF NOT EXISTS `crm_referral_profiles` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `referral_code` VARCHAR(48) NOT NULL,
  `owner_admin_id` INT UNSIGNED NULL,
  `owner_name` VARCHAR(140) NOT NULL,
  `owner_type` ENUM('Trainer','Counsellor','Partner') NOT NULL DEFAULT 'Trainer',
  `email` VARCHAR(160) NULL,
  `phone` VARCHAR(25) NULL,
  `eligible_course_ids_json` TEXT NULL,
  `valid_from` DATE NULL,
  `valid_until` DATE NULL,
  `max_referrals` INT UNSIGNED NULL,
  `successful_enrolments_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `status` ENUM('Active','Inactive','Expired','Disabled') NOT NULL DEFAULT 'Active',
  `notes` TEXT NULL,
  `created_by_admin_id` INT UNSIGNED NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_crm_ref_code` (`referral_code`),
  KEY `idx_crm_ref_owner` (`owner_admin_id`),
  KEY `idx_crm_ref_status` (`status`),
  CONSTRAINT `fk_crm_ref_owner` FOREIGN KEY (`owner_admin_id`) REFERENCES `crm_admins` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_coupons` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `coupon_code` VARCHAR(64) NOT NULL,
  `coupon_name` VARCHAR(160) NOT NULL,
  `category` ENUM('Campaign','Individual','Referral') NOT NULL DEFAULT 'Campaign',
  `discount_type` ENUM('Fixed Amount','Percentage') NOT NULL DEFAULT 'Fixed Amount',
  `discount_value` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `max_discount_amount` DECIMAL(12,2) NULL,
  `min_eligible_fee` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `applicable_course_ids_json` TEXT NULL,
  `referral_profile_id` INT UNSIGNED NULL,
  `target_student_name` VARCHAR(150) NULL,
  `target_student_mobile` VARCHAR(20) NULL,
  `target_student_email` VARCHAR(160) NULL,
  `target_enquiry_id` BIGINT UNSIGNED NULL,
  `valid_from` DATE NULL,
  `valid_until` DATE NULL,
  `usage_limit` INT UNSIGNED NULL,
  `used_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `combinable_with_other_discounts` TINYINT(1) NOT NULL DEFAULT 0,
  `terms_conditions` TEXT NULL,
  `status` ENUM('Draft','Active','Expired','Disabled') NOT NULL DEFAULT 'Active',
  `notes` TEXT NULL,
  `created_by_admin_id` INT UNSIGNED NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_crm_coupon_code` (`coupon_code`),
  KEY `idx_crm_coupon_cat_status` (`category`, `status`),
  KEY `idx_crm_coupon_ref` (`referral_profile_id`),
  KEY `idx_crm_coupon_target_mob` (`target_student_mobile`),
  CONSTRAINT `fk_crm_coupon_ref_profile` FOREIGN KEY (`referral_profile_id`) REFERENCES `crm_referral_profiles` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_coupon_assignments` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `coupon_id` BIGINT UNSIGNED NOT NULL,
  `enrolment_id` BIGINT UNSIGNED NOT NULL,
  `student_fee_id` BIGINT UNSIGNED NULL,
  `enquiry_id` BIGINT UNSIGNED NULL,
  `coupon_code_snapshot` VARCHAR(64) NOT NULL,
  `coupon_name_snapshot` VARCHAR(160) NOT NULL,
  `category_snapshot` ENUM('Campaign','Individual','Referral') NOT NULL DEFAULT 'Campaign',
  `original_course_fee` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `original_total_fee` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_type_snapshot` ENUM('Fixed Amount','Percentage') NOT NULL DEFAULT 'Fixed Amount',
  `discount_value_snapshot` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `final_payable_snapshot` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `offer_terms_snapshot` TEXT NULL,
  `status` ENUM('Assigned','Viewed','Accepted','Rejected','Redeemed','Expired','Revoked') NOT NULL DEFAULT 'Assigned',
  `valid_from` DATE NULL,
  `expires_at` DATE NULL,
  `assigned_by_admin_id` INT UNSIGNED NULL,
  `assigned_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `viewed_at` DATETIME NULL,
  `accepted_at` DATETIME NULL,
  `rejected_at` DATETIME NULL,
  `rejection_reason` VARCHAR(500) NULL,
  `redeemed_at` DATETIME NULL,
  `revoked_at` DATETIME NULL,
  `revoked_by_admin_id` INT UNSIGNED NULL,
  `revoke_reason` VARCHAR(500) NULL,
  `student_consent_ip` VARCHAR(45) NULL,
  `student_user_agent` VARCHAR(255) NULL,
  `fee_adjustment_applied` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_crm_ca_coupon` (`coupon_id`),
  KEY `idx_crm_ca_enrol_status` (`enrolment_id`, `status`),
  KEY `idx_crm_ca_status` (`status`),
  CONSTRAINT `fk_crm_ca_coupon` FOREIGN KEY (`coupon_id`) REFERENCES `crm_coupons` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_crm_ca_enrol` FOREIGN KEY (`enrolment_id`) REFERENCES `crm_enrolments` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_referral_attributions` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `referral_profile_id` INT UNSIGNED NOT NULL,
  `referral_code` VARCHAR(48) NOT NULL,
  `enquiry_id` BIGINT UNSIGNED NULL,
  `enrolment_id` BIGINT UNSIGNED NULL,
  `landing_url` VARCHAR(500) NULL,
  `referrer_url` VARCHAR(500) NULL,
  `status` ENUM('Enquired','Converted','Enrolled','Confirmed','Cancelled') NOT NULL DEFAULT 'Enquired',
  `confirmed_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_crm_ra_enquiry` (`enquiry_id`),
  UNIQUE KEY `uk_crm_ra_enrol` (`enrolment_id`),
  KEY `idx_crm_ra_profile_status` (`referral_profile_id`, `status`),
  KEY `idx_crm_ra_code` (`referral_code`),
  CONSTRAINT `fk_crm_ra_profile` FOREIGN KEY (`referral_profile_id`) REFERENCES `crm_referral_profiles` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_coupon_audit_logs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `coupon_id` BIGINT UNSIGNED NULL,
  `assignment_id` BIGINT UNSIGNED NULL,
  `referral_profile_id` INT UNSIGNED NULL,
  `enrolment_id` BIGINT UNSIGNED NULL,
  `actor_type` ENUM('admin','student','system') NOT NULL DEFAULT 'admin',
  `actor_admin_id` INT UNSIGNED NULL,
  `action` VARCHAR(80) NOT NULL,
  `summary` VARCHAR(500) NULL,
  `previous_json` LONGTEXT NULL,
  `new_json` LONGTEXT NULL,
  `ip_address` VARCHAR(45) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_crm_cal_coupon` (`coupon_id`),
  KEY `idx_crm_cal_assign` (`assignment_id`),
  KEY `idx_crm_cal_enrol` (`enrolment_id`),
  KEY `idx_crm_cal_ref` (`referral_profile_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed RBAC permissions for Coupons & Referrals
INSERT IGNORE INTO `crm_permissions` (`slug`, `name`, `module`) VALUES
  ('coupons.view', 'View Coupons & Assigned Offers', 'Coupons'),
  ('coupons.create', 'Create Coupons & Offers', 'Coupons'),
  ('coupons.manage', 'Edit, Disable & Revoke Coupons', 'Coupons'),
  ('coupons.assign', 'Assign Coupons During Enrolment', 'Coupons'),
  ('coupons.reports', 'View & Export Coupon Analytics', 'Coupons'),
  ('referrals.view', 'View Referrals & Tracked Conversions', 'Referrals'),
  ('referrals.manage', 'Create & Manage Referral Profiles', 'Referrals'),
  ('referrals.reports', 'View & Export Referral Performance', 'Referrals');

-- Grant all Coupon & Referral permissions to Super Admin & Admin
INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id
FROM `crm_roles` r
JOIN `crm_permissions` p ON p.slug IN (
  'coupons.view', 'coupons.create', 'coupons.manage', 'coupons.assign', 'coupons.reports',
  'referrals.view', 'referrals.manage', 'referrals.reports'
)
WHERE r.slug IN ('super_admin', 'admin');

-- Grant assignment & view permissions to Admission Officer
INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id
FROM `crm_roles` r
JOIN `crm_permissions` p ON p.slug IN (
  'coupons.view', 'coupons.assign', 'coupons.reports',
  'referrals.view', 'referrals.reports'
)
WHERE r.slug = 'admission_officer';

-- Grant read-only financial & audit visibility to Accountant
INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id
FROM `crm_roles` r
JOIN `crm_permissions` p ON p.slug IN (
  'coupons.view', 'coupons.reports', 'referrals.view', 'referrals.reports'
)
WHERE r.slug = 'accountant';

-- Grant scoped view to Counsellor & Trainer
INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id
FROM `crm_roles` r
JOIN `crm_permissions` p ON p.slug IN ('coupons.view', 'referrals.view')
WHERE r.slug = 'counsellor';

INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id
FROM `crm_roles` r
JOIN `crm_permissions` p ON p.slug IN ('referrals.view')
WHERE r.slug = 'trainer';

-- Grant read-only reporting to Management Read-Only
INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id
FROM `crm_roles` r
JOIN `crm_permissions` p ON p.slug IN ('coupons.view', 'coupons.reports', 'referrals.view', 'referrals.reports')
WHERE r.slug = 'management_readonly';
