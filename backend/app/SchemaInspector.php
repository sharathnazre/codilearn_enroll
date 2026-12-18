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

    public const ENROLMENT_FEE_TABLES = [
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
    ];

    public const STUDENT_PORTAL_TABLES = [
        'crm_student_registration_tokens',
        'crm_student_information_submissions',
        'crm_student_personal_details',
        'crm_student_education_records',
        'crm_student_employment_records',
        'crm_student_emergency_contacts',
        'crm_student_documents',
        'crm_student_info_audit_logs',
    ];

    public const COUPON_REFERRAL_TABLES = [
        'crm_referral_profiles',
        'crm_coupons',
        'crm_coupon_assignments',
        'crm_referral_attributions',
        'crm_coupon_audit_logs',
        'crm_coupon_invitations',
        'crm_referral_visits',
    ];

    public const STAFF_PROFILE_TABLES = [
        'crm_staff_targets',
    ];

    public const RUNTIME_PRIVILEGES = [
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
    ];

    public const MIGRATION_PRIVILEGES = [
        'CREATE',
        'ALTER',
        'INDEX',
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
            'crm_user_permissions' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'admin_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'permission_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'effect', 'expected_type' => "enum('allow','deny')"],
            ],
            'crm_audit_logs' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'module', 'expected_type' => 'varchar(64)'],
                ['name' => 'action', 'expected_type' => 'varchar(100)'],
                ['name' => 'created_at', 'expected_type' => 'datetime'],
            ],
            'crm_enrolments' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'admission_number', 'expected_type' => 'varchar(64) UNIQUE'],
                ['name' => 'full_name', 'expected_type' => 'varchar(150)'],
                ['name' => 'mobile_number', 'expected_type' => 'varchar(20)'],
                ['name' => 'course_name', 'expected_type' => 'varchar(160)'],
                ['name' => 'admission_date', 'expected_type' => 'date'],
                ['name' => 'enrolment_status', 'expected_type' => 'enum(...)'],
                ['name' => 'student_info_status', 'expected_type' => "enum('Not Sent','Link Sent','Opened','Draft','Submitted','Under Review','Correction Required','Verified','Rejected')", 'sql_add' => "ALTER TABLE `crm_enrolments` ADD COLUMN `student_info_status` ENUM('Not Sent','Link Sent','Opened','Draft','Submitted','Under Review','Correction Required','Verified','Rejected') NOT NULL DEFAULT 'Not Sent' AFTER `enrolment_status`;"],
                ['name' => 'payment_status', 'expected_type' => 'enum(...)'],
            ],
            'crm_enrolment_documents' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enrolment_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'document_type', 'expected_type' => 'enum(...)'],
                ['name' => 'stored_path', 'expected_type' => 'varchar(500)'],
            ],
            'crm_fee_structures' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'course_id', 'expected_type' => 'int unsigned UNIQUE FK'],
                ['name' => 'standard_fee', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'tax_percent', 'expected_type' => 'decimal(5,2)'],
            ],
            'crm_student_fees' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enrolment_id', 'expected_type' => 'bigint unsigned UNIQUE FK'],
                ['name' => 'scholarship_discount', 'expected_type' => 'decimal(12,2)', 'sql_add' => 'ALTER TABLE `crm_student_fees` ADD COLUMN `scholarship_discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `discount_amount`;'],
                ['name' => 'coupon_discount', 'expected_type' => 'decimal(12,2)', 'sql_add' => 'ALTER TABLE `crm_student_fees` ADD COLUMN `coupon_discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `scholarship_discount`;'],
                ['name' => 'other_discount', 'expected_type' => 'decimal(12,2)', 'sql_add' => 'ALTER TABLE `crm_student_fees` ADD COLUMN `other_discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `coupon_discount`;'],
                ['name' => 'final_payable', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'total_paid', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'outstanding_balance', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'fee_status', 'expected_type' => 'enum(...)'],
            ],
            'crm_fee_installments' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'student_fee_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'amount_due', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'due_date', 'expected_type' => 'date'],
                ['name' => 'status', 'expected_type' => 'enum(...)'],
            ],
            'crm_payments' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'student_fee_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'payment_type', 'expected_type' => "enum('Advance','Installment','Full','Other')", 'sql_add' => "ALTER TABLE `crm_payments` ADD COLUMN `payment_type` ENUM('Advance','Installment','Full','Other') NOT NULL DEFAULT 'Installment' AFTER `installment_id`;"],
                ['name' => 'receipt_number', 'expected_type' => 'varchar(64) UNIQUE'],
                ['name' => 'amount', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'payment_date', 'expected_type' => 'date'],
                ['name' => 'verification_status', 'expected_type' => 'enum(...)'],
            ],
            'crm_fee_adjustments' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'student_fee_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'calculation_mode', 'expected_type' => "enum('Fixed','Percentage')", 'sql_add' => "ALTER TABLE `crm_fee_adjustments` ADD COLUMN `calculation_mode` ENUM('Fixed','Percentage') NOT NULL DEFAULT 'Fixed' AFTER `adjustment_type`;"],
                ['name' => 'calculated_amount', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'status', 'expected_type' => "enum('Pending','Approved','Rejected','Removed','Revoked')"],
                ['name' => 'source_type', 'expected_type' => "enum('manual','scholarship','coupon')", 'sql_add' => "ALTER TABLE `crm_fee_adjustments` ADD COLUMN `source_type` ENUM('manual','scholarship','coupon') NOT NULL DEFAULT 'manual' AFTER `status`;"],
                ['name' => 'source_ref_id', 'expected_type' => 'bigint unsigned NULL', 'sql_add' => 'ALTER TABLE `crm_fee_adjustments` ADD COLUMN `source_ref_id` BIGINT UNSIGNED NULL DEFAULT NULL AFTER `source_type`;'],
                ['name' => 'revoked_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_fee_adjustments` ADD COLUMN `revoked_at` DATETIME NULL DEFAULT NULL AFTER `removed_at`;'],
            ],
            'crm_refunds' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'student_fee_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'amount', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'status', 'expected_type' => "enum('Requested','Approved','Processed','Rejected')"],
            ],
            'crm_referral_profiles' => [
                ['name' => 'id', 'expected_type' => 'int unsigned PK'],
                ['name' => 'referral_code', 'expected_type' => 'varchar(48) UNIQUE'],
                ['name' => 'owner_name', 'expected_type' => 'varchar(140)'],
                ['name' => 'owner_type', 'expected_type' => "enum('Trainer','Counsellor','Employee','Partner','Other')"],
                ['name' => 'email', 'expected_type' => 'varchar(160)'],
                ['name' => 'phone', 'expected_type' => 'varchar(25)'],
                ['name' => 'eligible_course_ids_json', 'expected_type' => 'text'],
                ['name' => 'status', 'expected_type' => "enum('Active','Inactive','Expired','Disabled')"],
            ],
            'crm_coupons' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'coupon_code', 'expected_type' => 'varchar(64) UNIQUE'],
                ['name' => 'coupon_name', 'expected_type' => 'varchar(160)'],
                ['name' => 'category', 'expected_type' => "enum('Campaign','Individual','Referral')"],
                ['name' => 'discount_type', 'expected_type' => "enum('Fixed Amount','Percentage')"],
                ['name' => 'discount_value', 'expected_type' => 'decimal(12,2)'],
                ['name' => 'max_usage_per_student', 'expected_type' => 'int unsigned NULL', 'sql_add' => 'ALTER TABLE `crm_coupons` ADD COLUMN `max_usage_per_student` INT UNSIGNED NULL DEFAULT NULL AFTER `usage_limit`;'],
                ['name' => 'status', 'expected_type' => "enum('Draft','Active','Expired','Disabled')"],
            ],
            'crm_coupon_assignments' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'coupon_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'enrolment_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'status', 'expected_type' => "enum('Assigned','Viewed','Applied','Removed','Accepted','Pending Enrolment','Rejected','Redeemed','Expired','Revoked','Reversed')"],
                ['name' => 'applied_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_assignments` ADD COLUMN `applied_at` DATETIME NULL AFTER `viewed_at`;'],
                ['name' => 'removed_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_assignments` ADD COLUMN `removed_at` DATETIME NULL AFTER `applied_at`;'],
                ['name' => 'pending_enrolment_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_assignments` ADD COLUMN `pending_enrolment_at` DATETIME NULL AFTER `accepted_at`;'],
                ['name' => 'accepted_final_fee', 'expected_type' => 'tinyint(1)', 'sql_add' => 'ALTER TABLE `crm_coupon_assignments` ADD COLUMN `accepted_final_fee` TINYINT(1) NOT NULL DEFAULT 0 AFTER `fee_adjustment_applied`;'],
                ['name' => 'reversed_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_assignments` ADD COLUMN `reversed_at` DATETIME NULL AFTER `reversed_by_admin_id`;'],
                ['name' => 'student_consent_ip', 'expected_type' => 'varchar(45)'],
                ['name' => 'student_user_agent', 'expected_type' => 'varchar(255)'],
            ],
            'crm_referral_attributions' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'referral_profile_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'referral_code', 'expected_type' => 'varchar(48)'],
                ['name' => 'status', 'expected_type' => "enum('Enquired','Converted','Enrolled','Confirmed','Cancelled')"],
            ],
            'crm_coupon_audit_logs' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'coupon_id', 'expected_type' => 'bigint unsigned'],
                ['name' => 'invitation_id', 'expected_type' => 'bigint unsigned', 'sql_add' => 'ALTER TABLE `crm_coupon_audit_logs` ADD COLUMN `invitation_id` BIGINT UNSIGNED NULL AFTER `assignment_id`;'],
                ['name' => 'action', 'expected_type' => 'varchar(80)'],
            ],
            'crm_coupon_invitations' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'token_hash', 'expected_type' => 'char(64) UNIQUE'],
                ['name' => 'coupon_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'enquiry_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'mobile_number', 'expected_type' => 'varchar(20)'],
                ['name' => 'status', 'expected_type' => 'enum(...)'],
                ['name' => 'discount_applied', 'expected_type' => 'tinyint(1)', 'sql_add' => 'ALTER TABLE `crm_coupon_invitations` ADD COLUMN `discount_applied` TINYINT(1) NOT NULL DEFAULT 0 AFTER `final_payable_snapshot`;'],
                ['name' => 'removed_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_invitations` ADD COLUMN `removed_at` DATETIME NULL AFTER `applied_at`;'],
                ['name' => 'pending_enrolment_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_invitations` ADD COLUMN `pending_enrolment_at` DATETIME NULL AFTER `accepted_at`;'],
                ['name' => 'application_submitted_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_invitations` ADD COLUMN `application_submitted_at` DATETIME NULL AFTER `pending_enrolment_at`;'],
                ['name' => 'reversed_at', 'expected_type' => 'datetime NULL', 'sql_add' => 'ALTER TABLE `crm_coupon_invitations` ADD COLUMN `reversed_at` DATETIME NULL AFTER `reversed_by_admin_id`;'],
                ['name' => 'expires_at', 'expected_type' => 'datetime'],
            ],
            'crm_referral_visits' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'referral_profile_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'referral_code', 'expected_type' => 'varchar(48)'],
                ['name' => 'visitor_hash', 'expected_type' => 'char(64)'],
                ['name' => 'created_at', 'expected_type' => 'datetime'],
            ],
            'crm_enquiry_assignments' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'enquiry_id', 'expected_type' => 'bigint unsigned FK'],
                ['name' => 'previous_counsellor_admin_id', 'expected_type' => 'int unsigned NULL', 'sql_add' => 'ALTER TABLE `crm_enquiry_assignments` ADD COLUMN `previous_counsellor_admin_id` INT UNSIGNED NULL AFTER `enquiry_id`;'],
                ['name' => 'counsellor_admin_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'assignment_type', 'expected_type' => "enum('assign','reassign','bulk_assign')", 'sql_add' => "ALTER TABLE `crm_enquiry_assignments` ADD COLUMN `assignment_type` ENUM('assign','reassign','bulk_assign') NOT NULL DEFAULT 'assign' AFTER `assigned_by_admin_id`;"],
                ['name' => 'assignment_date', 'expected_type' => 'date NULL', 'sql_add' => 'ALTER TABLE `crm_enquiry_assignments` ADD COLUMN `assignment_date` DATE NULL AFTER `assignment_type`;'],
                ['name' => 'assigned_at', 'expected_type' => 'datetime'],
            ],
            'crm_staff_targets' => [
                ['name' => 'id', 'expected_type' => 'bigint unsigned PK'],
                ['name' => 'admin_id', 'expected_type' => 'int unsigned FK'],
                ['name' => 'period_type', 'expected_type' => "enum('monthly','custom')"],
                ['name' => 'period_label', 'expected_type' => 'varchar(80)'],
                ['name' => 'start_date', 'expected_type' => 'date'],
                ['name' => 'end_date', 'expected_type' => 'date'],
                ['name' => 'is_enabled', 'expected_type' => 'tinyint(1)'],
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
            ['table' => 'crm_enrolments', 'name' => 'idx_crm_enrol_status', 'columns' => ['enrolment_status'], 'sql' => 'ALTER TABLE `crm_enrolments` ADD INDEX `idx_crm_enrol_status` (`enrolment_status`);'],
            ['table' => 'crm_payments', 'name' => 'idx_crm_pay_sf', 'columns' => ['student_fee_id'], 'sql' => 'ALTER TABLE `crm_payments` ADD INDEX `idx_crm_pay_sf` (`student_fee_id`);'],
            ['table' => 'crm_audit_logs', 'name' => 'idx_crm_audit_module_rec', 'columns' => ['module', 'record_id'], 'sql' => 'ALTER TABLE `crm_audit_logs` ADD INDEX `idx_crm_audit_module_rec` (`module`, `record_id`);'],
            ['table' => 'crm_coupon_invitations', 'name' => 'idx_crm_ci_coupon_status', 'columns' => ['coupon_id', 'status'], 'sql' => 'ALTER TABLE `crm_coupon_invitations` ADD INDEX `idx_crm_ci_coupon_status` (`coupon_id`, `status`);'],
            ['table' => 'crm_coupon_invitations', 'name' => 'idx_crm_ci_enquiry', 'columns' => ['enquiry_id'], 'sql' => 'ALTER TABLE `crm_coupon_invitations` ADD INDEX `idx_crm_ci_enquiry` (`enquiry_id`);'],
            ['table' => 'crm_enquiry_assignments', 'name' => 'idx_crm_ea_counsellor_at', 'columns' => ['counsellor_admin_id', 'assigned_at'], 'sql' => 'ALTER TABLE `crm_enquiry_assignments` ADD INDEX `idx_crm_ea_counsellor_at` (`counsellor_admin_id`, `assigned_at`);'],
            ['table' => 'crm_enquiries', 'name' => 'idx_crm_enq_assigned_status', 'columns' => ['assigned_counsellor_id', 'status_name', 'created_at'], 'sql' => 'ALTER TABLE `crm_enquiries` ADD INDEX `idx_crm_enq_assigned_status` (`assigned_counsellor_id`, `status_name`, `created_at`);'],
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
            ['table' => 'crm_enrolment_documents', 'column' => 'enrolment_id', 'ref_table' => 'crm_enrolments', 'ref_column' => 'id'],
            ['table' => 'crm_fee_structures', 'column' => 'course_id', 'ref_table' => 'crm_courses', 'ref_column' => 'id'],
            ['table' => 'crm_student_fees', 'column' => 'enrolment_id', 'ref_table' => 'crm_enrolments', 'ref_column' => 'id'],
            ['table' => 'crm_fee_installments', 'column' => 'student_fee_id', 'ref_table' => 'crm_student_fees', 'ref_column' => 'id'],
            ['table' => 'crm_payments', 'column' => 'student_fee_id', 'ref_table' => 'crm_student_fees', 'ref_column' => 'id'],
        ];
    }

    public static function getAllRequiredTables(): array
    {
        return array_values(array_merge(self::CORE_TABLES, self::ADVANCED_TABLES, self::ENROLMENT_FEE_TABLES, self::STUDENT_PORTAL_TABLES, self::COUPON_REFERRAL_TABLES, self::STAFF_PROFILE_TABLES));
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
     * Match a MariaDB/MySQL GRANT schema pattern against the actual active database name.
     *
     * Handles all valid Hostinger & MariaDB grant formats:
     * - Escaped underscores in database names: `u732498060\_enroll` -> matches `u732498060_enroll`
     * - Literal database names: `u732498060_enroll` -> matches `u732498060_enroll`
     * - Escaped percent signs: `db\%name` -> matches `db%name`
     * - Wildcard database patterns: `u732498060\_%` -> matches `u732498060_enroll`
     * - Global wildcard: `*`
     */
    public static function matchMariaDbSchemaPattern(string $pattern, string $activeDb): bool
    {
        $pattern = trim($pattern);
        $activeDb = trim($activeDb);
        if ($pattern === '*') {
            return true;
        }
        if ($activeDb === '' || $pattern === '') {
            return false;
        }

        // Convert MariaDB GRANT schema LIKE pattern into an anchored case-insensitive regex.
        // Backslash escapes `_`, `%`, and `\` as literal characters; unescaped `%` and `_` are SQL wildcards.
        $len = strlen($pattern);
        $regex = '/^';
        for ($i = 0; $i < $len; $i++) {
            $ch = $pattern[$i];
            if ($ch === '\\' && $i + 1 < $len) {
                $next = $pattern[$i + 1];
                $regex .= preg_quote($next, '/');
                $i++;
            } elseif ($ch === '%') {
                $regex .= '.*';
            } elseif ($ch === '_') {
                $regex .= '.';
            } else {
                $regex .= preg_quote($ch, '/');
            }
        }
        $regex .= '$/i';

        return preg_match($regex, $activeDb) === 1;
    }

    /**
     * Unquote a MySQL/MariaDB identifier (backticks, double quotes, or single quotes) while preserving backslash escapes inside it.
     */
    private static function unquoteIdentifier(string $ident): string
    {
        $ident = trim($ident);
        if (strlen($ident) >= 2) {
            if ($ident[0] === '`' && $ident[strlen($ident) - 1] === '`') {
                return str_replace('``', '`', substr($ident, 1, -1));
            }
            if ($ident[0] === '"' && $ident[strlen($ident) - 1] === '"') {
                return str_replace('""', '"', substr($ident, 1, -1));
            }
            if ($ident[0] === "'" && $ident[strlen($ident) - 1] === "'") {
                return str_replace("''", "'", substr($ident, 1, -1));
            }
        }
        return $ident;
    }

    /**
     * Redact any password hashes or auth strings from SHOW GRANTS lines before returning diagnostics JSON.
     */
    public static function sanitizeGrantLine(string $grantLine): string
    {
        $sanitized = preg_replace(
            '/\bIDENTIFIED\s+BY\s+(?:PASSWORD\s+)?([\'"])(?:\\\\.|(?!\1).)*\1/i',
            'IDENTIFIED BY [REDACTED]',
            $grantLine
        );
        $sanitized = preg_replace(
            '/\bIDENTIFIED\s+VIA\s+.+?(\s+WITH\b|\s+REQUIRE\b|$)/i',
            'IDENTIFIED VIA [REDACTED]$1',
            (string)$sanitized
        );
        return trim((string)$sanitized);
    }

    /**
     * Parse a single MariaDB/MySQL SHOW GRANTS line and extract privileges that apply to $activeDb.
     *
     * @return array{matched:bool, scope:string, schema_pattern:string, object_pattern:string, privileges:string[], applies:bool}
     */
    public static function parseGrantLine(string $grantLine, string $activeDb): array
    {
        $line = trim($grantLine);
        if (
            !preg_match(
                '/^GRANT\s+(.+?)\s+ON\s+(?:(?:FUNCTION|PROCEDURE)\s+)?(`(?:``|[^`])+`|"(?:""|[^"])+"|\'(?:\'\'|[^\'])+\'|[^.\s]+)\.(`(?:``|[^`])+`|"(?:""|[^"])+"|\'(?:\'\'|[^\'])+\'|[^\s]+)\s+TO\s+/i',
                $line,
                $m
            )
        ) {
            return [
                'matched' => false,
                'scope' => 'other',
                'schema_pattern' => '',
                'object_pattern' => '',
                'privileges' => [],
                'applies' => false,
            ];
        }

        $privListRaw = strtoupper(trim($m[1]));
        $schemaPattern = self::unquoteIdentifier($m[2]);
        $objectPattern = self::unquoteIdentifier($m[3]);

        // Only database-wide (`db`.*) or global (*.*) grants cover all tables and migrations cleanly.
        $isGlobal = ($schemaPattern === '*' && $objectPattern === '*');
        $isDbScoped = ($objectPattern === '*') && self::matchMariaDbSchemaPattern($schemaPattern, $activeDb);
        $applies = $isGlobal || $isDbScoped;
        $scope = $isGlobal ? 'global' : ($isDbScoped ? 'database' : 'other');

        $privileges = [];
        if ($applies) {
            // Split privilege list while ignoring commas inside optional column lists like UPDATE (col1, col2)
            $parts = preg_split('/,(?![^(]*\))/', $privListRaw) ?: [];
            foreach ($parts as $part) {
                $clean = trim((string)preg_replace('/\s*\([^)]*\)/', '', $part));
                $clean = (string)preg_replace('/\s+/', ' ', $clean);
                if ($clean === '' || $clean === 'USAGE') {
                    continue;
                }
                if ($clean === 'ALL PRIVILEGES' || $clean === 'ALL') {
                    foreach (self::REQUIRED_PRIVILEGES as $req) {
                        $privileges[$req] = true;
                    }
                    $privileges['ALL PRIVILEGES'] = true;
                } else {
                    $privileges[$clean] = true;
                }
            }
        }

        return [
            'matched' => true,
            'scope' => $scope,
            'schema_pattern' => $schemaPattern,
            'object_pattern' => $objectPattern,
            'privileges' => array_keys($privileges),
            'applies' => $applies,
        ];
    }

    /**
     * Safe, strictly non-destructive transactional probe for Runtime DML privileges (SELECT, INSERT, UPDATE, DELETE).
     *
     * - Operates ONLY on `crm_database_diagnostics` (or a session-scoped temporary table if not present).
     * - Wraps INSERT -> SELECT -> UPDATE -> DELETE inside BEGIN ... ROLLBACK so zero rows are ever committed.
     * - Never touches existing business, enquiry, admin, course, or payment tables.
     * - Never executes GRANT or DDL mutations on real tables.
     */
    private static function runSafeRuntimePrivilegeProbe(PDO $pdo): array
    {
        $result = [
            'executed' => false,
            'target' => null,
            'used_temporary_table' => false,
            'privileges' => [
                'SELECT' => false,
                'INSERT' => false,
                'UPDATE' => false,
                'DELETE' => false,
            ],
            'errors' => [],
            'rolled_back' => false,
        ];

        // 1. Safe SELECT probe (read-only)
        try {
            $one = (int)$pdo->query("SELECT 1")->fetchColumn();
            $tblCount = (int)$pdo->query(
                "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()"
            )->fetchColumn();
            if ($one === 1 && $tblCount >= 0) {
                $result['privileges']['SELECT'] = true;
            }
        } catch (Throwable $e) {
            $result['errors']['SELECT'] = $e->getMessage();
        }

        // Determine safe diagnostic table (never a business table)
        $diagTableUsable = false;
        try {
            $colStmt = $pdo->prepare(
                "SELECT COUNT(*)
                 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE()
                   AND TABLE_NAME = :tbl
                   AND COLUMN_NAME IN ('test_token', 'payload')"
            );
            $colStmt->execute([':tbl' => 'crm_database_diagnostics']);
            $diagTableUsable = ((int)$colStmt->fetchColumn() === 2);
        } catch (Throwable $e) {
            $diagTableUsable = false;
        }

        $targetTable = 'crm_database_diagnostics';
        $tmpTable = 'crm_priv_probe_tmp';

        if (!$diagTableUsable) {
            try {
                $pdo->exec(
                    "CREATE TEMPORARY TABLE `{$tmpTable}` (
                        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                        test_token VARCHAR(120) NOT NULL UNIQUE,
                        payload VARCHAR(255) NOT NULL,
                        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
                );
                $targetTable = $tmpTable;
                $result['used_temporary_table'] = true;
            } catch (Throwable $e) {
                $result['errors']['probe_setup'] = 'Diagnostic table crm_database_diagnostics not available and temporary table probe failed: ' . $e->getMessage();
                return $result;
            }
        }

        $result['target'] = $targetTable;
        $result['executed'] = true;

        $token = 'priv-' . date('YmdHis') . '-' . bin2hex(random_bytes(8));
        $payloadInitial = 'PRIV_PROBE_INIT_' . bin2hex(random_bytes(4));
        $payloadUpdated = 'PRIV_PROBE_UPD_' . bin2hex(random_bytes(4));

        $inTx = false;
        try {
            $pdo->beginTransaction();
            $inTx = true;

            // INSERT probe
            try {
                $ins = $pdo->prepare(
                    "INSERT INTO `{$targetTable}` (test_token, payload) VALUES (:token, :payload)"
                );
                $ins->execute([':token' => $token, ':payload' => $payloadInitial]);
                $result['privileges']['INSERT'] = true;
            } catch (Throwable $e) {
                $result['errors']['INSERT'] = $e->getMessage();
            }

            // SELECT readback probe on the inserted diagnostic row
            if ($result['privileges']['INSERT']) {
                try {
                    $sel = $pdo->prepare(
                        "SELECT payload FROM `{$targetTable}` WHERE test_token = :token LIMIT 1"
                    );
                    $sel->execute([':token' => $token]);
                    $stored = (string)$sel->fetchColumn();
                    if (hash_equals($payloadInitial, $stored)) {
                        $result['privileges']['SELECT'] = true;
                    }
                } catch (Throwable $e) {
                    $result['errors']['SELECT'] = $e->getMessage();
                }

                // UPDATE probe
                try {
                    $upd = $pdo->prepare(
                        "UPDATE `{$targetTable}` SET payload = :payload WHERE test_token = :token"
                    );
                    $upd->execute([':payload' => $payloadUpdated, ':token' => $token]);

                    $selUpd = $pdo->prepare(
                        "SELECT payload FROM `{$targetTable}` WHERE test_token = :token LIMIT 1"
                    );
                    $selUpd->execute([':token' => $token]);
                    if (hash_equals($payloadUpdated, (string)$selUpd->fetchColumn())) {
                        $result['privileges']['UPDATE'] = true;
                    }
                } catch (Throwable $e) {
                    $result['errors']['UPDATE'] = $e->getMessage();
                }

                // DELETE probe
                try {
                    $del = $pdo->prepare(
                        "DELETE FROM `{$targetTable}` WHERE test_token = :token"
                    );
                    $del->execute([':token' => $token]);
                    $result['privileges']['DELETE'] = ($del->rowCount() >= 1);
                } catch (Throwable $e) {
                    $result['errors']['DELETE'] = $e->getMessage();
                }
            }
        } finally {
            if ($inTx && $pdo->inTransaction()) {
                $pdo->rollBack();
                $result['rolled_back'] = true;
            }
            if ($result['used_temporary_table']) {
                try {
                    $pdo->exec("DROP TEMPORARY TABLE IF EXISTS `{$tmpTable}`");
                } catch (Throwable $ignored) {
                    // Session cleanup automatically removes temporary tables
                }
            }
        }

        return $result;
    }

    /**
     * Build Hostinger hPanel instructions for exact missing database-scoped privileges.
     * Never executes GRANT statements and never recommends global privileges.
     */
    private static function buildHostingerInstructions(string $activeDb, string $currentUser, array $missingRuntime, array $missingMigration): array
    {
        $allMissing = array_values(array_unique(array_merge($missingRuntime, $missingMigration)));
        if (empty($allMissing)) {
            return [];
        }
        $dbLabel = $activeDb !== '' ? $activeDb : 'u732498060_enroll';
        $userLabel = $currentUser !== '' ? $currentUser : 'configured CRM database user';

        $steps = [
            "1. Sign in to Hostinger hPanel → Databases → Management.",
            "2. Locate database `{$dbLabel}` and assigned user `{$userLabel}`.",
            "3. Open the user's actions menu (⋮) → Change Permissions.",
        ];
        if (!empty($missingRuntime)) {
            $steps[] = "4. Under Data (Runtime) permissions for `{$dbLabel}`, enable: " . implode(', ', $missingRuntime) . ".";
        }
        if (!empty($missingMigration)) {
            $stepNum = !empty($missingRuntime) ? 5 : 4;
            $steps[] = "{$stepNum}. Under Structure (Migration) permissions for `{$dbLabel}`, enable: " . implode(', ', $missingMigration) . ".";
        }
        $steps[] = "Save changes and re-run diagnostics. Do NOT grant unnecessary global (*.*) privileges.";

        return $steps;
    }

    /**
     * Inspect current database user's granted privileges with full Hostinger/MariaDB support.
     *
     * - Retrieves actual DATABASE(), CURRENT_USER(), and USER().
     * - Parses SHOW GRANTS FOR CURRENT_USER() accurately (handling MariaDB backslash-escaped underscores like `u732498060\_enroll`.*, wildcards, and active roles).
     * - Cross-checks INFORMATION_SCHEMA.SCHEMA_PRIVILEGES & USER_PRIVILEGES.
     * - Runs a safe, rollback-only runtime probe for SELECT, INSERT, UPDATE, DELETE on crm_database_diagnostics.
     * - Separates Runtime permissions (SELECT, INSERT, UPDATE, DELETE) from Migration permissions (CREATE, ALTER, INDEX).
     * - Never executes GRANT statements and never requests global privileges.
     */
    public static function inspectPrivileges(PDO $pdo): array
    {
        $activeDb = '';
        $currentUser = '';
        $sessionUser = '';
        $activeRole = '';
        $sanitizedGrants = [];
        $parsedGrants = [];

        $fromShowGrants = [];
        $fromSchemaPrivs = [];
        $grantErrors = [];

        try {
            $ctx = $pdo->query(
                "SELECT DATABASE() AS active_db, CURRENT_USER() AS current_account, USER() AS session_account"
            )->fetch();
            $activeDb = (string)($ctx['active_db'] ?? '');
            $currentUser = (string)($ctx['current_account'] ?? '');
            $sessionUser = (string)($ctx['session_account'] ?? '');
        } catch (Throwable $e) {
            $grantErrors[] = 'Context query failed: ' . $e->getMessage();
        }

        // Optional MariaDB active role check (safe on MySQL & MariaDB)
        try {
            $roleVal = $pdo->query("SELECT CURRENT_ROLE()")->fetchColumn();
            if (is_string($roleVal) && $roleVal !== '' && strtoupper($roleVal) !== 'NONE') {
                $activeRole = $roleVal;
            }
        } catch (Throwable $ignored) {
            // Older MySQL versions without roles simply skip
        }

        // 1. Retrieve and parse SHOW GRANTS FOR CURRENT_USER() and SHOW GRANTS (captures active MariaDB roles too)
        $grantLinesRaw = [];
        $seenGrantLines = [];
        foreach (['SHOW GRANTS FOR CURRENT_USER()', 'SHOW GRANTS'] as $grantSql) {
            try {
                $stmt = $pdo->query($grantSql);
                $rows = $stmt ? $stmt->fetchAll(PDO::FETCH_COLUMN) : [];
                foreach ($rows as $line) {
                    $grantLine = trim((string)$line);
                    if ($grantLine !== '' && !isset($seenGrantLines[$grantLine])) {
                        $seenGrantLines[$grantLine] = true;
                        $grantLinesRaw[] = $grantLine;
                    }
                }
            } catch (Throwable $e) {
                $grantErrors[] = $grantSql . ' failed: ' . $e->getMessage();
            }
        }

        foreach ($grantLinesRaw as $grantLine) {
            $sanitized = self::sanitizeGrantLine($grantLine);
            $sanitizedGrants[] = $sanitized;

            $parsed = self::parseGrantLine($grantLine, $activeDb);
            $parsedGrants[] = [
                'grant' => $sanitized,
                'scope' => $parsed['scope'],
                'schema_pattern' => $parsed['schema_pattern'],
                'applies' => $parsed['applies'],
                'privileges' => $parsed['privileges'],
            ];

            if ($parsed['applies']) {
                foreach ($parsed['privileges'] as $p) {
                    $fromShowGrants[$p] = true;
                }
            }
        }

        // 2. Cross-check INFORMATION_SCHEMA.SCHEMA_PRIVILEGES (database-scoped)
        try {
            $spStmt = $pdo->query("SELECT TABLE_SCHEMA, PRIVILEGE_TYPE FROM information_schema.SCHEMA_PRIVILEGES");
            $spRows = $spStmt ? $spStmt->fetchAll() : [];
            foreach ($spRows as $row) {
                $schemaPat = (string)($row['TABLE_SCHEMA'] ?? '');
                $privType = strtoupper(trim((string)($row['PRIVILEGE_TYPE'] ?? '')));
                if ($privType !== '' && self::matchMariaDbSchemaPattern($schemaPat, $activeDb)) {
                    if ($privType === 'ALL PRIVILEGES' || $privType === 'ALL') {
                        foreach (self::REQUIRED_PRIVILEGES as $req) {
                            $fromSchemaPrivs[$req] = true;
                        }
                    } else {
                        $fromSchemaPrivs[$privType] = true;
                    }
                }
            }
        } catch (Throwable $e) {
            $grantErrors[] = 'INFORMATION_SCHEMA.SCHEMA_PRIVILEGES check skipped: ' . $e->getMessage();
        }

        // 3. Cross-check INFORMATION_SCHEMA.USER_PRIVILEGES (only if user happens to hold server-level privileges)
        try {
            $upStmt = $pdo->query("SELECT PRIVILEGE_TYPE FROM information_schema.USER_PRIVILEGES");
            $upRows = $upStmt ? $upStmt->fetchAll(PDO::FETCH_COLUMN) : [];
            foreach ($upRows as $rawPriv) {
                $privType = strtoupper(trim((string)$rawPriv));
                if ($privType === '' || $privType === 'USAGE') {
                    continue;
                }
                if ($privType === 'ALL PRIVILEGES' || $privType === 'ALL') {
                    foreach (self::REQUIRED_PRIVILEGES as $req) {
                        $fromSchemaPrivs[$req] = true;
                    }
                } else {
                    $fromSchemaPrivs[$privType] = true;
                }
            }
        } catch (Throwable $ignored) {
            // Optional fallback only
        }

        // 4. Safe, non-destructive rollback-only live verification of Runtime DML privileges
        $runtimeProbe = self::runSafeRuntimePrivilegeProbe($pdo);

        // Build per-privilege verification details separately for Runtime vs Migration
        $privStatusFlat = [];
        $runtimeDetails = [];
        $missingRuntime = [];
        $runtimeIssues = [];

        foreach (self::RUNTIME_PRIVILEGES as $priv) {
            $byGrant = !empty($fromShowGrants[$priv]);
            $bySchemaInfo = !empty($fromSchemaPrivs[$priv]);
            $byLiveProbe = !empty($runtimeProbe['privileges'][$priv]);
            $probeError = $runtimeProbe['errors'][$priv] ?? null;

            // If live rollback probe ran against a real table and explicitly failed with Access Denied (1142),
            // never falsely claim PASS. Otherwise, pass if verified by grant/INFORMATION_SCHEMA OR live rollback probe.
            $liveAccessDenied = is_string($probeError) && (
                str_contains($probeError, '1142')
                || stripos($probeError, 'command denied') !== false
                || stripos($probeError, 'access denied') !== false
            );

            $verified = !$liveAccessDenied && ($byGrant || $bySchemaInfo || $byLiveProbe);

            $methods = [];
            if ($byGrant) {
                $methods[] = 'SHOW GRANTS';
            }
            if ($bySchemaInfo) {
                $methods[] = 'INFORMATION_SCHEMA';
            }
            if ($byLiveProbe) {
                $methods[] = $runtimeProbe['used_temporary_table']
                    ? 'Rollback Probe (Temp Table)'
                    : 'Rollback Probe (crm_database_diagnostics)';
            }

            $privStatusFlat[$priv] = $verified;
            $runtimeDetails[$priv] = [
                'granted' => $verified,
                'verified_by_grant' => $byGrant,
                'verified_by_schema_privileges' => $bySchemaInfo,
                'verified_by_live_test' => $byLiveProbe,
                'verification_method' => !empty($methods) ? implode(' + ', $methods) : 'Unverified',
                'probe_error' => $probeError,
            ];

            if (!$verified) {
                $missingRuntime[] = $priv;
                $runtimeIssues[] = [
                    'table' => $activeDb !== '' ? "{$activeDb}.*" : '(database)',
                    'missing' => "Runtime Privilege: {$priv}",
                    'expected' => "{$priv} granted on `{$activeDb}`.* for {$currentUser}",
                    'actual' => $probeError
                        ? "Denied during safe rollback probe: {$probeError}"
                        : 'Not granted in SHOW GRANTS, INFORMATION_SCHEMA.SCHEMA_PRIVILEGES, or rollback probe',
                    'recommended_action' => sprintf(
                        "Hostinger hPanel → Databases → Management → `%s` → user `%s` → Change Permissions → enable `%s` (database-scoped only).",
                        $activeDb !== '' ? $activeDb : 'u732498060_enroll',
                        $currentUser !== '' ? $currentUser : 'u732498060_enadmin',
                        $priv
                    ),
                ];
            }
        }

        $migrationDetails = [];
        $missingMigration = [];
        $migrationIssues = [];

        foreach (self::MIGRATION_PRIVILEGES as $priv) {
            $byGrant = !empty($fromShowGrants[$priv]);
            $bySchemaInfo = !empty($fromSchemaPrivs[$priv]);
            // Migration DDL privileges are verified strictly from SHOW GRANTS + INFORMATION_SCHEMA
            // (we never execute CREATE/ALTER/INDEX mutations on live tables during diagnostics).
            $verified = $byGrant || $bySchemaInfo;

            $methods = [];
            if ($byGrant) {
                $methods[] = 'SHOW GRANTS';
            }
            if ($bySchemaInfo) {
                $methods[] = 'INFORMATION_SCHEMA';
            }

            $privStatusFlat[$priv] = $verified;
            $migrationDetails[$priv] = [
                'granted' => $verified,
                'verified_by_grant' => $byGrant,
                'verified_by_schema_privileges' => $bySchemaInfo,
                'verified_by_live_test' => false,
                'verification_method' => !empty($methods) ? implode(' + ', $methods) : 'Not found in grants',
            ];

            if (!$verified) {
                $missingMigration[] = $priv;
                $migrationIssues[] = [
                    'table' => $activeDb !== '' ? "{$activeDb}.*" : '(database)',
                    'missing' => "Migration Privilege: {$priv}",
                    'expected' => "{$priv} granted on `{$activeDb}`.* for {$currentUser}",
                    'actual' => 'Not granted in SHOW GRANTS FOR CURRENT_USER() or INFORMATION_SCHEMA.SCHEMA_PRIVILEGES',
                    'recommended_action' => sprintf(
                        "Hostinger hPanel → Databases → Management → `%s` → user `%s` → Change Permissions → enable `%s` under Structure privileges (database-scoped only).",
                        $activeDb !== '' ? $activeDb : 'u732498060_enroll',
                        $currentUser !== '' ? $currentUser : 'u732498060_enadmin',
                        $priv
                    ),
                ];
            }
        }

        $runtimePass = empty($missingRuntime);
        $migrationPass = empty($missingMigration);
        $allMissing = array_merge($missingRuntime, $missingMigration);
        $allPass = $runtimePass && $migrationPass;
        $hpanelInstructions = self::buildHostingerInstructions($activeDb, $currentUser, $missingRuntime, $missingMigration);

        $runtimeResult = [
            'pass' => $runtimePass,
            'status' => $runtimePass ? 'PASS' : 'FAIL',
            'required' => self::RUNTIME_PRIVILEGES,
            'granted' => array_values(array_diff(self::RUNTIME_PRIVILEGES, $missingRuntime)),
            'missing' => $missingRuntime,
            'privileges' => $runtimeDetails,
            'live_probe' => [
                'executed' => $runtimeProbe['executed'],
                'target' => $runtimeProbe['target'],
                'rolled_back' => $runtimeProbe['rolled_back'],
                'used_temporary_table' => $runtimeProbe['used_temporary_table'],
            ],
            'detail' => $runtimePass
                ? sprintf(
                    'All 4 runtime privileges verified on `%s` for %s (%s). Safe rollback probe verified %d/4 DML operations with 0 committed rows.',
                    $activeDb,
                    $currentUser ?: 'current user',
                    implode(', ', self::RUNTIME_PRIVILEGES),
                    count(array_filter($runtimeProbe['privileges']))
                )
                : sprintf(
                    'Missing runtime privilege(s) on `%s` for %s: %s',
                    $activeDb,
                    $currentUser ?: 'current user',
                    implode(', ', $missingRuntime)
                ),
            'issues' => $runtimeIssues,
        ];

        $migrationResult = [
            'pass' => $migrationPass,
            'status' => $migrationPass ? 'PASS' : 'FAIL',
            'required' => self::MIGRATION_PRIVILEGES,
            'granted' => array_values(array_diff(self::MIGRATION_PRIVILEGES, $missingMigration)),
            'missing' => $missingMigration,
            'privileges' => $migrationDetails,
            'detail' => $migrationPass
                ? sprintf(
                    'All 3 migration privileges verified on `%s` for %s (%s) via database-scoped grants.',
                    $activeDb,
                    $currentUser ?: 'current user',
                    implode(', ', self::MIGRATION_PRIVILEGES)
                )
                : sprintf(
                    'Missing migration privilege(s) on `%s` for %s: %s (CRM runtime can still operate if runtime privileges pass, but schema migrations require these).',
                    $activeDb,
                    $currentUser ?: 'current user',
                    implode(', ', $missingMigration)
                ),
            'issues' => $migrationIssues,
        ];

        return [
            'pass' => $allPass,
            'checked' => true,
            'database' => $activeDb,
            'current_user' => $currentUser,
            'session_user' => $sessionUser,
            'active_role' => $activeRole !== '' ? $activeRole : null,
            'privileges' => $privStatusFlat,
            'missing' => $allMissing,
            'runtime_permissions' => $runtimeResult,
            'migration_permissions' => $migrationResult,
            'raw_grants_sanitized' => $sanitizedGrants,
            'parsed_grants' => $parsedGrants,
            'grant_warnings' => $grantErrors,
            'hpanel_instructions' => $hpanelInstructions,
            'detail' => $allPass
                ? sprintf(
                    'Verified all 4 runtime (%s) and 3 migration (%s) database-scoped privileges on `%s` for %s.',
                    implode(', ', self::RUNTIME_PRIVILEGES),
                    implode(', ', self::MIGRATION_PRIVILEGES),
                    $activeDb,
                    $currentUser ?: 'current user'
                )
                : sprintf(
                    'Runtime: %s | Migration: %s — Missing: %s',
                    $runtimePass ? 'PASS' : 'FAIL',
                    $migrationPass ? 'PASS' : 'FAIL',
                    implode(', ', $allMissing)
                ),
            'issues' => array_merge($runtimeIssues, $migrationIssues),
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

        $missingEnrolmentFeeTables = [];
        foreach (self::ENROLMENT_FEE_TABLES as $tbl) {
            $exists = isset($tableLookup[$tbl]);
            $tableInventory[] = [
                'table' => $tbl,
                'group' => 'enrolment_fees',
                'exists' => $exists,
                'engine' => $exists ? $tableMeta[$tbl]['engine'] : null,
                'column_count' => isset($columnsByTable[$tbl]) ? count($columnsByTable[$tbl]) : 0,
                'index_count' => isset($indexesByTable[$tbl]) ? count($indexesByTable[$tbl]) : 0,
            ];
            if (!$exists) {
                $missingEnrolmentFeeTables[] = $tbl;
                $tableIssues[] = [
                    'table' => $tbl,
                    'missing' => "Table `{$tbl}`",
                    'expected' => 'InnoDB utf8mb4 enrolment/fee/RBAC CRM table (v2026_12_16_0008)',
                    'actual' => 'Table does not exist in database',
                    'recommended_action' => 'Run additive migration v2026_12_16_0008 (CREATE TABLE IF NOT EXISTS).',
                ];
            }
        }

        foreach (self::STUDENT_PORTAL_TABLES as $tbl) {
            $exists = isset($tableLookup[$tbl]);
            $tableInventory[] = [
                'table' => $tbl,
                'group' => 'student_portal',
                'exists' => $exists,
                'engine' => $exists ? $tableMeta[$tbl]['engine'] : null,
                'column_count' => isset($columnsByTable[$tbl]) ? count($columnsByTable[$tbl]) : 0,
                'index_count' => isset($indexesByTable[$tbl]) ? count($indexesByTable[$tbl]) : 0,
            ];
            if (!$exists) {
                $missingEnrolmentFeeTables[] = $tbl;
                $tableIssues[] = [
                    'table' => $tbl,
                    'missing' => "Table `{$tbl}`",
                    'expected' => 'InnoDB utf8mb4 student information portal table (v2026_12_16_0011)',
                    'actual' => 'Table does not exist in database',
                    'recommended_action' => 'Run additive migration v2026_12_16_0011 (CREATE TABLE IF NOT EXISTS).',
                ];
            }
        }

        foreach (self::COUPON_REFERRAL_TABLES as $tbl) {
            $exists = isset($tableLookup[$tbl]);
            $tableInventory[] = [
                'table' => $tbl,
                'group' => 'coupon_referral',
                'exists' => $exists,
                'engine' => $exists ? $tableMeta[$tbl]['engine'] : null,
                'column_count' => isset($columnsByTable[$tbl]) ? count($columnsByTable[$tbl]) : 0,
                'index_count' => isset($indexesByTable[$tbl]) ? count($indexesByTable[$tbl]) : 0,
            ];
            if (!$exists) {
                $missingEnrolmentFeeTables[] = $tbl;
                $tableIssues[] = [
                    'table' => $tbl,
                    'missing' => "Table `{$tbl}`",
                    'expected' => 'InnoDB utf8mb4 coupon/referral table (v2026_12_16_0012)',
                    'actual' => 'Table does not exist in database',
                    'recommended_action' => 'Run additive migration v2026_12_16_0012 (CREATE TABLE IF NOT EXISTS).',
                ];
            }
        }

        foreach (self::STAFF_PROFILE_TABLES as $tbl) {
            $exists = isset($tableLookup[$tbl]);
            $tableInventory[] = [
                'table' => $tbl,
                'group' => 'staff_profiles',
                'exists' => $exists,
                'engine' => $exists ? $tableMeta[$tbl]['engine'] : null,
                'column_count' => isset($columnsByTable[$tbl]) ? count($columnsByTable[$tbl]) : 0,
                'index_count' => isset($indexesByTable[$tbl]) ? count($indexesByTable[$tbl]) : 0,
            ];
            if (!$exists) {
                $missingEnrolmentFeeTables[] = $tbl;
                $tableIssues[] = [
                    'table' => $tbl,
                    'missing' => "Table `{$tbl}`",
                    'expected' => 'InnoDB utf8mb4 staff performance target table (v2026_12_18_0016)',
                    'actual' => 'Table does not exist in database',
                    'recommended_action' => 'Run additive migration v2026_12_18_0016 (CREATE TABLE IF NOT EXISTS).',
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
            'missing_tables' => array_merge($missingCoreTables, $missingAdvancedTables, $missingEnrolmentFeeTables),
            'missing_core_tables' => $missingCoreTables,
            'missing_advanced_tables' => $missingAdvancedTables,
            'missing_enrolment_fee_tables' => $missingEnrolmentFeeTables,
            'missing_columns' => $missingColumns,
            'missing_indexes' => $missingIndexes,
            'missing_foreign_keys' => $missingForeignKeys,
            'matched_aliases' => $matchedAliases,
            'table_issues' => $tableIssues,
            'column_issues' => $columnIssues,
            'index_issues' => $indexIssues,
            'fk_issues' => $fkIssues,
            'tables_pass' => empty($missingCoreTables) && empty($missingAdvancedTables) && empty($missingEnrolmentFeeTables),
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
            '2026_12_16_0008_enrolment_fees_rbac' => 'Add student enrolment, fee structures, installments, payments, discounts/refunds, per-user RBAC overrides, and audit logs',
            '2026_12_16_0009_advance_payment_receipt_workflow' => 'Add advance vs installment payment_type tracking, Cheque method, Refund Pending/Partially Refunded statuses, and admission rules',
            '2026_12_16_0010_branding_identity_config' => 'Seed centralized branding identity settings and branding.manage permission',
            '2026_12_16_0011_student_information_portal' => 'Add Student Information Collection Portal tables, settings, and verification permissions',
            '2026_12_16_0012_coupon_discount_referral' => 'Add Coupon, Discount, Scholarship Offer, Referral tracking tables, and RBAC permissions',
            '2026_12_17_0013_coupon_invitations_and_otp' => 'Add crm_coupon_invitations table, mobile OTP tracking, and 7 coupon lifecycle communication templates',
            '2026_12_17_0014_coupon_manual_application_workflow' => 'Extend coupon assignment and invitation lifecycle statuses and manual application columns',
            '2026_12_17_0015_referral_workflow_enhancements' => 'Add crm_referral_visits table, extended referral owner types, and max_usage_per_student limit',
            '2026_12_18_0016_multi_user_profile_targets' => 'Add Junk status, crm_staff_targets, assignment transition history columns, attribution policy, and Admin-only Multi-User Profile permissions',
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
        foreach ($schema['missing_enrolment_fee_tables'] as $tbl) {
            $sqlPreview[] = "-- Create missing enrolment/fee/RBAC table `{$tbl}` from backend/database/migrations/2026_12_16_enrolment_fees_rbac.sql (CREATE TABLE IF NOT EXISTS)";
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
