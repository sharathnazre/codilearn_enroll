-- Student Enquiry CRM — Additive Index & Schema Validation Migration (v2026_12_15_0007)
-- Strictly non-destructive & idempotent:
-- - Creates crm_database_diagnostics if missing.
-- - Adds only missing performance indexes on crm_enquiries and crm_followups (never drops/truncates).
-- - Compatible with Hostinger MariaDB 10.4–12.x (CREATE INDEX IF NOT EXISTS).

SET NAMES utf8mb4;
SET time_zone = '+05:30';

CREATE TABLE IF NOT EXISTS crm_database_diagnostics (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    test_token VARCHAR(120) NOT NULL UNIQUE,
    payload VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Additive indexes on crm_enquiries (safe IF NOT EXISTS syntax for MariaDB)
ALTER TABLE crm_enquiries
    ADD INDEX IF NOT EXISTS idx_crm_enq_priority (priority),
    ADD INDEX IF NOT EXISTS idx_crm_enq_retention (retention_keep_active, retention_off_at),
    ADD INDEX IF NOT EXISTS idx_crm_enq_next_fu (next_followup_date),
    ADD INDEX IF NOT EXISTS idx_crm_enq_lost_reason (lost_reason_id);

-- Additive index on crm_followups
ALTER TABLE crm_followups
    ADD INDEX IF NOT EXISTS idx_crm_fu_priority (priority);

INSERT IGNORE INTO crm_migrations (version, description)
VALUES (
    '2026_12_15_0007_schema_indexes_and_validation',
    'Ensure diagnostic table exists and add missing performance indexes on enquiries and follow-ups'
);
