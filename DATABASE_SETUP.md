# Database Setup & Non-Destructive Schema Guide

## Connection Specification

| Setting | Value |
| :--- | :--- |
| Host | `srv1408.hstgr.io` |
| Port | `3306` |
| Database | `u732498060_enroll` |
| Username | `u732498060_enadmin` |
| Password | Loaded via priority: `getenv('DB_PASSWORD')` -> `$_ENV['DB_PASSWORD']` -> protected `config/secrets.php` |
| Character Set | `utf8mb4` (`utf8mb4_unicode_ci`) |
| Session Timezone | `+05:30` (`Asia/Kolkata`) |
| Table Prefix | `crm_` |

## Data Preservation Policy

- The installer and `app/Migrations.php` **never** run `CREATE DATABASE`, `DROP TABLE`, `TRUNCATE TABLE`, or destructive `DELETE` statements.
- All 30 tables use the `crm_` prefix (`CREATE TABLE IF NOT EXISTS`) so unrelated tables or legacy records in `u732498060_enroll` remain untouched.
- Default roles, permissions, statuses, sources, course categories, and settings use `INSERT IGNORE` so existing records and administrator passwords are never overwritten.
- No PDO placeholders (`?`) are used for SQL identifiers or DDL statements, preventing MariaDB `SQLSTATE[42000] 1064` syntax errors.

## Normalized Tables (`crm_*`)

1. `crm_migrations` — Versioned migration audit trail
2. `crm_roles`, `crm_permissions`, `crm_role_permissions` — RBAC engine
3. `crm_admins`, `crm_counsellors`, `crm_login_attempts`, `crm_password_resets` — Secure auth & team profiles
4. `crm_course_categories`, `crm_courses` — Dynamic 22+ course catalog
5. `crm_enquiry_sources`, `crm_enquiry_statuses` — Configurable pipeline statuses and lead sources
6. `crm_enquiries` — Complete & partial autosaved enquiries with UTM attribution and SHA-256 hashed autosave token
7. `crm_enquiry_interests` — Normalized many-to-many course interests
8. `crm_enquiry_assignments` — Counsellor assignment history
9. `crm_followups` — Scheduled calls/WhatsApp/email/counselling follow-ups
10. `crm_enquiry_notes` — Structured counsellor communication logs
11. `crm_activity_logs` — Immutable audit log of user and visitor events
12. `crm_admissions` — Converted admissions linked 1-to-1 with original enquiry
13. `crm_email_logs` — SMTP delivery status & error tracking
14. `crm_settings`, `crm_theme_settings` — Dynamic website & theme customization
15. `crm_menus`, `crm_menu_items`, `crm_footer_sections`, `crm_footer_links` — Dynamic navigation & footer builder
16. `crm_media` — Uploaded logos and favicon metadata
17. `crm_import_batches`, `crm_import_errors` — CSV import batch tracking
18. `crm_database_diagnostics` — Dedicated table for transactional read/write/rollback diagnostics

## Manual SQL Import Alternative

If preferred, you can import `database/schema.sql` via Hostinger phpMyAdmin, then visit `https://codilearn.com/enroll/install.php` to seed defaults and create the initial Super Admin account.
