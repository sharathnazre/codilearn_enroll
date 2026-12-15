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
                ['general', 'website_url', 'https://codilearn.com/enroll', 'string'],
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
                        $flStmt->execute([':sid' => $sec['id'], ':lbl' => 'Admin Portal', ':url' => '/enroll/login/', ':ord' => 2]);
                    }
                }
            }

            // Default theme row if empty
            $themeCount = (int)$db->query("SELECT COUNT(*) FROM crm_theme_settings")->fetchColumn();
            if ($themeCount === 0) {
                $db->exec("INSERT INTO crm_theme_settings (mode, preset_name) VALUES ('light', 'corporate-blue')");
            }
        });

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
