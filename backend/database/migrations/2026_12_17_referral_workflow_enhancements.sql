-- Additive Migration v2026_12_17_0015: Complete Referral & Referral Coupon Workflow
-- Safe to run repeatedly on MariaDB 10.4–12.x & MySQL 8.x (preserves all existing records)

CREATE TABLE IF NOT EXISTS `crm_referral_visits` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `referral_profile_id` INT UNSIGNED NOT NULL,
    `referral_code` VARCHAR(48) NOT NULL,
    `visitor_hash` CHAR(64) NOT NULL,
    `landing_url` VARCHAR(500) NULL,
    `referrer_url` VARCHAR(500) NULL,
    `ip_address` VARCHAR(45) NULL,
    `user_agent` VARCHAR(255) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX `idx_crm_ref_visit_prof_date` (`referral_profile_id`, `created_at`),
    INDEX `idx_crm_ref_visit_dedupe` (`referral_profile_id`, `visitor_hash`, `created_at`),
    CONSTRAINT `fk_crm_ref_visit_profile`
        FOREIGN KEY (`referral_profile_id`) REFERENCES `crm_referral_profiles`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
