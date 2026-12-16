-- Additive, Non-Destructive Branding & Identity Configuration Migration (v2026_12_16_0010)
-- Safe for existing live databases: uses INSERT IGNORE only, never overwrites existing records.

INSERT IGNORE INTO crm_settings (setting_group, setting_key, setting_value, value_type) VALUES
('branding', 'crm_name', 'Student Enquiry CRM', 'string'),
('branding', 'browser_tab_title', 'Student Enquiry CRM', 'string'),
('branding', 'default_page_title', 'Student Enquiry & Course Admissions', 'string'),
('branding', 'login_page_title', 'Administrator Sign In', 'string'),
('branding', 'tagline', 'Admissions & Lead Management', 'string'),
('branding', 'logo_width', '140', 'integer'),
('branding', 'logo_height', '36', 'integer'),
('branding', 'logo_max_width', '200', 'integer'),
('branding', 'logo_max_height', '48', 'integer'),
('branding', 'logo_display_mode', 'contain', 'string'),
('branding', 'logo_alignment', 'left', 'string');

INSERT IGNORE INTO crm_permissions (slug, name, module) VALUES
('branding.manage', 'Manage CRM Branding & Logos', 'settings');

INSERT IGNORE INTO crm_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM crm_roles r
INNER JOIN crm_permissions p ON p.slug = 'branding.manage'
WHERE r.slug IN ('super_admin', 'admin');
