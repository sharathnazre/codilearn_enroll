-- Student Enquiry CRM Additive Migration: v2026_12_16_0009_advance_payment_receipt_workflow
-- Adds Advance vs Installment payment_type tracking, Refund Pending & Partially Refunded statuses,
-- Cheque method support, and configurable admission advance rules.
-- Safe for MariaDB 10.4 - 12.x & MySQL 8.0+. Never drops, truncates, or modifies existing payment rows.

-- Note: Column additions and ENUM extensions are executed idempotently in Migrations.php
-- using information_schema checks before issuing ALTER TABLE statements.

INSERT IGNORE INTO crm_settings (setting_group, setting_key, setting_value, value_type) VALUES
('admissions', 'require_advance_for_enrolment', '0', 'boolean'),
('admissions', 'auto_confirm_on_advance_payment', '1', 'boolean'),
('admissions', 'require_tx_ref_for_non_cash', '1', 'boolean');
