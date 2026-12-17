-- Coupon Invitations, Secure Application Links, Mobile OTP Verification & Lifecycle Message Templates (v2026_12_17_0013)
-- Strictly additive migration compatible with MariaDB 10.4-12.x and MySQL 8.0+.

CREATE TABLE IF NOT EXISTS `crm_coupon_invitations` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `token_hash` CHAR(64) NOT NULL,
  `token_ciphertext` TEXT NULL,
  `coupon_id` BIGINT UNSIGNED NOT NULL,
  `enquiry_id` BIGINT UNSIGNED NULL,
  `enrolment_id` BIGINT UNSIGNED NULL,
  `assignment_id` BIGINT UNSIGNED NULL,
  `course_id` INT UNSIGNED NULL,
  `student_name` VARCHAR(150) NOT NULL,
  `mobile_number` VARCHAR(20) NOT NULL,
  `email` VARCHAR(160) NULL,
  `coupon_code_snapshot` VARCHAR(64) NOT NULL,
  `coupon_name_snapshot` VARCHAR(160) NOT NULL,
  `category_snapshot` ENUM('Campaign','Individual','Referral') NOT NULL DEFAULT 'Campaign',
  `original_fee_snapshot` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_type_snapshot` ENUM('Fixed Amount','Percentage') NOT NULL DEFAULT 'Fixed Amount',
  `discount_value_snapshot` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_amount_snapshot` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `final_payable_snapshot` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `terms_snapshot` TEXT NULL,
  `require_otp` TINYINT(1) NOT NULL DEFAULT 1,
  `otp_hash` CHAR(64) NULL,
  `otp_expires_at` DATETIME NULL,
  `otp_verified_at` DATETIME NULL,
  `otp_attempts` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `otp_last_sent_at` DATETIME NULL,
  `status` ENUM('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Rejected','Reserved','Redeemed','Expired','Revoked') NOT NULL DEFAULT 'Link Generated',
  `expires_at` DATETIME NOT NULL,
  `link_sent_at` DATETIME NULL,
  `viewed_at` DATETIME NULL,
  `applied_at` DATETIME NULL,
  `accepted_at` DATETIME NULL,
  `rejected_at` DATETIME NULL,
  `rejection_reason` VARCHAR(500) NULL,
  `reserved_until` DATETIME NULL,
  `redeemed_at` DATETIME NULL,
  `revoked_at` DATETIME NULL,
  `revoked_by_admin_id` INT UNSIGNED NULL,
  `revoke_reason` VARCHAR(500) NULL,
  `last_reminder_sent_at` DATETIME NULL,
  `student_consent_ip` VARCHAR(45) NULL,
  `student_user_agent` VARCHAR(255) NULL,
  `created_by_admin_id` INT UNSIGNED NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_crm_ci_token_hash` (`token_hash`),
  KEY `idx_crm_ci_coupon_status` (`coupon_id`, `status`),
  KEY `idx_crm_ci_enquiry` (`enquiry_id`),
  KEY `idx_crm_ci_enrolment` (`enrolment_id`),
  KEY `idx_crm_ci_mobile` (`mobile_number`),
  KEY `idx_crm_ci_status_exp` (`status`, `expires_at`),
  CONSTRAINT `fk_crm_ci_coupon` FOREIGN KEY (`coupon_id`) REFERENCES `crm_coupons` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_crm_ci_enquiry` FOREIGN KEY (`enquiry_id`) REFERENCES `crm_enquiries` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_crm_ci_enrolment` FOREIGN KEY (`enrolment_id`) REFERENCES `crm_enrolments` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed 7 Coupon & Offer Lifecycle Templates across Email & WhatsApp idempotently
INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'Email', 'Coupons', NULL, 'Coupon Assigned (Email)', 'Your Special Admission Offer — {Coupon Code} | {Institute Name}',
"Dear {Student Name},\n\nGreat news! Our admissions team has assigned a special fee offer for your application in {Course Name}:\n• Offer Name: {Offer Name}\n• Coupon Code: {Coupon Code}\n• Estimated Discount: {Discount Amount}\n• Valid Until: {Expiry Date}\n\nYour secure admission application link will be shared separately. Complete mobile OTP verification on the link to apply your coupon.\n\nWarm regards,\nAdmissions Team\n{Institute Name}", 1, 201
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'Email' AND `category` = 'Coupons' AND `name` = 'Coupon Assigned (Email)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'WhatsApp', 'Coupons', NULL, 'Coupon Assigned (WhatsApp)', NULL,
"Hello {Student Name},\n\nYou have been assigned a special admission offer for *{Course Name}* at {Institute Name}!\n• Offer: {Offer Name} ({Coupon Code})\n• Discount: {Discount Amount}\n• Valid Until: {Expiry Date}\n\nUse your secure application link to verify your mobile via OTP and apply this offer: {Application Link}", 1, 202
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'WhatsApp' AND `category` = 'Coupons' AND `name` = 'Coupon Assigned (WhatsApp)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'Email', 'Coupons', NULL, 'Application Link Shared (Email)', 'Apply Your Admission Offer — {Course Name} | {Institute Name}',
"Dear {Student Name},\n\nPlease use your private admission application link below to verify your mobile number via OTP, apply coupon code {Coupon Code}, and review your fee breakdown before confirming:\n{Application Link}\n\n• Course: {Course Name}\n• Original Fee: {Original Fee}\n• Discount: {Discount Amount}\n• Final Payable Fee: {Final Payable}\n• Offer Valid Until: {Expiry Date}\n\nBest regards,\nAdmissions Team\n{Institute Name}", 1, 203
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'Email' AND `category` = 'Coupons' AND `name` = 'Application Link Shared (Email)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'WhatsApp', 'Coupons', NULL, 'Application Link Shared (WhatsApp)', NULL,
"Hi {Student Name}, your secure admission application link for *{Course Name}* at {Institute Name} is ready:\n{Application Link}\n\nVerify your mobile via OTP, enter coupon *{Coupon Code}*, and confirm before {Expiry Date}.", 1, 204
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'WhatsApp' AND `category` = 'Coupons' AND `name` = 'Application Link Shared (WhatsApp)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'Email', 'Coupons', NULL, 'Offer Expiry Reminder (Email)', 'Reminder: Your Admission Offer {Coupon Code} Expires Soon | {Institute Name}',
"Dear {Student Name},\n\nThis is a friendly reminder that your assigned admission offer ({Offer Name} — {Coupon Code}) for {Course Name} expires on {Expiry Date}.\n\nComplete your application via your private link before it expires:\n{Application Link}\n\nWarm regards,\nAdmissions Team\n{Institute Name}", 1, 205
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'Email' AND `category` = 'Coupons' AND `name` = 'Offer Expiry Reminder (Email)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'WhatsApp', 'Coupons', NULL, 'Offer Expiry Reminder (WhatsApp)', NULL,
"Reminder {Student Name}: Your admission offer *{Coupon Code}* ({Discount Amount} off) for *{Course Name}* expires on *{Expiry Date}*. Apply now: {Application Link}", 1, 206
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'WhatsApp' AND `category` = 'Coupons' AND `name` = 'Offer Expiry Reminder (WhatsApp)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'Email', 'Coupons', NULL, 'Application Submitted (Email)', 'Admission Application Received — {Course Name} | {Institute Name}',
"Dear {Student Name},\n\nThank you for submitting your admission application for {Course Name} at {Institute Name}.\n\nSummary:\n• Coupon Reference: {Coupon Code}\n• Original Fee: {Original Fee}\n• Final Payable Fee: {Final Payable}\n• Status: {Status}\n\nOur admissions team will reach out shortly to finalize your enrolment.\n\nWarm regards,\nAdmissions Team", 1, 207
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'Email' AND `category` = 'Coupons' AND `name` = 'Application Submitted (Email)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'Email', 'Coupons', NULL, 'Offer Accepted (Email)', 'Offer Accepted & Reserved — {Coupon Code} | {Institute Name}',
"Dear {Student Name},\n\nWe have recorded your acceptance of admission offer {Coupon Code} for {Course Name}.\n\nFee Summary:\n• Original Fee: {Original Fee}\n• Discount Applied: {Discount Amount}\n• Final Payable Fee: {Final Payable}\n\nYour offer is reserved until {Expiry Date} pending final enrolment confirmation.\n\nWarm regards,\nAdmissions Team", 1, 208
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'Email' AND `category` = 'Coupons' AND `name` = 'Offer Accepted (Email)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'Email', 'Coupons', NULL, 'Offer Rejected (Email)', 'Offer Decision Recorded — {Coupon Code} | {Institute Name}',
"Dear {Student Name},\n\nWe have noted that you declined offer {Coupon Code} for {Course Name}. Your enquiry remains active and our counsellor will assist you with standard admission options.\n\nWarm regards,\nAdmissions Team", 1, 209
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'Email' AND `category` = 'Coupons' AND `name` = 'Offer Rejected (Email)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'Email', 'Coupons', NULL, 'Enrolment Confirmed with Offer (Email)', 'Enrolment Confirmed & Offer Redeemed — {Course Name} | {Institute Name}',
"Dear {Student Name},\n\nCongratulations! Your enrolment for {Course Name} is now confirmed and your offer {Coupon Code} (-{Discount Amount}) has been officially redeemed.\n\n• Final Fee: {Final Payable}\n\nWelcome to {Institute Name}!\n\nWarm regards,\nAdmissions Team", 1, 210
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'Email' AND `category` = 'Coupons' AND `name` = 'Enrolment Confirmed with Offer (Email)');

INSERT INTO `crm_message_templates` (`channel`, `category`, `course_id`, `name`, `subject`, `body`, `is_active`, `sort_order`)
SELECT 'WhatsApp', 'Coupons', NULL, 'Enrolment Confirmed with Offer (WhatsApp)', NULL,
"Congratulations {Student Name}! Your admission to *{Course Name}* at {Institute Name} is confirmed and offer *{Coupon Code}* (-{Discount Amount}) is redeemed. Final Fee: {Final Payable}.", 1, 211
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `crm_message_templates` WHERE `channel` = 'WhatsApp' AND `category` = 'Coupons' AND `name` = 'Enrolment Confirmed with Offer (WhatsApp)');
