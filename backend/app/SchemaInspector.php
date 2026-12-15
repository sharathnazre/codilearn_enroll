<?php
declare(strict_types=1);

namespace App;

use PDO;
use Throwable;

/**
 * Strictly Read-Only MariaDB / MySQL Schema Inspector, Privilege Auditor,
 * Version Compatibility Checker, and Dry-Run Additive Migration Planner.
 *
 * - Never drops, truncates, renames, or mutates existing tables or records.
 * - Uses parameterized INFORMATION_SCHEMA queries only (compatible with MariaDB 10.4–12.x
 *   and PDO::ATTR_EMULATE_PREPARES => false; never sends SHOW TABLES LIKE ?).
 * - Never exposes database passwords or sensitive configuration values.
 */
final class SchemaInspector
{
    public const CORE_TABLES = [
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

    public const ADVANCED_TABLES = [
        'crm_lost_reasons',
        'crm_meetings',
        'crm_sessions',
        'crm_tasks',
        'crm_message_templates',
        'crm_communication_logs',
        'crm_attachments',
    ];

    public const REQUIRED_PRIVILEGES = [
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'CREATE',
        'ALTER',
        'INDEX',
    ];

    /**
     * Authoritative expected columns per CRM table matching schema.sql + v2026_12_15_0006.
     * Each entry may specify accepted aliases so equivalent existing schemas are recognized accurately.
     * Format: 'table' => [ ['name' => 'col', 'aliases' => [...], 'expected_type' => '...', 'sql_add' => '...'] ]
     */
    public static function getExpectedColumns(): array
    {
        return [
            'crm_migrations' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'version', 'expected_type' => 'varchar(64) UNIQUE'],
                ['name' => 'description', 'expected_type' => 'varchar(255)'],
                ['name' => 'applied_at', 'expected_type' => 'datetime'],
            ],
            'crm_roles' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'slug', 'expected_type' => 'varchar(64) UNIQUE'],
                ['name' => 'name', 'expected_type' => 'varchar(100)'],
            ],
            'crm_permissions' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'slug', 'expected_type' => 'varchar(100) UNIQUE'],
                ['name' => 'name', 'expected_type' => 'varchar(120)'],
                ['name' => 'module', 'expected_type' => 'varchar(64)'],
            ],
            'crm_admins' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'role_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'full_name', 'expected_type' => 'varchar(120)'],
                ['name' => 'username', 'expected_type' => 'varchar(80) UNIQUE'],
                ['name' => 'email', 'expected_type' => 'varchar(160) UNIQUE'],
                ['name' => 'password_hash', 'expected_type' => 'varchar(255)'],
                ['name' => 'is_active', 'expected_type' => 'tinyint(1)'],
            ],
            'crm_courses' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'category_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'name', 'aliases' => ['title'], 'expected_type' => 'varchar(160)'],
                ['name' => 'training_mode', 'expected_type' => "enum('Online','Offline','Hybrid')"],
                ['name' => 'is_active', 'expected_type' => 'tinyint(1)'],
                ['name' => 'curriculum', 'expected_type' => 'longtext NULL', 'sql_add' => 'ALTER TABLE `crm_courses` ADD COLUMN `curriculum` LONGTEXT NULL AFTER `short_description`;'],
                ['name' => 'batch_dates', 'expected_type' => 'varchar(255) NULL', 'sql_add' => 'ALTER TABLE `crm_courses` ADD COLUMN `batch_dates` VARCHAR(255) NULL AFTER `duration`;'],
                ['name' => 'whatsapp_template', 'expected_type' => 'text NULL', 'sql_add' => 'ALTER TABLE `crm_courses` ADD COLUMN `whatsapp_template` TEXT NULL AFTER `fee_amount`;'],
                ['name' => 'email_template', 'expected_type' => 'text NULL', 'sql_add' => 'ALTER TABLE `crm_courses` ADD COLUMN `email_template` TEXT NULL AFTER `whatsapp_template`;'],
                ['name' => 'extra_links_json', 'expected_type' => 'text NULL', 'sql_add' => 'ALTER TABLE `crm_courses` ADD COLUMN `extra_links_json` TEXT NULL AFTER `email_template`;'],
            ],
            'crm_enquiries' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enquiry_code', 'expected_type' => 'varchar(40) UNIQUE'],
                ['name' => 'full_name', 'expected_type' => 'varchar(150)'],
                ['name' => 'mobile_number', 'expected_type' => 'varchar(20)'],
                ['name' => 'status_name', 'expected_type' => 'varchar(100)'],
                ['name' => 'completion_status', 'expected_type' => "enum('Partial','Complete')"],
                ['name' => 'created_at', 'expected_type' => 'datetime'],
                ['name' => 'priority', 'expected_type' => "enum('High','Medium','Low')", 'sql_add' => "ALTER TABLE `crm_enquiries` ADD COLUMN `priority` ENUM('High','Medium','Low') NOT NULL DEFAULT 'Medium' AFTER `status_name`;"],
                ['name' => 'lead_score', 'expected_type' => 'smallint unsigned', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `lead_score` SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER `priority`;'],
                ['name' => 'retention_keep_active', 'expected_type' => 'tinyint(1)', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `retention_keep_active` TINYINT(1) NOT NULL DEFAULT 1 AFTER `lead_score`;'],
                ['name' => 'retention_off_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `retention_off_at` DATETIME NULL AFTER `retention_keep_active`;'],
                ['name' => 'lost_reason_id', 'expected_type' => 'int unsigned NULL', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `lost_reason_id` INT UNSIGNED NULL AFTER `retention_off_at`;'],
                ['name' => 'lost_reason_note', 'expected_type' => 'varchar(255) NULL', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `lost_reason_note` VARCHAR(255) NULL AFTER `lost_reason_id`;'],
                ['name' => 'next_followup_date', 'expected_type' => 'date NULL', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `next_followup_date` DATE NULL AFTER `lost_reason_note`;'],
                ['name' => 'next_followup_time', 'expected_type' => 'time NULL', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `next_followup_time` TIME NULL AFTER `next_followup_date`;'],
                ['name' => 'custom_fields_json', 'expected_type' => 'longtext NULL', 'sql_add' => 'ALTER TABLE `crm_enquiries` ADD COLUMN `custom_fields_json` LONGTEXT NULL AFTER `additional_message`;'],
            ],
            'crm_followups' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enquiry_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'scheduled_date', 'aliases' => ['followup_date'], 'expected_type' => 'date'],
                ['name' => 'scheduled_time', 'expected_type' => 'time NULL'],
                ['name' => 'followup_type', 'expected_type' => 'varchar(64)'],
                ['name' => 'status', 'expected_type' => "enum('Pending','Completed','Rescheduled','Cancelled')"],
                ['name' => 'priority', 'expected_type' => "enum('High','Medium','Low')", 'sql_add' => "ALTER TABLE `crm_followups` ADD COLUMN `priority` ENUM('High','Medium','Low') NOT NULL DEFAULT 'Medium' AFTER `followup_type`;"],
                ['name' => 'reminder_minutes_before', 'expected_type' => 'smallint unsigned', 'sql_add' => 'ALTER TABLE `crm_followups` ADD COLUMN `reminder_minutes_before` SMALLINT UNSIGNED NOT NULL DEFAULT 10 AFTER `status`;'],
                ['name' => 'missed_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_followups` ADD COLUMN `missed_at` DATETIME NULL AFTER `completed_at`;'],
            ],
            'crm_admissions' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enquiry_id', 'expected_type' => 'bigint unsigned UNIQUE FK'],
                ['name' => 'admission_reference', 'expected_type' => 'varchar(64) UNIQUE'],
                ['name' => 'selected_course_id', 'aliases' => ['course_id'], 'expected_type' => 'int unsigned NULL FK'],
                ['name' => 'selected_course_name', 'expected_type' => 'varchar(160)'],
                ['name' => 'fee_quoted', 'expected_type' => 'decimal(10,2) NULL'],
            ],
            'crm_settings' => [
                ['name' => 'setting_group', 'expected_type' => 'varchar(64)'],
                ['name' => 'setting_key', 'expected_type' => 'varchar(120) UNIQUE'],
                ['name' => 'setting_value', 'expected_type' => 'longtext NULL'],
            ],
            'crm_database_diagnostics' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'test_token', 'expected_type' => 'varchar(120) UNIQUE'],
                ['name' => 'payload', 'expected_type' => 'varchar(255)'],
                ['name' => 'created_at', 'expected_type' => 'datetime'],
            ],
            'crm_lost_reasons' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'slug', 'expected_type' => 'varchar(64) UNIQUE'],
                ['name' => 'name', 'expected_type' => 'varchar(120)'],
            ],
            'crm_meetings' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enquiry_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'meeting_date', 'expected_type' => 'date'],
                ['name' => 'meeting_time', 'expected_type' => 'time'],
                ['name' => 'meet_url', 'expected_type' => 'varchar(500) NULL'],
                ['name' => 'status', 'expected_type' => "enum('Scheduled','In Progress','Completed','Cancelled','Rescheduled')"],
            ],
            'crm_sessions' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enquiry_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'started_at', 'expected_type' => 'datetime'],
                ['name' => 'duration_minutes', 'expected_type' => 'int unsigned'],
                ['name' => 'status', 'expected_type' => "enum('In Progress','Completed','Cancelled')"],
            ],
            'crm_tasks' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'title', 'expected_type' => 'varchar(180)'],
                ['name' => 'due_date', 'expected_type' => 'date'],
                ['name' => 'priority', 'expected_type' => "enum('High','Medium','Low')"],
                ['name' => 'status', 'expected_type' => "enum('Pending','In Progress','Completed','Rescheduled','Cancelled')"],
            ],
            'crm_message_templates' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'channel', 'expected_type' => "enum('WhatsApp','Email')"],
                ['name' => 'name', 'expected_type' => 'varchar(140)'],
                ['name' => 'body', 'expected_type' => 'longtext'],
            ],
            'crm_communication_logs' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enquiry_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'channel', 'expected_type' => "enum('WhatsApp','Email','Call','SMS')"],
                ['name' => 'action_status', 'expected_type' => "enum('Prepared','Triggered','Sent','Delivered','Failed')"],
            ],
            'crm_attachments' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'course_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'title', 'expected_type' => 'varchar(180)'],
                ['name' => 'file_type', 'expected_type' => "enum('image','pdf','video','document','link')"],
            ],
        ];
    }

    /**
     * Expected key indexes across core and advanced CRM tables.
     * Checked by index name OR by matching leading column list (so renamed equivalent indexes pass).
     */
    public static function getExpectedIndexes(): array
    {
        return [
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_mobile', 'columns' => ['mobile_number'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_mobile` (`mobile_number`);'],
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_status', 'columns' => ['status_id'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_status` (`status_id`);'],
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_created', 'columns' => ['created_at'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_created` (`created_at`);'],
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_priority', 'columns' => ['priority'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_priority` (`priority`);'],
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_retention', 'columns' => ['retention_keep_active', 'retention_off_at'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_retention` (`retention_keep_active`, `retention_off_at`);'],
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_next_fu', 'columns' => ['next_followup_date'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_next_fu` (`next_followup_date`);'],
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_lost_reason', 'columns' => ['lost_reason_id'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_lost_reason` (`lost_reason_id`);'],
            ['table' => 'crm_followups', 'name' => 'idx_crm_fu_enquiry', 'columns' => ['enquiry_id'], 'sql' => 'ALTER TABLE `crm_followups` ADD INDEX `idx_crm_fu_enquiry` (`enquiry_id`);'],
            ['table' => 'crm_followups', 'name' => 'idx_crm_fu_schedule', 'columns' => ['status', 'scheduled_date', 'scheduled_time'], 'sql' => 'ALTER TABLE `crm_followups` ADD INDEX `idx_crm_fu_schedule` (`status`, `scheduled_date`, `scheduled_time`);'],
            ['table' => 'crm_followups', 'name' => 'idx_crm_fu_priority', 'columns' => ['priority'], 'sql' => 'ALTER TABLE `crm_followups` ADD INDEX `idx_crm_fu_priority` (`priority`);'],
            ['table' => 'crm_courses', 'name' => 'idx_crm_courses_cat', 'columns' => ['category_id'], 'sql' => 'ALTER TABLE `crm_courses` ADD INDEX `idx_crm_courses_cat` (`category_id`);'],
            ['table' => 'crm_meetings', 'name' => 'idx_crm_meet_schedule', 'columns' => ['status', 'meeting_date', 'meeting_time'], 'sql' => 'ALTER TABLE `crm_meetings` ADD INDEX `idx_crm_meet_schedule` (`status`, `meeting_date`, `meeting_time`);'],
            ['table' => 'crm_sessions', 'name' => 'idx_crm_sess_enquiry', 'columns' => ['enquiry_id'], 'sql' => 'ALTER TABLE `crm_sessions` ADD INDEX `idx_crm_sess_enquiry` (`enquiry_id`);'],
            ['table' => 'crm_tasks', 'name' => 'idx_crm_task_schedule', 'columns' => ['status', 'due_date', 'due_time'], 'sql' => 'ALTER TABLE `crm_tasks` ADD INDEX `idx_crm_task_schedule` (`status`, `due_date`, `due_time`);'],
            ['table' => 'crm_communication_logs', 'name' => 'idx_crm_comm_enquiry', 'columns' => ['enquiry_id', 'created_at'], 'sql' => 'ALTER TABLE `crm_communication_logs` ADD INDEX `idx_crm_comm_enquiry` (`enquiry_id`, `created_at`);'],
            ['table' => 'crm_attachments', 'name' => 'idx_crm_att_course', 'columns' => ['course_id', 'sort_order'], 'sql' => 'ALTER TABLE `crm_attachments` ADD INDEX `idx_crm_att_course` (`course_id`, `sort_order`);'],
        ];
    }

    /**
     * Expected foreign key relationships checked via INFORMATION_SCHEMA.KEY_COLUMN_USAGE.
     */
    public static function getExpectedForeignKeys(): array
    {
        return [
            ['table' => 'crm_admins', 'column' => 'role_id', 'ref_table' => 'crm_roles', 'ref_column' => 'id'],
            ['table' => 'crm_courses', 'column' => 'category_id', 'ref_table' => 'crm_course_categories', 'ref_column' => 'id'],
            ['table' => 'crm_enquiry_interests', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_followups', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_enquiry_notes', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_admissions', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_meetings', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_sessions', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_tasks', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_communication_logs', 'column' => 'enquiry_id', 'ref_table' => 'crm_enquiries', 'ref_column' => 'id'],
            ['table' => 'crm_attachments', 'column' => 'course_id', 'ref_table' => 'crm_courses', 'ref_column' => 'id'],
        ];
    }

    public static function getAllRequiredTables(): array
    {
        return array_values(array_merge(self::CORE_TABLES, self::ADVANCED_TABLES));
    }

    /**
     * Inspect database version compatibility (MariaDB >= 10.4 or MySQL >= 8.0, utf8mb4, InnoDB).
     */
    public static function inspectVersionCompatibility(PDO $pdo, array $readOnly): array
    {
        $rawVersion = (string)($readOnly['server_version'] ?? '');
        $connCharset = strtolower((string)($readOnly['connection_charset'] ?? ''));
        $dbCharset = strtolower((string)($readOnly['database_charset'] ?? ''));
        $isMariaDb = stripos($rawVersion, 'mariadb') !== false;

        $major = 0;
        $minor = 0;
        if (preg_match('/^(\d+)\.(\d+)/', $rawVersion, $m)) {
            $major = (int)$m[1];
            $minor = (int)$m[2];
        }

        $versionOk = $isMariaDb
            ? ($major > 10 || ($major === 10 && $minor >= 4))
            : ($major >= 8);
        $charsetOk = str_starts_with($connCharset, 'utf8mb4');
        $issues = [];

        if (!$versionOk) {
            $issues[] = [
                'table' => '(server)',
                'missing' => 'Supported database engine version',
                'expected' => 'MariaDB >= 10.4 or MySQL >= 8.0',
                'actual' => $rawVersion !== '' ? $rawVersion : 'Unknown',
                'recommended_action' => 'Upgrade database server to MariaDB 10.4+ or MySQL 8.0+.',
            ];
        }
        if (!$charsetOk) {
            $issues[] = [
                'table' => '(connection)',
                'missing' => 'utf8mb4 connection charset',
                'expected' => 'utf8mb4 (utf8mb4_unicode_ci)',
                'actual' => $connCharset !== '' ? $connCharset : 'Unknown',
                'recommended_action' => 'Ensure PDO DSN specifies charset=utf8mb4 and SET NAMES utf8mb4.',
            ];
        }

        $engineLabel = $isMariaDb ? 'MariaDB' : 'MySQL';
        $pass = $versionOk && $charsetOk;

        return [
            'pass' => $pass,
            'engine' => $engineLabel,
            'server_version' => $rawVersion,
            'connection_charset' => $connCharset,
            'database_charset' => $dbCharset,
            'detail' => $pass
                ? sprintf('%s %s compatible | Connection charset: %s | DB charset: %s', $engineLabel, $rawVersion, $connCharset, $dbCharset ?: 'utf8mb4')
                : sprintf('Compatibility issue on %s %s (charset: %s)', $engineLabel, $rawVersion, $connCharset),
            'issues' => $issues,
        ];
    }

    /**
     * Inspect current database user's granted privileges without requesting global admin privileges.
     */
    public static function inspectPrivileges(PDO $pdo): array
    {
        $grantedSet = [];
        $rawGrants = [];
        $activeDb = '';

        try {
            $activeDb = (string)$pdo->query("SELECT DATABASE()")->fetchColumn();
            $stmt = $pdo->query("SHOW GRANTS FOR CURRENT_USER()");
            $rows = $stmt ? $stmt->fetchAll(PDO::FETCH_COLUMN) : [];
            foreach ($rows as $line) {
                $grantLine = (string)$line;
                $rawGrants[] = $grantLine;
                if (preg_match('/^GRANT\s+(.+?)\s+ON\s+([^\s]+)\s+TO\s+/i', $grantLine, $m)) {
                    $privList = strtoupper(trim($m[1]));
                    $target = str_replace('`', '', trim($m[2]));

                    // Only count grants that apply to *.* or this active database
                    $applies = ($target === '*.*')
                        || ($activeDb !== '' && strcasecmp($target, $activeDb . '.*') === 0);
                    if (!$applies) {
                        continue;
                    }

                    if (str_contains($privList, 'ALL PRIVILEGES') || $privList === 'ALL') {
                        foreach (self::REQUIRED_PRIVILEGES as $p) {
                            $grantedSet[$p] = true;
                        }
                    } else {
                        foreach (explode(',', $privList) as $part) {
                            $clean = trim(preg_replace('/\s*\([^)]*\)/', '', $part) ?? '');
                            if ($clean !== '') {
                                $grantedSet[$clean] = true;
                            }
                        }
                    }
                }
            }
        } catch (Throwable $e) {
            return [
                'pass' => false,
                'checked' => false,
                'privileges' => [],
                'missing' => self::REQUIRED_PRIVILEGES,
                'detail' => 'Unable to inspect SHOW GRANTS FOR CURRENT_USER(): ' . $e->getMessage(),
                'issues' => [[
                    'table' => $activeDb !== '' ? $activeDb : '(database)',
                    'missing' => 'SHOW GRANTS inspection',
                    'expected' => implode(', ', self::REQUIRED_PRIVILEGES),
                    'actual' => $e->getMessage(),
                    'recommended_action' => 'Verify Hostinger database user assignment to ' . ($activeDb ?: 'the CRM database') . '.',
                ]],
            ];
        }

        $privStatus = [];
        $missing = [];
        $issues = [];
        foreach (self::REQUIRED_PRIVILEGES as $priv) {
            $has = !empty($grantedSet[$priv]);
            $privStatus[$priv] = $has;
            if (!$has) {
                $missing[] = $priv;
                $issues[] = [
                    'table' => $activeDb !== '' ? "{$activeDb}.*" : '(database)',
                    'missing' => "Privilege: {$priv}",
                    'expected' => "{$priv} granted on `{$activeDb}`.*",
                    'actual' => 'Not found in SHOW GRANTS FOR CURRENT_USER()',
                    'recommended_action' => sprintf(
                        "Grant %s on `%s`.* in Hostinger hPanel → Databases → MySQL Databases (never grant unnecessary global privileges).",
                        $priv,
                        $activeDb !== '' ? $activeDb : 'u732498060_enroll'
                    ),
                ];
            }
        }

        $pass = empty($missing);
        return [
            'pass' => $pass,
            'checked' => true,
            'database' => $activeDb,
            'privileges' => $privStatus,
            'missing' => $missing,
            'detail' => $pass
                ? 'All 7 required database-scoped privileges verified (' . implode(', ', self::REQUIRED_PRIVILEGES) . ').'
                : 'Missing required database privilege(s): ' . implode(', ', $missing),
            'issues' => $issues,
        ];
    }

    /**
     * Full read-only inspection of tables, columns, indexes, and foreign keys via INFORMATION_SCHEMA.
     */
    public static function inspectFullSchema(PDO $pdo): array
    {
        // 1. All existing tables in active DB
        $tablesStmt = $pdo->query(
            "SELECT TABLE_NAME, ENGINE, TABLE_ROWS, TABLE_COLLATION
             FROM information_schema.TABLES
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
             ORDER BY TABLE_NAME ASC"
        );
        $tableMeta = [];
        $existingTables = [];
        foreach ($tablesStmt->fetchAll() as $row) {
            $tName = (string)$row['TABLE_NAME'];
            $existingTables[] = $tName;
            $tableMeta[$tName] = [
                'engine' => (string)($row['ENGINE'] ?? ''),
                'approx_rows' => (int)($row['TABLE_ROWS'] ?? 0),
                'collation' => (string)($row['TABLE_COLLATION'] ?? ''),
            ];
        }
        $tableLookup = array_flip($existingTables);

        // 2. All columns grouped by table
        $colsStmt = $pdo->query(
            "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT
             FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
             ORDER BY TABLE_NAME ASC, ORDINAL_POSITION ASC"
        );
        $columnsByTable = [];
        foreach ($colsStmt->fetchAll() as $row) {
            $t = (string)$row['TABLE_NAME'];
            $c = strtolower((string)$row['COLUMN_NAME']);
            $columnsByTable[$t][$c] = [
                'name' => (string)$row['COLUMN_NAME'],
                'type' => (string)$row['COLUMN_TYPE'],
                'nullable' => (string)$row['IS_NULLABLE'],
                'key' => (string)$row['COLUMN_KEY'],
            ];
        }

        // 3. All indexes grouped by table -> index_name -> ordered columns
        $idxStmt = $pdo->query(
            "SELECT TABLE_NAME, INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX, NON_UNIQUE
             FROM information_schema.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE()
             ORDER BY TABLE_NAME ASC, INDEX_NAME ASC, SEQ_IN_INDEX ASC"
        );
        $indexesByTable = [];
        foreach ($idxStmt->fetchAll() as $row) {
            $t = (string)$row['TABLE_NAME'];
            $idxName = (string)$row['INDEX_NAME'];
            $indexesByTable[$t][$idxName][] = strtolower((string)$row['COLUMN_NAME']);
        }

        // 4. All foreign keys grouped by table
        $fkStmt = $pdo->query(
            "SELECT TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
             FROM information_schema.KEY_COLUMN_USAGE
             WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL
             ORDER BY TABLE_NAME ASC, CONSTRAINT_NAME ASC"
        );
        $fksByTable = [];
        foreach ($fkStmt->fetchAll() as $row) {
            $t = (string)$row['TABLE_NAME'];
            $fksByTable[$t][] = [
                'constraint' => (string)$row['CONSTRAINT_NAME'],
                'column' => strtolower((string)$row['COLUMN_NAME']),
                'ref_table' => (string)$row['REFERENCED_TABLE_NAME'],
                'ref_column' => strtolower((string)$row['REFERENCED_COLUMN_NAME']),
            ];
        }

        // Validate Tables
        $allRequiredTables = self::getAllRequiredTables();
        $missingCoreTables = [];
        $missingAdvancedTables = [];
        $tableIssues = [];
        $tableInventory = [];

        foreach (self::CORE_TABLES as $tbl) {
            $exists = isset($tableLookup[$tbl]);
            $tableInventory[] = [
                'table' => $tbl,
                'group' => 'core',
                'exists' => $exists,
                'engine' => $exists ? $tableMeta[$tbl]['engine'] : null,
                'column_count' => isset($columnsByTable[$tbl]) ? count($columnsByTable[$tbl]) : 0,
                'index_count' => isset($indexesByTable[$tbl]) ? count($indexesByTable[$tbl]) : 0,
            ];
            if (!$exists) {
                $missingCoreTables[] = $tbl;
                $tableIssues[] = [
                    'table' => $tbl,
                    'missing' => "Table `{$tbl}`",
                    'expected' => 'InnoDB utf8mb4 core CRM table (schema.sql)',
                    'actual' => 'Table does not exist in database',
                    'recommended_action' => 'Run additive migration step 2026_01_01_0001_core_schema (CREATE TABLE IF NOT EXISTS).',
                ];
            }
        }

        foreach (self::ADVANCED_TABLES as $tbl) {
            $exists = isset($tableLookup[$tbl]);
            $tableInventory[] = [
                'table' => $tbl,
                'group' => 'advanced',
                'exists' => $exists,
                'engine' => $exists ? $tableMeta[$tbl]['engine'] : null,
                'column_count' => isset($columnsByTable[$tbl]) ? count($columnsByTable[$tbl]) : 0,
                'index_count' => isset($indexesByTable[$tbl]) ? count($indexesByTable[$tbl]) : 0,
            ];
            if (!$exists) {
                $missingAdvancedTables[] = $tbl;
                $tableIssues[] = [
                    'table' => $tbl,
                    'missing' => "Table `{$tbl}`",
                    'expected' => 'InnoDB utf8mb4 advanced CRM table (v2026_12_15_0006)',
                    'actual' => 'Table does not exist in database',
                    'recommended_action' => 'Run additive migration v2026_12_15_0006 (CREATE TABLE IF NOT EXISTS).',
                ];
            }
        }

        $extraTables = array_values(array_diff($existingTables, $allRequiredTables));

        // Validate Columns (honoring aliases so equivalent names are never falsely flagged)
        $missingColumns = [];
        $columnIssues = [];
        $matchedAliases = [];

        foreach (self::getExpectedColumns() as $tbl => $colDefs) {
            if (!isset($tableLookup[$tbl])) {
                continue;
            }
            $presentMap = $columnsByTable[$tbl] ?? [];
            foreach ($colDefs as $def) {
                $colName = strtolower((string)$def['name']);
                if (isset($presentMap[$colName])) {
                    continue;
                }
                // Check aliases
                $aliasFound = null;
                foreach (($def['aliases'] ?? []) as $alias) {
                    if (isset($presentMap[strtolower($alias)])) {
                        $aliasFound = $alias;
                        break;
                    }
                }
                if ($aliasFound !== null) {
                    $matchedAliases[] = "{$tbl}.{$colName} mapped to existing equivalent column {$tbl}.{$aliasFound}";
                    continue;
                }

                $missingColumns[] = "{$tbl}.{$colName}";
                $columnIssues[] = [
                    'table' => $tbl,
                    'missing' => "Column `{$colName}`",
                    'expected' => "`{$colName}` ({$def['expected_type']})",
                    'actual' => 'Column missing; present columns: ' . implode(', ', array_slice(array_keys($presentMap), 0, 12)),
                    'recommended_action' => !empty($def['sql_add'])
                        ? (string)$def['sql_add']
                        : "Inspect `{$tbl}` and run confirmed additive migration.",
                ];
            }
        }

        // Validate Indexes (match by index name OR by matching column prefix)
        $missingIndexes = [];
        $indexIssues = [];
        foreach (self::getExpectedIndexes() as $idxDef) {
            $tbl = $idxDef['table'];
            if (!isset($tableLookup[$tbl])) {
                continue;
            }
            // Only validate index if all target columns exist on the table
            $presentCols = $columnsByTable[$tbl] ?? [];
            $colsExist = true;
            foreach ($idxDef['columns'] as $c) {
                if (!isset($presentCols[strtolower($c)])) {
                    $colsExist = false;
                    break;
                }
            }
            if (!$colsExist) {
                continue;
            }

            $tblIndexes = $indexesByTable[$tbl] ?? [];
            $found = isset($tblIndexes[$idxDef['name']]);
            if (!$found) {
                $expectedColsLower = array_map('strtolower', $idxDef['columns']);
                foreach ($tblIndexes as $existingCols) {
                    if (array_slice($existingCols, 0, count($expectedColsLower)) === $expectedColsLower) {
                        $found = true;
                        break;
                    }
                }
            }

            if (!$found) {
                $missingIndexes[] = "{$tbl}.{$idxDef['name']}";
                $indexIssues[] = [
                    'table' => $tbl,
                    'missing' => "Index `{$idxDef['name']}` (" . implode(', ', $idxDef['columns']) . ')',
                    'expected' => 'INDEX `' . $idxDef['name'] . '` (`' . implode('`, `', $idxDef['columns']) . '`)',
                    'actual' => empty($tblIndexes) ? 'No indexes found' : 'Existing indexes: ' . implode(', ', array_keys($tblIndexes)),
                    'recommended_action' => $idxDef['sql'],
                ];
            }
        }

        // Validate Foreign Keys
        $missingForeignKeys = [];
        $fkIssues = [];
        foreach (self::getExpectedForeignKeys() as $fkDef) {
            $tbl = $fkDef['table'];
            $refTbl = $fkDef['ref_table'];
            if (!isset($tableLookup[$tbl]) || !isset($tableLookup[$refTbl])) {
                continue;
            }
            $presentFks = $fksByTable[$tbl] ?? [];
            $matched = false;
            foreach ($presentFks as $existingFk) {
                if (
                    $existingFk['column'] === strtolower($fkDef['column'])
                    && strcasecmp($existingFk['ref_table'], $refTbl) === 0
                    && $existingFk['ref_column'] === strtolower($fkDef['ref_column'])
                ) {
                    $matched = true;
                    break;
                }
            }
            if (!$matched) {
                $missingForeignKeys[] = "{$tbl}.{$fkDef['column']} -> {$refTbl}.{$fkDef['ref_column']}";
                $fkIssues[] = [
                    'table' => $tbl,
                    'missing' => "Foreign Key `{$fkDef['column']}` -> `{$refTbl}`(`{$fkDef['ref_column']}`)",
                    'expected' => "FOREIGN KEY (`{$fkDef['column']}`) REFERENCES `{$refTbl}`(`{$fkDef['ref_column']}`)",
                    'actual' => empty($presentFks)
                        ? 'No foreign keys defined on table'
                        : 'Existing FK columns: ' . implode(', ', array_column($presentFks, 'column')),
                    'recommended_action' => "Verify orphan rows first before optionally adding FK on `{$tbl}`.`{$fkDef['column']}` (never force-alter live data without verification).",
                ];
            }
        }

        return [
            'total_tables' => count($existingTables),
            'existing_tables' => $existingTables,
            'extra_tables' => $extraTables,
            'table_inventory' => $tableInventory,
            'missing_tables' => array_merge($missingCoreTables, $missingAdvancedTables),
            'missing_core_tables' => $missingCoreTables,
            'missing_advanced_tables' => $missingAdvancedTables,
            'missing_columns' => $missingColumns,
            'missing_indexes' => $missingIndexes,
            'missing_foreign_keys' => $missingForeignKeys,
            'matched_aliases' => $matchedAliases,
            'table_issues' => $tableIssues,
            'column_issues' => $columnIssues,
            'index_issues' => $indexIssues,
            'fk_issues' => $fkIssues,
            'tables_pass' => empty($missingCoreTables) && empty($missingAdvancedTables),
            'columns_pass' => empty($missingColumns),
            'indexes_pass' => empty($missingIndexes),
            'foreign_keys_pass' => empty($missingForeignKeys),
        ];
    }

    /**
     * Generates a strictly non-destructive dry-run migration plan and exact additive SQL preview
     * based on the live database state. Executes zero writes.
     */
    public static function generateMigrationPlan(PDO $pdo): array
    {
        $schema = self::inspectFullSchema($pdo);
        $applied = Migrations::getAppliedVersions($pdo);
        $appliedVersions = array_column($applied, 'version');

        $expectedVersions = [
            '2026_01_01_0001_core_schema' => 'Create core 30 crm_* tables if missing',
            '2026_01_01_0002_roles_permissions' => 'Seed default roles and permissions (INSERT IGNORE)',
            '2026_01_01_0003_statuses_sources' => 'Seed default enquiry statuses and sources (INSERT IGNORE)',
            '2026_01_01_0004_courses_categories' => 'Seed default course categories and courses (INSERT IGNORE)',
            '2026_01_01_0005_default_settings' => 'Seed default settings, menu, footer, and theme if empty',
            '2026_12_15_0006_advanced_crm_features' => 'Add 7 advanced CRM tables and additive columns on enquiries, courses, and follow-ups',
            '2026_12_15_0007_schema_indexes_and_validation' => 'Create missing performance indexes on enquiries, follow-ups, meetings, sessions, tasks, communications, and attachments',
        ];

        $pendingVersions = [];
        foreach ($expectedVersions as $ver => $desc) {
            if (!in_array($ver, $appliedVersions, true)) {
                $pendingVersions[] = ['version' => $ver, 'description' => $desc];
            }
        }

        $sqlPreview = [];
        foreach ($schema['missing_core_tables'] as $tbl) {
            $sqlPreview[] = "-- Create missing core table `{$tbl}` from backend/database/schema.sql (CREATE TABLE IF NOT EXISTS)";
        }
        foreach ($schema['missing_advanced_tables'] as $tbl) {
            $sqlPreview[] = "-- Create missing advanced table `{$tbl}` from backend/database/migrations/2026_12_15_advanced_crm_features.sql (CREATE TABLE IF NOT EXISTS)";
        }
        foreach ($schema['column_issues'] as $ci) {
            if (str_starts_with((string)$ci['recommended_action'], 'ALTER TABLE')) {
                $sqlPreview[] = (string)$ci['recommended_action'];
            }
        }
        foreach ($schema['index_issues'] as $ii) {
            if (str_starts_with((string)$ii['recommended_action'], 'ALTER TABLE')) {
                $sqlPreview[] = (string)$ii['recommended_action'];
            }
        }

        $requiresAction = !empty($pendingVersions)
            || !empty($schema['missing_tables'])
            || !empty($schema['missing_columns'])
            || !empty($schema['missing_indexes']);

        return [
            'dry_run' => true,
            'requires_migration' => $requiresAction,
            'applied_migrations' => $applied,
            'pending_migrations' => $pendingVersions,
            'missing_tables' => $schema['missing_tables'],
            'missing_columns' => $schema['missing_columns'],
            'missing_indexes' => $schema['missing_indexes'],
            'sql_statements' => $sqlPreview,
            'backup_advisory' => 'Always export a full SQL backup of the database in Hostinger phpMyAdmin before applying any schema migration.',
        ];
    }
}
