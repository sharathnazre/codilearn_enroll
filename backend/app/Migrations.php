<?php
declare(strict_types=1);

namespace App;

use PDO;
use Throwable;

/**
 * Versioned, Idempotent, Non-Destructive MariaDB/MySQL Migration Runner.
 * - Never drops or truncates existing tables.
 * - Never overwrites existing records or administrator passwords.
 * - Never uses PDO placeholders for SQL identifiers (prevents SQLSTATE[42000] 1064 near '?').
 */
final class Migrations
{
    public const REQUIRED_TABLES = [
        'crm_migrations',
        'crm_roles',
        'crm_permissions',
        'crm_role_permissions',
        'crm_admins',
        'crm_counsellors',
        'crm_course_categories',
        'crm_courses',
        'crm_enquiry_sources',
        'crm_enquiry_statuses',
        'crm_enquiries',
        'crm_enquiry_interests',
        'crm_enquiry_assignments',
        'crm_followups',
        'crm_enquiry_notes',
        'crm_activity_logs',
        'crm_admissions',
        'crm_email_logs',
        'crm_settings',
        'crm_menus',
        'crm_menu_items',
        'crm_footer_sections',
        'crm_footer_links',
        'crm_theme_settings',
        'crm_media',
        'crm_import_batches',
        'crm_import_errors',
        'crm_database_diagnostics',
        'crm_login_attempts',
        'crm_password_resets',
        'crm_lost_reasons',
        'crm_meetings',
        'crm_sessions',
        'crm_tasks',
        'crm_message_templates',
        'crm_communication_logs',
        'crm_attachments',
        'crm_user_permissions',
        'crm_audit_logs',
        'crm_enrolments',
        'crm_enrolment_documents',
        'crm_fee_structures',
        'crm_student_fees',
        'crm_fee_installments',
        'crm_payments',
        'crm_fee_adjustments',
        'crm_refunds',
        'crm_student_registration_tokens',
        'crm_student_information_submissions',
        'crm_student_personal_details',
        'crm_student_education_records',
        'crm_student_employment_records',
        'crm_student_emergency_contacts',
        'crm_student_documents',
        'crm_student_info_audit_logs',
        'crm_referral_profiles',
        'crm_coupons',
        'crm_coupon_assignments',
        'crm_referral_attributions',
        'crm_coupon_audit_logs',
        'crm_coupon_invitations',
        'crm_referral_visits',
        'crm_staff_targets',
    ];

    public static function getExistingTables(PDO $pdo): array
    {
        $stmt = $pdo->query("SHOW TABLES");
        return $stmt->fetchAll(PDO::FETCH_COLUMN) ?: [];
    }

    public static function getAppliedVersions(PDO $pdo): array
    {
        $existing = self::getExistingTables($pdo);
        if (!in_array('crm_migrations', $existing, true)) {
            return [];
        }
        return $pdo->query("SELECT version, description, applied_at FROM crm_migrations ORDER BY id ASC")->fetchAll();
    }

    public static function runAll(PDO $pdo): array
    {
        $report = [];

        // Step 1: Apply schema.sql non-destructively (CREATE TABLE IF NOT EXISTS)
        $report[] = self::runStep($pdo, '2026_01_01_0001_core_schema', 'Create core crm_* tables if missing', static function (PDO $db): void {
            $schemaPath = dirname(__DIR__) . '/database/schema.sql';
            if (!is_file($schemaPath)) {
                throw new \RuntimeException('database/schema.sql is missing.');
            }
            $sql = (string)file_get_contents($schemaPath);
            // Strip comment lines safely and execute statement by statement
            $lines = preg_split('/\R/', $sql) ?: [];
            $buffer = '';
            foreach ($lines as $line) {
                $trimmed = trim($line);
                if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                    continue;
                }
                $buffer .= $line . "\n";
                if (str_ends_with($trimmed, ';')) {
                    $db->exec(trim($buffer));
                    $buffer = '';
                }
            }
            if (trim($buffer) !== '') {
                $db->exec(trim($buffer));
            }
        });

        // Step 2: Seed roles & permissions idempotently
        $report[] = self::runStep($pdo, '2026_01_01_0002_roles_permissions', 'Seed default roles and permissions', static function (PDO $db): void {
            $roles = [
                ['super_admin', 'Super Admin', 'Full access to CRM, users, system settings, and database diagnostics'],
                ['admin', 'Admin', 'Enquiry management, reports, courses, follow-ups, and assigned settings'],
                ['counsellor', 'Counsellor', 'Assigned enquiries, follow-ups, notes, status updates, and communication history'],
            ];
            $roleStmt = $db->prepare(
                "INSERT IGNORE INTO crm_roles (slug, name, description, is_system) VALUES (:slug, :name, :desc, 1)"
            );
            foreach ($roles as [$slug, $name, $desc]) {
                $roleStmt->execute([':slug' => $slug, ':name' => $name, ':desc' => $desc]);
            }

            $permissions = [
                ['dashboard.view', 'View Dashboard', 'dashboard'],
                ['enquiries.view', 'View All Enquiries', 'enquiries'],
                ['enquiries.view_assigned', 'View Assigned Enquiries', 'enquiries'],
                ['enquiries.create', 'Create Enquiries', 'enquiries'],
                ['enquiries.edit', 'Edit Enquiries', 'enquiries'],
                ['enquiries.delete', 'Delete Enquiries', 'enquiries'],
                ['enquiries.assign', 'Assign Counsellors', 'enquiries'],
                ['enquiries.convert', 'Convert to Admission', 'enquiries'],
                ['followups.manage', 'Manage Follow-ups', 'followups'],
                ['courses.manage', 'Manage Courses & Categories', 'courses'],
                ['statuses.manage', 'Manage Enquiry Statuses', 'statuses'],
                ['reports.export', 'Export Reports (CSV/PDF/XLSX)', 'reports'],
                ['reports.import', 'Import Enquiries via CSV', 'reports'],
                ['settings.manage', 'Manage Website & CRM Settings', 'settings'],
                ['users.manage', 'Manage Admin Users & Roles', 'users'],
                ['diagnostics.view', 'Run Database Diagnostics', 'diagnostics'],
            ];
            $permStmt = $db->prepare(
                "INSERT IGNORE INTO crm_permissions (slug, name, module) VALUES (:slug, :name, :mod)"
            );
            foreach ($permissions as [$slug, $name, $mod]) {
                $permStmt->execute([':slug' => $slug, ':name' => $name, ':mod' => $mod]);
            }

            $roleIds = $db->query("SELECT slug, id FROM crm_roles")->fetchAll(PDO::FETCH_KEY_PAIR);
            $permIds = $db->query("SELECT slug, id FROM crm_permissions")->fetchAll(PDO::FETCH_KEY_PAIR);

            $roleMap = [
                'super_admin' => array_keys($permIds),
                'admin' => [
                    'dashboard.view', 'enquiries.view', 'enquiries.create', 'enquiries.edit',
                    'enquiries.assign', 'enquiries.convert', 'followups.manage', 'courses.manage',
                    'reports.export', 'reports.import', 'settings.manage',
                ],
                'counsellor' => [
                    'dashboard.view', 'enquiries.view_assigned', 'enquiries.edit', 'followups.manage',
                ],
            ];

            $rpStmt = $db->prepare(
                "INSERT IGNORE INTO crm_role_permissions (role_id, permission_id) VALUES (:rid, :pid)"
            );
            foreach ($roleMap as $rSlug => $pSlugs) {
                if (!isset($roleIds[$rSlug])) {
                    continue;
                }
                foreach ($pSlugs as $pSlug) {
                    if (!isset($permIds[$pSlug])) {
                        continue;
                    }
                    $rpStmt->execute([':rid' => (int)$roleIds[$rSlug], ':pid' => (int)$permIds[$pSlug]]);
                }
            }
        });

        // Step 3: Seed default statuses & sources
        $report[] = self::runStep($pdo, '2026_01_01_0003_statuses_sources', 'Seed default enquiry statuses and sources', static function (PDO $db): void {
            $statuses = [
                ['new', 'New', '#1d4ed8', 1, 0, 1],
                ['contacted', 'Contacted', '#0284c7', 0, 0, 2],
                ['interested', 'Interested', '#0d9488', 0, 0, 3],
                ['follow-up-required', 'Follow-up Required', '#d97706', 0, 0, 4],
                ['counselling-scheduled', 'Counselling Scheduled', '#4f46e5', 0, 0, 5],
                ['converted', 'Converted', '#16a34a', 0, 1, 6],
                ['not-interested', 'Not Interested', '#64748b', 0, 1, 7],
                ['lost', 'Lost', '#dc2626', 0, 1, 8],
                ['new-incomplete', 'New - Incomplete', '#9333ea', 0, 0, 9],
            ];
            $stStmt = $db->prepare(
                "INSERT IGNORE INTO crm_enquiry_statuses (slug, name, color_hex, is_default, is_terminal, is_active, sort_order)
                 VALUES (:slug, :name, :color, :def, :term, 1, :ord)"
            );
            foreach ($statuses as [$slug, $name, $color, $def, $term, $ord]) {
                $stStmt->execute([
                    ':slug' => $slug, ':name' => $name, ':color' => $color,
                    ':def' => $def, ':term' => $term, ':ord' => $ord,
                ]);
            }

            $sources = [
                ['website', 'Website', 1],
                ['instagram', 'Instagram', 2],
                ['facebook', 'Facebook', 3],
                ['whatsapp', 'WhatsApp', 4],
                ['google-ads', 'Google Ads', 5],
                ['google-search', 'Google Search', 6],
                ['referral', 'Referral', 7],
                ['direct-walk-in', 'Direct Walk-in', 8],
                ['phone-call', 'Phone Call', 9],
                ['other', 'Other', 10],
            ];
            $srcStmt = $db->prepare(
                "INSERT IGNORE INTO crm_enquiry_sources (slug, name, is_active, sort_order) VALUES (:slug, :name, 1, :ord)"
            );
            foreach ($sources as [$slug, $name, $ord]) {
                $srcStmt->execute([':slug' => $slug, ':name' => $name, ':ord' => $ord]);
            }
        });

        // Step 4: Seed 22 default course categories & initial courses
        $report[] = self::runStep($pdo, '2026_01_01_0004_courses_categories', 'Seed default course categories and courses', static function (PDO $db): void {
            $categories = [
                'Programming',
                'Python',
                'Java',
                'C / C++',
                'Web Development',
                'Full Stack Development',
                'Artificial Intelligence',
                'Machine Learning',
                'Data Science',
                'Cyber Security',
                'Ethical Hacking',
                'Networking',
                'Linux Administration',
                'Cloud Computing',
                'AWS',
                'Microsoft Azure',
                'DevOps',
                'Database Management',
                'Internship',
                'Corporate Training',
                'Personality Development',
                'Other',
            ];
            $catStmt = $db->prepare(
                "INSERT IGNORE INTO crm_course_categories (slug, name, sort_order, is_active) VALUES (:slug, :name, :ord, 1)"
            );
            $courseStmt = $db->prepare(
                "INSERT IGNORE INTO crm_courses (category_id, code, slug, name, duration, training_mode, sort_order, is_active)
                 VALUES (:cid, :code, :slug, :name, :dur, 'Hybrid', :ord, 1)"
            );
            foreach ($categories as $idx => $name) {
                $slug = Validator::slugify($name);
                $catStmt->execute([':slug' => $slug, ':name' => $name, ':ord' => $idx + 1]);
            }

            $catIds = $db->query("SELECT slug, id FROM crm_course_categories")->fetchAll(PDO::FETCH_KEY_PAIR);
            $defaultCourses = [
                ['python', 'PY-101', 'Python Programming & Automation', '10 Weeks'],
                ['java', 'JV-101', 'Core & Enterprise Java Development', '12 Weeks'],
                ['full-stack-development', 'FS-201', 'Full Stack Web Development', '16 Weeks'],
                ['data-science', 'DS-201', 'Data Science & Analytics', '16 Weeks'],
                ['artificial-intelligence', 'AI-301', 'Applied Artificial Intelligence & GenAI', '12 Weeks'],
                ['machine-learning', 'ML-201', 'Machine Learning Engineering', '14 Weeks'],
                ['cyber-security', 'CS-201', 'Cyber Security Analyst Program', '12 Weeks'],
                ['aws', 'CL-201', 'AWS Solutions Architect Training', '10 Weeks'],
                ['devops', 'DO-201', 'DevOps, Docker & CI/CD Engineering', '12 Weeks'],
                ['internship', 'IN-100', 'Industry Project Internship Program', '8 Weeks'],
            ];
            foreach ($defaultCourses as $idx => [$catSlug, $code, $courseName, $dur]) {
                if (!isset($catIds[$catSlug])) {
                    continue;
                }
                $courseStmt->execute([
                    ':cid' => (int)$catIds[$catSlug],
                    ':code' => $code,
                    ':slug' => Validator::slugify($courseName),
                    ':name' => $courseName,
                    ':dur' => $dur,
                    ':ord' => $idx + 1,
                ]);
            }
        });

        // Step 5: Seed default website settings, header, menu, footer, and theme ONLY if missing
        $report[] = self::runStep($pdo, '2026_01_01_0005_default_settings', 'Seed default settings, menu, footer, and theme if missing', static function (PDO $db): void {
            $defaults = [
                ['general', 'institute_name', 'CodiLearn Institute', 'string'],
                ['general', 'website_url', 'https://enroll.codilearn.com', 'string'],
                ['general', 'contact_email', 'admissions@codilearn.com', 'string'],
                ['general', 'contact_phone', '+91 98765 43210', 'string'],
                ['general', 'whatsapp_number', '919876543210', 'string'],
                ['general', 'address', 'Bengaluru, Karnataka, India', 'string'],
                ['header', 'header_enabled', '1', 'boolean'],
                ['header', 'website_name', 'CodiLearn', 'string'],
                ['header', 'logo_width', '140', 'integer'],
                ['header', 'logo_height', '36', 'integer'],
                ['header', 'header_bg', '#ffffff', 'string'],
                ['header', 'header_text_color', '#0f172a', 'string'],
                ['header', 'header_height', '72', 'integer'],
                ['header', 'header_alignment', 'space-between', 'string'],
                ['header', 'header_padding', '24', 'integer'],
                ['header', 'sticky_header', '1', 'boolean'],
                ['footer', 'footer_institute_name', 'CodiLearn Institute', 'string'],
                ['footer', 'footer_description', 'Industry-aligned software engineering, cloud, data science, and career upskilling programs for students and working professionals.', 'string'],
                ['footer', 'footer_copyright', '© 2026 CodiLearn Institute. All rights reserved.', 'string'],
                ['footer', 'footer_bg', '#0f172a', 'string'],
                ['footer', 'footer_text_color', '#e2e8f0', 'string'],
                ['footer', 'privacy_policy_url', '#privacy', 'string'],
                ['footer', 'terms_url', '#terms', 'string'],
                ['enquiry_form', 'hero_heading', 'Start Your Learning Journey With Us', 'string'],
                ['enquiry_form', 'hero_subheading', "Tell us what you're interested in. Our team will contact you with the right course details.", 'string'],
                ['enquiry_form', 'submit_button_text', 'Submit My Enquiry', 'string'],
                ['enquiry_form', 'success_message', 'Thank you! Your enquiry has been received. Our admissions counsellor will reach out shortly.', 'string'],
                ['autosave', 'autosave_enabled', '1', 'boolean'],
                ['autosave', 'autosave_debounce_ms', '1000', 'integer'],
                ['email', 'smtp_host', 'smtp.hostinger.com', 'string'],
                ['email', 'smtp_port', '465', 'integer'],
                ['email', 'smtp_username', '', 'string'],
                ['email', 'smtp_password', '', 'secret'],
                ['email', 'smtp_encryption', 'ssl', 'string'],
                ['email', 'sender_name', 'CodiLearn Admissions', 'string'],
                ['email', 'sender_email', '', 'string'],
                ['email', 'admin_notification_email', '', 'string'],
                ['social', 'instagram_url', '', 'string'],
                ['social', 'facebook_url', '', 'string'],
                ['social', 'linkedin_url', '', 'string'],
                ['social', 'youtube_url', '', 'string'],
            ];

            $stmt = $db->prepare(
                "INSERT IGNORE INTO crm_settings (setting_group, setting_key, setting_value, value_type)
                 VALUES (:grp, :k, :val, :vtype)"
            );
            foreach ($defaults as [$grp, $k, $val, $vtype]) {
                $stmt->execute([':grp' => $grp, ':k' => $k, ':val' => $val, ':vtype' => $vtype]);
            }

            // Default menu & items if empty
            $db->exec("INSERT IGNORE INTO crm_menus (location, name, is_active) VALUES ('primary', 'Primary Header Menu', 1)");
            $menuId = (int)$db->query("SELECT id FROM crm_menus WHERE location = 'primary' LIMIT 1")->fetchColumn();
            if ($menuId > 0) {
                $existingItems = (int)$db->query("SELECT COUNT(*) FROM crm_menu_items WHERE menu_id = {$menuId}")->fetchColumn();
                if ($existingItems === 0) {
                    $mStmt = $db->prepare(
                        "INSERT INTO crm_menu_items (menu_id, label, url, link_type, open_new_tab, is_active, sort_order)
                         VALUES (:mid, :lbl, :url, 'internal', 0, 1, :ord)"
                    );
                    $defaultLinks = [
                        ['Home', '#top', 1],
                        ['Courses', '#courses', 2],
                        ['About Us', '#about', 3],
                        ['Contact Us', '#contact', 4],
                        ['Enquiry', '#enquiry-form', 5],
                    ];
                    foreach ($defaultLinks as [$lbl, $url, $ord]) {
                        $mStmt->execute([':mid' => $menuId, ':lbl' => $lbl, ':url' => $url, ':ord' => $ord]);
                    }
                }
            }

            // Default footer sections if empty
            $secCount = (int)$db->query("SELECT COUNT(*) FROM crm_footer_sections")->fetchColumn();
            if ($secCount === 0) {
                $db->exec("INSERT INTO crm_footer_sections (title, sort_order, is_active) VALUES ('Programs', 1, 1), ('Admissions', 2, 1)");
                $sections = $db->query("SELECT id, title FROM crm_footer_sections ORDER BY sort_order ASC")->fetchAll();
                $flStmt = $db->prepare(
                    "INSERT INTO crm_footer_links (section_id, label, url, open_new_tab, sort_order, is_active)
                     VALUES (:sid, :lbl, :url, 0, :ord, 1)"
                );
                foreach ($sections as $sec) {
                    if ($sec['title'] === 'Programs') {
                        $flStmt->execute([':sid' => $sec['id'], ':lbl' => 'Full Stack Development', ':url' => '#enquiry-form', ':ord' => 1]);
                        $flStmt->execute([':sid' => $sec['id'], ':lbl' => 'Data Science & AI', ':url' => '#enquiry-form', ':ord' => 2]);
                        $flStmt->execute([':sid' => $sec['id'], ':lbl' => 'Cloud & DevOps', ':url' => '#enquiry-form', ':ord' => 3]);
                    } else {
                        $flStmt->execute([':sid' => $sec['id'], ':lbl' => 'Submit Enquiry', ':url' => '#enquiry-form', ':ord' => 1]);
                        $flStmt->execute([':sid' => $sec['id'], ':lbl' => 'Admin Portal', ':url' => '/login/', ':ord' => 2]);
                    }
                }
            }

            // Default theme row if empty
            $themeCount = (int)$db->query("SELECT COUNT(*) FROM crm_theme_settings")->fetchColumn();
            if ($themeCount === 0) {
                $db->exec("INSERT INTO crm_theme_settings (mode, preset_name) VALUES ('light', 'corporate-blue')");
            }
        });

        // Step 6: Additive Advanced CRM Features (Meetings, Sessions, Tasks, Templates, Communications, Attachments, Lost Reasons, Priority & Retention)
        $report[] = self::runStep(
            $pdo,
            '2026_12_15_0006_advanced_crm_features',
            'Add meetings, sessions, tasks, templates, communication logs, attachments, lost reasons, priority, retention, and lead scoring',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_15_advanced_crm_features.sql';
                if (!is_file($migrationPath)) {
                    throw new \RuntimeException('database/migrations/2026_12_15_advanced_crm_features.sql is missing.');
                }

                // 1. Create new tables via CREATE TABLE IF NOT EXISTS statements
                $sql = (string)file_get_contents($migrationPath);
                $lines = preg_split('/\R/', $sql) ?: [];
                $buffer = '';
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                        continue;
                    }
                    $buffer .= $line . "\n";
                    if (str_ends_with($trimmed, ';')) {
                        $stmtSql = trim($buffer);
                        $buffer = '';
                        // Handle ALTER TABLE blocks via cross-compatible INFORMATION_SCHEMA checks below
                        if (stripos($stmtSql, 'ALTER TABLE') === 0) {
                            continue;
                        }
                        $db->exec($stmtSql);
                    }
                }

                // 2. Additive columns with cross-compatible INFORMATION_SCHEMA existence checks (MariaDB & MySQL 8)
                $addColumnIfMissing = static function (string $table, string $column, string $definition) use ($db): void {
                    $chk = $db->prepare(
                        "SELECT COUNT(*) FROM information_schema.COLUMNS
                         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c"
                    );
                    $chk->execute([':t' => $table, ':c' => $column]);
                    if ((int)$chk->fetchColumn() === 0) {
                        $db->exec("ALTER TABLE `{$table}` ADD COLUMN `{$column}` {$definition}");
                    }
                };

                $addColumnIfMissing('crm_enquiries', 'priority', "ENUM('High','Medium','Low') NOT NULL DEFAULT 'Medium' AFTER `status_name`");
                $addColumnIfMissing('crm_enquiries', 'lead_score', "SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER `priority`");
                $addColumnIfMissing('crm_enquiries', 'retention_keep_active', "TINYINT(1) NOT NULL DEFAULT 1 AFTER `lead_score`");
                $addColumnIfMissing('crm_enquiries', 'retention_off_at', "DATETIME NULL AFTER `retention_keep_active`");
                $addColumnIfMissing('crm_enquiries', 'lost_reason_id', "INT UNSIGNED NULL AFTER `retention_off_at`");
                $addColumnIfMissing('crm_enquiries', 'lost_reason_note', "VARCHAR(255) NULL AFTER `lost_reason_id`");
                $addColumnIfMissing('crm_enquiries', 'next_followup_date', "DATE NULL AFTER `lost_reason_note`");
                $addColumnIfMissing('crm_enquiries', 'next_followup_time', "TIME NULL AFTER `next_followup_date`");
                $addColumnIfMissing('crm_enquiries', 'custom_fields_json', "LONGTEXT NULL AFTER `additional_message`");

                $addColumnIfMissing('crm_courses', 'curriculum', "LONGTEXT NULL AFTER `short_description`");
                $addColumnIfMissing('crm_courses', 'batch_dates', "VARCHAR(255) NULL AFTER `duration`");
                $addColumnIfMissing('crm_courses', 'whatsapp_template', "TEXT NULL AFTER `fee_amount`");
                $addColumnIfMissing('crm_courses', 'email_template', "TEXT NULL AFTER `whatsapp_template`");
                $addColumnIfMissing('crm_courses', 'extra_links_json', "TEXT NULL AFTER `email_template`");

                $addColumnIfMissing('crm_followups', 'priority', "ENUM('High','Medium','Low') NOT NULL DEFAULT 'Medium' AFTER `followup_type`");
                $addColumnIfMissing('crm_followups', 'reminder_minutes_before', "SMALLINT UNSIGNED NOT NULL DEFAULT 10 AFTER `status`");
                $addColumnIfMissing('crm_followups', 'missed_at', "DATETIME NULL AFTER `completed_at`");

                // 3. Grant new module permissions to existing roles cleanly (INSERT IGNORE)
                $roleIds = $db->query("SELECT slug, id FROM crm_roles")->fetchAll(PDO::FETCH_KEY_PAIR);
                $permIds = $db->query("SELECT slug, id FROM crm_permissions")->fetchAll(PDO::FETCH_KEY_PAIR);
                $grants = [
                    'super_admin' => ['calendar.manage', 'meetings.manage', 'tasks.manage', 'templates.manage'],
                    'admin' => ['calendar.manage', 'meetings.manage', 'tasks.manage', 'templates.manage'],
                    'counsellor' => ['calendar.manage', 'meetings.manage', 'tasks.manage'],
                ];
                $rpStmt = $db->prepare("INSERT IGNORE INTO crm_role_permissions (role_id, permission_id) VALUES (:rid, :pid)");
                foreach ($grants as $rSlug => $pList) {
                    if (!isset($roleIds[$rSlug])) {
                        continue;
                    }
                    foreach ($pList as $pSlug) {
                        if (isset($permIds[$pSlug])) {
                            $rpStmt->execute([':rid' => (int)$roleIds[$rSlug], ':pid' => (int)$permIds[$pSlug]]);
                        }
                    }
                }

                // 4. Seed starter WhatsApp & Email message templates ONLY if table is empty
                $tplCount = (int)$db->query("SELECT COUNT(*) FROM crm_message_templates")->fetchColumn();
                if ($tplCount === 0) {
                    $tplStmt = $db->prepare(
                        "INSERT INTO crm_message_templates (channel, category, name, subject, body, is_active, sort_order)
                         VALUES (:ch, :cat, :nm, :sub, :bd, 1, :ord)"
                    );
                    $seedTemplates = [
                        ['WhatsApp', 'Course Info', 'Course Details & Fee Overview', null, "Hi {Learner Name},\n\nThank you for your interest in {Course Name}.\nDuration: {Duration}\nFee: {Course Fee}\nUpcoming Batch: {Batch Dates}\n\nLet us know a convenient time for a quick counselling call.", 1],
                        ['WhatsApp', 'Follow-up', 'Friendly Follow-up Check-in', null, "Hi {Learner Name},\n\nFollowing up on your enquiry for {Course Name}. Do you have any questions about the curriculum, schedule, or fee options?", 2],
                        ['WhatsApp', 'Meeting', 'Google Meet Counselling Link', null, "Hi {Learner Name},\n\nYour counselling session for {Course Name} is scheduled for {Date} at {Time}.\nJoin Google Meet: {Meeting Link}", 3],
                        ['WhatsApp', 'Admission', 'Admission Confirmation', null, "Congratulations {Learner Name}! Your admission for {Course Name} is confirmed. Our team will share onboarding details shortly.", 4],
                        ['WhatsApp', 'Payment', 'Fee Payment Reminder', null, "Hi {Learner Name},\n\nThis is a friendly reminder regarding the course fee for {Course Name} ({Course Fee}). Please reach out if you need payment assistance.", 5],
                        ['Email', 'Course Info', 'Course Brochure & Fee Details', '{Course Name} — Course Curriculum, Batch Dates & Fee Details', "Dear {Learner Name},\n\nThank you for enquiring about {Course Name}.\n\nDuration: {Duration}\nTraining Mode: {Training Mode}\nCourse Fee: {Course Fee}\nUpcoming Batch: {Batch Dates}\n\nWarm regards,\nAdmissions Team", 6],
                        ['Email', 'Meeting', 'Google Meet Counselling Invitation', 'Counselling Session Invitation — {Course Name}', "Dear {Learner Name},\n\nYour Google Meet counselling session for {Course Name} is confirmed for {Date} at {Time}.\n\nJoin Link: {Meeting Link}\n\nWarm regards,\nAdmissions Team", 7],
                        ['Email', 'Admission', 'Admission Confirmation Email', 'Admission Confirmed — {Course Name}', "Dear {Learner Name},\n\nWelcome aboard! Your admission to {Course Name} has been confirmed.\n\nWarm regards,\nAdmissions Team", 8],
                    ];
                    foreach ($seedTemplates as [$ch, $cat, $nm, $sub, $bd, $ord]) {
                        $tplStmt->execute([':ch' => $ch, ':cat' => $cat, ':nm' => $nm, ':sub' => $sub, ':bd' => $bd, ':ord' => $ord]);
                    }
                }
            }
        );

        // Step 7: Idempotent missing-index & diagnostic table verification (v2026_12_15_0007)
        $report[] = self::runStep(
            $pdo,
            '2026_12_15_0007_schema_indexes_and_validation',
            'Ensure diagnostic table exists and add missing performance indexes idempotently',
            static function (PDO $db): void {
                // Ensure dedicated diagnostic table exists without affecting existing rows
                $db->exec(
                    "CREATE TABLE IF NOT EXISTS crm_database_diagnostics (
                        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                        test_token VARCHAR(120) NOT NULL UNIQUE,
                        payload VARCHAR(255) NOT NULL,
                        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
                );

                // Cross-compatible helper: adds index ONLY if table & target columns exist and index is absent
                $addIndexIfMissing = static function (string $table, string $indexName, array $columns) use ($db): void {
                    if (!preg_match('/^[a-zA-Z0-9_]+$/', $table) || !preg_match('/^[a-zA-Z0-9_]+$/', $indexName)) {
                        return;
                    }
                    $colChk = $db->prepare(
                        "SELECT COUNT(*) FROM information_schema.COLUMNS
                         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c"
                    );
                    foreach ($columns as $col) {
                        if (!preg_match('/^[a-zA-Z0-9_]+$/', $col)) {
                            return;
                        }
                        $colChk->execute([':t' => $table, ':c' => $col]);
                        if ((int)$colChk->fetchColumn() === 0) {
                            return;
                        }
                    }

                    $idxChk = $db->prepare(
                        "SELECT COUNT(*) FROM information_schema.STATISTICS
                         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND INDEX_NAME = :i"
                    );
                    $idxChk->execute([':t' => $table, ':i' => $indexName]);
                    if ((int)$idxChk->fetchColumn() > 0) {
                        return;
                    }

                    $colList = implode(', ', array_map(static fn (string $c): string => "`{$c}`", $columns));
                    $db->exec("ALTER TABLE `{$table}` ADD INDEX `{$indexName}` ({$colList})");
                };

                $addIndexIfMissing('crm_enquiries', 'idx_crm_enq_priority', ['priority']);
                $addIndexIfMissing('crm_enquiries', 'idx_crm_enq_retention', ['retention_keep_active', 'retention_off_at']);
                $addIndexIfMissing('crm_enquiries', 'idx_crm_enq_next_fu', ['next_followup_date']);
                $addIndexIfMissing('crm_enquiries', 'idx_crm_enq_lost_reason', ['lost_reason_id']);
                $addIndexIfMissing('crm_followups', 'idx_crm_fu_priority', ['priority']);
            }
        );

        // Step 8: Student Enrolment, Fee Management, RBAC Roles/Permissions & Audit Trail (v2026_12_16_0008)
        $report[] = self::runStep(
            $pdo,
            '2026_12_16_0008_enrolment_fees_rbac',
            'Add student enrolment, fee management, installments, payments, discounts/refunds, user overrides, and audit logs',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_16_enrolment_fees_rbac.sql';
                if (!is_file($migrationPath)) {
                    throw new \RuntimeException('database/migrations/2026_12_16_enrolment_fees_rbac.sql is missing.');
                }

                $sql = (string)file_get_contents($migrationPath);
                $lines = preg_split('/\R/', $sql) ?: [];
                $buffer = '';
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                        continue;
                    }
                    $buffer .= $line . "\n";
                    if (str_ends_with($trimmed, ';')) {
                        $stmtSql = trim($buffer);
                        $buffer = '';
                        if ($stmtSql !== '') {
                            $db->exec($stmtSql);
                        }
                    }
                }
                if (trim($buffer) !== '') {
                    $db->exec(trim($buffer));
                }

                // 1. Seed extended roles (non-destructive INSERT IGNORE)
                $roles = [
                    ['admission_officer', 'Admission Officer', 'Manage student enquiries, conversions, enrolments, and admission documents'],
                    ['accountant', 'Accountant', 'Manage course fee configuration, installments, payments, receipts, discounts, refunds, and financial reports'],
                    ['trainer', 'Trainer / Faculty', 'View assigned enrolled students and update training/completion progress'],
                    ['management_readonly', 'Read-Only / Management', 'Read-only oversight of dashboards, enquiries, enrolments, fees, and reports'],
                ];
                $roleStmt = $db->prepare(
                    "INSERT IGNORE INTO crm_roles (slug, name, description, is_system) VALUES (:slug, :name, :desc, 1)"
                );
                foreach ($roles as [$slug, $name, $desc]) {
                    $roleStmt->execute([':slug' => $slug, ':name' => $name, ':desc' => $desc]);
                }

                // 2. Seed new permissions (non-destructive INSERT IGNORE)
                $permissions = [
                    ['reports.view', 'View Analytics & Reports', 'reports'],
                    ['enrolments.view', 'View All Enrolments', 'enrolments'],
                    ['enrolments.view_assigned', 'View Assigned Enrolments', 'enrolments'],
                    ['enrolments.create', 'Create / Convert Enrolments', 'enrolments'],
                    ['enrolments.edit', 'Edit Enrolment & Status', 'enrolments'],
                    ['enrolments.delete', 'Cancel / Archive Enrolments', 'enrolments'],
                    ['enrolments.documents', 'Upload & Download Student Documents', 'enrolments'],
                    ['fees.view', 'View Student Fees & Receipts', 'fees'],
                    ['fees.configure', 'Configure Course Fee Structures', 'fees'],
                    ['fees.collect', 'Record Fee Payments & Installments', 'fees'],
                    ['fees.discounts', 'Request & Approve Discounts / Concessions', 'fees'],
                    ['fees.refunds', 'Request & Approve Fee Refunds', 'fees'],
                    ['fees.reports', 'View & Export Financial Reports', 'fees'],
                ];
                $permStmt = $db->prepare(
                    "INSERT IGNORE INTO crm_permissions (slug, name, module) VALUES (:slug, :name, :mod)"
                );
                foreach ($permissions as [$slug, $name, $mod]) {
                    $permStmt->execute([':slug' => $slug, ':name' => $name, ':mod' => $mod]);
                }

                // 3. Map role permissions cleanly (INSERT IGNORE preserves any custom edits)
                $roleIds = $db->query("SELECT slug, id FROM crm_roles")->fetchAll(PDO::FETCH_KEY_PAIR);
                $permIds = $db->query("SELECT slug, id FROM crm_permissions")->fetchAll(PDO::FETCH_KEY_PAIR);

                $grants = [
                    'super_admin' => array_keys($permIds),
                    'admin' => [
                        'dashboard.view', 'enquiries.view', 'enquiries.create', 'enquiries.edit',
                        'enquiries.assign', 'enquiries.convert', 'followups.manage',
                        'calendar.manage', 'meetings.manage', 'tasks.manage', 'templates.manage',
                        'courses.manage', 'statuses.manage', 'reports.view', 'reports.export', 'reports.import',
                        'enrolments.view', 'enrolments.create', 'enrolments.edit', 'enrolments.documents',
                        'fees.view', 'fees.configure', 'fees.collect', 'fees.discounts', 'fees.refunds', 'fees.reports',
                    ],
                    'counsellor' => [
                        'dashboard.view', 'enquiries.view_assigned', 'enquiries.edit', 'enquiries.convert',
                        'followups.manage', 'calendar.manage', 'meetings.manage', 'tasks.manage',
                        'enrolments.view_assigned', 'enrolments.create', 'enrolments.documents',
                    ],
                    'admission_officer' => [
                        'dashboard.view', 'enquiries.view', 'enquiries.create', 'enquiries.edit',
                        'enquiries.assign', 'enquiries.convert', 'followups.manage', 'calendar.manage',
                        'meetings.manage', 'tasks.manage', 'reports.view',
                        'enrolments.view', 'enrolments.create', 'enrolments.edit', 'enrolments.documents',
                        'fees.view',
                    ],
                    'accountant' => [
                        'dashboard.view', 'reports.view', 'reports.export',
                        'enrolments.view',
                        'fees.view', 'fees.configure', 'fees.collect', 'fees.discounts', 'fees.refunds', 'fees.reports',
                    ],
                    'trainer' => [
                        'dashboard.view', 'calendar.manage', 'meetings.manage', 'tasks.manage',
                        'enrolments.view_assigned', 'enrolments.edit',
                    ],
                    'management_readonly' => [
                        'dashboard.view', 'enquiries.view', 'enrolments.view',
                        'fees.view', 'fees.reports', 'reports.view',
                    ],
                ];

                $rpStmt = $db->prepare("INSERT IGNORE INTO crm_role_permissions (role_id, permission_id) VALUES (:rid, :pid)");
                foreach ($grants as $rSlug => $pList) {
                    if (!isset($roleIds[$rSlug])) {
                        continue;
                    }
                    foreach ($pList as $pSlug) {
                        if (isset($permIds[$pSlug])) {
                            $rpStmt->execute([':rid' => (int)$roleIds[$rSlug], ':pid' => (int)$permIds[$pSlug]]);
                        }
                    }
                }

                // 4. Seed default fee structures for existing active courses if absent
                $db->exec(
                    "INSERT IGNORE INTO crm_fee_structures (course_id, standard_fee, registration_fee, admission_fee, additional_charges, tax_percent, discount_eligible, max_discount_percent, installments_allowed, default_installments, is_active)
                     SELECT c.id, COALESCE(c.fee_amount, 0.00), 0.00, 0.00, 0.00, 0.00, 1, 25.00, 1, 2, c.is_active
                     FROM crm_courses c
                     WHERE c.deleted_at IS NULL"
                );

                // 5. Non-destructive backfill of any existing crm_admissions into crm_enrolments + crm_student_fees
                $legacyAdmissions = $db->query(
                    "SELECT adm.*, e.full_name, e.email, e.mobile_number, e.assigned_counsellor_id,
                            c.duration AS course_duration, c.training_mode AS course_mode, c.fee_amount AS course_fee
                     FROM crm_admissions adm
                     INNER JOIN crm_enquiries e ON e.id = adm.enquiry_id
                     LEFT JOIN crm_courses c ON c.id = adm.selected_course_id
                     LEFT JOIN crm_enrolments en ON en.enquiry_id = adm.enquiry_id
                     WHERE en.id IS NULL"
                )->fetchAll();

                if (!empty($legacyAdmissions)) {
                    $enIns = $db->prepare(
                        "INSERT IGNORE INTO crm_enrolments (
                            admission_number, enquiry_id, admission_id, full_name, email, mobile_number,
                            course_id, course_name, training_mode, admission_date, duration_label,
                            counsellor_admin_id, total_fee, discount_amount, final_fee,
                            payment_status, enrolment_status, remarks, created_by_admin_id
                         ) VALUES (
                            :adm_num, :eid, :aid, :fn, :em, :mob,
                            :cid, :cname, :mode, :adm_date, :dur,
                            :cns, :tot, 0.00, :fin,
                            'Unpaid', 'Enrolled', :rem, :by_id
                         )"
                    );
                    $sfIns = $db->prepare(
                        "INSERT IGNORE INTO crm_student_fees (
                            enrolment_id, course_fee, final_payable, outstanding_balance, fee_status, installment_plan, created_by_admin_id
                         ) VALUES (:enid, :cf, :fp, :ob, 'Unpaid', 'Full Payment', :by_id)"
                    );
                    foreach ($legacyAdmissions as $la) {
                        $fee = is_numeric($la['fee_quoted']) ? (float)$la['fee_quoted'] : (float)($la['course_fee'] ?? 0);
                        $admDate = !empty($la['conversion_date']) ? substr((string)$la['conversion_date'], 0, 10) : date('Y-m-d');
                        $mode = in_array($la['course_mode'] ?? 'Hybrid', ['Online', 'Offline', 'Hybrid'], true)
                            ? (string)$la['course_mode']
                            : 'Hybrid';
                        $enIns->execute([
                            ':adm_num' => (string)$la['admission_reference'],
                            ':eid' => (int)$la['enquiry_id'],
                            ':aid' => (int)$la['id'],
                            ':fn' => (string)$la['full_name'],
                            ':em' => $la['email'] ?: null,
                            ':mob' => (string)$la['mobile_number'],
                            ':cid' => $la['selected_course_id'] ?: null,
                            ':cname' => (string)$la['selected_course_name'],
                            ':mode' => $mode,
                            ':adm_date' => $admDate,
                            ':dur' => $la['course_duration'] ?: null,
                            ':cns' => $la['assigned_counsellor_id'] ?: $la['converted_by_admin_id'],
                            ':tot' => $fee,
                            ':fin' => $fee,
                            ':rem' => $la['remarks'] ?: null,
                            ':by_id' => $la['converted_by_admin_id'] ?: null,
                        ]);
                        $enId = (int)$db->lastInsertId();
                        if ($enId > 0) {
                            $sfIns->execute([
                                ':enid' => $enId,
                                ':cf' => $fee,
                                ':fp' => $fee,
                                ':ob' => $fee,
                                ':by_id' => $la['converted_by_admin_id'] ?: null,
                            ]);
                        }
                    }
                }
            }
        );

        // Step 9: Advance Payment Before Enrolment, Extended Payment Methods/Statuses & Admission Rules (v2026_12_16_0009)
        $report[] = self::runStep(
            $pdo,
            '2026_12_16_0009_advance_payment_receipt_workflow',
            'Add advance vs installment payment tracking, Cheque method, Refund Pending/Partially Refunded statuses, and admissions rules settings',
            static function (PDO $db): void {
                $colInfoStmt = $db->prepare(
                    "SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c
                     LIMIT 1"
                );
                $getColType = static function (string $table, string $col) use ($colInfoStmt): ?string {
                    $colInfoStmt->execute([':t' => $table, ':c' => $col]);
                    $val = $colInfoStmt->fetchColumn();
                    return $val === false ? null : (string)$val;
                };

                // 1. Add crm_payments.payment_type if missing
                if ($getColType('crm_payments', 'id') !== null && $getColType('crm_payments', 'payment_type') === null) {
                    $db->exec(
                        "ALTER TABLE `crm_payments`
                         ADD COLUMN `payment_type` ENUM('Advance','Installment','Full','Other') NOT NULL DEFAULT 'Installment' AFTER `installment_id`"
                    );
                }

                // 2. Extend crm_payments.payment_method ENUM to include Cheque
                $payMethodType = $getColType('crm_payments', 'payment_method');
                if ($payMethodType !== null && stripos($payMethodType, "'Cheque'") === false) {
                    $db->exec(
                        "ALTER TABLE `crm_payments`
                         MODIFY COLUMN `payment_method` ENUM('Cash','Bank Transfer','UPI','Card','Payment Gateway','Cheque','Other') NOT NULL DEFAULT 'UPI'"
                    );
                }

                // 3. Extend crm_refunds.refund_method ENUM to include Cheque
                $refMethodType = $getColType('crm_refunds', 'refund_method');
                if ($refMethodType !== null && stripos($refMethodType, "'Cheque'") === false) {
                    $db->exec(
                        "ALTER TABLE `crm_refunds`
                         MODIFY COLUMN `refund_method` ENUM('Cash','Bank Transfer','UPI','Card','Payment Gateway','Cheque','Other') NOT NULL DEFAULT 'Bank Transfer'"
                    );
                }

                // 4. Extend crm_student_fees.fee_status ENUM to include Refund Pending & Partially Refunded
                $feeStatusType = $getColType('crm_student_fees', 'fee_status');
                if ($feeStatusType !== null && (stripos($feeStatusType, "'Refund Pending'") === false || stripos($feeStatusType, "'Partially Refunded'") === false)) {
                    $db->exec(
                        "ALTER TABLE `crm_student_fees`
                         MODIFY COLUMN `fee_status` ENUM('Unpaid','Partially Paid','Paid','Overdue','Refund Pending','Partially Refunded','Refunded','Cancelled') NOT NULL DEFAULT 'Unpaid'"
                    );
                }

                // 5. Extend crm_enrolments.payment_status ENUM to include Refund Pending & Partially Refunded
                $enrolPayStatusType = $getColType('crm_enrolments', 'payment_status');
                if ($enrolPayStatusType !== null && (stripos($enrolPayStatusType, "'Refund Pending'") === false || stripos($enrolPayStatusType, "'Partially Refunded'") === false)) {
                    $db->exec(
                        "ALTER TABLE `crm_enrolments`
                         MODIFY COLUMN `payment_status` ENUM('Unpaid','Partially Paid','Paid','Overdue','Refund Pending','Partially Refunded','Refunded','Cancelled') NOT NULL DEFAULT 'Unpaid'"
                    );
                }

                // 6. Execute 2026_12_16_advance_payment_receipt_workflow.sql (admissions settings)
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_16_advance_payment_receipt_workflow.sql';
                if (is_file($migrationPath)) {
                    $sql = (string)file_get_contents($migrationPath);
                    $lines = preg_split('/\R/', $sql) ?: [];
                    $buffer = '';
                    foreach ($lines as $line) {
                        $trimmed = trim($line);
                        if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                            continue;
                        }
                        $buffer .= $line . "\n";
                        if (str_ends_with($trimmed, ';')) {
                            $stmtSql = trim($buffer);
                            $buffer = '';
                            if ($stmtSql !== '') {
                                $db->exec($stmtSql);
                            }
                        }
                    }
                    if (trim($buffer) !== '') {
                        $db->exec(trim($buffer));
                    }
                }
            }
        );

        // Step 10: Centralized Website Branding, Dynamic Titles & Logo Configuration (v2026_12_16_0010)
        $report[] = self::runStep(
            $pdo,
            '2026_12_16_0010_branding_identity_config',
            'Seed default branding identity configuration and branding.manage permission cleanly',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_16_branding_identity_config.sql';
                if (!is_file($migrationPath)) {
                    throw new \RuntimeException('database/migrations/2026_12_16_branding_identity_config.sql is missing.');
                }
                $sql = (string)file_get_contents($migrationPath);
                $lines = preg_split('/\R/', $sql) ?: [];
                $buffer = '';
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                        continue;
                    }
                    $buffer .= $line . "\n";
                    if (str_ends_with($trimmed, ';')) {
                        $stmtSql = trim($buffer);
                        $buffer = '';
                        if ($stmtSql !== '') {
                            $db->exec($stmtSql);
                        }
                    }
                }
                if (trim($buffer) !== '') {
                    $db->exec(trim($buffer));
                }
            }
        );

        // Step 11: Student Information Collection Portal (v2026_12_16_0011)
        $report[] = self::runStep(
            $pdo,
            '2026_12_16_0011_student_information_portal',
            'Add separate Student Information Collection Portal tables, enrolment status tracking, portal settings, and verification permissions',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_16_student_information_portal.sql';
                if (!is_file($migrationPath)) {
                    throw new \RuntimeException('database/migrations/2026_12_16_student_information_portal.sql is missing.');
                }
                $sql = (string)file_get_contents($migrationPath);
                $lines = preg_split('/\R/', $sql) ?: [];
                $buffer = '';
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                        continue;
                    }
                    $buffer .= $line . "\n";
                    if (str_ends_with($trimmed, ';')) {
                        $stmtSql = trim($buffer);
                        $buffer = '';
                        if ($stmtSql !== '') {
                            $db->exec($stmtSql);
                        }
                    }
                }
                if (trim($buffer) !== '') {
                    $db->exec(trim($buffer));
                }

                // Additive student_info_status column on crm_enrolments
                $chk = $db->prepare(
                    "SELECT COUNT(*) FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_enrolments' AND COLUMN_NAME = 'student_info_status'"
                );
                $chk->execute();
                if ((int)$chk->fetchColumn() === 0) {
                    $db->exec(
                        "ALTER TABLE `crm_enrolments`
                         ADD COLUMN `student_info_status` ENUM('Not Sent','Link Sent','Opened','Draft','Submitted','Under Review','Correction Required','Verified','Rejected') NOT NULL DEFAULT 'Not Sent' AFTER `enrolment_status`"
                    );
                }
            }
        );

        // Step 12: Coupon, Discount, Scholarship Offer & Referral Management (v2026_12_16_0012)
        $report[] = self::runStep(
            $pdo,
            '2026_12_16_0012_coupon_discount_referral',
            'Add Coupon, Discount, Scholarship Offer, Referral Profile, Attribution, Audit tables, and RBAC permissions',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_16_coupon_discount_referral.sql';
                if (!is_file($migrationPath)) {
                    throw new \RuntimeException('database/migrations/2026_12_16_coupon_discount_referral.sql is missing.');
                }
                $sql = (string)file_get_contents($migrationPath);
                $lines = preg_split('/\R/', $sql) ?: [];
                $buffer = '';
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                        continue;
                    }
                    $buffer .= $line . "\n";
                    if (str_ends_with($trimmed, ';')) {
                        $stmtSql = trim($buffer);
                        $buffer = '';
                        if ($stmtSql !== '') {
                            $db->exec($stmtSql);
                        }
                    }
                }
                if (trim($buffer) !== '') {
                    $db->exec(trim($buffer));
                }

                $colChk = $db->prepare(
                    "SELECT COUNT(*) FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c"
                );
                $hasCol = static function (string $tbl, string $col) use ($colChk): bool {
                    $colChk->execute([':t' => $tbl, ':c' => $col]);
                    return (int)$colChk->fetchColumn() > 0;
                };

                if (!$hasCol('crm_enquiries', 'referral_code')) {
                    $db->exec("ALTER TABLE `crm_enquiries` ADD COLUMN `referral_code` VARCHAR(48) NULL AFTER `source_name`");
                }
                if (!$hasCol('crm_enquiries', 'referral_profile_id')) {
                    $db->exec("ALTER TABLE `crm_enquiries` ADD COLUMN `referral_profile_id` INT UNSIGNED NULL AFTER `referral_code`");
                }
                if (!$hasCol('crm_enrolments', 'referral_code')) {
                    $db->exec("ALTER TABLE `crm_enrolments` ADD COLUMN `referral_code` VARCHAR(48) NULL AFTER `enquiry_id`");
                }
                if (!$hasCol('crm_enrolments', 'referral_profile_id')) {
                    $db->exec("ALTER TABLE `crm_enrolments` ADD COLUMN `referral_profile_id` INT UNSIGNED NULL AFTER `referral_code`");
                }
            }
        );

        // Step 13: Enquiry Coupon Invitations, Secure Application Links & OTP Verification (v2026_12_17_0013)
        $report[] = self::runStep(
            $pdo,
            '2026_12_17_0013_coupon_invitations_and_otp',
            'Add crm_coupon_invitations table, mobile OTP tracking, and 7 coupon lifecycle communication templates',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_17_coupon_invitations_and_otp.sql';
                if (!is_file($migrationPath)) {
                    throw new \RuntimeException('database/migrations/2026_12_17_coupon_invitations_and_otp.sql is missing.');
                }
                $sql = (string)file_get_contents($migrationPath);
                $lines = preg_split('/\R/', $sql) ?: [];
                $buffer = '';
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                        continue;
                    }
                    $buffer .= $line . "\n";
                    if (str_ends_with($trimmed, ';')) {
                        $stmtSql = trim($buffer);
                        $buffer = '';
                        if ($stmtSql !== '') {
                            $db->exec($stmtSql);
                        }
                    }
                }
                if (trim($buffer) !== '') {
                    $db->exec(trim($buffer));
                }

                $colChk = $db->prepare(
                    "SELECT COUNT(*) FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c"
                );
                $colChk->execute([':t' => 'crm_coupon_audit_logs', ':c' => 'invitation_id']);
                if ((int)$colChk->fetchColumn() === 0) {
                    $db->exec("ALTER TABLE `crm_coupon_audit_logs` ADD COLUMN `invitation_id` BIGINT UNSIGNED NULL AFTER `assignment_id`");
                }
            }
        );

        // Step 14: Manual Coupon Application Workflow, Remove/Pending Enrolment Statuses & Audit Timestamps (v2026_12_17_0014)
        $report[] = self::runStep(
            $pdo,
            '2026_12_17_0014_coupon_manual_application_workflow',
            'Extend coupon assignment and invitation lifecycle statuses (Applied, Removed, Pending Enrolment) and manual application columns',
            static function (PDO $db): void {
                $colInfoStmt = $db->prepare(
                    "SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c
                     LIMIT 1"
                );
                $getColType = static function (string $table, string $col) use ($colInfoStmt): ?string {
                    $colInfoStmt->execute([':t' => $table, ':c' => $col]);
                    $val = $colInfoStmt->fetchColumn();
                    return $val === false ? null : (string)$val;
                };

                // 1. Extend crm_coupon_assignments.status ENUM & add manual application timestamps
                $caStatusType = $getColType('crm_coupon_assignments', 'status');
                if (
                    $caStatusType !== null
                    && (
                        stripos($caStatusType, "'Applied'") === false
                        || stripos($caStatusType, "'Removed'") === false
                        || stripos($caStatusType, "'Pending Enrolment'") === false
                    )
                ) {
                    $db->exec(
                        "ALTER TABLE `crm_coupon_assignments`
                         MODIFY COLUMN `status` ENUM('Assigned','Viewed','Applied','Removed','Accepted','Pending Enrolment','Rejected','Redeemed','Expired','Revoked') NOT NULL DEFAULT 'Assigned'"
                    );
                }

                if ($getColType('crm_coupon_assignments', 'id') !== null) {
                    if ($getColType('crm_coupon_assignments', 'applied_at') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `applied_at` DATETIME NULL AFTER `viewed_at`");
                    }
                    if ($getColType('crm_coupon_assignments', 'removed_at') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `removed_at` DATETIME NULL AFTER `applied_at`");
                    }
                    if ($getColType('crm_coupon_assignments', 'pending_enrolment_at') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `pending_enrolment_at` DATETIME NULL AFTER `accepted_at`");
                    }
                    if ($getColType('crm_coupon_assignments', 'accepted_final_fee') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `accepted_final_fee` TINYINT(1) NOT NULL DEFAULT 0 AFTER `fee_adjustment_applied`");
                    }
                }

                // 2. Extend crm_coupon_invitations.status ENUM & add manual application / submission tracking columns
                $ciStatusType = $getColType('crm_coupon_invitations', 'status');
                if (
                    $ciStatusType !== null
                    && (
                        stripos($ciStatusType, "'Removed'") === false
                        || stripos($ciStatusType, "'Pending Enrolment'") === false
                    )
                ) {
                    $db->exec(
                        "ALTER TABLE `crm_coupon_invitations`
                         MODIFY COLUMN `status` ENUM('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Removed','Accepted','Pending Enrolment','Rejected','Reserved','Redeemed','Expired','Revoked') NOT NULL DEFAULT 'Link Generated'"
                    );
                }

                if ($getColType('crm_coupon_invitations', 'id') !== null) {
                    if ($getColType('crm_coupon_invitations', 'discount_applied') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `discount_applied` TINYINT(1) NOT NULL DEFAULT 0 AFTER `final_payable_snapshot`");
                    }
                    if ($getColType('crm_coupon_invitations', 'removed_at') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `removed_at` DATETIME NULL AFTER `applied_at`");
                    }
                    if ($getColType('crm_coupon_invitations', 'pending_enrolment_at') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `pending_enrolment_at` DATETIME NULL AFTER `accepted_at`");
                    }
                    if ($getColType('crm_coupon_invitations', 'application_submitted_at') === null) {
                        $db->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `application_submitted_at` DATETIME NULL AFTER `pending_enrolment_at`");
                    }

                    // Preserve discount_applied = 1 strictly for records already applied / accepted / reserved / redeemed
                    $db->exec(
                        "UPDATE `crm_coupon_invitations`
                         SET `discount_applied` = 1
                         WHERE `status` IN ('Applied','Accepted','Pending Enrolment','Reserved','Redeemed')
                           AND `discount_applied` = 0"
                    );
                }
            }
        );

        // Step 15: Referral Visits Tracking, Extended Referral Owner Types & Per-Student Coupon Limit (v2026_12_17_0015)
        $report[] = self::runStep(
            $pdo,
            '2026_12_17_0015_referral_workflow_enhancements',
            'Add crm_referral_visits table, Employee/Other referral owner types, and max_usage_per_student coupon limit',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_17_referral_workflow_enhancements.sql';
                if (is_file($migrationPath)) {
                    $sql = (string)file_get_contents($migrationPath);
                    $lines = preg_split('/\R/', $sql) ?: [];
                    $buffer = '';
                    foreach ($lines as $line) {
                        $trimmed = trim($line);
                        if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                            continue;
                        }
                        $buffer .= $line . "\n";
                        if (str_ends_with($trimmed, ';')) {
                            $stmtSql = trim($buffer);
                            $buffer = '';
                            if ($stmtSql !== '') {
                                $db->exec($stmtSql);
                            }
                        }
                    }
                    if (trim($buffer) !== '') {
                        $db->exec(trim($buffer));
                    }
                }

                $colInfoStmt = $db->prepare(
                    "SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c
                     LIMIT 1"
                );
                $getColType = static function (string $table, string $col) use ($colInfoStmt): ?string {
                    $colInfoStmt->execute([':t' => $table, ':c' => $col]);
                    $val = $colInfoStmt->fetchColumn();
                    return $val === false ? null : (string)$val;
                };

                $ownerType = $getColType('crm_referral_profiles', 'owner_type');
                if ($ownerType !== null && (stripos($ownerType, "'Employee'") === false || stripos($ownerType, "'Other'") === false)) {
                    $db->exec(
                        "ALTER TABLE `crm_referral_profiles`
                         MODIFY COLUMN `owner_type` ENUM('Trainer','Counsellor','Employee','Partner','Other') NOT NULL DEFAULT 'Trainer'"
                    );
                }

                if ($getColType('crm_coupons', 'id') !== null && $getColType('crm_coupons', 'max_usage_per_student') === null) {
                    $db->exec(
                        "ALTER TABLE `crm_coupons`
                         ADD COLUMN `max_usage_per_student` INT UNSIGNED NULL DEFAULT NULL AFTER `usage_limit`"
                    );
                }
            }
        );

        // Step 16: Admin-Only Multi-User Profile, Lead Assignment History, Junk Status & Staff Targets (v2026_12_18_0016)
        $report[] = self::runStep(
            $pdo,
            '2026_12_18_0016_multi_user_profile_targets',
            'Add Junk status, crm_staff_targets table, assignment transition history columns, attribution policy, and Admin-only Multi-User Profile permissions',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_18_multi_user_profile_targets.sql';
                if (!is_file($migrationPath)) {
                    throw new \RuntimeException('database/migrations/2026_12_18_multi_user_profile_targets.sql is missing.');
                }
                $sql = (string)file_get_contents($migrationPath);
                $lines = preg_split('/\R/', $sql) ?: [];
                $buffer = '';
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                        continue;
                    }
                    $buffer .= $line . "\n";
                    if (str_ends_with($trimmed, ';')) {
                        $stmtSql = trim($buffer);
                        $buffer = '';
                        if ($stmtSql !== '') {
                            $db->exec($stmtSql);
                        }
                    }
                }
                if (trim($buffer) !== '') {
                    $db->exec(trim($buffer));
                }

                $colChk = $db->prepare(
                    "SELECT COUNT(*) FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c"
                );
                $hasCol = static function (string $tbl, string $col) use ($colChk): bool {
                    $colChk->execute([':t' => $tbl, ':c' => $col]);
                    return (int)$colChk->fetchColumn() > 0;
                };

                if (!$hasCol('crm_enquiry_assignments', 'previous_counsellor_admin_id')) {
                    $db->exec(
                        "ALTER TABLE `crm_enquiry_assignments`
                         ADD COLUMN `previous_counsellor_admin_id` INT UNSIGNED NULL AFTER `enquiry_id`"
                    );
                }
                if (!$hasCol('crm_enquiry_assignments', 'assignment_type')) {
                    $db->exec(
                        "ALTER TABLE `crm_enquiry_assignments`
                         ADD COLUMN `assignment_type` ENUM('assign','reassign','bulk_assign') NOT NULL DEFAULT 'assign' AFTER `assigned_by_admin_id`"
                    );
                }
                if (!$hasCol('crm_enquiry_assignments', 'assignment_date')) {
                    $db->exec(
                        "ALTER TABLE `crm_enquiry_assignments`
                         ADD COLUMN `assignment_date` DATE NULL AFTER `assignment_type`"
                    );
                }
                if (!$hasCol('crm_admins', 'avatar_url')) {
                    $db->exec(
                        "ALTER TABLE `crm_admins`
                         ADD COLUMN `avatar_url` VARCHAR(500) NULL AFTER `phone`"
                    );
                }

                $idxChk = $db->prepare(
                    "SELECT COUNT(*) FROM information_schema.STATISTICS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND INDEX_NAME = :idx"
                );
                $hasIdx = static function (string $tbl, string $idx) use ($idxChk): bool {
                    $idxChk->execute([':t' => $tbl, ':idx' => $idx]);
                    return (int)$idxChk->fetchColumn() > 0;
                };

                if (!$hasIdx('crm_enquiry_assignments', 'idx_crm_ea_counsellor_at')) {
                    $db->exec(
                        "ALTER TABLE `crm_enquiry_assignments`
                         ADD INDEX `idx_crm_ea_counsellor_at` (`counsellor_admin_id`, `assigned_at`)"
                    );
                }
                if (!$hasIdx('crm_enquiries', 'idx_crm_enq_assigned_status')) {
                    $db->exec(
                        "ALTER TABLE `crm_enquiries`
                         ADD INDEX `idx_crm_enq_assigned_status` (`assigned_counsellor_id`, `status_name`, `created_at`)"
                    );
                }
            }
        );

        // Step 17: Coupon, Scholarship & Fee Calculation Repair (v2026_12_18_0017)
        $report[] = self::runStep(
            $pdo,
            '2026_12_18_0017_coupon_scholarship_fee_repair',
            'Add itemized discount columns, scholarship edit/remove/revoke audit columns, Reversed coupon status, and repair fee/offer snapshots',
            static function (PDO $db): void {
                $colInfoStmt = $db->prepare(
                    "SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c
                     LIMIT 1"
                );
                $getColType = static function (string $table, string $col) use ($colInfoStmt): ?string {
                    $colInfoStmt->execute([':t' => $table, ':c' => $col]);
                    $val = $colInfoStmt->fetchColumn();
                    return $val === false ? null : (string)$val;
                };

                // 1. crm_fee_adjustments schema extensions
                $faStatus = $getColType('crm_fee_adjustments', 'status');
                if ($faStatus !== null && (stripos($faStatus, "'Removed'") === false || stripos($faStatus, "'Revoked'") === false)) {
                    $db->exec(
                        "ALTER TABLE `crm_fee_adjustments`
                         MODIFY COLUMN `status` ENUM('Pending','Approved','Rejected','Removed','Revoked') NOT NULL DEFAULT 'Pending'"
                    );
                }
                if ($getColType('crm_fee_adjustments', 'id') !== null) {
                    if ($getColType('crm_fee_adjustments', 'calculation_mode') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `calculation_mode` ENUM('Fixed','Percentage') NOT NULL DEFAULT 'Fixed' AFTER `adjustment_type`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'source_type') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `source_type` ENUM('manual','scholarship','coupon') NOT NULL DEFAULT 'manual' AFTER `status`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'source_ref_id') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `source_ref_id` BIGINT UNSIGNED NULL DEFAULT NULL AFTER `source_type`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'updated_by_admin_id') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `updated_by_admin_id` INT UNSIGNED NULL DEFAULT NULL AFTER `approved_at`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'updated_at') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `updated_at` DATETIME NULL DEFAULT NULL AFTER `updated_by_admin_id`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'removed_by_admin_id') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `removed_by_admin_id` INT UNSIGNED NULL DEFAULT NULL AFTER `updated_at`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'removed_at') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `removed_at` DATETIME NULL DEFAULT NULL AFTER `removed_by_admin_id`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'revoked_by_admin_id') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `revoked_by_admin_id` INT UNSIGNED NULL DEFAULT NULL AFTER `removed_at`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'revoked_at') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `revoked_at` DATETIME NULL DEFAULT NULL AFTER `revoked_by_admin_id`"
                        );
                    }
                    if ($getColType('crm_fee_adjustments', 'revoke_reason') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_fee_adjustments`
                             ADD COLUMN `revoke_reason` VARCHAR(500) NULL DEFAULT NULL AFTER `revoked_at`"
                        );
                    }
                }

                // 2. crm_student_fees itemized discount columns
                if ($getColType('crm_student_fees', 'id') !== null) {
                    if ($getColType('crm_student_fees', 'scholarship_discount') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_student_fees`
                             ADD COLUMN `scholarship_discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `discount_amount`"
                        );
                    }
                    if ($getColType('crm_student_fees', 'coupon_discount') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_student_fees`
                             ADD COLUMN `coupon_discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `scholarship_discount`"
                        );
                    }
                    if ($getColType('crm_student_fees', 'other_discount') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_student_fees`
                             ADD COLUMN `other_discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `coupon_discount`"
                        );
                    }
                }

                // 3. crm_coupon_assignments Reversed status & reversal audit columns
                $caStatus = $getColType('crm_coupon_assignments', 'status');
                if ($caStatus !== null && stripos($caStatus, "'Reversed'") === false) {
                    $db->exec(
                        "ALTER TABLE `crm_coupon_assignments`
                         MODIFY COLUMN `status` ENUM('Assigned','Viewed','Applied','Removed','Accepted','Pending Enrolment','Rejected','Redeemed','Expired','Revoked','Reversed') NOT NULL DEFAULT 'Assigned'"
                    );
                }
                if ($getColType('crm_coupon_assignments', 'id') !== null) {
                    if ($getColType('crm_coupon_assignments', 'reversed_by_admin_id') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_coupon_assignments`
                             ADD COLUMN `reversed_by_admin_id` INT UNSIGNED NULL DEFAULT NULL AFTER `revoke_reason`"
                        );
                    }
                    if ($getColType('crm_coupon_assignments', 'reversed_at') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_coupon_assignments`
                             ADD COLUMN `reversed_at` DATETIME NULL DEFAULT NULL AFTER `reversed_by_admin_id`"
                        );
                    }
                    if ($getColType('crm_coupon_assignments', 'reversal_reason') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_coupon_assignments`
                             ADD COLUMN `reversal_reason` VARCHAR(500) NULL DEFAULT NULL AFTER `reversed_at`"
                        );
                    }
                }

                // 4. crm_coupon_invitations Reversed status & reversal audit columns
                $ciStatus = $getColType('crm_coupon_invitations', 'status');
                if ($ciStatus !== null && stripos($ciStatus, "'Reversed'") === false) {
                    $db->exec(
                        "ALTER TABLE `crm_coupon_invitations`
                         MODIFY COLUMN `status` ENUM('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Removed','Accepted','Pending Enrolment','Rejected','Reserved','Redeemed','Expired','Revoked','Reversed') NOT NULL DEFAULT 'Link Generated'"
                    );
                }
                if ($getColType('crm_coupon_invitations', 'id') !== null) {
                    if ($getColType('crm_coupon_invitations', 'reversed_by_admin_id') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_coupon_invitations`
                             ADD COLUMN `reversed_by_admin_id` INT UNSIGNED NULL DEFAULT NULL AFTER `revoke_reason`"
                        );
                    }
                    if ($getColType('crm_coupon_invitations', 'reversed_at') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_coupon_invitations`
                             ADD COLUMN `reversed_at` DATETIME NULL DEFAULT NULL AFTER `reversed_by_admin_id`"
                        );
                    }
                    if ($getColType('crm_coupon_invitations', 'reversal_reason') === null) {
                        $db->exec(
                            "ALTER TABLE `crm_coupon_invitations`
                             ADD COLUMN `reversal_reason` VARCHAR(500) NULL DEFAULT NULL AFTER `reversed_at`"
                        );
                    }
                }

                // 5. Run idempotent SQL data repair
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_18_coupon_scholarship_fee_repair.sql';
                if (is_file($migrationPath)) {
                    $sql = (string)file_get_contents($migrationPath);
                    $lines = preg_split('/\R/', $sql) ?: [];
                    $buffer = '';
                    foreach ($lines as $line) {
                        $trimmed = trim($line);
                        if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                            continue;
                        }
                        $buffer .= $line . "\n";
                        if (str_ends_with($trimmed, ';')) {
                            $stmtSql = trim($buffer);
                            $buffer = '';
                            if ($stmtSql !== '') {
                                $db->exec($stmtSql);
                            }
                        }
                    }
                    if (trim($buffer) !== '') {
                        $db->exec(trim($buffer));
                    }
                }

                // 6. Authoritative recalculation across existing student fee accounts
                $sfIds = $db->query("SELECT id FROM crm_student_fees ORDER BY id ASC")->fetchAll(PDO::FETCH_COLUMN);
                foreach ($sfIds as $sfId) {
                    FeeHelper::recalculateStudentFee($db, (int)$sfId);
                }
            }
        );

        // Step 18: Redeemed Coupon Reversal Support, Snapshot Integrity Repair (fix 1.00 snapshots) & coupons.revoke permission
        $report[] = self::runStep(
            $pdo,
            'v2026_12_18_0018',
            'Repair 1.00 final payable snapshots across coupon assignments/invitations and seed coupons.revoke permission',
            static function (PDO $db): void {
                $migrationPath = dirname(__DIR__) . '/database/migrations/2026_12_18_redeemed_coupon_reversal_and_fee_repair.sql';
                if (is_file($migrationPath)) {
                    $sql = (string)file_get_contents($migrationPath);
                    $lines = preg_split('/\R/', $sql) ?: [];
                    $buffer = '';
                    foreach ($lines as $line) {
                        $trimmed = trim($line);
                        if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                            continue;
                        }
                        $buffer .= $line . "\n";
                        if (str_ends_with($trimmed, ';')) {
                            $stmtSql = trim($buffer);
                            $buffer = '';
                            if ($stmtSql !== '') {
                                $db->exec($stmtSql);
                            }
                        }
                    }
                    if (trim($buffer) !== '') {
                        $db->exec(trim($buffer));
                    }
                }

                // Authoritative recalculation across existing student fee accounts and sync any 1.00 enrolment/assignment snapshots
                $sfIds = $db->query("SELECT id FROM crm_student_fees ORDER BY id ASC")->fetchAll(PDO::FETCH_COLUMN);
                foreach ($sfIds as $sfId) {
                    FeeHelper::recalculateStudentFee($db, (int)$sfId);
                }
            }
        );

        return $report;
    }

    private static function runStep(PDO $pdo, string $version, string $description, callable $fn): array
    {
        try {
            // Check if crm_migrations exists & version already recorded
            $existing = self::getExistingTables($pdo);
            if (in_array('crm_migrations', $existing, true)) {
                $check = $pdo->prepare("SELECT COUNT(*) FROM crm_migrations WHERE version = :v");
                $check->execute([':v' => $version]);
                if ((int)$check->fetchColumn() > 0) {
                    return [
                        'version' => $version,
                        'description' => $description,
                        'status' => 'SKIPPED',
                        'message' => 'Already applied',
                    ];
                }
            }

            $fn($pdo);

            $ins = $pdo->prepare(
                "INSERT IGNORE INTO crm_migrations (version, description) VALUES (:v, :d)"
            );
            $ins->execute([':v' => $version, ':d' => $description]);

            return [
                'version' => $version,
                'description' => $description,
                'status' => 'PASS',
                'message' => 'Applied successfully',
            ];
        } catch (Throwable $e) {
            Response::log("MIGRATION_FAIL [{$version}]: " . $e->getMessage());
            return [
                'version' => $version,
                'description' => $description,
                'status' => 'FAIL',
                'message' => $e->getMessage(),
            ];
        }
    }
}
