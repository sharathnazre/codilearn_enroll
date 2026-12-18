<?php
declare(strict_types=1);

namespace App;

use PDO;
use Throwable;

/**
 * Centralized Coupon, Discount, Scholarship Offer & Referral Attribution Engine.
 *
 * Enforces:
 * - Strict separation between Referral Attribution and Coupon Discounts (referrals NEVER auto-grant discounts).
 * - Per-student offer isolation & immutable acceptance snapshots.
 * - Distinction between master coupon lifecycle and per-student assignment lifecycle.
 * - Redemption strictly upon confirmed enrolment (Enrolled / Active / Completed), never on view/accept.
 * - Safe transactional locks (SELECT ... FOR UPDATE) preventing usage-limit or race-condition bypasses.
 */
final class CouponHelper
{
    public const CATEGORIES = ['Campaign', 'Individual', 'Referral'];
    public const DISCOUNT_TYPES = ['Fixed Amount', 'Percentage'];
    public const MASTER_STATUSES = ['Draft', 'Active', 'Expired', 'Disabled'];
    public const ASSIGNMENT_STATUSES = [
        'Assigned',
        'Viewed',
        'Applied',
        'Removed',
        'Accepted',
        'Pending Enrolment',
        'Rejected',
        'Redeemed',
        'Expired',
        'Revoked',
        'Reversed',
    ];
    public const INVITATION_STATUSES = [
        'Assigned',
        'Link Generated',
        'Link Sent',
        'Viewed',
        'Pending Application',
        'Applied',
        'Removed',
        'Accepted',
        'Pending Enrolment',
        'Rejected',
        'Reserved',
        'Redeemed',
        'Expired',
        'Revoked',
        'Reversed',
    ];
    public const RESERVED_INVITATION_STATUSES = [
        'Assigned',
        'Link Generated',
        'Link Sent',
        'Viewed',
        'Pending Application',
        'Applied',
        'Accepted',
        'Pending Enrolment',
        'Reserved',
    ];
    public const APPLIED_STATUSES = [
        'Applied',
        'Accepted',
        'Pending Enrolment',
        'Reserved',
        'Redeemed',
    ];
    public const REFERRAL_OWNER_TYPES = ['Trainer', 'Counsellor', 'Employee', 'Partner', 'Other'];
    public const REFERRAL_STATUSES = ['Active', 'Inactive', 'Expired', 'Disabled'];
    public const CONFIRMED_ENROLMENT_STATUSES = ['Enrolled', 'Active', 'Completed'];

    private static bool $manualWorkflowSchemaChecked = false;
    private static array $columnTypeCache = [];

    public static function tablesReady(PDO $pdo): bool
    {
        return SchemaCompat::hasTable($pdo, 'crm_coupons')
            && SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')
            && SchemaCompat::hasTable($pdo, 'crm_referral_profiles');
    }

    private static function fetchColumnType(PDO $pdo, string $table, string $column, bool $fresh = false): ?string
    {
        $cacheKey = $table . '.' . $column;
        if (!$fresh && array_key_exists($cacheKey, self::$columnTypeCache)) {
            return self::$columnTypeCache[$cacheKey];
        }
        try {
            $colStmt = $pdo->prepare(
                "SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c
                 LIMIT 1"
            );
            $colStmt->execute([':t' => $table, ':c' => $column]);
            $val = $colStmt->fetchColumn();
            $res = $val === false ? null : (string)$val;
            self::$columnTypeCache[$cacheKey] = $res;
            return $res;
        } catch (Throwable $e) {
            Response::log('COUPON_COL_INSPECT_WARN: ' . $e->getMessage());
            return null;
        }
    }

    public static function hasColumnEnumValue(PDO $pdo, string $table, string $column, string $value): bool
    {
        $colType = self::fetchColumnType($pdo, $table, $column);
        if ($colType === null || $colType === '') {
            return false;
        }
        if (stripos($colType, 'varchar') !== false || stripos($colType, 'text') !== false) {
            return true;
        }
        return stripos($colType, "'" . $value . "'") !== false;
    }

    public static function resolveSafeAssignmentStatus(PDO $pdo, string $desiredStatus): string
    {
        if (self::hasColumnEnumValue($pdo, 'crm_coupon_assignments', 'status', $desiredStatus)) {
            return $desiredStatus;
        }
        if (in_array($desiredStatus, ['Applied', 'Pending Enrolment'], true)) {
            return self::hasColumnEnumValue($pdo, 'crm_coupon_assignments', 'status', 'Accepted') ? 'Accepted' : 'Assigned';
        }
        if ($desiredStatus === 'Removed') {
            return self::hasColumnEnumValue($pdo, 'crm_coupon_assignments', 'status', 'Viewed') ? 'Viewed' : 'Assigned';
        }
        return 'Assigned';
    }

    public static function resolveSafeInvitationStatus(PDO $pdo, string $desiredStatus): string
    {
        if (self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', $desiredStatus)) {
            return $desiredStatus;
        }
        if ($desiredStatus === 'Pending Enrolment') {
            if (self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', 'Reserved')) {
                return 'Reserved';
            }
            if (self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', 'Accepted')) {
                return 'Accepted';
            }
        }
        if ($desiredStatus === 'Applied') {
            if (self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', 'Accepted')) {
                return 'Accepted';
            }
        }
        if ($desiredStatus === 'Removed') {
            if (self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', 'Pending Application')) {
                return 'Pending Application';
            }
            if (self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', 'Viewed')) {
                return 'Viewed';
            }
        }
        return 'Link Generated';
    }

    /**
     * Self-healing schema guard for the manual coupon workflow ('Applied', 'Removed',
     * 'Pending Enrolment' enum statuses & tracking columns) when Step 14 migration hasn't
     * been executed manually yet. MUST be called outside any open DB transaction.
     */
    public static function ensureManualWorkflowSchema(PDO $pdo): void
    {
        if (self::$manualWorkflowSchemaChecked || $pdo->inTransaction() || !self::tablesReady($pdo)) {
            return;
        }

        try {
            self::$columnTypeCache = [];

            $caStatusType = self::fetchColumnType($pdo, 'crm_coupon_assignments', 'status', true);
            if (
                $caStatusType !== null
                && (
                    stripos($caStatusType, "'Applied'") === false
                    || stripos($caStatusType, "'Removed'") === false
                    || stripos($caStatusType, "'Pending Enrolment'") === false
                    || stripos($caStatusType, "'Reversed'") === false
                )
            ) {
                $pdo->exec(
                    "ALTER TABLE `crm_coupon_assignments`
                     MODIFY COLUMN `status` ENUM('Assigned','Viewed','Applied','Removed','Accepted','Pending Enrolment','Rejected','Redeemed','Expired','Revoked','Reversed') NOT NULL DEFAULT 'Assigned'"
                );
                self::fetchColumnType($pdo, 'crm_coupon_assignments', 'status', true);
            }

            if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'id', true) !== null) {
                if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'applied_at', true) === null) {
                    $pdo->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `applied_at` DATETIME NULL AFTER `viewed_at`");
                }
                if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'removed_at', true) === null) {
                    $pdo->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `removed_at` DATETIME NULL AFTER `applied_at`");
                }
                if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'pending_enrolment_at', true) === null) {
                    $pdo->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `pending_enrolment_at` DATETIME NULL AFTER `accepted_at`");
                }
                if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'accepted_final_fee', true) === null) {
                    $pdo->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `accepted_final_fee` TINYINT(1) NOT NULL DEFAULT 0 AFTER `fee_adjustment_applied`");
                }
                if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'reversed_by_admin_id', true) === null) {
                    $pdo->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `reversed_by_admin_id` INT UNSIGNED NULL DEFAULT NULL AFTER `revoke_reason`");
                }
                if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'reversed_at', true) === null) {
                    $pdo->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `reversed_at` DATETIME NULL DEFAULT NULL AFTER `reversed_by_admin_id`");
                }
                if (self::fetchColumnType($pdo, 'crm_coupon_assignments', 'reversal_reason', true) === null) {
                    $pdo->exec("ALTER TABLE `crm_coupon_assignments` ADD COLUMN `reversal_reason` VARCHAR(500) NULL DEFAULT NULL AFTER `reversed_at`");
                }
            }

            // Repair any rows previously truncated to '' when MariaDB ran without Step 14 ENUM options
            $safeApplied = self::resolveSafeAssignmentStatus($pdo, 'Applied');
            $safePending = self::resolveSafeAssignmentStatus($pdo, 'Pending Enrolment');
            $safeRemoved = self::resolveSafeAssignmentStatus($pdo, 'Removed');
            $hasAppliedAt = self::fetchColumnType($pdo, 'crm_coupon_assignments', 'applied_at', true) !== null;
            $hasPendingAt = self::fetchColumnType($pdo, 'crm_coupon_assignments', 'pending_enrolment_at', true) !== null;
            $hasRemovedAt = self::fetchColumnType($pdo, 'crm_coupon_assignments', 'removed_at', true) !== null;

            $repairEmptySql = "UPDATE crm_coupon_assignments
                 SET status = CASE
                    WHEN redeemed_at IS NOT NULL THEN 'Redeemed'
                    " . ($hasPendingAt ? "WHEN pending_enrolment_at IS NOT NULL THEN " . $pdo->quote($safePending) . "\n" : "") . "
                    WHEN accepted_at IS NOT NULL THEN 'Accepted'
                    " . ($hasAppliedAt ? "WHEN applied_at IS NOT NULL OR discount_amount > 0 THEN " . $pdo->quote($safeApplied) . "\n" : "WHEN discount_amount > 0 THEN " . $pdo->quote($safeApplied) . "\n") . "
                    " . ($hasRemovedAt ? "WHEN removed_at IS NOT NULL THEN " . $pdo->quote($safeRemoved) . "\n" : "") . "
                    WHEN viewed_at IS NOT NULL THEN 'Viewed'
                    ELSE 'Assigned'
                 END
                 WHERE status = '' OR status IS NULL";
            $pdo->exec($repairEmptySql);

            if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
                $ciStatusType = self::fetchColumnType($pdo, 'crm_coupon_invitations', 'status', true);
                if (
                    $ciStatusType !== null
                    && (
                        stripos($ciStatusType, "'Removed'") === false
                        || stripos($ciStatusType, "'Pending Enrolment'") === false
                        || stripos($ciStatusType, "'Applied'") === false
                        || stripos($ciStatusType, "'Reversed'") === false
                    )
                ) {
                    $pdo->exec(
                        "ALTER TABLE `crm_coupon_invitations`
                         MODIFY COLUMN `status` ENUM('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Removed','Accepted','Pending Enrolment','Rejected','Reserved','Redeemed','Expired','Revoked','Reversed') NOT NULL DEFAULT 'Link Generated'"
                    );
                    self::fetchColumnType($pdo, 'crm_coupon_invitations', 'status', true);
                }

                if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'id', true) !== null) {
                    if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'discount_applied', true) === null) {
                        $pdo->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `discount_applied` TINYINT(1) NOT NULL DEFAULT 0 AFTER `final_payable_snapshot`");
                    }
                    if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'removed_at', true) === null) {
                        $pdo->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `removed_at` DATETIME NULL AFTER `applied_at`");
                    }
                    if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'pending_enrolment_at', true) === null) {
                        $pdo->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `pending_enrolment_at` DATETIME NULL AFTER `accepted_at`");
                    }
                    if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'application_submitted_at', true) === null) {
                        $pdo->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `application_submitted_at` DATETIME NULL AFTER `pending_enrolment_at`");
                    }
                    if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'reversed_by_admin_id', true) === null) {
                        $pdo->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `reversed_by_admin_id` INT UNSIGNED NULL DEFAULT NULL AFTER `revoke_reason`");
                    }
                    if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'reversed_at', true) === null) {
                        $pdo->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `reversed_at` DATETIME NULL DEFAULT NULL AFTER `reversed_by_admin_id`");
                    }
                    if (self::fetchColumnType($pdo, 'crm_coupon_invitations', 'reversal_reason', true) === null) {
                        $pdo->exec("ALTER TABLE `crm_coupon_invitations` ADD COLUMN `reversal_reason` VARCHAR(500) NULL DEFAULT NULL AFTER `reversed_at`");
                    }
                }

                $safeInvApplied = self::resolveSafeInvitationStatus($pdo, 'Applied');
                $safeInvPending = self::resolveSafeInvitationStatus($pdo, 'Pending Enrolment');
                $safeInvRemoved = self::resolveSafeInvitationStatus($pdo, 'Removed');
                $hasInvPendingAt = self::fetchColumnType($pdo, 'crm_coupon_invitations', 'pending_enrolment_at', true) !== null;
                $hasInvRemovedAt = self::fetchColumnType($pdo, 'crm_coupon_invitations', 'removed_at', true) !== null;

                $repairInvSql = "UPDATE crm_coupon_invitations
                     SET status = CASE
                        WHEN redeemed_at IS NOT NULL THEN 'Redeemed'
                        " . ($hasInvPendingAt ? "WHEN pending_enrolment_at IS NOT NULL THEN " . $pdo->quote($safeInvPending) . "\n" : "") . "
                        WHEN accepted_at IS NOT NULL THEN 'Accepted'
                        WHEN applied_at IS NOT NULL OR discount_amount_snapshot > 0 THEN " . $pdo->quote($safeInvApplied) . "
                        " . ($hasInvRemovedAt ? "WHEN removed_at IS NOT NULL THEN " . $pdo->quote($safeInvRemoved) . "\n" : "") . "
                        WHEN viewed_at IS NOT NULL THEN 'Viewed'
                        ELSE 'Link Generated'
                     END
                     WHERE status = '' OR status IS NULL";
                $pdo->exec($repairInvSql);
            }

            // Step 15 self-healing guards (referral owner types, per-student coupon limit, referral visits table)
            $rpOwnerType = self::fetchColumnType($pdo, 'crm_referral_profiles', 'owner_type', true);
            if ($rpOwnerType !== null && (stripos($rpOwnerType, "'Employee'") === false || stripos($rpOwnerType, "'Other'") === false)) {
                $pdo->exec(
                    "ALTER TABLE `crm_referral_profiles`
                     MODIFY COLUMN `owner_type` ENUM('Trainer','Counsellor','Employee','Partner','Other') NOT NULL DEFAULT 'Trainer'"
                );
                self::fetchColumnType($pdo, 'crm_referral_profiles', 'owner_type', true);
            }

            if (self::fetchColumnType($pdo, 'crm_coupons', 'id', true) !== null && self::fetchColumnType($pdo, 'crm_coupons', 'max_usage_per_student', true) === null) {
                $pdo->exec(
                    "ALTER TABLE `crm_coupons`
                     ADD COLUMN `max_usage_per_student` INT UNSIGNED NULL DEFAULT NULL AFTER `usage_limit`"
                );
                self::fetchColumnType($pdo, 'crm_coupons', 'max_usage_per_student', true);
            }

            if (!SchemaCompat::hasTable($pdo, 'crm_referral_visits') && self::fetchColumnType($pdo, 'crm_referral_profiles', 'id', true) !== null) {
                $pdo->exec(
                    "CREATE TABLE IF NOT EXISTS `crm_referral_visits` (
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
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
                );
            }

            // Repair corrupted 1.00 / NULL final payable snapshots and ensure coupons.revoke permission is seeded
            try {
                $pdo->exec(
                    "UPDATE `crm_coupon_assignments`
                     SET `discount_amount` = 0.00,
                         `fee_adjustment_applied` = 0,
                         `final_payable_snapshot` = COALESCE(`original_total_fee`, `final_payable_snapshot`, 0.00)
                     WHERE `status` IN ('Assigned','Viewed','Removed','Rejected','Expired','Revoked','Reversed')
                       AND (`discount_amount` <> 0.00 OR `final_payable_snapshot` IS NULL OR `final_payable_snapshot` = 1.00)"
                );
                $pdo->exec(
                    "UPDATE `crm_coupon_assignments`
                     SET `final_payable_snapshot` = ROUND(GREATEST(0.00, COALESCE(`original_total_fee`, 0.00) - LEAST(COALESCE(`original_total_fee`, 0.00), COALESCE(`discount_amount`, 0.00))), 2)
                     WHERE `status` IN ('Applied','Accepted','Pending Enrolment','Redeemed')
                       AND `original_total_fee` IS NOT NULL
                       AND `original_total_fee` > 1.00
                       AND (`final_payable_snapshot` IS NULL OR `final_payable_snapshot` = 1.00)"
                );
                if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
                    $hasDiscAppCol = self::fetchColumnType($pdo, 'crm_coupon_invitations', 'discount_applied', true) !== null;
                    $pdo->exec(
                        "UPDATE `crm_coupon_invitations`
                         SET " . ($hasDiscAppCol ? "`discount_applied` = 0, " : "") . "
                             `discount_amount_snapshot` = 0.00,
                             `final_payable_snapshot` = COALESCE(`original_fee_snapshot`, 0.00)
                         WHERE `status` IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Removed','Rejected','Expired','Revoked','Reversed')
                           AND (`discount_amount_snapshot` <> 0.00 OR `final_payable_snapshot` IS NULL OR `final_payable_snapshot` = 1.00)"
                    );
                    $pdo->exec(
                        "UPDATE `crm_coupon_invitations`
                         SET `final_payable_snapshot` = ROUND(GREATEST(0.00, COALESCE(`original_fee_snapshot`, 0.00) - LEAST(COALESCE(`original_fee_snapshot`, 0.00), COALESCE(`discount_amount_snapshot`, 0.00))), 2)
                         WHERE `status` IN ('Applied','Accepted','Pending Enrolment','Reserved','Redeemed')
                           AND `original_fee_snapshot` IS NOT NULL
                           AND `original_fee_snapshot` > 1.00
                           AND (`final_payable_snapshot` IS NULL OR `final_payable_snapshot` = 1.00)"
                    );
                }
                if (SchemaCompat::hasTable($pdo, 'crm_permissions') && SchemaCompat::hasTable($pdo, 'crm_role_permissions')) {
                    $pdo->exec(
                        "INSERT IGNORE INTO `crm_permissions` (`slug`, `name`, `module`)
                         VALUES ('coupons.revoke', 'Revoke Offers & Reverse Redeemed Coupons', 'Coupons')"
                    );
                    $pdo->exec(
                        "INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
                         SELECT r.`id`, p.`id`
                         FROM `crm_roles` r
                         JOIN `crm_permissions` p ON p.`slug` = 'coupons.revoke'
                         WHERE r.`slug` IN ('super_admin', 'admin')"
                    );
                    $pdo->exec(
                        "INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
                         SELECT DISTINCT rp_mgr.`role_id`, p_rev.`id`
                         FROM `crm_role_permissions` rp_mgr
                         JOIN `crm_permissions` p_mgr ON p_mgr.`id` = rp_mgr.`permission_id` AND p_mgr.`slug` = 'coupons.manage'
                         JOIN `crm_permissions` p_rev ON p_rev.`slug` = 'coupons.revoke'"
                    );
                }
            } catch (Throwable $repairErr) {
                Response::log('COUPON_SNAPSHOT_REPAIR_WARN: ' . $repairErr->getMessage());
            }

            SchemaCompat::resetCache();

            if (
                self::hasColumnEnumValue($pdo, 'crm_coupon_assignments', 'status', 'Applied')
                && self::hasColumnEnumValue($pdo, 'crm_coupon_assignments', 'status', 'Removed')
                && self::hasColumnEnumValue($pdo, 'crm_coupon_assignments', 'status', 'Pending Enrolment')
                && self::fetchColumnType($pdo, 'crm_coupons', 'max_usage_per_student', true) !== null
                && SchemaCompat::hasTable($pdo, 'crm_referral_visits')
            ) {
                self::$manualWorkflowSchemaChecked = true;
            }
        } catch (Throwable $e) {
            Response::log('COUPON_SCHEMA_GUARD_WARN: ' . $e->getMessage());
        }
    }

    public static function normalizeCode(string $raw): string
    {
        $clean = strtoupper(trim($raw));
        $clean = (string)preg_replace('/[^A-Z0-9_-]/', '', $clean);
        return substr($clean, 0, 64);
    }

    public static function generateUniqueCouponCode(PDO $pdo, string $prefix = 'STU'): string
    {
        $cleanPrefix = strtoupper((string)preg_replace('/[^A-Z0-9]/', '', $prefix));
        if ($cleanPrefix === '') {
            $cleanPrefix = 'STU';
        }
        $cleanPrefix = substr($cleanPrefix, 0, 8);
        for ($i = 0; $i < 10; $i++) {
            $code = $cleanPrefix . '-' . strtoupper(bin2hex(random_bytes(3)));
            $chk = $pdo->prepare("SELECT COUNT(*) FROM crm_coupons WHERE coupon_code = :c");
            $chk->execute([':c' => $code]);
            if ((int)$chk->fetchColumn() === 0) {
                return $code;
            }
        }
        return $cleanPrefix . '-' . date('His') . random_int(10, 99);
    }

    public static function generateUniqueReferralCode(PDO $pdo, string $ownerName): string
    {
        $base = strtoupper((string)preg_replace('/[^A-Z0-9]/', '', $ownerName));
        $base = substr($base !== '' ? $base : 'REF', 0, 12);
        $candidate = 'REF-' . $base;
        $chk = $pdo->prepare("SELECT COUNT(*) FROM crm_referral_profiles WHERE referral_code = :c");
        $chk->execute([':c' => $candidate]);
        if ((int)$chk->fetchColumn() === 0) {
            return $candidate;
        }
        for ($i = 0; $i < 8; $i++) {
            $alt = 'REF-' . substr($base, 0, 8) . '-' . strtoupper(bin2hex(random_bytes(2)));
            $chk->execute([':c' => $alt]);
            if ((int)$chk->fetchColumn() === 0) {
                return $alt;
            }
        }
        return 'REF-' . strtoupper(bin2hex(random_bytes(4)));
    }

    public static function decodeIdList(?string $json): array
    {
        if ($json === null || trim($json) === '') {
            return [];
        }
        $arr = json_decode($json, true);
        if (!is_array($arr)) {
            return [];
        }
        return array_values(array_unique(array_filter(array_map('intval', $arr), static fn (int $x): bool => $x > 0)));
    }

    public static function encodeIdList(mixed $raw): ?string
    {
        if (!is_array($raw)) {
            return null;
        }
        $ids = array_values(array_unique(array_filter(array_map('intval', $raw), static fn (int $x): bool => $x > 0)));
        return empty($ids) ? null : json_encode($ids);
    }

    private static function invitationCryptoKey(): string
    {
        $cfg = Database::getConfig();
        $secret = trim((string)($cfg['app']['secret'] ?? ''));
        if ($secret === '') {
            $secret = implode('|', [
                (string)($cfg['db']['host'] ?? ''),
                (string)($cfg['db']['database'] ?? ''),
                (string)($cfg['db']['username'] ?? ''),
                'coupon-invitation-fallback-v1',
            ]);
        }
        return hash('sha256', 'coupon-invitation-token:' . $secret, true);
    }

    public static function hashInvitationToken(string $rawToken): string
    {
        return hash('sha256', trim($rawToken));
    }

    public static function encryptInvitationToken(string $rawToken): string
    {
        $key = self::invitationCryptoKey();
        if (function_exists('openssl_encrypt')) {
            $iv = random_bytes(12);
            $tag = '';
            $cipher = openssl_encrypt($rawToken, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
            if ($cipher !== false && $tag !== '') {
                return 'v1:' . base64_encode($iv . $tag . $cipher);
            }
        }
        return '';
    }

    public static function decryptInvitationToken(?string $stored): ?string
    {
        if (!is_string($stored) || !str_starts_with($stored, 'v1:')) {
            return null;
        }
        $raw = base64_decode(substr($stored, 3), true);
        if ($raw === false || strlen($raw) < 29 || !function_exists('openssl_decrypt')) {
            return null;
        }
        $iv = substr($raw, 0, 12);
        $tag = substr($raw, 12, 16);
        $cipher = substr($raw, 28);
        $plain = openssl_decrypt($cipher, 'aes-256-gcm', self::invitationCryptoKey(), OPENSSL_RAW_DATA, $iv, $tag);
        return is_string($plain) && preg_match('/^[a-f0-9]{64}$/', $plain) ? $plain : null;
    }

    public static function buildApplicationUrl(string $rawToken): string
    {
        return Security::appUrl('admission-application?token=' . rawurlencode($rawToken));
    }

    public static function maskMobile(string $mobile): string
    {
        $digits = preg_replace('/\D+/', '', $mobile) ?? '';
        if (strlen($digits) >= 4) {
            return str_repeat('X', max(0, strlen($digits) - 4)) . substr($digits, -4);
        }
        return 'XXXX';
    }

    public static function maskEmail(?string $email): string
    {
        $e = trim((string)$email);
        if ($e === '' || !str_contains($e, '@')) {
            return '';
        }
        [$local, $domain] = explode('@', $e, 2);
        $vis = substr($local, 0, min(2, strlen($local)));
        return $vis . '***@' . $domain;
    }

    /**
     * Resolves authoritative fee breakdown for a course (before discounts).
     *
     * @return array{course_fee:float, registration_fee:float, admission_fee:float, additional_charges:float, sub_total_gross:float, tax_percent:float, tax_amount:float, gross_fee:float}
     */
    public static function resolveCourseFeeBreakdown(PDO $pdo, ?int $courseId): array
    {
        $zero = [
            'course_fee' => 0.0,
            'registration_fee' => 0.0,
            'admission_fee' => 0.0,
            'additional_charges' => 0.0,
            'sub_total_gross' => 0.0,
            'tax_percent' => 0.0,
            'tax_amount' => 0.0,
            'gross_fee' => 0.0,
        ];
        if ($courseId === null || $courseId <= 0) {
            return $zero;
        }
        if (SchemaCompat::hasTable($pdo, 'crm_fee_structures')) {
            $baseCol = SchemaCompat::hasColumn($pdo, 'crm_fee_structures', 'standard_fee')
                ? 'standard_fee'
                : 'course_fee';
            $fsStmt = $pdo->prepare(
                "SELECT {$baseCol} AS base_fee, registration_fee, admission_fee, additional_charges, tax_percent
                 FROM crm_fee_structures
                 WHERE course_id = :cid AND is_active = 1
                 ORDER BY id DESC LIMIT 1"
            );
            $fsStmt->execute([':cid' => $courseId]);
            if ($fs = $fsStmt->fetch()) {
                $bd = FeeHelper::computeBreakdown(
                    (float)$fs['base_fee'],
                    (float)$fs['registration_fee'],
                    (float)$fs['admission_fee'],
                    (float)$fs['additional_charges'],
                    0.0,
                    max(0.0, (float)($fs['tax_percent'] ?? 0.0))
                );
                return [
                    'course_fee' => (float)$bd['course_fee'],
                    'registration_fee' => (float)$bd['registration_fee'],
                    'admission_fee' => (float)$bd['admission_fee'],
                    'additional_charges' => (float)$bd['additional_charges'],
                    'sub_total_gross' => (float)$bd['gross_fee'],
                    'tax_percent' => (float)$bd['tax_percent'],
                    'tax_amount' => (float)$bd['tax_amount'],
                    'gross_fee' => (float)$bd['final_payable'],
                ];
            }
        }
        if (SchemaCompat::hasTable($pdo, 'crm_courses')) {
            $cStmt = $pdo->prepare("SELECT fee_amount FROM crm_courses WHERE id = :cid AND deleted_at IS NULL LIMIT 1");
            $cStmt->execute([':cid' => $courseId]);
            $fee = $cStmt->fetchColumn();
            if ($fee !== false && is_numeric($fee)) {
                $amt = FeeHelper::roundMoney((float)$fee);
                return [
                    'course_fee' => $amt,
                    'registration_fee' => 0.0,
                    'admission_fee' => 0.0,
                    'additional_charges' => 0.0,
                    'sub_total_gross' => $amt,
                    'tax_percent' => 0.0,
                    'tax_amount' => 0.0,
                    'gross_fee' => $amt,
                ];
            }
        }
        return $zero;
    }

    public static function resolveCourseGrossFee(PDO $pdo, ?int $courseId): float
    {
        $bd = self::resolveCourseFeeBreakdown($pdo, $courseId);
        return (float)$bd['gross_fee'];
    }

    public static function logAudit(
        PDO $pdo,
        ?int $couponId,
        ?int $assignmentId,
        ?int $referralProfileId,
        ?int $enrolmentId,
        string $actorType,
        ?int $actorAdminId,
        string $action,
        string $summary,
        mixed $prev = null,
        mixed $next = null,
        ?int $invitationId = null
    ): void {
        if (!SchemaCompat::hasTable($pdo, 'crm_coupon_audit_logs')) {
            return;
        }
        try {
            $hasInvCol = SchemaCompat::hasColumn($pdo, 'crm_coupon_audit_logs', 'invitation_id');
            if ($hasInvCol) {
                $stmt = $pdo->prepare(
                    "INSERT INTO crm_coupon_audit_logs (
                        coupon_id, assignment_id, invitation_id, referral_profile_id, enrolment_id,
                        actor_type, actor_admin_id, action, summary, previous_json, new_json, ip_address
                     ) VALUES (
                        :cid, :aid, :invid, :rpid, :enid,
                        :atype, :admid, :act, :sum, :prev, :nxt, :ip
                     )"
                );
                $params = [
                    ':cid' => $couponId,
                    ':aid' => $assignmentId,
                    ':invid' => $invitationId,
                    ':rpid' => $referralProfileId,
                    ':enid' => $enrolmentId,
                    ':atype' => in_array($actorType, ['admin', 'student', 'system'], true) ? $actorType : 'system',
                    ':admid' => $actorAdminId,
                    ':act' => substr($action, 0, 80),
                    ':sum' => substr($summary, 0, 500),
                    ':prev' => $prev !== null ? json_encode($prev, JSON_UNESCAPED_UNICODE) : null,
                    ':nxt' => $next !== null ? json_encode($next, JSON_UNESCAPED_UNICODE) : null,
                    ':ip' => Security::clientIp(),
                ];
            } else {
                $stmt = $pdo->prepare(
                    "INSERT INTO crm_coupon_audit_logs (
                        coupon_id, assignment_id, referral_profile_id, enrolment_id,
                        actor_type, actor_admin_id, action, summary, previous_json, new_json, ip_address
                     ) VALUES (
                        :cid, :aid, :rpid, :enid,
                        :atype, :admid, :act, :sum, :prev, :nxt, :ip
                     )"
                );
                $params = [
                    ':cid' => $couponId,
                    ':aid' => $assignmentId,
                    ':rpid' => $referralProfileId,
                    ':enid' => $enrolmentId,
                    ':atype' => in_array($actorType, ['admin', 'student', 'system'], true) ? $actorType : 'system',
                    ':admid' => $actorAdminId,
                    ':act' => substr($action, 0, 80),
                    ':sum' => substr($summary, 0, 500),
                    ':prev' => $prev !== null ? json_encode($prev, JSON_UNESCAPED_UNICODE) : null,
                    ':nxt' => $next !== null ? json_encode($next, JSON_UNESCAPED_UNICODE) : null,
                    ':ip' => Security::clientIp(),
                ];
            }
            $stmt->execute($params);
        } catch (Throwable $e) {
            Response::log('COUPON_AUDIT_ERR: ' . $e->getMessage());
        }
    }

    public static function isMasterCouponExpired(array $coupon): bool
    {
        if (!empty($coupon['valid_until']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$coupon['valid_until'])) {
            if ((string)$coupon['valid_until'] < date('Y-m-d')) {
                return true;
            }
        }
        return ($coupon['status'] ?? '') === 'Expired';
    }

    public static function isReferralProfileActive(array $profile): bool
    {
        if (($profile['status'] ?? '') !== 'Active') {
            return false;
        }
        $today = date('Y-m-d');
        if (!empty($profile['valid_from']) && (string)$profile['valid_from'] > $today) {
            return false;
        }
        if (!empty($profile['valid_until']) && (string)$profile['valid_until'] < $today) {
            return false;
        }
        if ($profile['max_referrals'] !== null && (int)$profile['max_referrals'] > 0) {
            if ((int)($profile['successful_enrolments_count'] ?? 0) >= (int)$profile['max_referrals']) {
                return false;
            }
        }
        return true;
    }

    /**
     * Checks whether a reason string represents meaningful audit input rather than
     * empty / 1-2 character junk ("n", "x") or filler ("none", "no reason", "n/a").
     */
    public static function isMeaningfulReasonText(?string $reason): bool
    {
        $clean = trim((string)preg_replace('/\s+/', ' ', (string)$reason));
        if ($clean === '' || mb_strlen($clean) < 5) {
            return false;
        }
        $alphaNum = (string)preg_replace('/[^a-z0-9]/i', '', $clean);
        if (strlen($alphaNum) < 4) {
            return false;
        }
        if (preg_match('/^(.)\1{2,}$/i', $alphaNum) === 1) {
            return false;
        }
        $lower = strtolower($clean);
        $blocked = [
            'none',
            'no',
            'no reason',
            'noreason',
            'na',
            'n/a',
            'nil',
            'null',
            'nothing',
            'test',
            'testing',
            'asdf',
            'qwerty',
            'ok',
            'okay',
            'reason',
            'revoked',
            'revoke',
        ];
        if (in_array($lower, $blocked, true)) {
            return false;
        }
        return true;
    }

    /**
     * Validates a required audit reason for revocations / reversals / removals.
     */
    public static function validateMeaningfulReason(?string $reason, string $actionLabel = 'revocation'): string
    {
        $clean = Validator::cleanString((string)$reason, 500);
        if (!self::isMeaningfulReasonText($clean)) {
            throw new \RuntimeException(
                "Please enter a meaningful {$actionLabel} reason (minimum 5 characters, e.g. 'Course switched' or 'Duplicate offer assigned')."
            );
        }
        return $clean;
    }

    public static function formatCleanReason(?string $reason): ?string
    {
        $clean = trim((string)preg_replace('/\s+/', ' ', (string)$reason));
        return self::isMeaningfulReasonText($clean) ? $clean : null;
    }

    /**
     * Authoritative server-side coupon discount calculation with caps and min-fee checks.
     *
     * @return array{ok:bool, error?:string, discount_amount:float}
     */
    public static function calculateDiscountForFee(array $coupon, float $grossFee): array
    {
        $gross = FeeHelper::roundMoney(max(0.0, $grossFee));
        $minEligible = FeeHelper::roundMoney((float)($coupon['min_eligible_fee'] ?? 0.0));
        if ($minEligible > 0 && $gross + 0.009 < $minEligible) {
            return [
                'ok' => false,
                'error' => sprintf(
                    'Total fee (₹%.2f) is below this coupon\'s minimum eligible fee (₹%.2f).',
                    $gross,
                    $minEligible
                ),
                'discount_amount' => 0.0,
            ];
        }

        $type = (string)($coupon['discount_type'] ?? 'Fixed Amount');
        $val = max(0.0, (float)($coupon['discount_value'] ?? 0.0));
        $maxCap = $coupon['max_discount_amount'] !== null && (float)$coupon['max_discount_amount'] > 0
            ? FeeHelper::roundMoney((float)$coupon['max_discount_amount'])
            : null;

        if ($type === 'Percentage') {
            $pct = min(100.0, $val);
            $discount = FeeHelper::roundMoney(($gross * $pct) / 100.0);
        } else {
            $discount = FeeHelper::roundMoney($val);
        }

        if ($maxCap !== null && $discount > $maxCap) {
            $discount = $maxCap;
        }

        // Prevent negative payable fees
        $discount = min($gross, max(0.0, $discount));

        return [
            'ok' => true,
            'discount_amount' => $discount,
        ];
    }

    /**
     * Validates a coupon against business eligibility rules, targeting, courses, dates, and usage limits.
     *
     * @return array{ok:bool, error?:string, discount_amount:float}
     */
    public static function validateCouponForEnrolment(
        PDO $pdo,
        array $coupon,
        array $context
    ): array {
        $status = (string)($coupon['status'] ?? 'Draft');
        if ($status === 'Disabled' || $status === 'Draft') {
            return ['ok' => false, 'error' => "Coupon {$coupon['coupon_code']} is currently {$status}.", 'discount_amount' => 0.0];
        }
        $today = date('Y-m-d');
        if (!empty($coupon['valid_from']) && (string)$coupon['valid_from'] > $today) {
            return ['ok' => false, 'error' => "Coupon {$coupon['coupon_code']} is not valid until {$coupon['valid_from']}.", 'discount_amount' => 0.0];
        }
        if (self::isMasterCouponExpired($coupon)) {
            return ['ok' => false, 'error' => "Coupon {$coupon['coupon_code']} has expired.", 'discount_amount' => 0.0];
        }

        $usageLimit = $coupon['usage_limit'] !== null ? (int)$coupon['usage_limit'] : null;
        $usedCount = (int)($coupon['used_count'] ?? 0);
        if ($usageLimit !== null && $usageLimit > 0 && $usedCount >= $usageLimit) {
            return ['ok' => false, 'error' => "Coupon {$coupon['coupon_code']} has reached its maximum usage limit ({$usageLimit}).", 'discount_amount' => 0.0];
        }

        // Check active pending assignments & un-expired invitations against usage limit
        if ($usageLimit !== null && $usageLimit > 0) {
            $excludeEnrolId = isset($context['enrolment_id']) ? (int)$context['enrolment_id'] : 0;
            $excludeAssignmentId = isset($context['exclude_assignment_id']) ? (int)$context['exclude_assignment_id'] : 0;
            $excludeInvId = isset($context['exclude_invitation_id']) ? (int)$context['exclude_invitation_id'] : 0;
            $excludeEnqId = isset($context['enquiry_id']) ? (int)$context['enquiry_id'] : 0;
            $stuNormMob = Validator::normalizeIndianMobile((string)($context['mobile_number'] ?? ''));

            $pendStmt = $pdo->prepare(
                "SELECT id, enrolment_id, enquiry_id
                 FROM crm_coupon_assignments
                 WHERE coupon_id = :cid
                   AND status IN ('Assigned','Viewed','Applied','Accepted','Pending Enrolment')"
            );
            $pendStmt->execute([':cid' => (int)$coupon['id']]);
            $activePendingCount = 0;
            foreach ($pendStmt->fetchAll() as $pRow) {
                $pAid = (int)($pRow['id'] ?? 0);
                $pEnrolId = (int)($pRow['enrolment_id'] ?? 0);
                $pEnqId = !empty($pRow['enquiry_id']) ? (int)$pRow['enquiry_id'] : 0;
                if ($excludeAssignmentId > 0 && $pAid === $excludeAssignmentId) {
                    continue;
                }
                if ($excludeEnrolId > 0 && $pEnrolId === $excludeEnrolId) {
                    continue;
                }
                if ($excludeEnrolId === 0 && $excludeEnqId > 0 && $pEnqId === $excludeEnqId) {
                    continue;
                }
                $activePendingCount++;
            }

            $activeInvCount = 0;
            if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
                $invStmt = $pdo->prepare(
                    "SELECT id, enquiry_id, enrolment_id, assignment_id, mobile_number
                     FROM crm_coupon_invitations
                     WHERE coupon_id = :cid
                       AND status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Pending Enrolment','Reserved')
                       AND expires_at >= NOW()"
                );
                $invStmt->execute([':cid' => (int)$coupon['id']]);
                foreach ($invStmt->fetchAll() as $invRow) {
                    $iId = (int)($invRow['id'] ?? 0);
                    $iEnqId = !empty($invRow['enquiry_id']) ? (int)$invRow['enquiry_id'] : 0;
                    $iEnrolId = !empty($invRow['enrolment_id']) ? (int)$invRow['enrolment_id'] : 0;
                    $iAssignId = !empty($invRow['assignment_id']) ? (int)$invRow['assignment_id'] : 0;
                    $iMob = Validator::normalizeIndianMobile((string)($invRow['mobile_number'] ?? ''));

                    if ($excludeInvId > 0 && $iId === $excludeInvId) {
                        continue;
                    }
                    if ($excludeAssignmentId > 0 && $iAssignId > 0 && $iAssignId === $excludeAssignmentId) {
                        continue;
                    }
                    if ($excludeEnrolId > 0 && $iEnrolId > 0 && $iEnrolId === $excludeEnrolId) {
                        continue;
                    }
                    if ($excludeEnqId > 0 && $iEnqId > 0 && $iEnqId === $excludeEnqId) {
                        continue;
                    }
                    if ($iEnrolId === 0 && $stuNormMob !== '' && $iMob !== '' && $iMob === $stuNormMob) {
                        continue;
                    }
                    $activeInvCount++;
                }
            }

            if (($usedCount + $activePendingCount + $activeInvCount) >= $usageLimit) {
                return [
                    'ok' => false,
                    'error' => "Coupon {$coupon['coupon_code']} already has active/reserved offers reaching its usage limit.",
                    'discount_amount' => 0.0,
                ];
            }
        }

        // Per-student coupon usage limit check (enforces max_usage_per_student & single-use non-reuse after reversal)
        $isSingleUse = self::isSingleUseCouponForStudent($coupon);
        $perStudentLimit = isset($coupon['max_usage_per_student']) && $coupon['max_usage_per_student'] !== null
            ? (int)$coupon['max_usage_per_student']
            : null;
        $effectiveStudentLimit = ($perStudentLimit !== null && $perStudentLimit > 0)
            ? $perStudentLimit
            : ($isSingleUse ? 1 : null);
        if ($effectiveStudentLimit !== null) {
            $studentUsedCount = self::countStudentCouponUsage($pdo, (int)$coupon['id'], $context, $isSingleUse);
            if ($studentUsedCount >= $effectiveStudentLimit) {
                return [
                    'ok' => false,
                    'error' => $isSingleUse
                        ? "Coupon {$coupon['coupon_code']} is single-use and has already been claimed/reversed for this student."
                        : "Coupon {$coupon['coupon_code']} has already reached its per-student limit ({$effectiveStudentLimit}) for this student.",
                    'discount_amount' => 0.0,
                ];
            }
        }

        // Course applicability check
        $courseId = isset($context['course_id']) && is_numeric($context['course_id']) ? (int)$context['course_id'] : 0;
        $allowedCourses = self::decodeIdList($coupon['applicable_course_ids_json'] ?? null);
        if (!empty($allowedCourses)) {
            if ($courseId <= 0 || !in_array($courseId, $allowedCourses, true)) {
                return [
                    'ok' => false,
                    'error' => "Coupon {$coupon['coupon_code']} is not applicable to the selected course.",
                    'discount_amount' => 0.0,
                ];
            }
        }

        // Individual student restriction check
        if (($coupon['category'] ?? '') === 'Individual') {
            $targetMob = Validator::normalizeIndianMobile((string)($coupon['target_student_mobile'] ?? ''));
            $targetEmail = strtolower(trim((string)($coupon['target_student_email'] ?? '')));
            $targetEnqId = !empty($coupon['target_enquiry_id']) ? (int)$coupon['target_enquiry_id'] : 0;

            $stuMob = Validator::normalizeIndianMobile((string)($context['mobile_number'] ?? ''));
            $stuEmail = strtolower(trim((string)($context['email'] ?? '')));
            $stuEnqId = !empty($context['enquiry_id']) ? (int)$context['enquiry_id'] : 0;

            if ($targetEnqId > 0 && $stuEnqId > 0 && $targetEnqId !== $stuEnqId) {
                return ['ok' => false, 'error' => 'This individual coupon belongs to a different student enquiry.', 'discount_amount' => 0.0];
            }
            if ($targetMob !== '' && $stuMob !== '' && $targetMob !== $stuMob) {
                return ['ok' => false, 'error' => 'This individual coupon is restricted to a different student mobile number.', 'discount_amount' => 0.0];
            }
            if ($targetEmail !== '' && $stuEmail !== '' && $targetEmail !== $stuEmail) {
                return ['ok' => false, 'error' => 'This individual coupon is restricted to a different student email address.', 'discount_amount' => 0.0];
            }
        }

        // Referral profile active check if Referral coupon
        if (($coupon['category'] ?? '') === 'Referral' && !empty($coupon['referral_profile_id'])) {
            $rpStmt = $pdo->prepare("SELECT * FROM crm_referral_profiles WHERE id = :id LIMIT 1");
            $rpStmt->execute([':id' => (int)$coupon['referral_profile_id']]);
            $rp = $rpStmt->fetch();
            if ($rp && !self::isReferralProfileActive($rp)) {
                return ['ok' => false, 'error' => 'The linked referral profile is inactive or expired.', 'discount_amount' => 0.0];
            }
        }

        // Combinability with extra manual fee discounts (Scholarships remain independently combinable unless total exceeds gross fee)
        $otherManualExtra = array_key_exists('other_discount_amount', $context)
            ? max(0.0, (float)$context['other_discount_amount'])
            : max(0.0, (float)($context['manual_discount_amount'] ?? 0.0));
        if ($otherManualExtra > 0.009 && empty($coupon['combinable_with_other_discounts'])) {
            return [
                'ok' => false,
                'error' => "Coupon {$coupon['coupon_code']} cannot be combined with other manual discounts.",
                'discount_amount' => 0.0,
            ];
        }

        $grossFee = (float)($context['gross_fee'] ?? 0.0);
        return self::calculateDiscountForFee($coupon, $grossFee);
    }

    public static function isSingleUseCouponForStudent(array $coupon): bool
    {
        if (isset($coupon['max_usage_per_student']) && $coupon['max_usage_per_student'] !== null && (int)$coupon['max_usage_per_student'] === 1) {
            return true;
        }
        if ((string)($coupon['category'] ?? '') === 'Individual') {
            return true;
        }
        if (isset($coupon['usage_limit']) && $coupon['usage_limit'] !== null && (int)$coupon['usage_limit'] === 1) {
            return true;
        }
        return false;
    }

    /**
     * Counts redeemed + active pending offers of a coupon belonging to the same student
     * (excluding the current assignment/invitation/enrolment being evaluated).
     * When $includeReversed is true (single-use coupon restriction), prior Reversed redemptions
     * continue to count against the same student so the reversed student cannot auto-reuse it.
     */
    public static function countStudentCouponUsage(PDO $pdo, int $couponId, array $context, bool $includeReversed = false): int
    {
        $excludeEnrolId = isset($context['enrolment_id']) ? (int)$context['enrolment_id'] : 0;
        $excludeAssignmentId = isset($context['exclude_assignment_id']) ? (int)$context['exclude_assignment_id'] : 0;
        $excludeInvId = isset($context['exclude_invitation_id']) ? (int)$context['exclude_invitation_id'] : 0;
        $excludeEnqId = isset($context['enquiry_id']) ? (int)$context['enquiry_id'] : 0;

        $stuMob = Validator::normalizeIndianMobile((string)($context['mobile_number'] ?? ''));
        $stuEmail = strtolower(trim((string)($context['email'] ?? '')));

        if ($excludeEnrolId <= 0 && $excludeEnqId <= 0 && $stuMob === '' && $stuEmail === '') {
            return 0;
        }

        $count = 0;
        $countedInvIds = [];

        $assignStatuses = $includeReversed
            ? "'Assigned','Viewed','Applied','Accepted','Pending Enrolment','Redeemed','Reversed'"
            : "'Assigned','Viewed','Applied','Accepted','Pending Enrolment','Redeemed'";
        $aStmt = $pdo->prepare(
            "SELECT ca.id, ca.enrolment_id, ca.enquiry_id, ca.status, en.mobile_number, en.email
             FROM crm_coupon_assignments ca
             INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
             WHERE ca.coupon_id = :cid
               AND ca.status IN ({$assignStatuses})"
        );
        $aStmt->execute([':cid' => $couponId]);
        foreach ($aStmt->fetchAll() as $row) {
            $aId = (int)$row['id'];
            $rEnrolId = (int)$row['enrolment_id'];
            $rEnqId = !empty($row['enquiry_id']) ? (int)$row['enquiry_id'] : 0;

            if ($excludeAssignmentId > 0 && $aId === $excludeAssignmentId) {
                continue;
            }
            if ($excludeEnrolId > 0 && $rEnrolId === $excludeEnrolId) {
                continue;
            }
            if ($excludeEnrolId === 0 && $excludeInvId > 0 && $excludeEnqId > 0 && $rEnqId === $excludeEnqId && !in_array((string)$row['status'], ['Redeemed', 'Reversed'], true)) {
                continue;
            }

            $rMob = Validator::normalizeIndianMobile((string)($row['mobile_number'] ?? ''));
            $rEmail = strtolower(trim((string)($row['email'] ?? '')));

            $sameStudent = ($excludeEnqId > 0 && $rEnqId === $excludeEnqId)
                || ($stuMob !== '' && $rMob !== '' && $stuMob === $rMob)
                || ($stuEmail !== '' && $rEmail !== '' && $stuEmail === $rEmail);

            if ($sameStudent) {
                $count++;
            }
        }

        if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $invStatuses = $includeReversed
                ? "'Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Pending Enrolment','Reserved','Redeemed','Reversed'"
                : "'Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Pending Enrolment','Reserved','Redeemed'";
            $iStmt = $pdo->prepare(
                "SELECT id, enquiry_id, enrolment_id, assignment_id, mobile_number, email, status
                 FROM crm_coupon_invitations
                 WHERE coupon_id = :cid
                   AND assignment_id IS NULL
                   AND status IN ({$invStatuses})
                   AND (status IN ('Redeemed','Reversed') OR expires_at >= NOW())"
            );
            $iStmt->execute([':cid' => $couponId]);
            foreach ($iStmt->fetchAll() as $ir) {
                $iId = (int)$ir['id'];
                if ($excludeInvId > 0 && $iId === $excludeInvId) {
                    continue;
                }
                if (isset($countedInvIds[$iId])) {
                    continue;
                }
                $iEnrolId = !empty($ir['enrolment_id']) ? (int)$ir['enrolment_id'] : 0;
                $iEnqId = !empty($ir['enquiry_id']) ? (int)$ir['enquiry_id'] : 0;

                if ($excludeEnrolId > 0 && $iEnrolId > 0 && $iEnrolId === $excludeEnrolId) {
                    continue;
                }
                if ($excludeEnrolId > 0 && $iEnrolId === 0 && $excludeEnqId > 0 && $iEnqId === $excludeEnqId && (string)$ir['status'] !== 'Redeemed') {
                    continue;
                }
                if ($excludeEnrolId === 0 && $excludeInvId > 0 && $excludeEnqId > 0 && $iEnqId === $excludeEnqId && (string)$ir['status'] !== 'Redeemed') {
                    continue;
                }

                $iMob = Validator::normalizeIndianMobile((string)($ir['mobile_number'] ?? ''));
                $iEmail = strtolower(trim((string)($ir['email'] ?? '')));

                $sameStudent = ($excludeEnqId > 0 && $iEnqId === $excludeEnqId)
                    || ($stuMob !== '' && $iMob !== '' && $stuMob === $iMob)
                    || ($stuEmail !== '' && $iEmail !== '' && $stuEmail === $iEmail);

                if ($sameStudent) {
                    $countedInvIds[$iId] = true;
                    $count++;
                }
            }
        }

        return $count;
    }

    /**
     * Grants coupon eligibility (or applies coupon discount during enrolment creation) inside an active transaction.
     * - When $immediatelyApplied === false (e.g. coupons/assign.php or assign-only):
     *   Assigning a coupon NEVER auto-applies the discount or marks it Redeemed; discount stays 0.00 and
     *   fee_adjustment_applied = 0 until the student manually enters & applies the code.
     * - When $immediatelyApplied === true (applied directly inside Enrolment creation where FeeHelper::createStudentFeeAccount
     *   already deducted $potentialDiscountAmount): stores status = 'Applied' (upgraded to 'Redeemed' by onEnrolmentConfirmedInTx
     *   without double-deducting), discount_amount = applied coupon discount, final_payable_snapshot = discounted final payable,
     *   and fee_adjustment_applied = 1.
     */
    public static function assignCouponInTx(
        PDO $pdo,
        int $couponId,
        int $enrolmentId,
        ?int $studentFeeId,
        ?int $enquiryId,
        array $feeBreakdown,
        float $potentialDiscountAmount,
        int $actorAdminId,
        bool $immediatelyApplied = false,
        ?string $customTerms = null
    ): array {
        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => $couponId]);
        $coupon = $cStmt->fetch();
        if (!$coupon) {
            throw new \RuntimeException('Selected coupon was not found.');
        }

        // Prevent duplicate non-revoked/non-removed/non-rejected assignment on same enrolment
        $dupStmt = $pdo->prepare(
            "SELECT id, coupon_code_snapshot, status
             FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND status IN ('Assigned','Viewed','Applied','Accepted','Pending Enrolment','Redeemed')
             LIMIT 1 FOR UPDATE"
        );
        $dupStmt->execute([':enid' => $enrolmentId]);
        if ($existingAssign = $dupStmt->fetch()) {
            throw new \RuntimeException(
                "This enrolment already has an active/redeemed coupon offer ({$existingAssign['coupon_code_snapshot']} - {$existingAssign['status']}). Revoke it first before assigning another."
            );
        }

        $grossFee = FeeHelper::roundMoney((float)($feeBreakdown['gross_fee'] ?? 0.0));
        $manualDiscount = max(0.0, FeeHelper::roundMoney((float)($feeBreakdown['manual_discount'] ?? 0.0)));
        $taxAmount = max(0.0, FeeHelper::roundMoney((float)($feeBreakdown['tax_amount'] ?? 0.0)));
        $potentialRounded = max(0.0, FeeHelper::roundMoney($potentialDiscountAmount));

        if ($immediatelyApplied) {
            $status = self::resolveSafeAssignmentStatus($pdo, 'Applied');
            $storedDiscount = min(max(0.0, FeeHelper::roundMoney($grossFee - $manualDiscount)), $potentialRounded);
            $originalTotalFee = isset($feeBreakdown['original_total_fee']) && is_numeric($feeBreakdown['original_total_fee'])
                ? max(0.0, FeeHelper::roundMoney((float)$feeBreakdown['original_total_fee']))
                : max(0.0, FeeHelper::roundMoney($grossFee - $manualDiscount + $taxAmount));
            $storedFinalPayable = isset($feeBreakdown['final_payable']) && is_numeric($feeBreakdown['final_payable'])
                ? max(0.0, FeeHelper::roundMoney((float)$feeBreakdown['final_payable']))
                : max(0.0, FeeHelper::roundMoney($grossFee - $manualDiscount - $storedDiscount + $taxAmount));
            $feeAdjustmentApplied = 1;
            $acceptedFinalFeeVal = 1;
        } else {
            $status = 'Assigned';
            $storedDiscount = 0.00;
            $originalTotalFee = isset($feeBreakdown['final_payable']) && is_numeric($feeBreakdown['final_payable'])
                ? max(0.0, FeeHelper::roundMoney((float)$feeBreakdown['final_payable']))
                : max(0.0, FeeHelper::roundMoney($grossFee - $manualDiscount + $taxAmount));
            $storedFinalPayable = $originalTotalFee;
            $feeAdjustmentApplied = 0;
            $acceptedFinalFeeVal = 0;
        }

        $terms = ($customTerms !== null && trim($customTerms) !== '')
            ? trim($customTerms)
            : (string)($coupon['terms_conditions'] ?? '');

        $hasAcceptedFinalCol = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');
        $hasAppliedAtCol = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'applied_at');

        $cols = [
            'coupon_id', 'enrolment_id', 'student_fee_id', 'enquiry_id',
            'coupon_code_snapshot', 'coupon_name_snapshot', 'category_snapshot',
            'original_course_fee', 'original_total_fee',
            'discount_type_snapshot', 'discount_value_snapshot', 'discount_amount', 'final_payable_snapshot',
            'offer_terms_snapshot', 'status', 'valid_from', 'expires_at',
            'assigned_by_admin_id', 'assigned_at', 'redeemed_at', 'fee_adjustment_applied',
        ];
        $vals = [
            ':cid', ':enid', ':sfid', ':eid',
            ':ccode', ':cname', ':ccat',
            ':ocf', ':otf',
            ':dtype', ':dval', ':damt', ':fp',
            ':terms', ':st', ':vf', ':exp',
            ':by_id', 'NOW()', 'NULL', ':faa',
        ];
        if ($hasAcceptedFinalCol) {
            $cols[] = 'accepted_final_fee';
            $vals[] = ':aff';
        }
        if ($hasAppliedAtCol && $immediatelyApplied) {
            $cols[] = 'applied_at';
            $vals[] = 'NOW()';
        }

        $insSql = "INSERT INTO crm_coupon_assignments (" . implode(', ', $cols) . ") VALUES (" . implode(', ', $vals) . ")";
        $params = [
            ':cid' => $couponId,
            ':enid' => $enrolmentId,
            ':sfid' => $studentFeeId,
            ':eid' => $enquiryId,
            ':ccode' => (string)$coupon['coupon_code'],
            ':cname' => (string)$coupon['coupon_name'],
            ':ccat' => (string)$coupon['category'],
            ':ocf' => FeeHelper::roundMoney((float)($feeBreakdown['course_fee'] ?? 0.0)),
            ':otf' => $originalTotalFee,
            ':dtype' => (string)$coupon['discount_type'],
            ':dval' => FeeHelper::roundMoney((float)$coupon['discount_value']),
            ':damt' => $storedDiscount,
            ':fp' => $storedFinalPayable,
            ':terms' => $terms !== '' ? $terms : null,
            ':st' => $status,
            ':vf' => !empty($coupon['valid_from']) ? (string)$coupon['valid_from'] : null,
            ':exp' => !empty($coupon['valid_until']) ? (string)$coupon['valid_until'] : null,
            ':by_id' => $actorAdminId > 0 ? $actorAdminId : null,
            ':faa' => $feeAdjustmentApplied,
        ];
        if ($hasAcceptedFinalCol) {
            $params[':aff'] = $acceptedFinalFeeVal;
        }

        $ins = $pdo->prepare($insSql);
        $ins->execute($params);
        $assignmentId = (int)$pdo->lastInsertId();

        self::logAudit(
            $pdo,
            $couponId,
            $assignmentId,
            !empty($coupon['referral_profile_id']) ? (int)$coupon['referral_profile_id'] : null,
            $enrolmentId,
            'admin',
            $actorAdminId > 0 ? $actorAdminId : null,
            $immediatelyApplied ? 'applied_at_enrolment' : 'assigned',
            $immediatelyApplied
                ? sprintf(
                    'Coupon %s applied at enrolment #%d (-₹%.2f, final payable ₹%.2f)',
                    $coupon['coupon_code'],
                    $enrolmentId,
                    $storedDiscount,
                    $storedFinalPayable
                )
                : sprintf(
                    'Coupon %s assigned to enrolment #%d (eligible up to ₹%.2f, manual application required, status: %s)',
                    $coupon['coupon_code'],
                    $enrolmentId,
                    $potentialRounded,
                    $status
                ),
            null,
            [
                'assignment_id' => $assignmentId,
                'coupon_code' => $coupon['coupon_code'],
                'potential_discount_amount' => $potentialRounded,
                'applied_discount_amount' => $storedDiscount,
                'final_payable' => $storedFinalPayable,
                'fee_adjustment_applied' => $feeAdjustmentApplied,
                'status' => $status,
            ]
        );

        Auth::auditLog($pdo, $actorAdminId > 0 ? $actorAdminId : null, 'coupons', $immediatelyApplied ? 'coupon_applied_enrolment' : 'coupon_assigned', $assignmentId, null, [
            'coupon_id' => $couponId,
            'coupon_code' => $coupon['coupon_code'],
            'enrolment_id' => $enrolmentId,
            'potential_discount_amount' => $potentialRounded,
            'applied_discount_amount' => $storedDiscount,
            'status' => $status,
        ]);

        return [
            'assignment_id' => $assignmentId,
            'coupon_id' => $couponId,
            'coupon_code' => (string)$coupon['coupon_code'],
            'coupon_name' => (string)$coupon['coupon_name'],
            'discount_amount' => $storedDiscount,
            'potential_discount_amount' => $potentialRounded,
            'final_payable' => $storedFinalPayable,
            'status' => $status,
        ];
    }

    /**
     * Re-computes an enrolment's authoritative pre-coupon fee breakdown, scholarship discount,
     * other manual discount, coupon discount, tax, and paid balance cleanly.
     */
    public static function getEnrolmentFeeContextForCoupon(PDO $pdo, int $enrolmentId): array
    {
        $enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
        $enStmt->execute([':id' => $enrolmentId]);
        $enrol = $enStmt->fetch();
        if (!$enrol) {
            throw new \RuntimeException('Enrolment record not found.');
        }

        $sf = null;
        if (SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
            $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE enrolment_id = :enid LIMIT 1");
            $sfStmt->execute([':enid' => $enrolmentId]);
            $sf = $sfStmt->fetch() ?: null;
        }

        if ($sf) {
            $courseFee = FeeHelper::roundMoney((float)$sf['course_fee']);
            $registrationFee = FeeHelper::roundMoney((float)$sf['registration_fee']);
            $admissionFee = FeeHelper::roundMoney((float)$sf['admission_fee']);
            $additionalCharges = FeeHelper::roundMoney((float)$sf['additional_charges']);
            $taxPercent = max(0.0, FeeHelper::roundMoney((float)($sf['tax_percent'] ?? 0.0)));

            $bd = FeeHelper::resolveDiscountsBreakdownInTx($pdo, $sf);
            $subTotalGross = (float)$bd['gross_fee'];
            $scholarshipDiscount = (float)$bd['scholarship_discount'];
            $otherDiscount = (float)$bd['other_discount'];
            $activeCouponDiscount = (float)$bd['coupon_discount'];
            $manualDiscount = FeeHelper::roundMoney($scholarshipDiscount + $otherDiscount);

            $preCouponBreakdown = FeeHelper::computeBreakdown(
                $courseFee,
                $registrationFee,
                $admissionFee,
                $additionalCharges,
                $manualDiscount,
                $taxPercent
            );
            $originalTotalFee = (float)$preCouponBreakdown['final_payable'];
            $discountBaseFee = max(0.0, FeeHelper::roundMoney($subTotalGross - $manualDiscount));
            $grossWithPreTax = FeeHelper::roundMoney($subTotalGross + (float)$preCouponBreakdown['tax_amount']);
            $netPaid = max(0.0, FeeHelper::roundMoney((float)$sf['total_paid'] - (float)$sf['total_refunded']));

            return [
                'enrolment' => $enrol,
                'student_fee' => $sf,
                'student_fee_id' => (int)$sf['id'],
                'course_id' => !empty($enrol['course_id']) ? (int)$enrol['course_id'] : null,
                'course_fee' => $courseFee,
                'registration_fee' => $registrationFee,
                'admission_fee' => $admissionFee,
                'additional_charges' => $additionalCharges,
                'sub_total_gross' => $subTotalGross,
                'tax_percent' => $taxPercent,
                'tax_amount' => (float)$preCouponBreakdown['tax_amount'],
                'discount_base_fee' => $discountBaseFee,
                'original_total_fee' => $originalTotalFee,
                'gross_fee' => $grossWithPreTax,
                'scholarship_discount' => $scholarshipDiscount,
                'other_discount' => $otherDiscount,
                'coupon_discount' => $activeCouponDiscount,
                'manual_discount' => $manualDiscount,
                'net_paid' => $netPaid,
            ];
        }

        $courseFee = FeeHelper::roundMoney((float)($enrol['total_fee'] ?? 0.0));
        if ($courseFee <= 0 && !empty($enrol['course_id'])) {
            $courseFee = self::resolveCourseGrossFee($pdo, (int)$enrol['course_id']);
        }
        $manualDiscount = max(0.0, FeeHelper::roundMoney((float)($enrol['discount_amount'] ?? 0.0)));
        $preCouponBreakdown = FeeHelper::computeBreakdown($courseFee, 0.0, 0.0, 0.0, $manualDiscount, 0.0);
        $originalTotalFee = (float)$preCouponBreakdown['final_payable'];
        $discountBaseFee = max(0.0, FeeHelper::roundMoney($courseFee - $manualDiscount));

        return [
            'enrolment' => $enrol,
            'student_fee' => null,
            'student_fee_id' => 0,
            'course_id' => !empty($enrol['course_id']) ? (int)$enrol['course_id'] : null,
            'course_fee' => $courseFee,
            'registration_fee' => 0.0,
            'admission_fee' => 0.0,
            'additional_charges' => 0.0,
            'sub_total_gross' => $courseFee,
            'tax_percent' => 0.0,
            'tax_amount' => 0.0,
            'discount_base_fee' => $discountBaseFee,
            'original_total_fee' => $originalTotalFee,
            'gross_fee' => $courseFee,
            'scholarship_discount' => 0.0,
            'other_discount' => $manualDiscount,
            'coupon_discount' => 0.0,
            'manual_discount' => $manualDiscount,
            'net_paid' => 0.0,
        ];
    }

    /**
     * Bridges an active enquiry/enrolment coupon invitation (crm_coupon_invitations) into
     * crm_coupon_assignments when no corresponding assignment row exists yet.
     * Preserves unapplied status ('Assigned' with discount_amount = 0) so manual coupon entry
     * is always required unless the applicant already applied the invitation link.
     */
    public static function syncLinkedInvitationToAssignmentInTx(
        PDO $pdo,
        int $enrolmentId,
        ?string $preferredNormCode = null
    ): ?array {
        if (
            $enrolmentId <= 0
            || !self::tablesReady($pdo)
            || !SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')
        ) {
            return null;
        }

        $enStmt = $pdo->prepare("SELECT id, enquiry_id, mobile_number FROM crm_enrolments WHERE id = :id LIMIT 1");
        $enStmt->execute([':id' => $enrolmentId]);
        $enrol = $enStmt->fetch();
        if (!$enrol) {
            return null;
        }
        $enquiryId = !empty($enrol['enquiry_id']) ? (int)$enrol['enquiry_id'] : 0;

        $whereParts = ["enrolment_id = :enid"];
        $params = [':enid' => $enrolmentId];
        if ($enquiryId > 0) {
            $whereParts[] = "(enquiry_id = :eid AND enrolment_id IS NULL)";
            $params[':eid'] = $enquiryId;
        }

        $invStmt = $pdo->prepare(
            "SELECT *
             FROM crm_coupon_invitations
             WHERE (" . implode(' OR ', $whereParts) . ")
               AND status NOT IN ('Revoked', 'Reversed', 'Rejected', 'Expired')
             ORDER BY CASE WHEN status IN ('Redeemed','Accepted','Pending Enrolment','Reserved','Applied') THEN 0 ELSE 1 END ASC, id DESC"
        );
        $invStmt->execute($params);
        $invRows = $invStmt->fetchAll();
        if (empty($invRows)) {
            return null;
        }

        $targetInv = null;
        if ($preferredNormCode !== null && $preferredNormCode !== '') {
            foreach ($invRows as $cand) {
                if (hash_equals(self::normalizeCode((string)$cand['coupon_code_snapshot']), $preferredNormCode)) {
                    $targetInv = $cand;
                    break;
                }
            }
        }
        if ($targetInv === null) {
            $targetInv = $invRows[0];
        }

        if (!empty($targetInv['expires_at']) && strtotime((string)$targetInv['expires_at']) < time()) {
            return null;
        }

        // Check if an assignment already exists for this enrolment + coupon
        $dupStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND coupon_id = :cid AND status NOT IN ('Revoked', 'Reversed')
             ORDER BY id DESC LIMIT 1"
        );
        $dupStmt->execute([
            ':enid' => $enrolmentId,
            ':cid' => (int)$targetInv['coupon_id'],
        ]);
        if ($existingAssign = $dupStmt->fetch()) {
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET enrolment_id = COALESCE(enrolment_id, :enid),
                     assignment_id = COALESCE(assignment_id, :aid)
                 WHERE id = :id"
            )->execute([
                ':enid' => $enrolmentId,
                ':aid' => (int)$existingAssign['id'],
                ':id' => (int)$targetInv['id'],
            ]);
            return $existingAssign;
        }

        // Do not overwrite an existing non-revoked assignment for another coupon on the same enrolment
        $otherStmt = $pdo->prepare(
            "SELECT id FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND status IN ('Assigned','Viewed','Applied','Accepted','Pending Enrolment','Redeemed')
             LIMIT 1"
        );
        $otherStmt->execute([':enid' => $enrolmentId]);
        if ($otherStmt->fetchColumn()) {
            return null;
        }

        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $origTotal = (float)$ctx['original_total_fee'];
        $invStatus = (string)$targetInv['status'];
        $wasAppliedOnInv = in_array($invStatus, ['Applied', 'Accepted', 'Pending Enrolment', 'Reserved', 'Redeemed'], true);

        if ($invStatus === 'Redeemed') {
            $assignStatus = 'Redeemed';
        } elseif ($invStatus === 'Pending Enrolment') {
            $assignStatus = self::resolveSafeAssignmentStatus($pdo, 'Pending Enrolment');
        } elseif (in_array($invStatus, ['Accepted', 'Reserved'], true)) {
            $assignStatus = 'Accepted';
        } elseif ($invStatus === 'Applied') {
            $assignStatus = self::resolveSafeAssignmentStatus($pdo, 'Applied');
        } elseif ($invStatus === 'Removed') {
            $assignStatus = self::resolveSafeAssignmentStatus($pdo, 'Removed');
        } elseif ($invStatus === 'Viewed') {
            $assignStatus = 'Viewed';
        } else {
            $assignStatus = 'Assigned';
        }

        $storedDisc = $wasAppliedOnInv ? FeeHelper::roundMoney((float)($targetInv['discount_amount_snapshot'] ?? 0.0)) : 0.00;
        $storedFinal = $wasAppliedOnInv && (float)($targetInv['final_payable_snapshot'] ?? 0.0) > 0
            ? FeeHelper::roundMoney((float)$targetInv['final_payable_snapshot'])
            : $origTotal;

        $hasAppliedAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'applied_at');
        $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'pending_enrolment_at');
        $hasAccFinal = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');

        $cols = [
            'coupon_id', 'enrolment_id', 'student_fee_id', 'enquiry_id',
            'coupon_code_snapshot', 'coupon_name_snapshot', 'category_snapshot',
            'original_course_fee', 'original_total_fee',
            'discount_type_snapshot', 'discount_value_snapshot', 'discount_amount', 'final_payable_snapshot',
            'offer_terms_snapshot', 'status', 'valid_from', 'expires_at',
            'assigned_by_admin_id', 'assigned_at', 'viewed_at', 'accepted_at', 'redeemed_at',
            'student_consent_ip', 'student_user_agent', 'fee_adjustment_applied',
        ];
        $vals = [
            ':cid', ':enid', ':sfid', ':eid',
            ':ccode', ':cname', ':ccat',
            ':ocf', ':otf',
            ':dtype', ':dval', ':damt', ':fp',
            ':terms', ':st', ':vf', ':exp',
            ':by_id', ':asg_at', ':vw_at', ':acc_at', ':red_at',
            ':ip', ':ua', '0',
        ];
        $paramsIns = [
            ':cid' => (int)$targetInv['coupon_id'],
            ':enid' => $enrolmentId,
            ':sfid' => $ctx['student_fee_id'] > 0 ? (int)$ctx['student_fee_id'] : null,
            ':eid' => $enquiryId > 0 ? $enquiryId : (!empty($targetInv['enquiry_id']) ? (int)$targetInv['enquiry_id'] : null),
            ':ccode' => (string)$targetInv['coupon_code_snapshot'],
            ':cname' => (string)$targetInv['coupon_name_snapshot'],
            ':ccat' => (string)$targetInv['category_snapshot'],
            ':ocf' => FeeHelper::roundMoney((float)$ctx['course_fee']),
            ':otf' => $origTotal,
            ':dtype' => (string)$targetInv['discount_type_snapshot'],
            ':dval' => FeeHelper::roundMoney((float)$targetInv['discount_value_snapshot']),
            ':damt' => $storedDisc,
            ':fp' => $storedFinal,
            ':terms' => $targetInv['terms_snapshot'] ?? null,
            ':st' => $assignStatus,
            ':vf' => null,
            ':exp' => !empty($targetInv['expires_at']) ? substr((string)$targetInv['expires_at'], 0, 10) : null,
            ':by_id' => !empty($targetInv['created_by_admin_id']) ? (int)$targetInv['created_by_admin_id'] : null,
            ':asg_at' => $targetInv['created_at'] ?? date('Y-m-d H:i:s'),
            ':vw_at' => $targetInv['viewed_at'] ?? null,
            ':acc_at' => $targetInv['accepted_at'] ?? null,
            ':red_at' => $targetInv['redeemed_at'] ?? null,
            ':ip' => $targetInv['student_consent_ip'] ?? null,
            ':ua' => $targetInv['student_user_agent'] ?? null,
        ];
        if ($hasAppliedAt) {
            $cols[] = 'applied_at';
            $vals[] = ':app_at';
            $paramsIns[':app_at'] = $targetInv['applied_at'] ?? null;
        }
        if ($hasPendingAt) {
            $cols[] = 'pending_enrolment_at';
            $vals[] = ':pend_at';
            $paramsIns[':pend_at'] = ($invStatus === 'Pending Enrolment') ? ($targetInv['pending_enrolment_at'] ?? date('Y-m-d H:i:s')) : null;
        }
        if ($hasAccFinal) {
            $cols[] = 'accepted_final_fee';
            $vals[] = ':aff';
            $paramsIns[':aff'] = in_array($invStatus, ['Accepted', 'Pending Enrolment', 'Reserved', 'Redeemed'], true) ? 1 : 0;
        }

        $pdo->prepare("INSERT INTO crm_coupon_assignments (" . implode(', ', $cols) . ") VALUES (" . implode(', ', $vals) . ")")
            ->execute($paramsIns);
        $newAid = (int)$pdo->lastInsertId();

        $pdo->prepare(
            "UPDATE crm_coupon_invitations
             SET enrolment_id = :enid, assignment_id = :aid
             WHERE id = :id"
        )->execute([
            ':enid' => $enrolmentId,
            ':aid' => $newAid,
            ':id' => (int)$targetInv['id'],
        ]);

        self::logAudit(
            $pdo,
            (int)$targetInv['coupon_id'],
            $newAid,
            null,
            $enrolmentId,
            'system',
            null,
            'invitation_bridged_to_assignment',
            "Linked invitation #{$targetInv['id']} ({$targetInv['coupon_code_snapshot']}, status {$invStatus}) to enrolment #{$enrolmentId}.",
            null,
            ['assignment_id' => $newAid, 'status' => $assignStatus, 'discount_amount' => $storedDisc],
            (int)$targetInv['id']
        );

        $retStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
        $retStmt->execute([':id' => $newAid]);
        return $retStmt->fetch() ?: null;
    }

    public static function syncLinkedInvitationToAssignment(PDO $pdo, int $enrolmentId): ?array
    {
        if ($enrolmentId <= 0) {
            return null;
        }
        if ($pdo->inTransaction()) {
            return self::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId);
        }
        try {
            $pdo->beginTransaction();
            $res = self::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId);
            $pdo->commit();
            return $res;
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            Response::log('INVITATION_BRIDGE_WARN: ' . $e->getMessage());
            return null;
        }
    }

    /**
     * Manual coupon application in Student Registration Portal.
     * Validates code, student assignment, status, dates, usage limit, course eligibility, and fee rules.
     * Transitions assignment -> 'Applied' without deducting crm_student_fees or marking Redeemed yet.
     */
    public static function applyEnrolmentCouponInTx(
        PDO $pdo,
        int $enrolmentId,
        string $enteredCode,
        ?string $ip = null,
        ?string $ua = null
    ): array {
        $normCode = self::normalizeCode($enteredCode);
        if ($normCode === '') {
            throw new \RuntimeException('Please enter a coupon code to apply.');
        }

        // Bridge any linked enquiry/invitation coupon if not yet in crm_coupon_assignments
        self::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId, $normCode);

        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid
               AND status NOT IN ('Revoked', 'Reversed')
             ORDER BY CASE WHEN status IN ('Applied','Viewed','Assigned','Removed','Accepted','Pending Enrolment') THEN 0 ELSE 1 END ASC, id DESC
             FOR UPDATE"
        );
        $aStmt->execute([':enid' => $enrolmentId]);
        $allAssignments = $aStmt->fetchAll();

        if (empty($allAssignments)) {
            throw new \RuntimeException('No coupon has been assigned to your enrolment.');
        }

        $assignment = null;
        foreach ($allAssignments as $cand) {
            if (hash_equals(self::normalizeCode((string)$cand['coupon_code_snapshot']), $normCode)) {
                $assignment = $cand;
                break;
            }
        }
        if ($assignment === null) {
            throw new \RuntimeException('The coupon code entered does not match the coupon assigned to your enrolment.');
        }

        $currStatus = (string)$assignment['status'];
        if ($currStatus === 'Redeemed') {
            throw new \RuntimeException('This coupon has already been redeemed.');
        }
        if (in_array($currStatus, ['Expired', 'Rejected', 'Revoked', 'Reversed'], true)) {
            throw new \RuntimeException("This coupon is currently {$currStatus} and cannot be applied.");
        }

        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => (int)$assignment['coupon_id']]);
        $coupon = $cStmt->fetch();
        if (!$coupon) {
            throw new \RuntimeException('Coupon configuration was not found.');
        }

        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $enrol = $ctx['enrolment'];
        $subTotalGross = (float)$ctx['sub_total_gross'];
        $discountBaseFee = (float)$ctx['discount_base_fee'];
        $originalTotalFee = (float)$ctx['original_total_fee'];
        $manualDiscount = (float)$ctx['manual_discount'];
        $otherDiscountOnly = (float)($ctx['other_discount'] ?? 0.0);
        $netPaid = (float)$ctx['net_paid'];

        $val = self::validateCouponForEnrolment($pdo, $coupon, [
            'enrolment_id' => $enrolmentId,
            'exclude_assignment_id' => (int)$assignment['id'],
            'enquiry_id' => !empty($enrol['enquiry_id']) ? (int)$enrol['enquiry_id'] : null,
            'course_id' => $ctx['course_id'],
            'mobile_number' => $enrol['mobile_number'] ?? '',
            'email' => $enrol['email'] ?? '',
            'gross_fee' => $discountBaseFee,
            'manual_discount_amount' => $manualDiscount,
            'other_discount_amount' => $otherDiscountOnly,
        ]);
        if (!$val['ok']) {
            throw new \RuntimeException((string)($val['error'] ?? 'Coupon is not eligible for your enrolment.'));
        }

        $discountAmount = FeeHelper::roundMoney((float)$val['discount_amount']);
        $totalDiscountAfterCoupon = min($subTotalGross, FeeHelper::roundMoney($manualDiscount + $discountAmount));
        $afterBreakdown = FeeHelper::computeBreakdown(
            (float)$ctx['course_fee'],
            (float)$ctx['registration_fee'],
            (float)$ctx['admission_fee'],
            (float)$ctx['additional_charges'],
            $totalDiscountAfterCoupon,
            (float)$ctx['tax_percent']
        );
        $finalPayable = (float)$afterBreakdown['final_payable'];

        if ($netPaid > $finalPayable + 0.01) {
            throw new \RuntimeException(sprintf(
                'Already verified net payment (₹%.2f) exceeds the discounted payable fee (₹%.2f).',
                $netPaid,
                $finalPayable
            ));
        }

        $hasAppliedAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'applied_at');
        $hasRemovedAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'removed_at');
        $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'pending_enrolment_at');
        $hasAccFinal = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');
        $targetStatus = self::resolveSafeAssignmentStatus($pdo, 'Applied');

        $setParts = [
            "status = :st",
            "coupon_name_snapshot = :cname",
            "category_snapshot = :ccat",
            "discount_type_snapshot = :dtype",
            "discount_value_snapshot = :dval",
            "original_course_fee = :ocf",
            "original_total_fee = :otf",
            "discount_amount = :damt",
            "final_payable_snapshot = :fp",
            "accepted_at = NULL",
            "student_consent_ip = :ip",
            "student_user_agent = :ua",
        ];
        if ($hasAppliedAt) {
            $setParts[] = "applied_at = NOW()";
        }
        if ($hasRemovedAt) {
            $setParts[] = "removed_at = NULL";
        }
        if ($hasPendingAt) {
            $setParts[] = "pending_enrolment_at = NULL";
        }
        if ($hasAccFinal) {
            $setParts[] = "accepted_final_fee = 0";
        }

        $upd = $pdo->prepare("UPDATE crm_coupon_assignments SET " . implode(', ', $setParts) . " WHERE id = :id");
        $upd->execute([
            ':st' => $targetStatus,
            ':cname' => (string)$coupon['coupon_name'],
            ':ccat' => (string)$coupon['category'],
            ':dtype' => (string)$coupon['discount_type'],
            ':dval' => FeeHelper::roundMoney((float)$coupon['discount_value']),
            ':ocf' => FeeHelper::roundMoney((float)$ctx['course_fee']),
            ':otf' => $originalTotalFee,
            ':damt' => $discountAmount,
            ':fp' => $finalPayable,
            ':ip' => $ip ? substr($ip, 0, 45) : Security::clientIp(),
            ':ua' => $ua ? substr($ua, 0, 255) : substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255),
            ':id' => (int)$assignment['id'],
        ]);

        // Verify persisted status was never silently truncated by MySQL/MariaDB ENUM
        $verifyStmt = $pdo->prepare("SELECT status, discount_amount, final_payable_snapshot FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
        $verifyStmt->execute([':id' => (int)$assignment['id']]);
        $persisted = $verifyStmt->fetch();
        if (!$persisted || (string)$persisted['status'] === '') {
            throw new \RuntimeException('Unable to save applied coupon status cleanly. Please ask your administrator to run Database Diagnostics migrations.');
        }

        // Synchronize linked invitation if one exists
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
            $hasInvRemAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'removed_at');
            $invSafeSt = self::resolveSafeInvitationStatus($pdo, 'Applied');
            $invParts = [
                "status = :ist",
                "enrolment_id = COALESCE(enrolment_id, :ienid)",
                "assignment_id = COALESCE(assignment_id, :iaid)",
                "original_fee_snapshot = :iofp",
                "discount_amount_snapshot = :idamt",
                "final_payable_snapshot = :ifp",
                "applied_at = NOW()",
            ];
            if ($hasDiscApp) {
                $invParts[] = "discount_applied = 1";
            }
            if ($hasInvRemAt) {
                $invParts[] = "removed_at = NULL";
            }
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET " . implode(', ', $invParts) . "
                 WHERE (assignment_id = :waid OR enrolment_id = :wenid)
                   AND coupon_id = :wcid
                   AND status NOT IN ('Redeemed', 'Revoked', 'Reversed', 'Rejected', 'Expired')"
            )->execute([
                ':ist' => $invSafeSt,
                ':ienid' => $enrolmentId,
                ':iaid' => (int)$assignment['id'],
                ':iofp' => $originalTotalFee,
                ':idamt' => $discountAmount,
                ':ifp' => $finalPayable,
                ':waid' => (int)$assignment['id'],
                ':wenid' => $enrolmentId,
                ':wcid' => (int)$coupon['id'],
            ]);
        }

        self::logAudit(
            $pdo,
            (int)$coupon['id'],
            (int)$assignment['id'],
            !empty($coupon['referral_profile_id']) ? (int)$coupon['referral_profile_id'] : null,
            $enrolmentId,
            'student',
            null,
            'coupon_applied_manually',
            sprintf(
                'Student manually applied coupon %s (-₹%.2f, final payable ₹%.2f).',
                $coupon['coupon_code'],
                $discountAmount,
                $finalPayable
            ),
            ['status' => $currStatus, 'discount_amount' => (float)$assignment['discount_amount']],
            ['status' => (string)$persisted['status'], 'discount_amount' => $discountAmount, 'final_payable' => $finalPayable]
        );

        return [
            'assignment_id' => (int)$assignment['id'],
            'coupon_code' => (string)$coupon['coupon_code'],
            'coupon_name' => (string)$coupon['coupon_name'],
            'category' => (string)$coupon['category'],
            'discount_type' => (string)$coupon['discount_type'],
            'discount_value' => FeeHelper::roundMoney((float)$coupon['discount_value']),
            'original_fee' => $originalTotalFee,
            'discount_amount' => $discountAmount,
            'final_payable' => $finalPayable,
            'status' => (string)$persisted['status'],
        ];
    }

    /**
     * Removes a manually applied (not yet redeemed) coupon in the Student Registration Portal,
     * restoring full original fee and marking the assignment 'Removed'.
     */
    public static function removeEnrolmentCouponInTx(
        PDO $pdo,
        int $enrolmentId,
        ?string $ip = null,
        ?string $ua = null
    ): array {
        self::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId);

        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid
               AND (status IN ('Applied','Accepted','Pending Enrolment','Viewed','Assigned') OR (status = '' AND discount_amount > 0))
             ORDER BY id DESC LIMIT 1 FOR UPDATE"
        );
        $aStmt->execute([':enid' => $enrolmentId]);
        $assignment = $aStmt->fetch();
        if (!$assignment) {
            throw new \RuntimeException('No active applied coupon found to remove.');
        }
        if (!empty($assignment['fee_adjustment_applied']) || (string)$assignment['status'] === 'Redeemed') {
            throw new \RuntimeException('This coupon has already been redeemed into your confirmed fee account and cannot be removed here.');
        }

        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $originalFee = (float)$ctx['original_total_fee'];

        $hasAppliedAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'applied_at');
        $hasRemovedAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'removed_at');
        $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'pending_enrolment_at');
        $hasAccFinal = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');
        $targetStatus = self::resolveSafeAssignmentStatus($pdo, 'Removed');

        $setParts = [
            "status = :st",
            "original_course_fee = :ocf",
            "original_total_fee = :otf",
            "discount_amount = 0.00",
            "final_payable_snapshot = :fp",
            "accepted_at = NULL",
            "student_consent_ip = :ip",
            "student_user_agent = :ua",
        ];
        if ($hasRemovedAt) {
            $setParts[] = "removed_at = NOW()";
        }
        if ($hasAppliedAt) {
            $setParts[] = "applied_at = NULL";
        }
        if ($hasPendingAt) {
            $setParts[] = "pending_enrolment_at = NULL";
        }
        if ($hasAccFinal) {
            $setParts[] = "accepted_final_fee = 0";
        }

        $pdo->prepare("UPDATE crm_coupon_assignments SET " . implode(', ', $setParts) . " WHERE id = :id")
            ->execute([
                ':st' => $targetStatus,
                ':ocf' => FeeHelper::roundMoney((float)$ctx['course_fee']),
                ':otf' => $originalFee,
                ':fp' => $originalFee,
                ':ip' => $ip ? substr($ip, 0, 45) : Security::clientIp(),
                ':ua' => $ua ? substr($ua, 0, 255) : substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255),
                ':id' => (int)$assignment['id'],
            ]);

        if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
            $hasInvRemAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'removed_at');
            $invSafeSt = self::resolveSafeInvitationStatus($pdo, 'Removed');
            $invParts = [
                "status = :ist",
                "original_fee_snapshot = :ofp",
                "discount_amount_snapshot = 0.00",
                "final_payable_snapshot = :fp",
            ];
            if ($hasDiscApp) {
                $invParts[] = "discount_applied = 0";
            }
            if ($hasInvRemAt) {
                $invParts[] = "removed_at = NOW()";
            }
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET " . implode(', ', $invParts) . "
                 WHERE (assignment_id = :aid OR enrolment_id = :enid)
                   AND status IN ('Applied','Accepted','Pending Enrolment','Reserved')"
            )->execute([
                ':ist' => $invSafeSt,
                ':ofp' => $originalFee,
                ':fp' => $originalFee,
                ':aid' => (int)$assignment['id'],
                ':enid' => $enrolmentId,
            ]);
        }

        self::logAudit(
            $pdo,
            (int)$assignment['coupon_id'],
            (int)$assignment['id'],
            null,
            $enrolmentId,
            'student',
            null,
            'coupon_removed_by_student',
            "Student removed coupon {$assignment['coupon_code_snapshot']} and restored original payable ₹" . number_format($originalFee, 2),
            ['status' => $assignment['status'], 'discount_amount' => (float)$assignment['discount_amount']],
            ['status' => $targetStatus, 'discount_amount' => 0.00, 'final_payable' => $originalFee]
        );

        return [
            'assignment_id' => (int)$assignment['id'],
            'coupon_code' => (string)$assignment['coupon_code_snapshot'],
            'original_fee' => $originalFee,
            'discount_amount' => 0.00,
            'final_payable' => $originalFee,
            'status' => $targetStatus,
        ];
    }

    /**
     * Applies an Applied / Accepted / Pending Enrolment coupon discount to crm_student_fees,
     * records a single Approved crm_fee_adjustments entry (without duplicate rows), and syncs installments.
     */
    private static function applyEnrolmentCouponDiscountToFeeInTx(
        PDO $pdo,
        int $enrolmentId,
        array $assignment,
        ?int $actorAdminId = null
    ): void {
        if (!SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
            return;
        }
        $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE enrolment_id = :enid LIMIT 1 FOR UPDATE");
        $sfStmt->execute([':enid' => $enrolmentId]);
        $sf = $sfStmt->fetch();
        if (!$sf) {
            return;
        }

        $sfId = (int)$sf['id'];
        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => (int)$assignment['coupon_id']]);
        $coupon = $cStmt->fetch();

        // Compute pre-coupon base (gross - scholarships - other manual discounts)
        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $subTotalGross = (float)$ctx['sub_total_gross'];
        $manualDiscount = (float)$ctx['manual_discount'];
        $discountBaseFee = (float)$ctx['discount_base_fee'];

        $couponDisc = FeeHelper::roundMoney((float)($assignment['discount_amount'] ?? 0.0));
        if ($coupon) {
            $calc = self::calculateDiscountForFee($coupon, $discountBaseFee);
            if (!empty($calc['ok']) && (float)$calc['discount_amount'] > 0.0) {
                $couponDisc = FeeHelper::roundMoney((float)$calc['discount_amount']);
            }
        }
        $couponDisc = min($discountBaseFee, max(0.0, $couponDisc));
        if ($couponDisc <= 0.009) {
            return;
        }

        $newTotalDiscount = min($subTotalGross, FeeHelper::roundMoney($manualDiscount + $couponDisc));
        $breakdown = FeeHelper::computeBreakdown(
            (float)$sf['course_fee'],
            (float)$sf['registration_fee'],
            (float)$sf['admission_fee'],
            (float)$sf['additional_charges'],
            $newTotalDiscount,
            (float)$sf['tax_percent']
        );
        $newFinalPayable = (float)$breakdown['final_payable'];
        $netPaid = (float)$ctx['net_paid'];

        if ($netPaid > $newFinalPayable + 0.01) {
            throw new \RuntimeException(sprintf(
                'Cannot redeem coupon %s because verified net payment (₹%.2f) exceeds the discounted payable fee (₹%.2f).',
                (string)$assignment['coupon_code_snapshot'],
                $netPaid,
                $newFinalPayable
            ));
        }

        // Update assignment snapshot & fee_adjustment_applied flag BEFORE FeeHelper::recalculateStudentFee
        $hasAccFinalCol = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');
        $updAssignSql = "UPDATE crm_coupon_assignments
             SET student_fee_id = :sfid,
                 original_total_fee = :otf,
                 discount_amount = :damt,
                 final_payable_snapshot = :fp,
                 fee_adjustment_applied = 1"
            . ($hasAccFinalCol ? ", accepted_final_fee = 1" : "") . "
             WHERE id = :aid";
        $pdo->prepare($updAssignSql)->execute([
            ':sfid' => $sfId,
            ':otf' => (float)$ctx['original_total_fee'],
            ':damt' => $couponDisc,
            ':fp' => $newFinalPayable,
            ':aid' => (int)$assignment['id'],
        ]);

        // Ensure a single authoritative Approved coupon fee_adjustment row (no duplicates)
        if (SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
            $hasMeta = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'source_type')
                && SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'calculation_mode');

            // Mark any prior active coupon rows on this fee account Removed so only the redeemed entry stands
            if ($hasMeta) {
                $pdo->prepare(
                    "UPDATE crm_fee_adjustments
                     SET status = 'Removed',
                         removed_by_admin_id = COALESCE(removed_by_admin_id, :aid),
                         removed_at = COALESCE(removed_at, NOW())
                     WHERE student_fee_id = :sfid
                       AND status = 'Approved'
                       AND (source_type = 'coupon' OR reason LIKE '[Coupon %')"
                )->execute([
                    ':aid' => $actorAdminId && $actorAdminId > 0 ? $actorAdminId : null,
                    ':sfid' => $sfId,
                ]);
            } else {
                $pdo->prepare(
                    "UPDATE crm_fee_adjustments
                     SET status = 'Rejected'
                     WHERE student_fee_id = :sfid AND status = 'Approved' AND reason LIKE '[Coupon %'"
                )->execute([':sfid' => $sfId]);
            }

            $cMode = ($assignment['discount_type_snapshot'] ?? 'Fixed Amount') === 'Percentage' ? 'Percentage' : 'Fixed';
            $aType = $cMode === 'Percentage' ? 'Percentage Discount' : 'Fixed Discount';
            $rsn = substr("[Coupon Redeemed: {$assignment['coupon_code_snapshot']}] {$assignment['coupon_name_snapshot']}", 0, 500);
            if ($hasMeta) {
                $pdo->prepare(
                    "INSERT INTO crm_fee_adjustments (
                        student_fee_id, enrolment_id, adjustment_type, calculation_mode, input_value, calculated_amount,
                        reason, status, source_type, source_ref_id, requested_by_admin_id, approved_by_admin_id, approved_at
                     ) VALUES (
                        :sfid, :enid, :atype, :cmode, :ival, :ca,
                        :rsn, 'Approved', 'coupon', :sref, :req_by, :app_by, NOW()
                     )"
                )->execute([
                    ':sfid' => $sfId,
                    ':enid' => $enrolmentId,
                    ':atype' => $aType,
                    ':cmode' => $cMode,
                    ':ival' => FeeHelper::roundMoney((float)($assignment['discount_value_snapshot'] ?? $couponDisc)),
                    ':ca' => $couponDisc,
                    ':rsn' => $rsn,
                    ':sref' => (int)$assignment['coupon_id'],
                    ':req_by' => $actorAdminId && $actorAdminId > 0 ? $actorAdminId : null,
                    ':app_by' => $actorAdminId && $actorAdminId > 0 ? $actorAdminId : null,
                ]);
            } else {
                $pdo->prepare(
                    "INSERT INTO crm_fee_adjustments (
                        student_fee_id, enrolment_id, adjustment_type, input_value, calculated_amount,
                        reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
                     ) VALUES (
                        :sfid, :enid, :atype, :ival, :ca,
                        :rsn, 'Approved', :req_by, :app_by, NOW()
                     )"
                )->execute([
                    ':sfid' => $sfId,
                    ':enid' => $enrolmentId,
                    ':atype' => $aType,
                    ':ival' => FeeHelper::roundMoney((float)($assignment['discount_value_snapshot'] ?? $couponDisc)),
                    ':ca' => $couponDisc,
                    ':rsn' => $rsn,
                    ':req_by' => $actorAdminId && $actorAdminId > 0 ? $actorAdminId : null,
                    ':app_by' => $actorAdminId && $actorAdminId > 0 ? $actorAdminId : null,
                ]);
            }
        }

        FeeHelper::recalculateStudentFee($pdo, $sfId);
        FeeHelper::syncInstallmentsToRemainingBalance($pdo, $sfId, "Coupon {$assignment['coupon_code_snapshot']} applied");
        FeeHelper::recalculateStudentFee($pdo, $sfId);
    }

    /**
     * Synchronizes unpaid/pending fee installments proportionally after a discount or offer change,
     * including creating a pending balance row if prior installments were all settled and fee increased.
     */
    public static function syncInstallmentsAfterDiscountChangeInTx(PDO $pdo, int $studentFeeId, string $note = 'Updated after offer change'): void
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_fee_installments')) {
            return;
        }
        FeeHelper::syncInstallmentsToRemainingBalance($pdo, $studentFeeId, $note);
    }

    /**
     * Marks any active coupon fee adjustment rows for an enrolment as Revoked (without erasing scholarships or manual discounts).
     */
    private static function markCouponFeeAdjustmentsRevokedInTx(
        PDO $pdo,
        int $enrolmentId,
        int $actorAdminId,
        string $reason,
        ?int $couponId = null,
        ?string $couponCode = null
    ): void {
        if (!SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
            return;
        }
        $hasMeta = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'source_type')
            && SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'revoked_at');
        $hasRevokedEnum = self::hasColumnEnumValue($pdo, 'crm_fee_adjustments', 'status', 'Revoked');
        $targetAdjStatus = $hasRevokedEnum ? 'Revoked' : 'Rejected';

        $codeMatch = $couponCode !== null && trim($couponCode) !== ''
            ? "[Coupon %:" . trim($couponCode) . "]%"
            : null;

        if ($hasMeta) {
            $sql = "UPDATE crm_fee_adjustments
                    SET status = :st,
                        revoked_by_admin_id = :aid,
                        revoked_at = COALESCE(revoked_at, NOW()),
                        revoke_reason = :rsn
                    WHERE enrolment_id = :enid
                      AND status IN ('Pending', 'Approved')
                      AND (
                        source_type = 'coupon'
                        OR reason LIKE '[Coupon Applied:%'
                        OR reason LIKE '[Coupon Redeemed:%'
                      )";
            $params = [
                ':st' => $targetAdjStatus,
                ':aid' => $actorAdminId > 0 ? $actorAdminId : null,
                ':rsn' => substr($reason, 0, 500),
                ':enid' => $enrolmentId,
            ];
            if ($couponId !== null && $couponId > 0 && $couponCode !== null && trim($couponCode) !== '') {
                $sql .= " AND (source_ref_id = :sref OR source_ref_id IS NULL OR reason LIKE :clike1 OR reason LIKE :clike2)";
                $params[':sref'] = $couponId;
                $params[':clike1'] = "[Coupon Applied: " . trim($couponCode) . "]%";
                $params[':clike2'] = "[Coupon Redeemed: " . trim($couponCode) . "]%";
            }
            $pdo->prepare($sql)->execute($params);
        } else {
            $sql = "UPDATE crm_fee_adjustments
                    SET status = :st
                    WHERE enrolment_id = :enid
                      AND status IN ('Pending', 'Approved')
                      AND (reason LIKE '[Coupon Applied:%' OR reason LIKE '[Coupon Redeemed:%')";
            $params = [':st' => $targetAdjStatus, ':enid' => $enrolmentId];
            if ($couponCode !== null && trim($couponCode) !== '' && $codeMatch !== null) {
                $sql .= " AND (reason LIKE :clike1 OR reason LIKE :clike2)";
                $params[':clike1'] = "[Coupon Applied: " . trim($couponCode) . "]%";
                $params[':clike2'] = "[Coupon Redeemed: " . trim($couponCode) . "]%";
            }
            $pdo->prepare($sql)->execute($params);
        }
    }

    /**
     * Reconciles any assignment or invitation row's monetary fields and presentation status
     * against authoritative FeeHelper math so corrupted snapshots (such as legacy ₹1.00) can never render.
     */
    public static function reconcileOfferSnapshot(
        PDO $pdo,
        array $row,
        bool $isInvitation = false,
        ?array $liveCtx = null
    ): array {
        $status = (string)($row['status'] ?? '');
        $isApplied = in_array($status, ['Applied', 'Accepted', 'Pending Enrolment', 'Reserved', 'Redeemed'], true);

        if ($liveCtx === null && !empty($row['enrolment_id'])) {
            try {
                $liveCtx = self::getEnrolmentFeeContextForCoupon($pdo, (int)$row['enrolment_id']);
            } catch (Throwable $ignored) {
                $liveCtx = null;
            }
        }

        $origTotal = FeeHelper::roundMoney((float)($isInvitation ? ($row['original_fee_snapshot'] ?? 0) : ($row['original_total_fee'] ?? 0)));
        if ($origTotal <= 1.0 && $isInvitation && !empty($row['course_id'])) {
            $courseGross = self::resolveCourseGrossFee($pdo, (int)$row['course_id']);
            if ($courseGross > 0) {
                $origTotal = $courseGross;
            }
        }

        $storedDisc = FeeHelper::roundMoney((float)($isInvitation ? ($row['discount_amount_snapshot'] ?? 0) : ($row['discount_amount'] ?? 0)));
        $storedFinal = FeeHelper::roundMoney((float)($row['final_payable_snapshot'] ?? 0));
        $scholarshipDisc = FeeHelper::roundMoney((float)($row['scholarship_discount'] ?? 0));
        $otherDisc = FeeHelper::roundMoney((float)($row['other_discount'] ?? 0));

        if ($liveCtx !== null) {
            $origTotal = (float)$liveCtx['original_total_fee'];
            $scholarshipDisc = FeeHelper::roundMoney((float)($liveCtx['scholarship_discount'] ?? 0.0));
            $otherDisc = FeeHelper::roundMoney((float)($liveCtx['other_discount'] ?? 0.0));
            if ($isApplied) {
                $appliedDisc = ($status === 'Redeemed' && (float)($liveCtx['coupon_discount'] ?? 0.0) > 0.0)
                    ? FeeHelper::roundMoney((float)$liveCtx['coupon_discount'])
                    : min((float)$liveCtx['discount_base_fee'], max(0.0, $storedDisc));
                $totalDiscAfter = min(
                    (float)$liveCtx['sub_total_gross'],
                    FeeHelper::roundMoney((float)$liveCtx['manual_discount'] + $appliedDisc)
                );
                $afterBd = FeeHelper::computeBreakdown(
                    (float)$liveCtx['course_fee'],
                    (float)$liveCtx['registration_fee'],
                    (float)$liveCtx['admission_fee'],
                    (float)$liveCtx['additional_charges'],
                    $totalDiscAfter,
                    (float)$liveCtx['tax_percent']
                );
                $finalPayable = (float)$afterBd['final_payable'];
            } else {
                $appliedDisc = 0.0;
                $finalPayable = $origTotal;
            }
        } else {
            if ($isApplied) {
                $appliedDisc = min($origTotal, max(0.0, $storedDisc));
                $expectedFinal = max(0.0, FeeHelper::roundMoney($origTotal - $appliedDisc));
                $finalPayable = ($storedFinal <= 0.01 || ($storedFinal === 1.0 && $origTotal > 1.01 && abs($expectedFinal - 1.0) > 0.01) || abs($storedFinal - $expectedFinal) > 0.02)
                    ? $expectedFinal
                    : $storedFinal;
            } else {
                $appliedDisc = 0.0;
                $finalPayable = $origTotal;
            }
        }

        if ($isInvitation) {
            $row['original_fee_snapshot'] = $origTotal;
            $row['discount_amount_snapshot'] = $appliedDisc;
            $row['final_payable_snapshot'] = $finalPayable;
            $row['discount_applied'] = $isApplied ? 1 : 0;
        } else {
            $row['original_total_fee'] = $origTotal;
            $row['discount_amount'] = $appliedDisc;
            $row['final_payable_snapshot'] = $finalPayable;
        }

        $row['coupon_applied'] = $isApplied;
        $row['application_status'] = $status;
        $row['redemption_status'] = $status === 'Redeemed'
            ? 'Redeemed'
            : ($status === 'Reversed'
                ? 'Redemption Reversed'
                : (in_array($status, ['Revoked', 'Expired', 'Rejected', 'Removed'], true) ? $status : 'Not Redeemed'));
        $row['scholarship_discount'] = $scholarshipDisc;
        $row['other_discount'] = $otherDisc;
        $row['revoke_reason_clean'] = self::formatCleanReason($row['revoke_reason'] ?? null);
        $row['reversal_reason_clean'] = self::formatCleanReason($row['reversal_reason'] ?? null);

        return $row;
    }

    /**
     * Atomically revokes an unredeemed coupon assignment with mandatory validated reason,
     * syncs linked invitations, clears coupon adjustment (preserving scholarships), and recalculates fees/installments.
     */
    public static function revokeAssignmentInTx(
        PDO $pdo,
        int $assignmentId,
        int $actorAdminId,
        string $rawReason,
        int $expectedEnrolmentId = 0
    ): array {
        $reason = self::validateMeaningfulReason($rawReason, 'revocation');

        $aStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1 FOR UPDATE");
        $aStmt->execute([':id' => $assignmentId]);
        $row = $aStmt->fetch();
        if (!$row) {
            throw new \RuntimeException('Coupon assignment record not found.', 404);
        }

        $enrolmentId = (int)$row['enrolment_id'];
        if ($expectedEnrolmentId > 0 && $enrolmentId !== $expectedEnrolmentId) {
            throw new \RuntimeException('Coupon assignment does not belong to the specified student enrolment.', 422);
        }

        $prevStatus = (string)$row['status'];
        if ($prevStatus === 'Revoked' || $prevStatus === 'Reversed') {
            throw new \RuntimeException("Coupon {$row['coupon_code_snapshot']} is already {$prevStatus}.", 409);
        }
        if ($prevStatus === 'Redeemed') {
            throw new \RuntimeException("Coupon {$row['coupon_code_snapshot']} is already Redeemed. Use Reverse Redemption with a valid reason to reverse usage count and recalculate fees.", 409);
        }

        $couponId = (int)$row['coupon_id'];
        $couponCode = (string)$row['coupon_code_snapshot'];

        $hasAppliedAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'applied_at');
        $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'pending_enrolment_at');
        $hasAccFinal = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');

        // Clear coupon fee adjustments first so pre-coupon context reflects active scholarships cleanly
        self::markCouponFeeAdjustmentsRevokedInTx($pdo, $enrolmentId, $actorAdminId, $reason, $couponId, $couponCode);

        $setParts = [
            "status = 'Revoked'",
            "discount_amount = 0.00",
            "fee_adjustment_applied = 0",
            "accepted_at = NULL",
            "revoked_by_admin_id = :rby",
            "revoked_at = NOW()",
            "revoke_reason = :rsn",
        ];
        if ($hasAppliedAt) {
            $setParts[] = "applied_at = NULL";
        }
        if ($hasPendingAt) {
            $setParts[] = "pending_enrolment_at = NULL";
        }
        if ($hasAccFinal) {
            $setParts[] = "accepted_final_fee = 0";
        }

        $pdo->prepare("UPDATE crm_coupon_assignments SET " . implode(', ', $setParts) . " WHERE id = :id")
            ->execute([
                ':rby' => $actorAdminId > 0 ? $actorAdminId : null,
                ':rsn' => $reason,
                ':id' => $assignmentId,
            ]);

        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $restoredPreCouponPayable = (float)$ctx['original_total_fee'];
        $pdo->prepare(
            "UPDATE crm_coupon_assignments
             SET original_total_fee = :otf,
                 final_payable_snapshot = :fp
             WHERE id = :id"
        )->execute([
            ':otf' => $restoredPreCouponPayable,
            ':fp' => $restoredPreCouponPayable,
            ':id' => $assignmentId,
        ]);

        // Synchronize linked invitation(s)
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
            $invParts = [
                "status = 'Revoked'",
                "discount_amount_snapshot = 0.00",
                "original_fee_snapshot = :iof",
                "final_payable_snapshot = :ifp",
                "revoked_by_admin_id = :rby",
                "revoked_at = NOW()",
                "revoke_reason = :rsn",
            ];
            if ($hasDiscApp) {
                $invParts[] = "discount_applied = 0";
            }
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET " . implode(', ', $invParts) . "
                 WHERE (assignment_id = :aid OR (enrolment_id = :enid AND coupon_id = :cid))
                   AND status NOT IN ('Redeemed', 'Revoked', 'Reversed')"
            )->execute([
                ':iof' => $restoredPreCouponPayable,
                ':ifp' => $restoredPreCouponPayable,
                ':rby' => $actorAdminId > 0 ? $actorAdminId : null,
                ':rsn' => $reason,
                ':aid' => $assignmentId,
                ':enid' => $enrolmentId,
                ':cid' => $couponId,
            ]);
        }

        $feeSummary = [];
        if (!empty($ctx['student_fee_id'])) {
            $sfId = (int)$ctx['student_fee_id'];
            FeeHelper::recalculateStudentFee($pdo, $sfId);
            FeeHelper::syncInstallmentsToRemainingBalance($pdo, $sfId, "Coupon {$couponCode} revoked: {$reason}");
            $feeSummary = FeeHelper::recalculateStudentFee($pdo, $sfId);
        }

        self::logAudit(
            $pdo,
            $couponId,
            $assignmentId,
            null,
            $enrolmentId,
            'admin',
            $actorAdminId > 0 ? $actorAdminId : null,
            'offer_revoked',
            "Revoked coupon {$couponCode}: {$reason}",
            ['status' => $prevStatus, 'discount_amount' => (float)$row['discount_amount']],
            ['status' => 'Revoked', 'discount_amount' => 0.00, 'final_payable' => $feeSummary['final_payable'] ?? $restoredPreCouponPayable, 'reason' => $reason]
        );
        Auth::auditLog($pdo, $actorAdminId > 0 ? $actorAdminId : null, 'coupons', 'offer_revoked', $assignmentId, ['status' => $prevStatus], [
            'status' => 'Revoked',
            'enrolment_id' => $enrolmentId,
            'coupon_code' => $couponCode,
            'reason' => $reason,
            'final_payable' => $feeSummary['final_payable'] ?? $restoredPreCouponPayable,
        ]);

        return [
            'assignment_id' => $assignmentId,
            'enrolment_id' => $enrolmentId,
            'coupon_code' => $couponCode,
            'previous_status' => $prevStatus,
            'status' => 'Revoked',
            'reason' => $reason,
            'fee_summary' => $feeSummary,
        ];
    }

    /**
     * Inspects payment receipts, scholarship preservation, single-use coupon rules,
     * and projected revised fee impact before reversing a Redeemed coupon assignment or invitation.
     */
    public static function inspectRedemptionReversalImpact(
        PDO $pdo,
        ?int $assignmentId = null,
        ?int $invitationId = null,
        int $expectedEnrolmentId = 0,
        ?array $user = null
    ): array {
        $assignment = null;
        $invitation = null;

        if ($invitationId !== null && $invitationId > 0 && SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $iStmt = $pdo->prepare("SELECT * FROM crm_coupon_invitations WHERE id = :id LIMIT 1");
            $iStmt->execute([':id' => $invitationId]);
            $invitation = $iStmt->fetch() ?: null;
            if (!$invitation) {
                throw new \RuntimeException('Coupon invitation record not found.', 404);
            }
            if (!empty($invitation['assignment_id'])) {
                $assignmentId = (int)$invitation['assignment_id'];
            }
        }

        if ($assignmentId !== null && $assignmentId > 0) {
            $aStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
            $aStmt->execute([':id' => $assignmentId]);
            $assignment = $aStmt->fetch() ?: null;
            if (!$assignment) {
                throw new \RuntimeException('Coupon assignment record not found.', 404);
            }
        }

        if ($assignment === null && $invitation === null) {
            throw new \RuntimeException('Valid assignment_id or invitation_id is required.', 422);
        }

        $targetRow = $assignment ?? $invitation;
        $enrolmentId = !empty($targetRow['enrolment_id']) ? (int)$targetRow['enrolment_id'] : 0;
        if ($expectedEnrolmentId > 0 && $enrolmentId > 0 && $enrolmentId !== $expectedEnrolmentId) {
            throw new \RuntimeException('Coupon offer does not belong to the specified student enrolment.', 422);
        }

        $status = (string)$targetRow['status'];
        $couponId = (int)$targetRow['coupon_id'];
        $couponCode = (string)$targetRow['coupon_code_snapshot'];

        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
        $cStmt->execute([':id' => $couponId]);
        $coupon = $cStmt->fetch() ?: [];
        $isSingleUse = !empty($coupon) ? self::isSingleUseCouponForStudent($coupon) : ((string)($targetRow['category_snapshot'] ?? '') === 'Individual');

        $studentFeeId = 0;
        $originalTotalBeforeDiscounts = FeeHelper::roundMoney((float)($assignment ? ($assignment['original_total_fee'] ?? 0) : ($invitation['original_fee_snapshot'] ?? 0)));
        $scholarshipDiscount = 0.0;
        $otherDiscount = 0.0;
        $couponDiscount = FeeHelper::roundMoney((float)($assignment ? ($assignment['discount_amount'] ?? 0) : ($invitation['discount_amount_snapshot'] ?? 0)));
        $currentFinalPayable = max(0.0, FeeHelper::roundMoney($originalTotalBeforeDiscounts - $couponDiscount));
        $projectedFinalPayable = $originalTotalBeforeDiscounts;
        $verifiedPayments = [];
        $netPaid = 0.0;
        $refunded = 0.0;

        if ($enrolmentId > 0) {
            $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
            $studentFeeId = (int)$ctx['student_fee_id'];
            $scholarshipDiscount = FeeHelper::roundMoney((float)($ctx['scholarship_discount'] ?? 0.0));
            $otherDiscount = FeeHelper::roundMoney((float)($ctx['other_discount'] ?? 0.0));
            $manualDiscount = FeeHelper::roundMoney($scholarshipDiscount + $otherDiscount);
            if ((float)($ctx['coupon_discount'] ?? 0.0) > 0.0 && $status === 'Redeemed') {
                $couponDiscount = FeeHelper::roundMoney((float)$ctx['coupon_discount']);
            }
            $preCouponPayable = (float)$ctx['original_total_fee'];
            $grossBd = FeeHelper::computeBreakdown(
                (float)$ctx['course_fee'],
                (float)$ctx['registration_fee'],
                (float)$ctx['admission_fee'],
                (float)$ctx['additional_charges'],
                0.0,
                (float)$ctx['tax_percent']
            );
            $originalTotalBeforeDiscounts = (float)$grossBd['final_payable'];
            $afterCouponBd = FeeHelper::computeBreakdown(
                (float)$ctx['course_fee'],
                (float)$ctx['registration_fee'],
                (float)$ctx['admission_fee'],
                (float)$ctx['additional_charges'],
                min((float)$ctx['sub_total_gross'], FeeHelper::roundMoney($manualDiscount + ($status === 'Redeemed' ? $couponDiscount : 0.0))),
                (float)$ctx['tax_percent']
            );
            $currentFinalPayable = (float)$afterCouponBd['final_payable'];
            $projectedFinalPayable = $preCouponPayable;

            if ($studentFeeId > 0 && SchemaCompat::hasTable($pdo, 'crm_payments')) {
                $pStmt = $pdo->prepare(
                    "SELECT id, receipt_number, payment_type, payment_method, amount, payment_date
                     FROM crm_payments
                     WHERE student_fee_id = :sfid AND verification_status = 'Verified' AND is_reversed = 0
                     ORDER BY payment_date ASC, id ASC"
                );
                $pStmt->execute([':sfid' => $studentFeeId]);
                $verifiedPayments = $pStmt->fetchAll() ?: [];
                $grossPaid = 0.0;
                foreach ($verifiedPayments as $vp) {
                    $grossPaid = FeeHelper::roundMoney($grossPaid + (float)$vp['amount']);
                }
                if (SchemaCompat::hasTable($pdo, 'crm_refunds')) {
                    $rStmt = $pdo->prepare("SELECT COALESCE(SUM(amount), 0) FROM crm_refunds WHERE student_fee_id = :sfid AND status = 'Processed'");
                    $rStmt->execute([':sfid' => $studentFeeId]);
                    $refunded = FeeHelper::roundMoney((float)$rStmt->fetchColumn());
                }
                $netPaid = max(0.0, FeeHelper::roundMoney($grossPaid - $refunded));
            }
        }

        $currentOutstanding = max(0.0, FeeHelper::roundMoney($currentFinalPayable - $netPaid));
        $projectedOutstanding = max(0.0, FeeHelper::roundMoney($projectedFinalPayable - $netPaid));
        $additionalAmountDue = max(0.0, FeeHelper::roundMoney($projectedOutstanding - $currentOutstanding));
        $hasDependentPayments = count($verifiedPayments) > 0 && $netPaid > 0.009;
        $userCanReverseWithPayments = $user === null
            ? true
            : (Auth::hasAnyPermission($user, ['fees.discounts', 'fees.configure']) || ($user['role_slug'] ?? '') === 'super_admin');

        $receiptNumbers = array_values(array_filter(array_map(
            static fn (array $p): string => (string)($p['receipt_number'] ?? ''),
            $verifiedPayments
        )));

        return [
            'assignment_id' => $assignment ? (int)$assignment['id'] : null,
            'invitation_id' => $invitation ? (int)$invitation['id'] : null,
            'enrolment_id' => $enrolmentId > 0 ? $enrolmentId : null,
            'student_fee_id' => $studentFeeId > 0 ? $studentFeeId : null,
            'coupon_id' => $couponId,
            'coupon_code' => $couponCode,
            'coupon_name' => (string)($targetRow['coupon_name_snapshot'] ?? ''),
            'category' => (string)($targetRow['category_snapshot'] ?? ''),
            'status' => $status,
            'already_reversed' => in_array($status, ['Reversed', 'Revoked'], true),
            'is_redeemed' => $status === 'Redeemed',
            'redeemed_at' => $targetRow['redeemed_at'] ?? null,
            'original_fee' => $originalTotalBeforeDiscounts,
            'scholarship_discount' => $scholarshipDiscount,
            'other_discount' => $otherDiscount,
            'coupon_discount' => $couponDiscount,
            'current_final_payable' => $currentFinalPayable,
            'projected_final_payable' => $projectedFinalPayable,
            'net_paid' => $netPaid,
            'total_refunded' => $refunded,
            'current_outstanding' => $currentOutstanding,
            'projected_outstanding' => $projectedOutstanding,
            'additional_amount_due' => $additionalAmountDue,
            'is_fully_paid_before_reversal' => $hasDependentPayments && $netPaid >= ($currentFinalPayable - 0.01),
            'has_dependent_payments' => $hasDependentPayments,
            'verified_payment_count' => count($verifiedPayments),
            'receipt_numbers' => $receiptNumbers,
            'requires_financial_permission' => $hasDependentPayments,
            'user_can_reverse_with_payments' => $userCanReverseWithPayments,
            'is_single_use_restricted' => $isSingleUse,
            'single_use_notice' => $isSingleUse
                ? 'This is a single-use / individual coupon. Reversing it will NOT allow the same student to automatically reapply or reuse it.'
                : 'Reversing will decrement coupon usage count once and restore availability for eligible students.',
        ];
    }

    /**
     * Controlled post-redemption reversal of an already Redeemed coupon assignment.
     * - Locks assignment, coupon, and student fee rows with SELECT ... FOR UPDATE (blocks double reversal via HTTP 409).
     * - Preserves redeemed_at, historical payment records, and verified receipts.
     * - Enforces payment-dependency financial override when verified payments exist.
     * - Marks coupon crm_fee_adjustments 'Revoked', keeps valid scholarships, updates installments,
     *   writes detailed coupon + fee audit logs, and prevents single-use coupon re-application by the same student.
     */
    public static function reverseRedeemedAssignmentInTx(
        PDO $pdo,
        int $assignmentId,
        int $actorAdminId,
        string $rawReason,
        int $expectedEnrolmentId = 0,
        bool $allowPaymentDependentReversal = false,
        bool $confirmReversal = false
    ): array {
        if (!$confirmReversal) {
            throw new \RuntimeException('Explicit confirmation is required before reversing a redeemed coupon.', 422);
        }
        $reason = self::validateMeaningfulReason($rawReason, 'redemption reversal');

        $aStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1 FOR UPDATE");
        $aStmt->execute([':id' => $assignmentId]);
        $row = $aStmt->fetch();
        if (!$row) {
            throw new \RuntimeException('Coupon assignment record not found.', 404);
        }

        $enrolmentId = (int)$row['enrolment_id'];
        if ($expectedEnrolmentId > 0 && $enrolmentId !== $expectedEnrolmentId) {
            throw new \RuntimeException('Coupon assignment does not belong to the specified student enrolment.', 422);
        }

        $prevStatus = (string)$row['status'];
        if ($prevStatus === 'Reversed' || $prevStatus === 'Revoked') {
            throw new \RuntimeException("Coupon {$row['coupon_code_snapshot']} redemption has already been reversed/revoked (current status: {$prevStatus}).", 409);
        }
        if ($prevStatus !== 'Redeemed') {
            throw new \RuntimeException("Only Redeemed coupons can use Reverse Redemption (current status: {$prevStatus}).", 422);
        }

        $couponId = (int)$row['coupon_id'];
        $couponCode = (string)$row['coupon_code_snapshot'];
        $prevDiscount = FeeHelper::roundMoney((float)$row['discount_amount']);
        $prevFinalPayable = FeeHelper::roundMoney((float)$row['final_payable_snapshot']);

        // Inspect fee & payment dependencies inside transaction lock
        $impact = self::inspectRedemptionReversalImpact($pdo, $assignmentId, null, $enrolmentId, null);
        if (!empty($impact['has_dependent_payments']) && !$allowPaymentDependentReversal) {
            throw new \RuntimeException(
                'Verified payment receipts exist on this student fee account. Financial authorization (fees.discounts or fees.configure) is required to reverse a redeemed coupon after payments have been collected.',
                403
            );
        }

        $targetStatus = self::hasColumnEnumValue($pdo, 'crm_coupon_assignments', 'status', 'Reversed')
            ? 'Reversed'
            : 'Revoked';

        // Lock master coupon and decrement used_count safely once (never below 0)
        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => $couponId]);
        $coupon = $cStmt->fetch();
        $prevUsedCount = $coupon ? (int)$coupon['used_count'] : null;
        if ($coupon) {
            $pdo->prepare("UPDATE crm_coupons SET used_count = GREATEST(0, used_count - 1) WHERE id = :id")
                ->execute([':id' => $couponId]);
        }

        // Preserve historical crm_fee_adjustments amount & mark coupon adjustment Revoked (never delete historical rows)
        self::markCouponFeeAdjustmentsRevokedInTx($pdo, $enrolmentId, $actorAdminId, $reason, $couponId, $couponCode);

        $hasReversedCols = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'reversed_at');
        $hasAccFinal = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');
        $setParts = [
            "status = :st",
            "discount_amount = 0.00",
            "fee_adjustment_applied = 0",
        ];
        $params = [
            ':st' => $targetStatus,
            ':id' => $assignmentId,
        ];
        if ($hasAccFinal) {
            $setParts[] = "accepted_final_fee = 0";
        }
        if ($hasReversedCols) {
            $setParts[] = "reversed_by_admin_id = :revby";
            $setParts[] = "reversed_at = NOW()";
            $setParts[] = "reversal_reason = :revrsn";
            $params[':revby'] = $actorAdminId > 0 ? $actorAdminId : null;
            $params[':revrsn'] = $reason;
        } else {
            $setParts[] = "revoked_by_admin_id = :rby";
            $setParts[] = "revoked_at = NOW()";
            $setParts[] = "revoke_reason = :rrsn";
            $params[':rby'] = $actorAdminId > 0 ? $actorAdminId : null;
            $params[':rrsn'] = $reason;
        }
        $pdo->prepare("UPDATE crm_coupon_assignments SET " . implode(', ', $setParts) . " WHERE id = :id")
            ->execute($params);

        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $restoredPreCouponPayable = (float)$ctx['original_total_fee'];
        $pdo->prepare(
            "UPDATE crm_coupon_assignments
             SET original_total_fee = :otf,
                 final_payable_snapshot = :fp
             WHERE id = :id"
        )->execute([
            ':otf' => $restoredPreCouponPayable,
            ':fp' => $restoredPreCouponPayable,
            ':id' => $assignmentId,
        ]);

        // Synchronize linked invitation(s) without clearing original redeemed_at or mixing revoke_reason
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $invTargetStatus = self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', 'Reversed')
                ? 'Reversed'
                : 'Revoked';
            $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
            $hasInvRev = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'reversed_at');
            $invParts = [
                "status = :ist",
                "discount_amount_snapshot = 0.00",
                "original_fee_snapshot = :iof",
                "final_payable_snapshot = :ifp",
            ];
            $invParams = [
                ':ist' => $invTargetStatus,
                ':iof' => $restoredPreCouponPayable,
                ':ifp' => $restoredPreCouponPayable,
                ':aid' => $assignmentId,
                ':enid' => $enrolmentId,
                ':cid' => $couponId,
            ];
            if ($hasDiscApp) {
                $invParts[] = "discount_applied = 0";
            }
            if ($hasInvRev) {
                $invParts[] = "reversed_by_admin_id = :irevby";
                $invParts[] = "reversed_at = NOW()";
                $invParts[] = "reversal_reason = :irevrsn";
                $invParams[':irevby'] = $actorAdminId > 0 ? $actorAdminId : null;
                $invParams[':irevrsn'] = $reason;
            } else {
                $invParts[] = "revoked_by_admin_id = :irby";
                $invParts[] = "revoked_at = NOW()";
                $invParts[] = "revoke_reason = :irsn";
                $invParams[':irby'] = $actorAdminId > 0 ? $actorAdminId : null;
                $invParams[':irsn'] = $reason;
            }
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET " . implode(', ', $invParts) . "
                 WHERE (assignment_id = :aid OR (enrolment_id = :enid AND coupon_id = :cid))
                   AND status NOT IN ('Revoked', 'Reversed')"
            )->execute($invParams);
        }

        $feeSummary = [];
        $sfId = !empty($ctx['student_fee_id']) ? (int)$ctx['student_fee_id'] : 0;
        if ($sfId > 0) {
            FeeHelper::recalculateStudentFee($pdo, $sfId);
            FeeHelper::syncInstallmentsToRemainingBalance($pdo, $sfId, "Redeemed coupon {$couponCode} reversed: {$reason}");
            $feeSummary = FeeHelper::recalculateStudentFee($pdo, $sfId);
        }

        $revisedPayable = (float)($feeSummary['final_payable'] ?? $restoredPreCouponPayable);
        $revisedOutstanding = (float)($feeSummary['outstanding_balance'] ?? $impact['projected_outstanding']);

        self::logAudit(
            $pdo,
            $couponId,
            $assignmentId,
            null,
            $enrolmentId,
            'admin',
            $actorAdminId > 0 ? $actorAdminId : null,
            'redeemed_reversed',
            "Reversed redeemed coupon {$couponCode} (-₹" . number_format($prevDiscount, 2) . "): {$reason}",
            [
                'status' => $prevStatus,
                'discount_amount' => $prevDiscount,
                'final_payable' => $prevFinalPayable,
                'used_count' => $prevUsedCount,
                'net_paid' => $impact['net_paid'],
            ],
            [
                'status' => $targetStatus,
                'discount_amount' => 0.00,
                'final_payable' => $revisedPayable,
                'outstanding_balance' => $revisedOutstanding,
                'additional_amount_due' => $impact['additional_amount_due'],
                'receipt_numbers' => $impact['receipt_numbers'],
                'single_use_restricted' => $impact['is_single_use_restricted'],
                'reason' => $reason,
            ]
        );
        Auth::auditLog($pdo, $actorAdminId > 0 ? $actorAdminId : null, 'coupons', 'redeemed_reversed', $assignmentId, [
            'status' => $prevStatus,
            'discount_amount' => $prevDiscount,
            'final_payable' => $prevFinalPayable,
        ], [
            'status' => $targetStatus,
            'enrolment_id' => $enrolmentId,
            'coupon_code' => $couponCode,
            'reason' => $reason,
            'final_payable' => $revisedPayable,
            'outstanding_balance' => $revisedOutstanding,
            'receipt_numbers' => $impact['receipt_numbers'],
        ]);
        if ($sfId > 0) {
            Auth::auditLog($pdo, $actorAdminId > 0 ? $actorAdminId : null, 'fees', 'coupon_redemption_reversed', $sfId, [
                'final_payable' => $impact['current_final_payable'],
                'coupon_discount' => $prevDiscount,
                'outstanding_balance' => $impact['current_outstanding'],
            ], [
                'final_payable' => $revisedPayable,
                'coupon_discount' => 0.00,
                'outstanding_balance' => $revisedOutstanding,
                'additional_amount_due' => $impact['additional_amount_due'],
                'coupon_code' => $couponCode,
                'receipt_numbers_preserved' => $impact['receipt_numbers'],
                'reason' => $reason,
            ]);
        }
        if (!empty($ctx['enrolment']['enquiry_id'])) {
            Auth::logActivity(
                $pdo,
                (int)$ctx['enrolment']['enquiry_id'],
                $actorAdminId > 0 ? $actorAdminId : null,
                'coupon_redemption_reversed',
                sprintf(
                    'Reversed redeemed coupon %s (-₹%.2f). Revised payable: ₹%.2f (Reason: %s)',
                    $couponCode,
                    $prevDiscount,
                    $revisedPayable,
                    $reason
                )
            );
        }

        return [
            'assignment_id' => $assignmentId,
            'enrolment_id' => $enrolmentId,
            'coupon_code' => $couponCode,
            'previous_status' => $prevStatus,
            'status' => $targetStatus,
            'reason' => $reason,
            'impact' => $impact,
            'fee_summary' => $feeSummary,
        ];
    }

    /**
     * Reverses a Redeemed enquiry/portal coupon invitation safely inside a transaction.
     * Delegates to reverseRedeemedAssignmentInTx whenever a linked assignment exists,
     * and handles standalone Redeemed invitations cleanly without double-decrementing used_count.
     */
    public static function reverseRedeemedInvitationInTx(
        PDO $pdo,
        int $invitationId,
        int $actorAdminId,
        string $rawReason,
        bool $allowPaymentDependentReversal = false,
        bool $confirmReversal = false
    ): array {
        if (!$confirmReversal) {
            throw new \RuntimeException('Explicit confirmation is required before reversing a redeemed coupon.', 422);
        }
        $reason = self::validateMeaningfulReason($rawReason, 'redemption reversal');

        $invStmt = $pdo->prepare("SELECT * FROM crm_coupon_invitations WHERE id = :id LIMIT 1 FOR UPDATE");
        $invStmt->execute([':id' => $invitationId]);
        $inv = $invStmt->fetch();
        if (!$inv) {
            throw new \RuntimeException('Coupon invitation record not found.', 404);
        }

        $prevStatus = (string)$inv['status'];
        if (in_array($prevStatus, ['Reversed', 'Revoked'], true)) {
            throw new \RuntimeException("Coupon invitation {$inv['coupon_code_snapshot']} redemption has already been reversed/revoked ({$prevStatus}).", 409);
        }
        if ($prevStatus !== 'Redeemed') {
            throw new \RuntimeException("Only Redeemed coupon invitations can use Reverse Redemption (current status: {$prevStatus}).", 422);
        }

        if (!empty($inv['assignment_id'])) {
            $caStmt = $pdo->prepare("SELECT id, status FROM crm_coupon_assignments WHERE id = :id LIMIT 1 FOR UPDATE");
            $caStmt->execute([':id' => (int)$inv['assignment_id']]);
            $ca = $caStmt->fetch();
            if ($ca) {
                if ((string)$ca['status'] === 'Redeemed') {
                    $res = self::reverseRedeemedAssignmentInTx(
                        $pdo,
                        (int)$ca['id'],
                        $actorAdminId,
                        $reason,
                        0,
                        $allowPaymentDependentReversal,
                        true
                    );
                    $res['invitation_id'] = $invitationId;
                    return $res;
                }
                if (in_array((string)$ca['status'], ['Reversed', 'Revoked'], true)) {
                    throw new \RuntimeException("Linked coupon assignment is already {$ca['status']}. Duplicate reversal blocked.", 409);
                }
            }
        }

        $couponId = (int)$inv['coupon_id'];
        $couponCode = (string)$inv['coupon_code_snapshot'];
        $enrolmentId = !empty($inv['enrolment_id']) ? (int)$inv['enrolment_id'] : 0;
        $prevDiscount = FeeHelper::roundMoney((float)($inv['discount_amount_snapshot'] ?? 0.0));
        $impact = self::inspectRedemptionReversalImpact($pdo, null, $invitationId, $enrolmentId, null);

        if (!empty($impact['has_dependent_payments']) && !$allowPaymentDependentReversal) {
            throw new \RuntimeException(
                'Verified payment receipts exist on this student fee account. Financial authorization (fees.discounts or fees.configure) is required to reverse a redeemed coupon after payments have been collected.',
                403
            );
        }

        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => $couponId]);
        $coupon = $cStmt->fetch();
        if ($coupon) {
            $pdo->prepare("UPDATE crm_coupons SET used_count = GREATEST(0, used_count - 1) WHERE id = :id")
                ->execute([':id' => $couponId]);
        }

        $feeSummary = [];
        $sfId = 0;
        $restoredPayable = FeeHelper::roundMoney((float)($inv['original_fee_snapshot'] ?? 0.0));
        if ($enrolmentId > 0) {
            self::markCouponFeeAdjustmentsRevokedInTx($pdo, $enrolmentId, $actorAdminId, $reason, $couponId, $couponCode);
            $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
            $restoredPayable = (float)$ctx['original_total_fee'];
            $sfId = (int)$ctx['student_fee_id'];
            if ($sfId > 0) {
                FeeHelper::recalculateStudentFee($pdo, $sfId);
                FeeHelper::syncInstallmentsToRemainingBalance($pdo, $sfId, "Redeemed invitation {$couponCode} reversed: {$reason}");
                $feeSummary = FeeHelper::recalculateStudentFee($pdo, $sfId);
                $restoredPayable = (float)($feeSummary['final_payable'] ?? $restoredPayable);
            }
        }

        $targetStatus = self::hasColumnEnumValue($pdo, 'crm_coupon_invitations', 'status', 'Reversed')
            ? 'Reversed'
            : 'Revoked';
        $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
        $hasInvRev = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'reversed_at');

        $invParts = [
            "status = :st",
            "discount_amount_snapshot = 0.00",
            "original_fee_snapshot = :ofp",
            "final_payable_snapshot = :fp",
        ];
        $invParams = [
            ':st' => $targetStatus,
            ':ofp' => $restoredPayable,
            ':fp' => $restoredPayable,
            ':id' => $invitationId,
        ];
        if ($hasDiscApp) {
            $invParts[] = "discount_applied = 0";
        }
        if ($hasInvRev) {
            $invParts[] = "reversed_by_admin_id = :rby";
            $invParts[] = "reversed_at = NOW()";
            $invParts[] = "reversal_reason = :rsn";
            $invParams[':rby'] = $actorAdminId > 0 ? $actorAdminId : null;
            $invParams[':rsn'] = $reason;
        } else {
            $invParts[] = "revoked_by_admin_id = :rby";
            $invParts[] = "revoked_at = NOW()";
            $invParts[] = "revoke_reason = :rsn";
            $invParams[':rby'] = $actorAdminId > 0 ? $actorAdminId : null;
            $invParams[':rsn'] = $reason;
        }
        $pdo->prepare("UPDATE crm_coupon_invitations SET " . implode(', ', $invParts) . " WHERE id = :id")
            ->execute($invParams);

        self::logAudit(
            $pdo,
            $couponId,
            null,
            null,
            $enrolmentId > 0 ? $enrolmentId : null,
            'admin',
            $actorAdminId > 0 ? $actorAdminId : null,
            'redeemed_reversed',
            "Reversed redeemed invitation #{$invitationId} ({$couponCode}, -₹" . number_format($prevDiscount, 2) . "): {$reason}",
            ['status' => $prevStatus, 'discount_amount' => $prevDiscount],
            ['status' => $targetStatus, 'discount_amount' => 0.00, 'final_payable' => $restoredPayable, 'reason' => $reason],
            $invitationId
        );
        Auth::auditLog($pdo, $actorAdminId > 0 ? $actorAdminId : null, 'coupons', 'invitation_redeemed_reversed', $invitationId, [
            'status' => $prevStatus,
            'discount_amount' => $prevDiscount,
        ], [
            'status' => $targetStatus,
            'enrolment_id' => $enrolmentId > 0 ? $enrolmentId : null,
            'coupon_code' => $couponCode,
            'final_payable' => $restoredPayable,
            'reason' => $reason,
        ]);
        if ($sfId > 0) {
            Auth::auditLog($pdo, $actorAdminId > 0 ? $actorAdminId : null, 'fees', 'coupon_redemption_reversed', $sfId, [
                'final_payable' => $impact['current_final_payable'],
                'coupon_discount' => $prevDiscount,
            ], [
                'final_payable' => $restoredPayable,
                'coupon_discount' => 0.00,
                'additional_amount_due' => $impact['additional_amount_due'],
                'coupon_code' => $couponCode,
                'reason' => $reason,
            ]);
        }

        return [
            'invitation_id' => $invitationId,
            'enrolment_id' => $enrolmentId > 0 ? $enrolmentId : null,
            'coupon_code' => $couponCode,
            'previous_status' => $prevStatus,
            'status' => $targetStatus,
            'reason' => $reason,
            'impact' => $impact,
            'fee_summary' => $feeSummary,
        ];
    }

    /**
     * Atomically revokes an enquiry/portal coupon invitation link and keeps any linked assignment
     * and student fee account synchronized.
     */
    public static function revokeInvitationInTx(
        PDO $pdo,
        int $invitationId,
        int $actorAdminId,
        string $rawReason
    ): array {
        $reason = self::validateMeaningfulReason($rawReason, 'revocation');

        $invStmt = $pdo->prepare("SELECT * FROM crm_coupon_invitations WHERE id = :id LIMIT 1 FOR UPDATE");
        $invStmt->execute([':id' => $invitationId]);
        $inv = $invStmt->fetch();
        if (!$inv) {
            throw new \RuntimeException('Invitation not found.', 404);
        }

        $prevStatus = (string)$inv['status'];
        if ($prevStatus === 'Redeemed') {
            throw new \RuntimeException('Cannot revoke a Redeemed invitation directly. Use Reverse Redemption with confirmation to reverse usage count and recalculate fees.', 409);
        }
        if ($prevStatus === 'Revoked' || $prevStatus === 'Reversed') {
            throw new \RuntimeException("Invitation is already {$prevStatus}.", 409);
        }

        // If linked assignment is still active/non-revoked, delegate so both records and fees stay synchronized
        if (!empty($inv['assignment_id'])) {
            $caStmt = $pdo->prepare("SELECT id, status FROM crm_coupon_assignments WHERE id = :id LIMIT 1 FOR UPDATE");
            $caStmt->execute([':id' => (int)$inv['assignment_id']]);
            $ca = $caStmt->fetch();
            if ($ca && !in_array((string)$ca['status'], ['Revoked', 'Reversed', 'Redeemed'], true)) {
                return self::revokeAssignmentInTx($pdo, (int)$ca['id'], $actorAdminId, $reason);
            }
        }

        $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
        $origFee = FeeHelper::roundMoney((float)($inv['original_fee_snapshot'] ?? 0));
        $sql = "UPDATE crm_coupon_invitations
                SET status = 'Revoked',
                    " . ($hasDiscApp ? "discount_applied = 0, " : "") . "
                    discount_amount_snapshot = 0.00,
                    final_payable_snapshot = :fp,
                    revoked_by_admin_id = :aid,
                    revoked_at = NOW(),
                    revoke_reason = :rsn
                WHERE id = :id";
        $pdo->prepare($sql)->execute([
            ':fp' => $origFee,
            ':aid' => $actorAdminId > 0 ? $actorAdminId : null,
            ':rsn' => $reason,
            ':id' => $invitationId,
        ]);

        if (!empty($inv['enrolment_id'])) {
            $enid = (int)$inv['enrolment_id'];
            self::markCouponFeeAdjustmentsRevokedInTx(
                $pdo,
                $enid,
                $actorAdminId,
                $reason,
                !empty($inv['coupon_id']) ? (int)$inv['coupon_id'] : null,
                (string)($inv['coupon_code_snapshot'] ?? '')
            );
            $sfStmt = $pdo->prepare("SELECT id FROM crm_student_fees WHERE enrolment_id = :enid LIMIT 1");
            $sfStmt->execute([':enid' => $enid]);
            if ($sfId = $sfStmt->fetchColumn()) {
                FeeHelper::recalculateStudentFee($pdo, (int)$sfId);
                FeeHelper::syncInstallmentsToRemainingBalance($pdo, (int)$sfId, "Invitation revoked: {$reason}");
                FeeHelper::recalculateStudentFee($pdo, (int)$sfId);
            }
        }

        self::logAudit(
            $pdo,
            (int)$inv['coupon_id'],
            !empty($inv['assignment_id']) ? (int)$inv['assignment_id'] : null,
            null,
            !empty($inv['enrolment_id']) ? (int)$inv['enrolment_id'] : null,
            'admin',
            $actorAdminId > 0 ? $actorAdminId : null,
            'invitation_revoked',
            "Revoked coupon application link for {$inv['student_name']} ({$inv['coupon_code_snapshot']}): {$reason}",
            ['status' => $prevStatus],
            ['status' => 'Revoked', 'reason' => $reason],
            $invitationId
        );

        return [
            'invitation_id' => $invitationId,
            'status' => 'Revoked',
            'reason' => $reason,
        ];
    }

    /**
     * Triggered inside an open transaction whenever an enrolment becomes confirmed (Enrolled / Active / Completed).
     * 1) Applies & transitions ONLY manually Applied / Accepted / Pending Enrolment coupon assignments -> Redeemed
     *    and atomically increments coupon used_count. NEVER redeems unapplied Assigned / Viewed / Removed / Rejected coupons.
     * 2) Similarly redeems ONLY Applied / Accepted / Pending Enrolment / Reserved invitations linked to the enrolment/enquiry.
     * 3) Marks referral attribution Confirmed and increments successful_enrolments_count once.
     */
    public static function onEnrolmentConfirmedInTx(PDO $pdo, int $enrolmentId, ?int $actorAdminId = null): void
    {
        if (!self::tablesReady($pdo)) {
            return;
        }

        $redeemedCouponIds = [];

        // 1. Redeem ONLY Applied / Accepted / Pending Enrolment coupon assignments
        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND status IN ('Applied','Accepted','Pending Enrolment')
             LIMIT 1 FOR UPDATE"
        );
        $aStmt->execute([':enid' => $enrolmentId]);
        $assignment = $aStmt->fetch();

        if ($assignment) {
            $cid = (int)$assignment['coupon_id'];
            $redeemedCouponIds[] = $cid;
            $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id FOR UPDATE");
            $cStmt->execute([':id' => $cid]);
            $coupon = $cStmt->fetch();

            if ($coupon) {
                $isSingleUse = self::isSingleUseCouponForStudent($coupon);
                $perStudentLimit = isset($coupon['max_usage_per_student']) && $coupon['max_usage_per_student'] !== null
                    ? (int)$coupon['max_usage_per_student']
                    : null;
                $effectivePerStudent = ($perStudentLimit !== null && $perStudentLimit > 0)
                    ? $perStudentLimit
                    : ($isSingleUse ? 1 : null);
                if ($effectivePerStudent !== null) {
                    $enInfoStmt = $pdo->prepare("SELECT enquiry_id, mobile_number, email FROM crm_enrolments WHERE id = :id LIMIT 1");
                    $enInfoStmt->execute([':id' => $enrolmentId]);
                    $enInfo = $enInfoStmt->fetch() ?: [];
                    $priorCount = self::countStudentCouponUsage($pdo, $cid, [
                        'enrolment_id' => $enrolmentId,
                        'exclude_assignment_id' => (int)$assignment['id'],
                        'enquiry_id' => !empty($enInfo['enquiry_id']) ? (int)$enInfo['enquiry_id'] : 0,
                        'mobile_number' => (string)($enInfo['mobile_number'] ?? ''),
                        'email' => (string)($enInfo['email'] ?? ''),
                    ], $isSingleUse);
                    if ($priorCount >= $effectivePerStudent) {
                        throw new \RuntimeException("Coupon {$coupon['coupon_code']} per-student limit ({$effectivePerStudent}) has already been reached.");
                    }
                }

                $limit = $coupon['usage_limit'] !== null ? (int)$coupon['usage_limit'] : null;
                $updSql = "UPDATE crm_coupons SET used_count = used_count + 1 WHERE id = :id";
                if ($limit !== null && $limit > 0) {
                    $updSql .= " AND used_count < usage_limit";
                }
                $updStmt = $pdo->prepare($updSql);
                $updStmt->execute([':id' => $cid]);
                if ($limit !== null && $limit > 0 && $updStmt->rowCount() === 0) {
                    throw new \RuntimeException("Coupon {$coupon['coupon_code']} usage limit has been exhausted.");
                }
            }

            if (empty($assignment['fee_adjustment_applied'])) {
                self::applyEnrolmentCouponDiscountToFeeInTx($pdo, $enrolmentId, $assignment, $actorAdminId);
            } else {
                // Reconcile assignment snapshots cleanly so pre-existing fee_adjustment_applied rows never keep 1.00
                $ctxConf = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
                $discConf = min((float)$ctxConf['discount_base_fee'], max(0.0, FeeHelper::roundMoney((float)($assignment['discount_amount'] ?? 0.0))));
                if ($discConf <= 0.0 && (float)($ctxConf['coupon_discount'] ?? 0.0) > 0.0) {
                    $discConf = FeeHelper::roundMoney((float)$ctxConf['coupon_discount']);
                }
                $bdConf = FeeHelper::computeBreakdown(
                    (float)$ctxConf['course_fee'],
                    (float)$ctxConf['registration_fee'],
                    (float)$ctxConf['admission_fee'],
                    (float)$ctxConf['additional_charges'],
                    min((float)$ctxConf['sub_total_gross'], FeeHelper::roundMoney((float)$ctxConf['manual_discount'] + $discConf)),
                    (float)$ctxConf['tax_percent']
                );
                $pdo->prepare(
                    "UPDATE crm_coupon_assignments
                     SET original_total_fee = :otf, discount_amount = :damt, final_payable_snapshot = :fp
                     WHERE id = :aid"
                )->execute([
                    ':otf' => (float)$ctxConf['original_total_fee'],
                    ':damt' => $discConf,
                    ':fp' => (float)$bdConf['final_payable'],
                    ':aid' => (int)$assignment['id'],
                ]);
            }

            $pdo->prepare(
                "UPDATE crm_coupon_assignments
                 SET status = 'Redeemed', redeemed_at = COALESCE(redeemed_at, NOW())
                 WHERE id = :aid"
            )->execute([':aid' => (int)$assignment['id']]);

            self::logAudit(
                $pdo,
                $cid,
                (int)$assignment['id'],
                $coupon && !empty($coupon['referral_profile_id']) ? (int)$coupon['referral_profile_id'] : null,
                $enrolmentId,
                $actorAdminId ? 'admin' : 'system',
                $actorAdminId,
                'redeemed_on_confirmation',
                "Offer {$assignment['coupon_code_snapshot']} marked Redeemed upon enrolment confirmation.",
                ['status' => $assignment['status']],
                ['status' => 'Redeemed']
            );
        } else {
            $alreadyRedStmt = $pdo->prepare(
                "SELECT coupon_id FROM crm_coupon_assignments WHERE enrolment_id = :enid AND status = 'Redeemed'"
            );
            $alreadyRedStmt->execute([':enid' => $enrolmentId]);
            foreach ($alreadyRedStmt->fetchAll(PDO::FETCH_COLUMN) as $rcid) {
                $redeemedCouponIds[] = (int)$rcid;
            }
        }

        // 1b. Redeem ONLY Applied / Accepted / Pending Enrolment / Reserved invitations linked by enrolment_id or enquiry_id
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $enqStmt = $pdo->prepare("SELECT enquiry_id FROM crm_enrolments WHERE id = :enid LIMIT 1");
            $enqStmt->execute([':enid' => $enrolmentId]);
            $linkedEnquiryId = (int)($enqStmt->fetchColumn() ?: 0);

            $invStmt = $pdo->prepare(
                "SELECT * FROM crm_coupon_invitations
                 WHERE (enrolment_id = :enid1" . ($linkedEnquiryId > 0 ? " OR (enquiry_id = :eid1 AND enrolment_id IS NULL)" : "") . ")
                   AND status IN ('Applied','Accepted','Pending Enrolment','Reserved')
                 FOR UPDATE"
            );
            $invParams = [':enid1' => $enrolmentId];
            if ($linkedEnquiryId > 0) {
                $invParams[':eid1'] = $linkedEnquiryId;
            }
            $invStmt->execute($invParams);
            foreach ($invStmt->fetchAll() as $inv) {
                $invCid = (int)$inv['coupon_id'];
                if (!in_array($invCid, $redeemedCouponIds, true)) {
                    $cStmt2 = $pdo->prepare("SELECT id, coupon_code, usage_limit, max_usage_per_student, used_count FROM crm_coupons WHERE id = :id FOR UPDATE");
                    $cStmt2->execute([':id' => $invCid]);
                    if ($cRow2 = $cStmt2->fetch()) {
                        $perStuLim2 = isset($cRow2['max_usage_per_student']) && $cRow2['max_usage_per_student'] !== null
                            ? (int)$cRow2['max_usage_per_student']
                            : null;
                        if ($perStuLim2 !== null && $perStuLim2 > 0) {
                            $prior2 = self::countStudentCouponUsage($pdo, $invCid, [
                                'enrolment_id' => $enrolmentId,
                                'exclude_invitation_id' => (int)$inv['id'],
                                'enquiry_id' => $linkedEnquiryId,
                                'mobile_number' => (string)($inv['mobile_number'] ?? ''),
                                'email' => (string)($inv['email'] ?? ''),
                            ]);
                            if ($prior2 >= $perStuLim2) {
                                throw new \RuntimeException("Coupon {$cRow2['coupon_code']} per-student limit ({$perStuLim2}) has already been reached.");
                            }
                        }

                        $limit2 = $cRow2['usage_limit'] !== null ? (int)$cRow2['usage_limit'] : null;
                        $updSql2 = "UPDATE crm_coupons SET used_count = used_count + 1 WHERE id = :id";
                        if ($limit2 !== null && $limit2 > 0) {
                            $updSql2 .= " AND used_count < usage_limit";
                        }
                        $updStmt2 = $pdo->prepare($updSql2);
                        $updStmt2->execute([':id' => $invCid]);
                        if ($limit2 !== null && $limit2 > 0 && $updStmt2->rowCount() === 0) {
                            throw new \RuntimeException("Coupon {$cRow2['coupon_code']} usage limit has been exhausted.");
                        }
                    }
                    $redeemedCouponIds[] = $invCid;
                }

                $linkedAssignmentId = $assignment ? (int)$assignment['id'] : (!empty($inv['assignment_id']) ? (int)$inv['assignment_id'] : null);
                if ($linkedAssignmentId === null) {
                    // Create assignment row & apply fee adjustment from the applied/accepted invitation
                    $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
                    $invDiscountAmt = min((float)$ctx['discount_base_fee'], max(0.0, FeeHelper::roundMoney((float)($inv['discount_amount_snapshot'] ?? 0.0))));
                    $invOrigTotal = (float)$ctx['original_total_fee'];
                    $invBd = FeeHelper::computeBreakdown(
                        (float)$ctx['course_fee'],
                        (float)$ctx['registration_fee'],
                        (float)$ctx['admission_fee'],
                        (float)$ctx['additional_charges'],
                        min((float)$ctx['sub_total_gross'], FeeHelper::roundMoney((float)$ctx['manual_discount'] + $invDiscountAmt)),
                        (float)$ctx['tax_percent']
                    );
                    $invFinalPay = (float)$invBd['final_payable'];
                    $insCA = $pdo->prepare(
                        "INSERT INTO crm_coupon_assignments (
                            coupon_id, enrolment_id, student_fee_id, enquiry_id,
                            coupon_code_snapshot, coupon_name_snapshot, category_snapshot,
                            original_course_fee, original_total_fee,
                            discount_type_snapshot, discount_value_snapshot, discount_amount, final_payable_snapshot,
                            offer_terms_snapshot, status, valid_from, expires_at,
                            assigned_by_admin_id, assigned_at, accepted_at, redeemed_at,
                            student_consent_ip, student_user_agent, fee_adjustment_applied
                         ) VALUES (
                            :cid, :enid, :sfid, :eid,
                            :ccode, :cname, :ccat,
                            :ocf, :otf,
                            :dtype, :dval, :damt, :fp,
                            :terms, 'Redeemed', :vf, :exp,
                            :by_id, :asg_at, :acc_at, NOW(),
                            :ip, :ua, 0
                         )"
                    );
                    $insCA->execute([
                        ':cid' => $invCid,
                        ':enid' => $enrolmentId,
                        ':sfid' => $ctx['student_fee_id'] > 0 ? $ctx['student_fee_id'] : null,
                        ':eid' => $linkedEnquiryId > 0 ? $linkedEnquiryId : null,
                        ':ccode' => (string)$inv['coupon_code_snapshot'],
                        ':cname' => (string)$inv['coupon_name_snapshot'],
                        ':ccat' => (string)$inv['category_snapshot'],
                        ':ocf' => FeeHelper::roundMoney((float)$ctx['course_fee']),
                        ':otf' => $invOrigTotal,
                        ':dtype' => (string)$inv['discount_type_snapshot'],
                        ':dval' => FeeHelper::roundMoney((float)$inv['discount_value_snapshot']),
                        ':damt' => $invDiscountAmt,
                        ':fp' => $invFinalPay,
                        ':terms' => $inv['terms_snapshot'] ?? null,
                        ':vf' => null,
                        ':exp' => !empty($inv['expires_at']) ? substr((string)$inv['expires_at'], 0, 10) : null,
                        ':by_id' => !empty($inv['created_by_admin_id']) ? (int)$inv['created_by_admin_id'] : null,
                        ':asg_at' => $inv['created_at'] ?? date('Y-m-d H:i:s'),
                        ':acc_at' => $inv['accepted_at'] ?? $inv['applied_at'] ?? date('Y-m-d H:i:s'),
                        ':ip' => $inv['student_consent_ip'] ?? null,
                        ':ua' => $inv['student_user_agent'] ?? null,
                    ]);
                    $linkedAssignmentId = (int)$pdo->lastInsertId();
                    $createdAssignStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
                    $createdAssignStmt->execute([':id' => $linkedAssignmentId]);
                    if ($createdAssign = $createdAssignStmt->fetch()) {
                        self::applyEnrolmentCouponDiscountToFeeInTx($pdo, $enrolmentId, $createdAssign, $actorAdminId);
                    }
                }

                $syncedAssignStmt = $pdo->prepare("SELECT original_total_fee, discount_amount, final_payable_snapshot FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
                $syncedAssignStmt->execute([':id' => $linkedAssignmentId]);
                $syncedAssign = $syncedAssignStmt->fetch() ?: null;

                $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
                $invUpdSql = "UPDATE crm_coupon_invitations
                     SET status = 'Redeemed',
                         enrolment_id = :enid,
                         assignment_id = COALESCE(assignment_id, :aid),
                         " . ($hasDiscApp ? "discount_applied = 1, " : "") . "
                         original_fee_snapshot = COALESCE(:iof, original_fee_snapshot),
                         discount_amount_snapshot = COALESCE(:ida, discount_amount_snapshot),
                         final_payable_snapshot = COALESCE(:ifp, final_payable_snapshot),
                         redeemed_at = COALESCE(redeemed_at, NOW())
                     WHERE id = :id";
                $pdo->prepare($invUpdSql)->execute([
                    ':enid' => $enrolmentId,
                    ':aid' => $linkedAssignmentId,
                    ':iof' => $syncedAssign ? (float)$syncedAssign['original_total_fee'] : null,
                    ':ida' => $syncedAssign ? (float)$syncedAssign['discount_amount'] : null,
                    ':ifp' => $syncedAssign ? (float)$syncedAssign['final_payable_snapshot'] : null,
                    ':id' => (int)$inv['id'],
                ]);
                self::logAudit(
                    $pdo,
                    $invCid,
                    $linkedAssignmentId,
                    null,
                    $enrolmentId,
                    $actorAdminId ? 'admin' : 'system',
                    $actorAdminId,
                    'invitation_redeemed_on_confirmation',
                    "Invitation #{$inv['id']} ({$inv['coupon_code_snapshot']}) marked Redeemed upon enrolment confirmation.",
                    ['status' => $inv['status']],
                    ['status' => 'Redeemed'],
                    (int)$inv['id']
                );
            }

            // Link any remaining unapplied invitations cleanly to enrolment_id without marking them Redeemed
            if ($linkedEnquiryId > 0) {
                $pdo->prepare(
                    "UPDATE crm_coupon_invitations
                     SET enrolment_id = :enid
                     WHERE enquiry_id = :eid AND enrolment_id IS NULL
                       AND status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Removed')"
                )->execute([':enid' => $enrolmentId, ':eid' => $linkedEnquiryId]);
            }
        }

        // 2. Confirm referral attribution once
        if (SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
            $raStmt = $pdo->prepare(
                "SELECT * FROM crm_referral_attributions WHERE enrolment_id = :enid LIMIT 1 FOR UPDATE"
            );
            $raStmt->execute([':enid' => $enrolmentId]);
            $ra = $raStmt->fetch();
            if ($ra && (string)$ra['status'] !== 'Confirmed') {
                $pdo->prepare(
                    "UPDATE crm_referral_attributions
                     SET status = 'Confirmed', confirmed_at = COALESCE(confirmed_at, NOW())
                     WHERE id = :id"
                )->execute([':id' => (int)$ra['id']]);

                $pdo->prepare(
                    "UPDATE crm_referral_profiles
                     SET successful_enrolments_count = successful_enrolments_count + 1
                     WHERE id = :rpid"
                )->execute([':rpid' => (int)$ra['referral_profile_id']]);

                self::logAudit(
                    $pdo,
                    null,
                    null,
                    (int)$ra['referral_profile_id'],
                    $enrolmentId,
                    $actorAdminId ? 'admin' : 'system',
                    $actorAdminId,
                    'referral_confirmed',
                    "Referral {$ra['referral_code']} confirmed on enrolment #{$enrolmentId}."
                );
            }
        }
    }

    /**
     * Records referral attribution ONLY (NEVER grants any automatic discount).
     */
    public static function recordReferralAttribution(
        PDO $pdo,
        string $rawReferralCode,
        ?int $enquiryId = null,
        ?int $enrolmentId = null,
        ?string $landingUrl = null,
        ?string $referrerUrl = null,
        string $initialStatus = 'Enquired'
    ): ?array {
        if (!SchemaCompat::hasTable($pdo, 'crm_referral_profiles') || !SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
            return null;
        }
        $code = self::normalizeCode($rawReferralCode);
        if ($code === '') {
            return null;
        }

        $rpStmt = $pdo->prepare("SELECT * FROM crm_referral_profiles WHERE UPPER(referral_code) = :c LIMIT 1");
        $rpStmt->execute([':c' => $code]);
        $profile = $rpStmt->fetch();
        if (!$profile || !self::isReferralProfileActive($profile)) {
            return null;
        }

        $rpId = (int)$profile['id'];
        $canonicalCode = (string)$profile['referral_code'];
        $validStatus = in_array($initialStatus, ['Enquired', 'Converted', 'Enrolled', 'Confirmed', 'Cancelled'], true)
            ? $initialStatus
            : 'Enquired';

        if ($enquiryId !== null && $enquiryId > 0) {
            if (SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'referral_code')) {
                $pdo->prepare("UPDATE crm_enquiries SET referral_code = :rc, referral_profile_id = :rpid WHERE id = :eid AND (referral_code IS NULL OR referral_code = '')")
                    ->execute([':rc' => $canonicalCode, ':rpid' => $rpId, ':eid' => $enquiryId]);
            }

            $chk = $pdo->prepare("SELECT id FROM crm_referral_attributions WHERE enquiry_id = :eid LIMIT 1");
            $chk->execute([':eid' => $enquiryId]);
            $existingId = $chk->fetchColumn();
            if (!$existingId) {
                $ins = $pdo->prepare(
                    "INSERT INTO crm_referral_attributions (
                        referral_profile_id, referral_code, enquiry_id, enrolment_id,
                        landing_url, referrer_url, status, confirmed_at
                     ) VALUES (
                        :rpid, :rc, :eid, :enid,
                        :lurl, :rurl, :st, :conf
                     )"
                );
                $ins->execute([
                    ':rpid' => $rpId,
                    ':rc' => $canonicalCode,
                    ':eid' => $enquiryId,
                    ':enid' => $enrolmentId,
                    ':lurl' => $landingUrl ? substr($landingUrl, 0, 500) : null,
                    ':rurl' => $referrerUrl ? substr($referrerUrl, 0, 500) : null,
                    ':st' => $validStatus,
                    ':conf' => $validStatus === 'Confirmed' ? date('Y-m-d H:i:s') : null,
                ]);
            } elseif ($enrolmentId !== null && $enrolmentId > 0) {
                $pdo->prepare(
                    "UPDATE crm_referral_attributions
                     SET enrolment_id = :enid, status = :st, confirmed_at = COALESCE(confirmed_at, :conf)
                     WHERE id = :id"
                )->execute([
                    ':enid' => $enrolmentId,
                    ':st' => $validStatus,
                    ':conf' => $validStatus === 'Confirmed' ? date('Y-m-d H:i:s') : null,
                    ':id' => (int)$existingId,
                ]);
            }
        } elseif ($enrolmentId !== null && $enrolmentId > 0) {
            if (SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'referral_code')) {
                $pdo->prepare("UPDATE crm_enrolments SET referral_code = :rc, referral_profile_id = :rpid WHERE id = :enid AND (referral_code IS NULL OR referral_code = '')")
                    ->execute([':rc' => $canonicalCode, ':rpid' => $rpId, ':enid' => $enrolmentId]);
            }
            $chk = $pdo->prepare("SELECT id FROM crm_referral_attributions WHERE enrolment_id = :enid LIMIT 1");
            $chk->execute([':enid' => $enrolmentId]);
            if (!$chk->fetchColumn()) {
                $pdo->prepare(
                    "INSERT INTO crm_referral_attributions (
                        referral_profile_id, referral_code, enrolment_id, status, confirmed_at
                     ) VALUES (:rpid, :rc, :enid, :st, :conf)"
                )->execute([
                    ':rpid' => $rpId,
                    ':rc' => $canonicalCode,
                    ':enid' => $enrolmentId,
                    ':st' => $validStatus,
                    ':conf' => $validStatus === 'Confirmed' ? date('Y-m-d H:i:s') : null,
                ]);
            }
        }

        if ($enrolmentId !== null && $enrolmentId > 0 && SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'referral_code')) {
            $pdo->prepare("UPDATE crm_enrolments SET referral_code = :rc, referral_profile_id = :rpid WHERE id = :enid")
                ->execute([':rc' => $canonicalCode, ':rpid' => $rpId, ':enid' => $enrolmentId]);
        }

        return [
            'referral_profile_id' => $rpId,
            'referral_code' => $canonicalCode,
            'owner_name' => (string)$profile['owner_name'],
            'owner_type' => (string)$profile['owner_type'],
        ];
    }

    /**
     * Records a referral link visit in crm_referral_visits (30-min deduplicated per visitor+code)
     * WITHOUT creating duplicate enquiries or applying any discount.
     */
    public static function recordReferralVisit(
        PDO $pdo,
        array $profile,
        ?string $landingUrl = null,
        ?string $referrerUrl = null
    ): bool {
        if (empty($profile['id']) || !SchemaCompat::hasTable($pdo, 'crm_referral_visits')) {
            return false;
        }
        try {
            $rpId = (int)$profile['id'];
            $refCode = (string)($profile['referral_code'] ?? '');
            $ip = Security::clientIp();
            $ua = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);
            $visitorHash = hash('sha256', strtoupper($refCode) . '|' . $ip . '|' . $ua);

            $dup = $pdo->prepare(
                "SELECT id
                 FROM crm_referral_visits
                 WHERE referral_profile_id = :rpid
                   AND visitor_hash = :vh
                   AND created_at >= DATE_SUB(NOW(), INTERVAL 30 MINUTE)
                 LIMIT 1"
            );
            $dup->execute([':rpid' => $rpId, ':vh' => $visitorHash]);
            if ($dup->fetchColumn()) {
                return false;
            }

            $pdo->prepare(
                "INSERT INTO crm_referral_visits (
                    referral_profile_id, referral_code, visitor_hash,
                    landing_url, referrer_url, ip_address, user_agent
                 ) VALUES (
                    :rpid, :rc, :vh,
                    :lurl, :rurl, :ip, :ua
                 )"
            )->execute([
                ':rpid' => $rpId,
                ':rc' => $refCode,
                ':vh' => $visitorHash,
                ':lurl' => $landingUrl !== null && trim($landingUrl) !== '' ? substr(trim($landingUrl), 0, 500) : null,
                ':rurl' => $referrerUrl !== null && trim($referrerUrl) !== '' ? substr(trim($referrerUrl), 0, 500) : null,
                ':ip' => $ip !== '' ? substr($ip, 0, 45) : null,
                ':ua' => $ua !== '' ? $ua : null,
            ]);
            return true;
        } catch (Throwable $e) {
            Response::log('REFERRAL_VISIT_LOG_WARN: ' . $e->getMessage());
            return false;
        }
    }

    /**
     * Resolves public referral person identity (never staff email/phone) for a coupon,
     * enquiry, or enrolment so students and staff always see who referred them.
     *
     * @return array{referral_profile_id:int, referral_code:string, owner_name:string, owner_type:string}|null
     */
    public static function resolveReferralContext(
        PDO $pdo,
        ?int $referralProfileId = null,
        ?int $couponId = null,
        ?int $enquiryId = null,
        ?int $enrolmentId = null
    ): ?array {
        if (!SchemaCompat::hasTable($pdo, 'crm_referral_profiles')) {
            return null;
        }
        $rpId = ($referralProfileId !== null && $referralProfileId > 0) ? $referralProfileId : 0;

        if ($rpId <= 0 && $couponId !== null && $couponId > 0 && SchemaCompat::hasTable($pdo, 'crm_coupons')) {
            $cStmt = $pdo->prepare("SELECT referral_profile_id FROM crm_coupons WHERE id = :cid LIMIT 1");
            $cStmt->execute([':cid' => $couponId]);
            $rpId = (int)($cStmt->fetchColumn() ?: 0);
        }

        if ($rpId > 0) {
            $rpStmt = $pdo->prepare(
                "SELECT id AS referral_profile_id, referral_code, owner_name, owner_type
                 FROM crm_referral_profiles
                 WHERE id = :rpid LIMIT 1"
            );
            $rpStmt->execute([':rpid' => $rpId]);
            if ($row = $rpStmt->fetch()) {
                return [
                    'referral_profile_id' => (int)$row['referral_profile_id'],
                    'referral_code' => (string)$row['referral_code'],
                    'owner_name' => (string)$row['owner_name'],
                    'owner_type' => (string)$row['owner_type'],
                ];
            }
        }

        if (SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
            if ($enrolmentId !== null && $enrolmentId > 0) {
                $raStmt = $pdo->prepare(
                    "SELECT rp.id AS referral_profile_id, rp.referral_code, rp.owner_name, rp.owner_type
                     FROM crm_referral_attributions ra
                     INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
                     WHERE ra.enrolment_id = :enid
                     ORDER BY ra.id DESC LIMIT 1"
                );
                $raStmt->execute([':enid' => $enrolmentId]);
                if ($row = $raStmt->fetch()) {
                    return [
                        'referral_profile_id' => (int)$row['referral_profile_id'],
                        'referral_code' => (string)$row['referral_code'],
                        'owner_name' => (string)$row['owner_name'],
                        'owner_type' => (string)$row['owner_type'],
                    ];
                }
            }
            if ($enquiryId !== null && $enquiryId > 0) {
                $raStmt = $pdo->prepare(
                    "SELECT rp.id AS referral_profile_id, rp.referral_code, rp.owner_name, rp.owner_type
                     FROM crm_referral_attributions ra
                     INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
                     WHERE ra.enquiry_id = :eid
                     ORDER BY ra.id DESC LIMIT 1"
                );
                $raStmt->execute([':eid' => $enquiryId]);
                if ($row = $raStmt->fetch()) {
                    return [
                        'referral_profile_id' => (int)$row['referral_profile_id'],
                        'referral_code' => (string)$row['referral_code'],
                        'owner_name' => (string)$row['owner_name'],
                        'owner_type' => (string)$row['owner_type'],
                    ];
                }
            }
        }

        return null;
    }

    /**
     * Links an existing enquiry's referral attribution to a newly created enrolment inside a transaction.
     */
    public static function syncReferralFromEnquiryOnEnrol(
        PDO $pdo,
        int $enquiryId,
        int $enrolmentId,
        string $enrolmentStatus,
        ?string $explicitReferralCode = null
    ): void {
        if (!SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
            return;
        }
        $isConfirmed = in_array($enrolmentStatus, self::CONFIRMED_ENROLMENT_STATUSES, true);
        $nextStatus = $isConfirmed ? 'Confirmed' : 'Enrolled';

        if ($enquiryId > 0) {
            $stmt = $pdo->prepare("SELECT * FROM crm_referral_attributions WHERE enquiry_id = :eid LIMIT 1 FOR UPDATE");
            $stmt->execute([':eid' => $enquiryId]);
            $ra = $stmt->fetch();
            if ($ra) {
                $wasConfirmed = ((string)$ra['status'] === 'Confirmed');
                $pdo->prepare(
                    "UPDATE crm_referral_attributions
                     SET enrolment_id = :enid,
                         status = :st,
                         confirmed_at = COALESCE(confirmed_at, :conf)
                     WHERE id = :id"
                )->execute([
                    ':enid' => $enrolmentId,
                    ':st' => $nextStatus,
                    ':conf' => $isConfirmed ? date('Y-m-d H:i:s') : null,
                    ':id' => (int)$ra['id'],
                ]);
                if (SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'referral_code')) {
                    $pdo->prepare("UPDATE crm_enrolments SET referral_code = :rc, referral_profile_id = :rpid WHERE id = :enid")
                        ->execute([
                            ':rc' => (string)$ra['referral_code'],
                            ':rpid' => (int)$ra['referral_profile_id'],
                            ':enid' => $enrolmentId,
                        ]);
                }
                if ($isConfirmed && !$wasConfirmed) {
                    $pdo->prepare("UPDATE crm_referral_profiles SET successful_enrolments_count = successful_enrolments_count + 1 WHERE id = :id")
                        ->execute([':id' => (int)$ra['referral_profile_id']]);
                }
                return;
            }
        }

        if ($explicitReferralCode !== null && trim($explicitReferralCode) !== '') {
            $rec = self::recordReferralAttribution($pdo, $explicitReferralCode, $enquiryId > 0 ? $enquiryId : null, $enrolmentId, null, null, $nextStatus);
            if ($rec && $isConfirmed) {
                $pdo->prepare("UPDATE crm_referral_profiles SET successful_enrolments_count = successful_enrolments_count + 1 WHERE id = :id")
                    ->execute([':id' => (int)$rec['referral_profile_id']]);
            }
        }
    }

    /**
     * Fetches the assigned offer strictly for ONE enrolment ID inside the Student Information Portal.
     * NEVER exposes master coupons, unused coupons, or other students' offers.
     * Returns NULL if no offer is assigned (or if revoked).
     */
    public static function getStudentPortalOffer(PDO $pdo, int $enrolmentId, bool $markViewed = false): ?array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
            return null;
        }
        $stmt = $pdo->prepare(
            "SELECT *
             FROM crm_coupon_assignments
             WHERE enrolment_id = :enid
               AND status <> 'Revoked'
             ORDER BY CASE WHEN status IN ('Redeemed','Accepted','Pending Enrolment','Applied','Viewed','Assigned','Removed') THEN 0 ELSE 1 END ASC, id DESC
             LIMIT 1"
        );
        $stmt->execute([':enid' => $enrolmentId]);
        $row = $stmt->fetch();
        if (!$row) {
            $row = self::syncLinkedInvitationToAssignment($pdo, $enrolmentId);
        }
        if (!$row) {
            return null;
        }

        $today = date('Y-m-d');
        $status = (string)$row['status'];
        if ($status === '') {
            // Self-heal empty ENUM status caused by prior un-migrated DB writes
            if (!empty($row['redeemed_at'])) {
                $status = 'Redeemed';
            } elseif (!empty($row['pending_enrolment_at'])) {
                $status = self::resolveSafeAssignmentStatus($pdo, 'Pending Enrolment');
            } elseif (!empty($row['accepted_at'])) {
                $status = 'Accepted';
            } elseif (!empty($row['applied_at']) || (float)($row['discount_amount'] ?? 0) > 0) {
                $status = self::resolveSafeAssignmentStatus($pdo, 'Applied');
            } elseif (!empty($row['removed_at'])) {
                $status = self::resolveSafeAssignmentStatus($pdo, 'Removed');
            } elseif (!empty($row['viewed_at'])) {
                $status = 'Viewed';
            } else {
                $status = 'Assigned';
            }
            try {
                $pdo->prepare("UPDATE crm_coupon_assignments SET status = :st WHERE id = :id")
                    ->execute([':st' => $status, ':id' => (int)$row['id']]);
            } catch (Throwable $e) {
                Response::log('PORTAL_OFFER_REPAIR_WARN: ' . $e->getMessage());
            }
        }

        $isExpired = !empty($row['expires_at']) && (string)$row['expires_at'] < $today;
        if ($isExpired && in_array($status, ['Assigned', 'Viewed', 'Applied', 'Removed', 'Pending Enrolment'], true)) {
            $pdo->prepare("UPDATE crm_coupon_assignments SET status = 'Expired' WHERE id = :id")
                ->execute([':id' => (int)$row['id']]);
            $status = 'Expired';
        }

        if ($markViewed && $status === 'Assigned' && !$isExpired) {
            $pdo->prepare("UPDATE crm_coupon_assignments SET status = 'Viewed', viewed_at = COALESCE(viewed_at, NOW()) WHERE id = :id")
                ->execute([':id' => (int)$row['id']]);
            $status = 'Viewed';
            $row['viewed_at'] = date('Y-m-d H:i:s');
            self::logAudit(
                $pdo,
                (int)$row['coupon_id'],
                (int)$row['id'],
                null,
                $enrolmentId,
                'student',
                null,
                'offer_viewed',
                "Student viewed assigned offer {$row['coupon_code_snapshot']} in Student Portal."
            );
        }

        $isApplied = in_array($status, ['Applied', 'Accepted', 'Pending Enrolment', 'Redeemed'], true);
        $origCourseFee = FeeHelper::roundMoney((float)$row['original_course_fee']);
        $origTotal = FeeHelper::roundMoney((float)$row['original_total_fee']);
        $appliedDiscount = $isApplied ? FeeHelper::roundMoney((float)$row['discount_amount']) : 0.0;
        $finalPayable = $isApplied ? FeeHelper::roundMoney((float)$row['final_payable_snapshot']) : $origTotal;

        // Reconcile against live fee structure (including Redeemed rows so corrupted 1.00 snapshots never leak)
        try {
            $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
            $liveOrigTotal = (float)$ctx['original_total_fee'];
            if ($liveOrigTotal > 0) {
                $origTotal = $liveOrigTotal;
                $origCourseFee = (float)$ctx['course_fee'];
            }
            if ($isApplied) {
                if (empty($row['fee_adjustment_applied']) && $status !== 'Redeemed') {
                    $couponRule = [
                        'discount_type' => (string)$row['discount_type_snapshot'],
                        'discount_value' => (float)$row['discount_value_snapshot'],
                        'max_discount_amount' => null,
                        'min_eligible_fee' => 0,
                    ];
                    $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :cid LIMIT 1");
                    $cStmt->execute([':cid' => (int)$row['coupon_id']]);
                    if ($cRow = $cStmt->fetch()) {
                        $couponRule = $cRow;
                    }
                    $calc = self::calculateDiscountForFee($couponRule, (float)$ctx['discount_base_fee']);
                    if (!empty($calc['ok'])) {
                        $appliedDiscount = FeeHelper::roundMoney((float)$calc['discount_amount']);
                    }
                } elseif ($status === 'Redeemed' && (float)($ctx['coupon_discount'] ?? 0.0) > 0.0) {
                    $appliedDiscount = FeeHelper::roundMoney((float)$ctx['coupon_discount']);
                }
                $appliedDiscount = min((float)$ctx['discount_base_fee'], max(0.0, $appliedDiscount));
                $totalDiscAfter = min(
                    (float)$ctx['sub_total_gross'],
                    FeeHelper::roundMoney((float)$ctx['manual_discount'] + $appliedDiscount)
                );
                $afterBd = FeeHelper::computeBreakdown(
                    (float)$ctx['course_fee'],
                    (float)$ctx['registration_fee'],
                    (float)$ctx['admission_fee'],
                    (float)$ctx['additional_charges'],
                    $totalDiscAfter,
                    (float)$ctx['tax_percent']
                );
                $finalPayable = (float)$afterBd['final_payable'];
            } else {
                $appliedDiscount = 0.0;
                $finalPayable = $origTotal;
            }
        } catch (Throwable $e) {
            Response::log('PORTAL_OFFER_RECONCILE_WARN: ' . $e->getMessage());
            $finalPayable = $isApplied ? max(0.0, FeeHelper::roundMoney($origTotal - min($origTotal, $appliedDiscount))) : $origTotal;
        }

        $refCtx = self::resolveReferralContext(
            $pdo,
            null,
            !empty($row['coupon_id']) ? (int)$row['coupon_id'] : null,
            !empty($row['enquiry_id']) ? (int)$row['enquiry_id'] : null,
            $enrolmentId
        );

        return [
            'assignment_id' => (int)$row['id'],
            'coupon_code' => (string)$row['coupon_code_snapshot'],
            'coupon_name' => (string)$row['coupon_name_snapshot'],
            'category' => (string)$row['category_snapshot'],
            'referral_profile_id' => $refCtx['referral_profile_id'] ?? null,
            'referral_code' => $refCtx['referral_code'] ?? null,
            'referral_owner_name' => $refCtx['owner_name'] ?? null,
            'referral_owner_type' => $refCtx['owner_type'] ?? null,
            'original_course_fee' => $origCourseFee,
            'original_total_fee' => $origTotal,
            'discount_type' => (string)$row['discount_type_snapshot'],
            'discount_value' => (float)$row['discount_value_snapshot'],
            'discount_amount' => $appliedDiscount,
            'final_payable' => $finalPayable,
            'offer_terms' => (string)($row['offer_terms_snapshot'] ?? ''),
            'status' => $status,
            'valid_from' => $row['valid_from'] ?? null,
            'expires_at' => $row['expires_at'] ?? null,
            'viewed_at' => $row['viewed_at'] ?? null,
            'applied_at' => $row['applied_at'] ?? null,
            'removed_at' => $row['removed_at'] ?? null,
            'accepted_at' => $row['accepted_at'] ?? null,
            'pending_enrolment_at' => $row['pending_enrolment_at'] ?? null,
            'rejected_at' => $row['rejected_at'] ?? null,
            'redeemed_at' => $row['redeemed_at'] ?? null,
            'has_assigned_coupon' => true,
            'coupon_applied' => $isApplied,
            'accepted_final_fee' => !empty($row['accepted_final_fee']),
            'can_apply' => in_array($status, ['Assigned', 'Viewed', 'Removed'], true) && !$isExpired,
            'can_remove' => in_array($status, ['Applied', 'Accepted', 'Pending Enrolment'], true) && empty($row['fee_adjustment_applied']) && !$isExpired,
            'can_confirm' => ($status === 'Applied') && !$isExpired,
            'can_respond' => in_array($status, ['Assigned', 'Viewed', 'Applied', 'Removed'], true) && !$isExpired,
        ];
    }

    /**
     * Authoritatively finalizes & snapshots the coupon state during Student Portal final submission.
     * - Re-validates & recalculates Applied coupon discounts server-side inside the save transaction.
     * - Marks applied coupons as 'Pending Enrolment' (or 'Accepted' if already confirmed in CRM) with accepted_final_fee = 1.
     * - NEVER marks a coupon 'Redeemed' upon student form submission; redemption occurs strictly on CRM enrolment confirmation.
     */
    public static function finalizePortalSubmissionCouponInTx(
        PDO $pdo,
        int $enrolmentId,
        array $tokenRow,
        ?string $ip = null,
        ?string $ua = null
    ): ?array {
        if (!self::tablesReady($pdo)) {
            return null;
        }

        self::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId);

        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid
               AND status NOT IN ('Revoked', 'Reversed')
             ORDER BY CASE WHEN status IN ('Redeemed','Accepted','Pending Enrolment','Applied','Viewed','Assigned','Removed') THEN 0 ELSE 1 END ASC, id DESC
             LIMIT 1 FOR UPDATE"
        );
        $aStmt->execute([':enid' => $enrolmentId]);
        $assignment = $aStmt->fetch();
        if (!$assignment) {
            return null;
        }

        $currStatus = (string)$assignment['status'];
        if ($currStatus === 'Redeemed' || !empty($assignment['fee_adjustment_applied'])) {
            return self::getStudentPortalOffer($pdo, $enrolmentId, false);
        }

        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $enrol = $ctx['enrolment'];
        $originalTotalFee = (float)$ctx['original_total_fee'];
        $safeIp = $ip ? substr($ip, 0, 45) : Security::clientIp();
        $safeUa = $ua ? substr($ua, 0, 255) : substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);

        $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'pending_enrolment_at');
        $hasAccFinal = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');

        if (in_array($currStatus, ['Applied', 'Accepted', 'Pending Enrolment'], true)) {
            $today = date('Y-m-d');
            if (!empty($assignment['expires_at']) && (string)$assignment['expires_at'] < $today) {
                $pdo->prepare("UPDATE crm_coupon_assignments SET status = 'Expired' WHERE id = :id")
                    ->execute([':id' => (int)$assignment['id']]);
                throw new \RuntimeException('Your applied coupon expired on ' . $assignment['expires_at'] . '. Please remove the coupon before submitting.');
            }

            $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
            $cStmt->execute([':id' => (int)$assignment['coupon_id']]);
            $coupon = $cStmt->fetch();
            if (!$coupon) {
                throw new \RuntimeException('Applied coupon configuration was not found.');
            }

            $val = self::validateCouponForEnrolment($pdo, $coupon, [
                'enrolment_id' => $enrolmentId,
                'exclude_assignment_id' => (int)$assignment['id'],
                'enquiry_id' => !empty($enrol['enquiry_id']) ? (int)$enrol['enquiry_id'] : null,
                'course_id' => $ctx['course_id'],
                'mobile_number' => $enrol['mobile_number'] ?? '',
                'email' => $enrol['email'] ?? '',
                'gross_fee' => (float)$ctx['discount_base_fee'],
                'manual_discount_amount' => (float)$ctx['manual_discount'],
                'other_discount_amount' => (float)($ctx['other_discount'] ?? 0.0),
            ]);
            if (empty($val['ok'])) {
                throw new \RuntimeException((string)($val['error'] ?? 'Applied coupon is no longer eligible for your enrolment.'));
            }

            $discountAmount = FeeHelper::roundMoney((float)$val['discount_amount']);
            $totalDiscAfter = min(
                (float)$ctx['sub_total_gross'],
                FeeHelper::roundMoney((float)$ctx['manual_discount'] + $discountAmount)
            );
            $afterBd = FeeHelper::computeBreakdown(
                (float)$ctx['course_fee'],
                (float)$ctx['registration_fee'],
                (float)$ctx['admission_fee'],
                (float)$ctx['additional_charges'],
                $totalDiscAfter,
                (float)$ctx['tax_percent']
            );
            $finalPayable = (float)$afterBd['final_payable'];

            if ((float)$ctx['net_paid'] > $finalPayable + 0.01) {
                throw new \RuntimeException(sprintf(
                    'Verified net payment (₹%.2f) exceeds the discounted payable fee (₹%.2f).',
                    (float)$ctx['net_paid'],
                    $finalPayable
                ));
            }

            $isAlreadyConfirmedEnrol = in_array(
                (string)($tokenRow['enrolment_status'] ?? $enrol['status'] ?? ''),
                self::CONFIRMED_ENROLMENT_STATUSES,
                true
            );
            $nextStatus = self::resolveSafeAssignmentStatus($pdo, $isAlreadyConfirmedEnrol ? 'Accepted' : 'Pending Enrolment');

            $setParts = [
                "status = :st",
                "coupon_name_snapshot = :cname",
                "category_snapshot = :ccat",
                "discount_type_snapshot = :dtype",
                "discount_value_snapshot = :dval",
                "original_course_fee = :ocf",
                "original_total_fee = :otf",
                "discount_amount = :damt",
                "final_payable_snapshot = :fp",
                "accepted_at = COALESCE(accepted_at, NOW())",
                "student_consent_ip = :ip",
                "student_user_agent = :ua",
            ];
            if ($hasPendingAt) {
                $setParts[] = "pending_enrolment_at = COALESCE(pending_enrolment_at, NOW())";
            }
            if ($hasAccFinal) {
                $setParts[] = "accepted_final_fee = 1";
            }

            $pdo->prepare("UPDATE crm_coupon_assignments SET " . implode(', ', $setParts) . " WHERE id = :id")
                ->execute([
                    ':st' => $nextStatus,
                    ':cname' => (string)$coupon['coupon_name'],
                    ':ccat' => (string)$coupon['category'],
                    ':dtype' => (string)$coupon['discount_type'],
                    ':dval' => FeeHelper::roundMoney((float)$coupon['discount_value']),
                    ':ocf' => FeeHelper::roundMoney((float)$ctx['course_fee']),
                    ':otf' => $originalTotalFee,
                    ':damt' => $discountAmount,
                    ':fp' => $finalPayable,
                    ':ip' => $safeIp,
                    ':ua' => $safeUa,
                    ':id' => (int)$assignment['id'],
                ]);

            if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
                $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
                $hasInvPending = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'pending_enrolment_at');
                $hasInvSub = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'application_submitted_at');
                $invNextStatus = self::resolveSafeInvitationStatus($pdo, $isAlreadyConfirmedEnrol ? 'Accepted' : 'Pending Enrolment');
                $invCols = [
                    "status = :ist",
                    "original_fee_snapshot = :iof",
                    "discount_amount_snapshot = :ida",
                    "final_payable_snapshot = :ifp",
                    "accepted_at = COALESCE(accepted_at, NOW())",
                ];
                if ($hasDiscApp) {
                    $invCols[] = "discount_applied = 1";
                }
                if ($hasInvPending) {
                    $invCols[] = "pending_enrolment_at = COALESCE(pending_enrolment_at, NOW())";
                }
                if ($hasInvSub) {
                    $invCols[] = "application_submitted_at = COALESCE(application_submitted_at, NOW())";
                }
                $pdo->prepare(
                    "UPDATE crm_coupon_invitations
                     SET " . implode(', ', $invCols) . "
                     WHERE (assignment_id = :aid OR (enrolment_id = :enid AND status IN ('Applied','Accepted','Pending Enrolment','Reserved')))
                       AND status <> 'Redeemed'"
                )->execute([
                    ':ist' => $invNextStatus,
                    ':iof' => $originalTotalFee,
                    ':ida' => $discountAmount,
                    ':ifp' => $finalPayable,
                    ':aid' => (int)$assignment['id'],
                    ':enid' => $enrolmentId,
                ]);
            }

            self::logAudit(
                $pdo,
                (int)$coupon['id'],
                (int)$assignment['id'],
                !empty($coupon['referral_profile_id']) ? (int)$coupon['referral_profile_id'] : null,
                $enrolmentId,
                'student',
                null,
                'portal_submitted_with_coupon',
                sprintf(
                    'Student submitted registration form with applied coupon %s (-₹%.2f, Final Payable ₹%.2f, Status: %s).',
                    $coupon['coupon_code'],
                    $discountAmount,
                    $finalPayable,
                    $nextStatus
                ),
                ['status' => $currStatus, 'discount_amount' => (float)$assignment['discount_amount']],
                ['status' => $nextStatus, 'discount_amount' => $discountAmount, 'final_payable' => $finalPayable]
            );
        } else {
            // Submitted without an applied coupon: ensure zero discount & authoritative original fee snapshot
            $setParts = [
                "original_course_fee = :ocf",
                "original_total_fee = :otf",
                "discount_amount = 0.00",
                "final_payable_snapshot = :fp",
                "student_consent_ip = :ip",
                "student_user_agent = :ua",
            ];
            if ($hasAccFinal) {
                $setParts[] = "accepted_final_fee = 0";
            }
            $pdo->prepare("UPDATE crm_coupon_assignments SET " . implode(', ', $setParts) . " WHERE id = :id")
                ->execute([
                    ':ocf' => FeeHelper::roundMoney((float)$ctx['course_fee']),
                    ':otf' => $originalTotalFee,
                    ':fp' => $originalTotalFee,
                    ':ip' => $safeIp,
                    ':ua' => $safeUa,
                    ':id' => (int)$assignment['id'],
                ]);
        }

        return self::getStudentPortalOffer($pdo, $enrolmentId, false);
    }

    /**
     * Returns strictly student-safe financial summary for Step 7 Review (never exposes internal
     * CRM notes, payment ledgers, installment schedules, or admin IDs).
     */
    public static function getSafePortalFeeSummary(PDO $pdo, int $enrolmentId, ?array $assignedOffer = null): array
    {
        $ctx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
        $preCouponTotal = (float)$ctx['original_total_fee'];
        $couponApplied = $assignedOffer !== null && !empty($assignedOffer['coupon_applied']);
        $couponDiscount = $couponApplied ? FeeHelper::roundMoney((float)$assignedOffer['discount_amount']) : 0.0;
        $scholarshipDiscount = (float)($ctx['scholarship_discount'] ?? 0.0);
        $otherDiscount = (float)($ctx['other_discount'] ?? 0.0);

        $totalDiscount = min(
            (float)$ctx['sub_total_gross'],
            FeeHelper::roundMoney($scholarshipDiscount + $otherDiscount + $couponDiscount)
        );
        $afterBd = FeeHelper::computeBreakdown(
            (float)$ctx['course_fee'],
            (float)$ctx['registration_fee'],
            (float)$ctx['admission_fee'],
            (float)$ctx['additional_charges'],
            $totalDiscount,
            (float)$ctx['tax_percent']
        );

        return [
            'course_fee' => (float)$ctx['course_fee'],
            'registration_fee' => (float)$ctx['registration_fee'],
            'admission_fee' => (float)$ctx['admission_fee'],
            'additional_charges' => (float)$ctx['additional_charges'],
            'sub_total_gross' => (float)$ctx['sub_total_gross'],
            'scholarship_discount' => $scholarshipDiscount,
            'other_discount' => $otherDiscount,
            'manual_discount' => (float)$ctx['manual_discount'],
            'tax_percent' => (float)$ctx['tax_percent'],
            'tax_amount' => (float)$afterBd['tax_amount'],
            'original_total_fee' => $preCouponTotal,
            'coupon_discount_amount' => $couponDiscount,
            'final_payable' => (float)$afterBd['final_payable'],
        ];
    }

    /**
     * Fetches admin-facing coupon assignment, referral attribution, and clean deduplicated offer history timeline.
     */
    public static function getEnrolmentOfferBundle(PDO $pdo, int $enrolmentId, ?int $enquiryId = null): array
    {
        $assignments = [];
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
            self::syncLinkedInvitationToAssignment($pdo, $enrolmentId);
            $hasReversedCol = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'reversed_by_admin_id');
            $stmt = $pdo->prepare(
                "SELECT ca.*, a.full_name AS assigned_by_name, rv.full_name AS revoked_by_name,
                        " . ($hasReversedCol ? "rs.full_name AS reversed_by_name," : "NULL AS reversed_by_name,") . "
                        rp.id AS referral_profile_id, rp.referral_code, rp.owner_name AS referral_owner_name, rp.owner_type AS referral_owner_type
                 FROM crm_coupon_assignments ca
                 LEFT JOIN crm_admins a ON a.id = ca.assigned_by_admin_id
                 LEFT JOIN crm_admins rv ON rv.id = ca.revoked_by_admin_id
                 " . ($hasReversedCol ? "LEFT JOIN crm_admins rs ON rs.id = ca.reversed_by_admin_id" : "") . "
                 LEFT JOIN crm_coupons c ON c.id = ca.coupon_id
                 LEFT JOIN crm_referral_profiles rp ON rp.id = c.referral_profile_id
                 WHERE ca.enrolment_id = :enid
                 ORDER BY ca.id DESC"
            );
            $stmt->execute([':enid' => $enrolmentId]);
            $rawAssignments = $stmt->fetchAll();
            $liveCtx = null;
            if (!empty($rawAssignments)) {
                try {
                    $liveCtx = self::getEnrolmentFeeContextForCoupon($pdo, $enrolmentId);
                } catch (Throwable $ignored) {
                    $liveCtx = null;
                }
            }
            foreach ($rawAssignments as $asg) {
                $assignments[] = self::reconcileOfferSnapshot($pdo, $asg, false, $liveCtx);
            }
        }

        $referral = null;
        if (SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
            $rStmt = $pdo->prepare(
                "SELECT ra.*, rp.owner_name, rp.owner_type, rp.owner_admin_id, rp.status AS profile_status
                 FROM crm_referral_attributions ra
                 INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
                 WHERE ra.enrolment_id = :enid"
                 . ($enquiryId ? " OR ra.enquiry_id = :eid" : "") . "
                 ORDER BY ra.id DESC LIMIT 1"
            );
            $params = [':enid' => $enrolmentId];
            if ($enquiryId) {
                $params[':eid'] = $enquiryId;
            }
            $rStmt->execute($params);
            $referral = $rStmt->fetch() ?: null;
        }

        $offerHistory = [];
        $seenKeys = [];
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_audit_logs')) {
            $logStmt = $pdo->prepare(
                "SELECT al.*, adm.full_name AS actor_admin_name, c.coupon_code, c.coupon_name
                 FROM crm_coupon_audit_logs al
                 LEFT JOIN crm_admins adm ON adm.id = al.actor_admin_id
                 LEFT JOIN crm_coupons c ON c.id = al.coupon_id
                 WHERE al.enrolment_id = :enid
                 ORDER BY al.created_at DESC, al.id DESC
                 LIMIT 60"
            );
            $logStmt->execute([':enid' => $enrolmentId]);
            foreach ($logStmt->fetchAll() as $lg) {
                $action = (string)$lg['action'];
                $prev = !empty($lg['previous_json']) ? json_decode((string)$lg['previous_json'], true) : [];
                $next = !empty($lg['new_json']) ? json_decode((string)$lg['new_json'], true) : [];
                if (!is_array($prev)) {
                    $prev = [];
                }
                if (!is_array($next)) {
                    $next = [];
                }
                $summary = trim((string)($lg['summary'] ?? ''));
                // Clean noisy legacy strings ("Applied: No", "Revoked: n", etc.)
                $reason = self::formatCleanReason($next['reason'] ?? null);
                if (in_array($action, ['offer_revoked', 'redeemed_reversed', 'invitation_revoked'], true) && $reason === null) {
                    $summary = trim((string)preg_replace('/:\s*[^:]{1,12}$/', '', $summary));
                }
                $dedupKey = $action . '|' . ($lg['coupon_id'] ?? '') . '|' . ($lg['assignment_id'] ?? '') . '|' . substr((string)$lg['created_at'], 0, 16);
                if (isset($seenKeys[$dedupKey])) {
                    continue;
                }
                $seenKeys[$dedupKey] = true;

                $discAmt = isset($next['discount_amount'])
                    ? FeeHelper::roundMoney((float)$next['discount_amount'])
                    : (isset($next['applied_discount_amount']) ? FeeHelper::roundMoney((float)$next['applied_discount_amount']) : null);
                $actorDisplay = $lg['actor_admin_name'] ?: ucfirst((string)($lg['actor_type'] ?? 'System'));
                $rawStatus = (string)($next['status'] ?? '');
                $displayStatus = $rawStatus === 'Reversed' ? 'Redemption Reversed' : ($rawStatus !== '' ? $rawStatus : ucwords(str_replace('_', ' ', $action)));
                $actionTitleMap = [
                    'assigned' => 'Coupon Assigned',
                    'applied_at_enrolment' => 'Coupon Applied at Enrolment',
                    'offer_viewed' => 'Offer Viewed by Student',
                    'coupon_applied_manually' => 'Coupon Applied by Student',
                    'coupon_removed_by_student' => 'Coupon Removed by Student',
                    'portal_submitted_with_coupon' => 'Application Submitted with Coupon',
                    'redeemed_on_confirmation' => 'Coupon Redeemed on Confirmation',
                    'invitation_redeemed_on_confirmation' => 'Coupon Redeemed on Confirmation',
                    'offer_revoked' => 'Coupon Offer Revoked',
                    'invitation_revoked' => 'Application Offer Revoked',
                    'redeemed_reversed' => 'Redeemed Coupon Reversed',
                ];
                $titleLabel = $actionTitleMap[$action] ?? ucwords(str_replace('_', ' ', $action));
                $rowKey = 'c_' . (int)$lg['id'];

                $offerHistory[] = [
                    'id' => $rowKey,
                    'key' => $rowKey,
                    'source' => 'coupon',
                    'event_type' => $action,
                    'title' => $titleLabel,
                    'coupon_code' => (string)($lg['coupon_code'] ?? ($next['coupon_code'] ?? '')),
                    'coupon_name' => $lg['coupon_name'] ?? null,
                    'action' => $action,
                    'action_label' => $titleLabel,
                    'previous_status' => $prev['status'] ?? null,
                    'new_status' => $rawStatus !== '' ? $rawStatus : null,
                    'status' => $displayStatus,
                    'discount_amount' => $discAmt,
                    'amount' => $discAmt,
                    'reason' => $reason,
                    'summary' => $summary,
                    'actor' => $actorDisplay,
                    'actor_name' => $actorDisplay,
                    'created_at' => $lg['created_at'],
                    'timestamp' => $lg['created_at'],
                ];
            }
        }

        // Choose active/latest non-historical assignment first so UI highlights current offer cleanly
        $activeAssignment = null;
        foreach ($assignments as $asg) {
            if (!in_array((string)$asg['status'], ['Revoked', 'Reversed', 'Rejected', 'Expired'], true)) {
                $activeAssignment = $asg;
                break;
            }
        }
        if ($activeAssignment === null && !empty($assignments)) {
            $activeAssignment = $assignments[0];
        }

        return [
            'assignments' => $assignments,
            'active_assignment' => $activeAssignment,
            'referral_attribution' => $referral,
            'offer_history' => $offerHistory,
        ];
    }

    /**
     * Best-effort admin & student offer notifications using existing Mailer + communication logs.
     */
    public static function notifyStudentOfferEmail(PDO $pdo, array $enrolment, array $assignment, ?string $portalLink = null): array
    {
        $email = trim((string)($enrolment['email'] ?? ''));
        if ($email === '' || !Validator::isValidEmail($email)) {
            return ['sent' => false, 'error' => 'Student email address is missing or invalid.'];
        }
        $branding = Settings::getBranding($pdo);
        $crmName = (string)($branding['crm_name'] ?: 'Admissions Desk');
        $subject = "{$crmName}: Special Admission Offer ({$assignment['coupon_code_snapshot']})";
        $benefitLabel = ($assignment['discount_type_snapshot'] ?? 'Fixed Amount') === 'Percentage'
            ? number_format((float)$assignment['discount_value_snapshot'], 0) . '% off'
            : '₹' . number_format((float)$assignment['discount_value_snapshot'], 2) . ' off';
        $refCtx = self::resolveReferralContext(
            $pdo,
            null,
            !empty($assignment['coupon_id']) ? (int)$assignment['coupon_id'] : null,
            !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null,
            !empty($enrolment['id']) ? (int)$enrolment['id'] : null
        );
        $lines = [
            "Dear {$enrolment['full_name']},",
            "",
            "You have been assigned a special admission coupon for {$enrolment['course_name']}:",
            "• Offer / Coupon: {$assignment['coupon_name_snapshot']} ({$assignment['coupon_code_snapshot']})",
            "• Offer Benefit: {$benefitLabel}",
            "• Current Payable Fee (Before Coupon): ₹" . number_format((float)$assignment['original_total_fee'], 2),
        ];
        if ($refCtx) {
            $lines[] = "• Referred By: {$refCtx['owner_name']} ({$refCtx['referral_code']})";
        }
        if (!empty($assignment['expires_at'])) {
            $lines[] = "• Valid Until: {$assignment['expires_at']}";
        }
        if (!empty($assignment['offer_terms_snapshot'])) {
            $lines[] = "";
            $lines[] = "Offer Terms: {$assignment['offer_terms_snapshot']}";
        }
        if ($portalLink) {
            $lines[] = "";
            $lines[] = "To apply this discount, open your Student Registration Portal, go to 'Have a coupon code?', enter {$assignment['coupon_code_snapshot']}, and click Apply Coupon: {$portalLink}";
        }
        $lines[] = "";
        $lines[] = "Regards,";
        $lines[] = $crmName;

        return Mailer::sendCustomEmail(
            $pdo,
            $email,
            (string)$enrolment['full_name'],
            $subject,
            implode("\n", $lines),
            !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null,
            'student_coupon_offer'
        );
    }

    public static function notifyAdminOfferDecision(PDO $pdo, array $enrolment, array $assignment, string $decision): void
    {
        try {
            $emailCfg = Settings::getGroup($pdo, 'email', true);
            $adminEmail = trim((string)($emailCfg['admin_notification_email'] ?? ''));
            if ($adminEmail === '' || !Validator::isValidEmail($adminEmail)) {
                return;
            }
            $label = $decision === 'accept' ? 'Accepted' : 'Declined';
            $subject = "Student {$label} Admission Offer ({$assignment['coupon_code_snapshot']}) — {$enrolment['admission_number']}";
            $body = implode("\n", [
                "Student: {$enrolment['full_name']} ({$enrolment['admission_number']})",
                "Course: {$enrolment['course_name']}",
                "Coupon: {$assignment['coupon_name_snapshot']} ({$assignment['coupon_code_snapshot']})",
                "Decision: {$label}",
                "Discount Snapshot: ₹" . number_format((float)$assignment['discount_amount'], 2),
                "Final Payable Snapshot: ₹" . number_format((float)$assignment['final_payable_snapshot'], 2),
                "Timestamp: " . date('Y-m-d H:i:s'),
            ]);
            Mailer::sendCustomEmail(
                $pdo,
                $adminEmail,
                'Admissions Team',
                $subject,
                $body,
                !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null,
                'admin_offer_decision'
            );
        } catch (Throwable $e) {
            Response::log('OFFER_DECISION_NOTIFY_ERR: ' . $e->getMessage());
        }
    }

    /**
     * Renders any of the 7 Coupon & Offer lifecycle templates (from crm_message_templates or clean fallbacks).
     *
     * @return array{subject:string, body:string, template_id:?int}
     */
    public static function renderLifecycleTemplate(
        PDO $pdo,
        string $eventKey,
        string $channel,
        array $invitation,
        ?string $rawToken = null,
        array $extraVars = []
    ): array {
        $templateNameMap = [
            'coupon_assigned' => ['Email' => 'Coupon Assigned (Email)', 'WhatsApp' => 'Coupon Assigned (WhatsApp)'],
            'link_shared' => ['Email' => 'Application Link Shared (Email)', 'WhatsApp' => 'Application Link Shared (WhatsApp)'],
            'expiry_reminder' => ['Email' => 'Offer Expiry Reminder (Email)', 'WhatsApp' => 'Offer Expiry Reminder (WhatsApp)'],
            'application_submitted' => ['Email' => 'Application Submitted (Email)', 'WhatsApp' => 'Application Submitted (Email)'],
            'offer_accepted' => ['Email' => 'Offer Accepted (Email)', 'WhatsApp' => 'Offer Accepted (Email)'],
            'offer_rejected' => ['Email' => 'Offer Rejected (Email)', 'WhatsApp' => 'Offer Rejected (Email)'],
            'enrolment_confirmed' => ['Email' => 'Enrolment Confirmed with Offer (Email)', 'WhatsApp' => 'Enrolment Confirmed with Offer (WhatsApp)'],
        ];

        $branding = Settings::getBranding($pdo);
        $instituteName = (string)($branding['crm_name'] ?: 'Admissions Desk');

        $courseName = trim((string)($extraVars['course_name'] ?? $invitation['course_name'] ?? 'Selected Course'));
        if ($courseName === '' && !empty($invitation['course_id']) && SchemaCompat::hasTable($pdo, 'crm_courses')) {
            $cs = $pdo->prepare("SELECT name FROM crm_courses WHERE id = :id LIMIT 1");
            $cs->execute([':id' => (int)$invitation['course_id']]);
            $courseName = (string)($cs->fetchColumn() ?: 'Selected Course');
        }

        $appUrl = '';
        if ($rawToken !== null && $rawToken !== '') {
            $appUrl = self::buildApplicationUrl($rawToken);
        } elseif (!empty($invitation['token_ciphertext'])) {
            $dec = self::decryptInvitationToken((string)$invitation['token_ciphertext']);
            if ($dec !== null) {
                $appUrl = self::buildApplicationUrl($dec);
            }
        }

        $origFee = '₹' . number_format((float)($invitation['original_fee_snapshot'] ?? 0), 2);
        $discAmt = '₹' . number_format((float)($invitation['discount_amount_snapshot'] ?? $invitation['discount_amount'] ?? 0), 2);
        $finalFee = '₹' . number_format((float)($invitation['final_payable_snapshot'] ?? 0), 2);
        $expiryLabel = !empty($invitation['expires_at'])
            ? date('d M Y, h:i A', strtotime((string)$invitation['expires_at']))
            : 'Limited Time';

        $refCtx = self::resolveReferralContext(
            $pdo,
            !empty($invitation['referral_profile_id']) ? (int)$invitation['referral_profile_id'] : null,
            !empty($invitation['coupon_id']) ? (int)$invitation['coupon_id'] : null,
            !empty($invitation['enquiry_id']) ? (int)$invitation['enquiry_id'] : null,
            !empty($invitation['enrolment_id']) ? (int)$invitation['enrolment_id'] : null
        );
        $refPersonName = (string)($extraVars['referral_owner_name'] ?? $invitation['referral_owner_name'] ?? ($refCtx['owner_name'] ?? ''));
        $refCodeVal = (string)($extraVars['referral_code'] ?? $invitation['referral_code'] ?? ($refCtx['referral_code'] ?? ''));

        $replacements = [
            '{Student Name}' => (string)($invitation['student_name'] ?? $invitation['full_name'] ?? 'Applicant'),
            '{Course Name}' => $courseName,
            '{Institute Name}' => $instituteName,
            '{Offer Name}' => (string)($invitation['coupon_name_snapshot'] ?? 'Special Offer'),
            '{Coupon Code}' => (string)($invitation['coupon_code_snapshot'] ?? ''),
            '{Referral Person Name}' => $refPersonName,
            '{Referral Code}' => $refCodeVal,
            '{Original Fee}' => $origFee,
            '{Discount Amount}' => $discAmt,
            '{Final Payable}' => $finalFee,
            '{Expiry Date}' => $expiryLabel,
            '{Application Link}' => $appUrl !== '' ? $appUrl : (string)($extraVars['application_url'] ?? ''),
            '{Status}' => (string)($invitation['status'] ?? ''),
        ];

        $templateId = null;
        $subject = '';
        $body = '';

        $targetName = $templateNameMap[$eventKey][$channel] ?? null;
        if ($targetName !== null && SchemaCompat::hasTable($pdo, 'crm_message_templates')) {
            $tStmt = $pdo->prepare(
                "SELECT id, subject, body
                 FROM crm_message_templates
                 WHERE name = :nm AND is_active = 1
                 ORDER BY id ASC LIMIT 1"
            );
            $tStmt->execute([':nm' => $targetName]);
            if ($tpl = $tStmt->fetch()) {
                $templateId = (int)$tpl['id'];
                $subject = (string)($tpl['subject'] ?? '');
                $body = (string)($tpl['body'] ?? '');
            }
        }

        if ($body === '') {
            $refLine = $refPersonName !== ''
                ? "\nReferred by: {Referral Person Name}" . ($refCodeVal !== '' ? " ({Referral Code})" : '')
                : '';
            $fallbacks = [
                'coupon_assigned' => [
                    'subject' => 'Your Special Admission Offer — {Coupon Code} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYou have been assigned a special admission offer ({Offer Name} — {Coupon Code}) for {Course Name}. Estimated discount: {Discount Amount}. Valid until {Expiry Date}.{$refLine}\n\nOpen your link and enter {Coupon Code} then click Apply Coupon:\n{Application Link}",
                ],
                'link_shared' => [
                    'subject' => 'Apply Your Admission Offer — {Course Name} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nOpen your secure admission application link, verify your mobile via OTP, and enter coupon {Coupon Code} then click Apply Coupon:\n{Application Link}{$refLine}\n\nValid Until: {Expiry Date}",
                ],
                'expiry_reminder' => [
                    'subject' => 'Reminder: Admission Offer {Coupon Code} Expires Soon | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYour offer {Coupon Code} ({Discount Amount} off) for {Course Name} expires on {Expiry Date}.{$refLine}\nApply now: {Application Link}",
                ],
                'application_submitted' => [
                    'subject' => 'Admission Application Received — {Course Name} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nThank you for submitting your application for {Course Name}. Offer Reference: {Coupon Code}, Final Payable: {Final Payable}.{$refLine}",
                ],
                'offer_accepted' => [
                    'subject' => 'Offer Accepted & Reserved — {Coupon Code} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYour acceptance of offer {Coupon Code} (-{Discount Amount}) for {Course Name} has been recorded. Final Fee: {Final Payable}.{$refLine}",
                ],
                'offer_rejected' => [
                    'subject' => 'Offer Decision Recorded — {Coupon Code} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYour decision to decline offer {Coupon Code} for {Course Name} has been noted. Our admissions team will continue assisting you.",
                ],
                'enrolment_confirmed' => [
                    'subject' => 'Enrolment Confirmed & Offer Redeemed — {Course Name} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nCongratulations! Your enrolment for {Course Name} is confirmed and coupon {Coupon Code} (-{Discount Amount}) has been redeemed. Final Fee: {Final Payable}.{$refLine}",
                ],
            ];
            $fb = $fallbacks[$eventKey] ?? $fallbacks['link_shared'];
            $subject = $fb['subject'];
            $body = $fb['body'];
        }

        return [
            'template_id' => $templateId,
            'subject' => strtr($subject !== '' ? $subject : '{Institute Name} Notification', $replacements),
            'body' => strtr($body, $replacements),
        ];
    }

    /**
     * Dispatches an email lifecycle notification and records crm_communication_logs cleanly.
     */
    public static function sendInvitationNotification(
        PDO $pdo,
        string $eventKey,
        array $invitation,
        ?string $rawToken = null,
        ?int $adminId = null,
        array $extraVars = []
    ): array {
        $rendered = self::renderLifecycleTemplate($pdo, $eventKey, 'Email', $invitation, $rawToken, $extraVars);
        $email = trim((string)($invitation['email'] ?? ''));
        $enquiryId = !empty($invitation['enquiry_id']) ? (int)$invitation['enquiry_id'] : null;

        if ($email === '' || !Validator::isValidEmail($email)) {
            return ['sent' => false, 'error' => 'Student email address is missing or invalid.', 'rendered' => $rendered];
        }

        $mailRes = Mailer::sendCustomEmail(
            $pdo,
            $email,
            (string)($invitation['student_name'] ?? 'Applicant'),
            $rendered['subject'],
            $rendered['body'],
            $enquiryId,
            'coupon_' . $eventKey
        );

        if ($enquiryId !== null && $enquiryId > 0 && SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
            try {
                $pdo->prepare(
                    "INSERT INTO crm_communication_logs (
                        enquiry_id, admin_id, template_id, channel, recipient, subject, message_preview, action_status, error_message
                     ) VALUES (
                        :eid, :aid, :tid, 'Email', :rec, :sub, :msg, :st, :err
                     )"
                )->execute([
                    ':eid' => $enquiryId,
                    ':aid' => $adminId,
                    ':tid' => $rendered['template_id'],
                    ':rec' => $email,
                    ':sub' => substr($rendered['subject'], 0, 255),
                    ':msg' => substr($rendered['body'], 0, 1500),
                    ':st' => !empty($mailRes['sent']) ? 'Sent' : 'Failed',
                    ':err' => !empty($mailRes['sent']) ? null : substr((string)($mailRes['error'] ?? 'SMTP send failed'), 0, 500),
                ]);
            } catch (Throwable $ignored) {
            }
        }

        return $mailRes + ['rendered' => $rendered];
    }
}
