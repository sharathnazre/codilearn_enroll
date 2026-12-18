-- Migration v2026_12_18_0016: Admin-Only Multi-User Profile, Lead Assignment History, Junk Status & Staff Targets
-- Strictly additive & idempotent. Preserves all existing crm_* tables, columns, and records.

-- 1. Seed Junk status cleanly alongside existing Lost / Not Interested statuses
INSERT IGNORE INTO crm_enquiry_statuses (slug, name, color_hex, is_default, is_terminal, is_active, sort_order)
VALUES ('junk', 'Junk', '#71717a', 0, 1, 1, 10);

-- 2. Optional staff performance targets table (targets are completely optional & can be disabled per user/period)
CREATE TABLE IF NOT EXISTS crm_staff_targets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  admin_id INT UNSIGNED NOT NULL,
  period_type ENUM('monthly','custom') NOT NULL DEFAULT 'monthly',
  period_label VARCHAR(80) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  lead_assignment_target INT UNSIGNED NULL DEFAULT NULL,
  enrolment_target INT UNSIGNED NULL DEFAULT NULL,
  collection_target DECIMAL(12,2) NULL DEFAULT NULL,
  followup_completion_target INT UNSIGNED NULL DEFAULT NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  notes VARCHAR(255) NULL DEFAULT NULL,
  created_by_admin_id INT UNSIGNED NULL DEFAULT NULL,
  updated_by_admin_id INT UNSIGNED NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_crm_staff_targets_admin FOREIGN KEY (admin_id) REFERENCES crm_admins(id) ON DELETE CASCADE,
  INDEX idx_crm_staff_targets_admin_period (admin_id, start_date, end_date),
  INDEX idx_crm_staff_targets_enabled_dates (is_enabled, start_date, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Default collection attribution policy setting (configurable by Admin/Super Admin)
INSERT IGNORE INTO crm_settings (setting_group, setting_key, setting_value)
VALUES ('admissions', 'staff_collection_attribution', 'current_enrolment_counsellor');

-- 4. Seed Multi-User Profile permissions strictly for Super Admin and Admin roles
-- Counsellor, Trainer, Admission Officer, Accountant, and Management Read-Only have NO access by default.
INSERT IGNORE INTO crm_permissions (slug, name, module) VALUES
('staff_profiles.view', 'View Multi-User Profile & Staff Performance', 'staff_profiles'),
('staff_profiles.targets', 'Configure Staff Targets & Attribution Policy', 'staff_profiles');

INSERT IGNORE INTO crm_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM crm_roles r
INNER JOIN crm_permissions p ON p.slug IN ('staff_profiles.view', 'staff_profiles.targets')
WHERE r.slug IN ('super_admin', 'admin');
