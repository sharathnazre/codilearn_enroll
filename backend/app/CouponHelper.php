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
    public const ASSIGNMENT_STATUSES = ['Assigned', 'Viewed', 'Accepted', 'Rejected', 'Redeemed', 'Expired', 'Revoked'];
    public const INVITATION_STATUSES = [
        'Assigned',
        'Link Generated',
        'Link Sent',
        'Viewed',
        'Pending Application',
        'Applied',
        'Accepted',
        'Rejected',
        'Reserved',
        'Redeemed',
        'Expired',
        'Revoked',
    ];
    public const RESERVED_INVITATION_STATUSES = [
        'Assigned',
        'Link Generated',
        'Link Sent',
        'Viewed',
        'Pending Application',
        'Applied',
        'Accepted',
        'Reserved',
    ];
    public const REFERRAL_OWNER_TYPES = ['Trainer', 'Counsellor', 'Partner'];
    public const REFERRAL_STATUSES = ['Active', 'Inactive', 'Expired', 'Disabled'];
    public const CONFIRMED_ENROLMENT_STATUSES = ['Enrolled', 'Active', 'Completed'];

    public static function tablesReady(PDO $pdo): bool
    {
        return SchemaCompat::hasTable($pdo, 'crm_coupons')
            && SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')
            && SchemaCompat::hasTable($pdo, 'crm_referral_profiles');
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

    public static function resolveCourseGrossFee(PDO $pdo, ?int $courseId): float
    {
        if ($courseId === null || $courseId <= 0) {
            return 0.0;
        }
        if (SchemaCompat::hasTable($pdo, 'crm_fee_structures')) {
            $fsStmt = $pdo->prepare(
                "SELECT course_fee, registration_fee, admission_fee, additional_charges
                 FROM crm_fee_structures
                 WHERE course_id = :cid AND is_active = 1
                 ORDER BY id DESC LIMIT 1"
            );
            $fsStmt->execute([':cid' => $courseId]);
            if ($fs = $fsStmt->fetch()) {
                return FeeHelper::roundMoney(
                    (float)$fs['course_fee']
                    + (float)$fs['registration_fee']
                    + (float)$fs['admission_fee']
                    + (float)$fs['additional_charges']
                );
            }
        }
        if (SchemaCompat::hasTable($pdo, 'crm_courses')) {
            $cStmt = $pdo->prepare("SELECT fee_amount FROM crm_courses WHERE id = :cid AND deleted_at IS NULL LIMIT 1");
            $cStmt->execute([':cid' => $courseId]);
            $fee = $cStmt->fetchColumn();
            if ($fee !== false && is_numeric($fee)) {
                return FeeHelper::roundMoney((float)$fee);
            }
        }
        return 0.0;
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
            $pendStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM crm_coupon_assignments
                 WHERE coupon_id = :cid
                   AND enrolment_id <> :enid
                   AND status IN ('Assigned','Viewed','Accepted')"
            );
            $pendStmt->execute([':cid' => (int)$coupon['id'], ':enid' => $excludeEnrolId]);
            $activePendingCount = (int)$pendStmt->fetchColumn();

            $activeInvCount = 0;
            if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
                $excludeInvId = isset($context['exclude_invitation_id']) ? (int)$context['exclude_invitation_id'] : 0;
                $excludeEnqId = isset($context['enquiry_id']) ? (int)$context['enquiry_id'] : 0;
                $invStmt = $pdo->prepare(
                    "SELECT COUNT(*) FROM crm_coupon_invitations
                     WHERE coupon_id = :cid
                       AND id <> :ex_inv
                       AND (:ex_enq1 = 0 OR enquiry_id IS NULL OR enquiry_id <> :ex_enq2)
                       AND (:ex_enr1 = 0 OR enrolment_id IS NULL OR enrolment_id <> :ex_enr2)
                       AND status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Reserved')
                       AND expires_at >= NOW()"
                );
                $invStmt->execute([
                    ':cid' => (int)$coupon['id'],
                    ':ex_inv' => $excludeInvId,
                    ':ex_enq1' => $excludeEnqId,
                    ':ex_enq2' => $excludeEnqId,
                    ':ex_enr1' => $excludeEnrolId,
                    ':ex_enr2' => $excludeEnrolId,
                ]);
                $activeInvCount = (int)$invStmt->fetchColumn();
            }

            if (($usedCount + $activePendingCount + $activeInvCount) >= $usageLimit) {
                return [
                    'ok' => false,
                    'error' => "Coupon {$coupon['coupon_code']} already has active/reserved offers reaching its usage limit.",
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

        // Combinability with extra manual discount
        $manualExtra = max(0.0, (float)($context['manual_discount_amount'] ?? 0.0));
        if ($manualExtra > 0.009 && empty($coupon['combinable_with_other_discounts'])) {
            return [
                'ok' => false,
                'error' => "Coupon {$coupon['coupon_code']} cannot be combined with other manual discounts.",
                'discount_amount' => 0.0,
            ];
        }

        $grossFee = (float)($context['gross_fee'] ?? 0.0);
        return self::calculateDiscountForFee($coupon, $grossFee);
    }

    /**
     * Assigns a coupon to an enrolment inside an active transaction, storing an immutable fee/offer snapshot.
     * Marks assignment 'Redeemed' ONLY when $immediatelyRedeem === true (enrolment confirmed).
     */
    public static function assignCouponInTx(
        PDO $pdo,
        int $couponId,
        int $enrolmentId,
        ?int $studentFeeId,
        ?int $enquiryId,
        array $feeBreakdown,
        float $couponDiscountAmount,
        int $actorAdminId,
        bool $immediatelyRedeem,
        ?string $customTerms = null
    ): array {
        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => $couponId]);
        $coupon = $cStmt->fetch();
        if (!$coupon) {
            throw new \RuntimeException('Selected coupon was not found.');
        }

        // Prevent duplicate non-revoked/non-rejected assignment on same enrolment
        $dupStmt = $pdo->prepare(
            "SELECT id, coupon_code_snapshot, status
             FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND status IN ('Assigned','Viewed','Accepted','Redeemed')
             LIMIT 1 FOR UPDATE"
        );
        $dupStmt->execute([':enid' => $enrolmentId]);
        if ($existingAssign = $dupStmt->fetch()) {
            throw new \RuntimeException(
                "This enrolment already has an active/redeemed coupon offer ({$existingAssign['coupon_code_snapshot']} - {$existingAssign['status']}). Revoke it first before assigning another."
            );
        }

        $usageLimit = $coupon['usage_limit'] !== null ? (int)$coupon['usage_limit'] : null;
        if ($immediatelyRedeem) {
            $updSql = "UPDATE crm_coupons SET used_count = used_count + 1 WHERE id = :id";
            if ($usageLimit !== null && $usageLimit > 0) {
                $updSql .= " AND used_count < usage_limit";
            }
            $updStmt = $pdo->prepare($updSql);
            $updStmt->execute([':id' => $couponId]);
            if ($updStmt->rowCount() === 0) {
                throw new \RuntimeException("Coupon {$coupon['coupon_code']} usage limit has been exhausted.");
            }
        }

        $status = $immediatelyRedeem ? 'Redeemed' : 'Assigned';
        $terms = ($customTerms !== null && trim($customTerms) !== '')
            ? trim($customTerms)
            : (string)($coupon['terms_conditions'] ?? '');

        $ins = $pdo->prepare(
            "INSERT INTO crm_coupon_assignments (
                coupon_id, enrolment_id, student_fee_id, enquiry_id,
                coupon_code_snapshot, coupon_name_snapshot, category_snapshot,
                original_course_fee, original_total_fee,
                discount_type_snapshot, discount_value_snapshot, discount_amount, final_payable_snapshot,
                offer_terms_snapshot, status, valid_from, expires_at,
                assigned_by_admin_id, assigned_at, redeemed_at, fee_adjustment_applied
             ) VALUES (
                :cid, :enid, :sfid, :eid,
                :ccode, :cname, :ccat,
                :ocf, :otf,
                :dtype, :dval, :damt, :fp,
                :terms, :st, :vf, :exp,
                :by_id, NOW(), :red_at, 1
             )"
        );
        $ins->execute([
            ':cid' => $couponId,
            ':enid' => $enrolmentId,
            ':sfid' => $studentFeeId,
            ':eid' => $enquiryId,
            ':ccode' => (string)$coupon['coupon_code'],
            ':cname' => (string)$coupon['coupon_name'],
            ':ccat' => (string)$coupon['category'],
            ':ocf' => FeeHelper::roundMoney((float)($feeBreakdown['course_fee'] ?? 0.0)),
            ':otf' => FeeHelper::roundMoney((float)($feeBreakdown['gross_fee'] ?? 0.0)),
            ':dtype' => (string)$coupon['discount_type'],
            ':dval' => FeeHelper::roundMoney((float)$coupon['discount_value']),
            ':damt' => FeeHelper::roundMoney($couponDiscountAmount),
            ':fp' => FeeHelper::roundMoney((float)($feeBreakdown['final_payable'] ?? 0.0)),
            ':terms' => $terms !== '' ? $terms : null,
            ':st' => $status,
            ':vf' => !empty($coupon['valid_from']) ? (string)$coupon['valid_from'] : null,
            ':exp' => !empty($coupon['valid_until']) ? (string)$coupon['valid_until'] : null,
            ':by_id' => $actorAdminId > 0 ? $actorAdminId : null,
            ':red_at' => $immediatelyRedeem ? date('Y-m-d H:i:s') : null,
        ]);
        $assignmentId = (int)$pdo->lastInsertId();

        self::logAudit(
            $pdo,
            $couponId,
            $assignmentId,
            !empty($coupon['referral_profile_id']) ? (int)$coupon['referral_profile_id'] : null,
            $enrolmentId,
            'admin',
            $actorAdminId > 0 ? $actorAdminId : null,
            $immediatelyRedeem ? 'assigned_and_redeemed' : 'assigned',
            sprintf(
                'Coupon %s assigned to enrolment #%d (discount ₹%.2f, status: %s)',
                $coupon['coupon_code'],
                $enrolmentId,
                $couponDiscountAmount,
                $status
            ),
            null,
            [
                'assignment_id' => $assignmentId,
                'coupon_code' => $coupon['coupon_code'],
                'discount_amount' => $couponDiscountAmount,
                'final_payable' => $feeBreakdown['final_payable'] ?? 0.0,
                'status' => $status,
            ]
        );

        Auth::auditLog($pdo, $actorAdminId > 0 ? $actorAdminId : null, 'coupons', $immediatelyRedeem ? 'coupon_redeemed' : 'coupon_assigned', $assignmentId, null, [
            'coupon_id' => $couponId,
            'coupon_code' => $coupon['coupon_code'],
            'enrolment_id' => $enrolmentId,
            'discount_amount' => $couponDiscountAmount,
            'status' => $status,
        ]);

        return [
            'assignment_id' => $assignmentId,
            'coupon_id' => $couponId,
            'coupon_code' => (string)$coupon['coupon_code'],
            'coupon_name' => (string)$coupon['coupon_name'],
            'discount_amount' => FeeHelper::roundMoney($couponDiscountAmount),
            'status' => $status,
        ];
    }

    /**
     * Synchronizes unpaid/pending fee installments proportionally after a post-enrolment coupon discount
     * is applied or revoked/rejected, without ever altering paid installments or payment records.
     */
    public static function syncInstallmentsAfterDiscountChangeInTx(PDO $pdo, int $studentFeeId): void
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_fee_installments')) {
            return;
        }
        $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :id LIMIT 1");
        $sfStmt->execute([':id' => $studentFeeId]);
        $sf = $sfStmt->fetch();
        if (!$sf) {
            return;
        }

        $finalPayable = FeeHelper::roundMoney((float)$sf['final_payable']);
        $totalAdvancePaid = 0.0;
        if (SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type')) {
            $advStmt = $pdo->prepare(
                "SELECT COALESCE(SUM(amount), 0) FROM crm_payments
                 WHERE student_fee_id = :sfid AND verification_status = 'Verified' AND is_reversed = 0 AND payment_type = 'Advance'"
            );
            $advStmt->execute([':sfid' => $studentFeeId]);
            $totalAdvancePaid = FeeHelper::roundMoney((float)$advStmt->fetchColumn());
        }

        $instStmt = $pdo->prepare(
            "SELECT * FROM crm_fee_installments
             WHERE student_fee_id = :sfid AND status NOT IN ('Cancelled','Waived')
             ORDER BY installment_number ASC, id ASC
             FOR UPDATE"
        );
        $instStmt->execute([':sfid' => $studentFeeId]);
        $installments = $instStmt->fetchAll();
        if (empty($installments)) {
            return;
        }

        $currentTotal = 0.0;
        $lockedPaidTotal = 0.0;
        $unpaidRows = [];
        foreach ($installments as $inst) {
            $due = FeeHelper::roundMoney((float)$inst['amount_due']);
            $paid = FeeHelper::roundMoney((float)$inst['amount_paid']);
            $currentTotal = FeeHelper::roundMoney($currentTotal + $due);
            if ($paid > 0.009) {
                // Keep paid/partially-paid installments >= amount_paid
                $lockedPaidTotal = FeeHelper::roundMoney($lockedPaidTotal + $due);
            } else {
                $unpaidRows[] = $inst;
            }
        }

        $targetTotal = $totalAdvancePaid > 0.0 && $currentTotal <= max(0.0, FeeHelper::roundMoney($finalPayable - $totalAdvancePaid)) + 0.05
            ? max(0.0, FeeHelper::roundMoney($finalPayable - $totalAdvancePaid))
            : $finalPayable;

        // If post-advance schedule grew because a discount was reverted, ensure target uses finalPayable - totalAdvancePaid
        if ($totalAdvancePaid > 0.0 && abs($currentTotal - $targetTotal) > 0.02) {
            $postAdvTarget = max(0.0, FeeHelper::roundMoney($finalPayable - $totalAdvancePaid));
            if ($currentTotal < $finalPayable - 0.05) {
                $targetTotal = $postAdvTarget;
            }
        }

        if (abs($currentTotal - $targetTotal) <= 0.02 || empty($unpaidRows)) {
            return;
        }

        $targetForUnpaid = max(0.0, FeeHelper::roundMoney($targetTotal - $lockedPaidTotal));
        $count = count($unpaidRows);
        $totalCents = (int)round($targetForUnpaid * 100);
        $baseCents = intdiv($totalCents, $count);
        $remainder = $totalCents - ($baseCents * $count);

        $upd = $pdo->prepare("UPDATE crm_fee_installments SET amount_due = :amt, status = :st WHERE id = :id");
        foreach ($unpaidRows as $idx => $uRow) {
            $cents = $baseCents + ($idx === $count - 1 ? $remainder : 0);
            $newDue = round(max(0, $cents) / 100, 2);
            if ($newDue <= 0.009) {
                $upd->execute([':amt' => 0.00, ':st' => 'Waived', ':id' => (int)$uRow['id']]);
            } else {
                $st = ((string)$uRow['due_date'] < date('Y-m-d')) ? 'Overdue' : 'Pending';
                $upd->execute([':amt' => $newDue, ':st' => $st, ':id' => (int)$uRow['id']]);
            }
        }
    }

    /**
     * Triggered inside an open transaction whenever an enrolment becomes confirmed (Enrolled / Active / Completed).
     * 1) Transitions Assigned / Viewed / Accepted coupon assignments -> Redeemed and increments coupon used_count.
     * 2) Marks referral attribution Confirmed and increments successful_enrolments_count once.
     */
    public static function onEnrolmentConfirmedInTx(PDO $pdo, int $enrolmentId, ?int $actorAdminId = null): void
    {
        if (!self::tablesReady($pdo)) {
            return;
        }

        $redeemedCouponIds = [];

        // 1. Redeem any Assigned / Viewed / Accepted coupon offer on crm_coupon_assignments
        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND status IN ('Assigned','Viewed','Accepted')
             LIMIT 1 FOR UPDATE"
        );
        $aStmt->execute([':enid' => $enrolmentId]);
        $assignment = $aStmt->fetch();

        if ($assignment) {
            $cid = (int)$assignment['coupon_id'];
            $redeemedCouponIds[] = $cid;
            $cStmt = $pdo->prepare("SELECT id, coupon_code, usage_limit, used_count, referral_profile_id FROM crm_coupons WHERE id = :id FOR UPDATE");
            $cStmt->execute([':id' => $cid]);
            $coupon = $cStmt->fetch();

            if ($coupon) {
                $limit = $coupon['usage_limit'] !== null ? (int)$coupon['usage_limit'] : null;
                if ($limit === null || $limit === 0 || (int)$coupon['used_count'] < $limit) {
                    $pdo->prepare("UPDATE crm_coupons SET used_count = used_count + 1 WHERE id = :id")
                        ->execute([':id' => $cid]);
                }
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

        // 1b. Redeem any matching crm_coupon_invitations linked by enrolment_id or enquiry_id
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $enqStmt = $pdo->prepare("SELECT enquiry_id FROM crm_enrolments WHERE id = :enid LIMIT 1");
            $enqStmt->execute([':enid' => $enrolmentId]);
            $linkedEnquiryId = (int)($enqStmt->fetchColumn() ?: 0);

            $invStmt = $pdo->prepare(
                "SELECT * FROM crm_coupon_invitations
                 WHERE (enrolment_id = :enid1" . ($linkedEnquiryId > 0 ? " OR (enquiry_id = :eid1 AND enrolment_id IS NULL)" : "") . ")
                   AND status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Reserved')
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
                    $cStmt2 = $pdo->prepare("SELECT id, usage_limit, used_count FROM crm_coupons WHERE id = :id FOR UPDATE");
                    $cStmt2->execute([':id' => $invCid]);
                    if ($cRow2 = $cStmt2->fetch()) {
                        $limit2 = $cRow2['usage_limit'] !== null ? (int)$cRow2['usage_limit'] : null;
                        if ($limit2 === null || $limit2 === 0 || (int)$cRow2['used_count'] < $limit2) {
                            $pdo->prepare("UPDATE crm_coupons SET used_count = used_count + 1 WHERE id = :id")
                                ->execute([':id' => $invCid]);
                        }
                    }
                    $redeemedCouponIds[] = $invCid;
                }
                $pdo->prepare(
                    "UPDATE crm_coupon_invitations
                     SET status = 'Redeemed',
                         enrolment_id = :enid,
                         assignment_id = COALESCE(assignment_id, :aid),
                         redeemed_at = COALESCE(redeemed_at, NOW())
                     WHERE id = :id"
                )->execute([
                    ':enid' => $enrolmentId,
                    ':aid' => $assignment ? (int)$assignment['id'] : null,
                    ':id' => (int)$inv['id'],
                ]);
                self::logAudit(
                    $pdo,
                    $invCid,
                    $assignment ? (int)$assignment['id'] : null,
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
             ORDER BY CASE WHEN status IN ('Redeemed','Accepted','Viewed','Assigned') THEN 0 ELSE 1 END ASC, id DESC
             LIMIT 1"
        );
        $stmt->execute([':enid' => $enrolmentId]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }

        $today = date('Y-m-d');
        $status = (string)$row['status'];
        $isExpired = !empty($row['expires_at']) && (string)$row['expires_at'] < $today;
        if ($isExpired && in_array($status, ['Assigned', 'Viewed'], true)) {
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

        return [
            'assignment_id' => (int)$row['id'],
            'coupon_code' => (string)$row['coupon_code_snapshot'],
            'coupon_name' => (string)$row['coupon_name_snapshot'],
            'category' => (string)$row['category_snapshot'],
            'original_course_fee' => (float)$row['original_course_fee'],
            'original_total_fee' => (float)$row['original_total_fee'],
            'discount_type' => (string)$row['discount_type_snapshot'],
            'discount_value' => (float)$row['discount_value_snapshot'],
            'discount_amount' => (float)$row['discount_amount'],
            'final_payable' => (float)$row['final_payable_snapshot'],
            'offer_terms' => (string)($row['offer_terms_snapshot'] ?? ''),
            'status' => $status,
            'valid_from' => $row['valid_from'] ?? null,
            'expires_at' => $row['expires_at'] ?? null,
            'viewed_at' => $row['viewed_at'] ?? null,
            'accepted_at' => $row['accepted_at'] ?? null,
            'rejected_at' => $row['rejected_at'] ?? null,
            'redeemed_at' => $row['redeemed_at'] ?? null,
            'can_respond' => in_array($status, ['Assigned', 'Viewed'], true) && !$isExpired,
        ];
    }

    /**
     * Fetches admin-facing coupon assignment & referral attribution summary for an enrolment.
     */
    public static function getEnrolmentOfferBundle(PDO $pdo, int $enrolmentId, ?int $enquiryId = null): array
    {
        $assignments = [];
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
            $stmt = $pdo->prepare(
                "SELECT ca.*, a.full_name AS assigned_by_name, rv.full_name AS revoked_by_name
                 FROM crm_coupon_assignments ca
                 LEFT JOIN crm_admins a ON a.id = ca.assigned_by_admin_id
                 LEFT JOIN crm_admins rv ON rv.id = ca.revoked_by_admin_id
                 WHERE ca.enrolment_id = :enid
                 ORDER BY ca.id DESC"
            );
            $stmt->execute([':enid' => $enrolmentId]);
            $assignments = $stmt->fetchAll();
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

        return [
            'assignments' => $assignments,
            'active_assignment' => $assignments[0] ?? null,
            'referral_attribution' => $referral,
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
        $lines = [
            "Dear {$enrolment['full_name']},",
            "",
            "You have been assigned an exclusive admission offer for {$enrolment['course_name']}:",
            "• Offer / Coupon: {$assignment['coupon_name_snapshot']} ({$assignment['coupon_code_snapshot']})",
            "• Original Fee: ₹" . number_format((float)$assignment['original_total_fee'], 2),
            "• Discount Amount: -₹" . number_format((float)$assignment['discount_amount'], 2),
            "• Final Payable Fee: ₹" . number_format((float)$assignment['final_payable_snapshot'], 2),
        ];
        if (!empty($assignment['expires_at'])) {
            $lines[] = "• Valid Until: {$assignment['expires_at']}";
        }
        if (!empty($assignment['offer_terms_snapshot'])) {
            $lines[] = "";
            $lines[] = "Offer Terms: {$assignment['offer_terms_snapshot']}";
        }
        if ($portalLink) {
            $lines[] = "";
            $lines[] = "Review and confirm your offer in your Student Information Portal: {$portalLink}";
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

        $replacements = [
            '{Student Name}' => (string)($invitation['student_name'] ?? $invitation['full_name'] ?? 'Applicant'),
            '{Course Name}' => $courseName,
            '{Institute Name}' => $instituteName,
            '{Offer Name}' => (string)($invitation['coupon_name_snapshot'] ?? 'Special Offer'),
            '{Coupon Code}' => (string)($invitation['coupon_code_snapshot'] ?? ''),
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
            $fallbacks = [
                'coupon_assigned' => [
                    'subject' => 'Your Special Admission Offer — {Coupon Code} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYou have been assigned a special admission offer ({Offer Name} — {Coupon Code}) for {Course Name}. Estimated discount: {Discount Amount}. Valid until {Expiry Date}.\n\nLink: {Application Link}",
                ],
                'link_shared' => [
                    'subject' => 'Apply Your Admission Offer — {Course Name} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nOpen your secure admission application link, verify your mobile via OTP, and enter coupon {Coupon Code}:\n{Application Link}\n\nValid Until: {Expiry Date}",
                ],
                'expiry_reminder' => [
                    'subject' => 'Reminder: Admission Offer {Coupon Code} Expires Soon | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYour offer {Coupon Code} ({Discount Amount} off) for {Course Name} expires on {Expiry Date}.\nApply now: {Application Link}",
                ],
                'application_submitted' => [
                    'subject' => 'Admission Application Received — {Course Name} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nThank you for submitting your application for {Course Name}. Offer Reference: {Coupon Code}, Final Payable: {Final Payable}.",
                ],
                'offer_accepted' => [
                    'subject' => 'Offer Accepted & Reserved — {Coupon Code} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYour acceptance of offer {Coupon Code} (-{Discount Amount}) for {Course Name} has been recorded. Final Fee: {Final Payable}.",
                ],
                'offer_rejected' => [
                    'subject' => 'Offer Decision Recorded — {Coupon Code} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nYour decision to decline offer {Coupon Code} for {Course Name} has been noted. Our admissions team will continue assisting you.",
                ],
                'enrolment_confirmed' => [
                    'subject' => 'Enrolment Confirmed & Offer Redeemed — {Course Name} | {Institute Name}',
                    'body' => "Dear {Student Name},\n\nCongratulations! Your enrolment for {Course Name} is confirmed and coupon {Coupon Code} (-{Discount Amount}) has been redeemed. Final Fee: {Final Payable}.",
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
