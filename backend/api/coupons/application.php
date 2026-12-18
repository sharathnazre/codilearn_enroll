<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\FeeHelper;
use App\Mailer;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\StudentPortalHelper;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();
StudentPortalHelper::enforcePublicRateLimit($pdo, 'coupon_application', 120, 10);

if (!SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
    Response::error('Admission application offers are not yet initialized.', 503);
}
CouponHelper::ensureManualWorkflowSchema($pdo);

$resolveInvitation = static function (PDO $db, string $rawToken): array {
    $clean = strtolower(trim($rawToken));
    if (!preg_match('/^[a-f0-9]{64}$/', $clean)) {
        return ['valid' => false, 'reason' => 'not_found', 'message' => 'This admission application link is invalid or incomplete. Please request a fresh link from our admissions desk.'];
    }
    $hash = CouponHelper::hashInvitationToken($clean);
    $stmt = $db->prepare(
        "SELECT ci.*,
                crs.name AS course_name,
                eq.enquiry_code, eq.city AS enquiry_city, eq.preferred_training_mode, eq.email AS enquiry_email
         FROM crm_coupon_invitations ci
         LEFT JOIN crm_courses crs ON crs.id = ci.course_id
         LEFT JOIN crm_enquiries eq ON eq.id = ci.enquiry_id
         WHERE ci.token_hash = :th
         LIMIT 1"
    );
    $stmt->execute([':th' => $hash]);
    $row = $stmt->fetch();
    if (!$row) {
        return ['valid' => false, 'reason' => 'not_found', 'message' => 'This admission application link does not exist or has been replaced by a newer link.'];
    }
    if (in_array((string)$row['status'], ['Revoked', 'Reversed'], true)) {
        return ['valid' => false, 'reason' => strtolower((string)$row['status']), 'message' => 'This admission offer link has been revoked or reversed by the admissions office.'];
    }
    if (!empty($row['expires_at']) && strtotime((string)$row['expires_at']) < time()) {
        if (!in_array((string)$row['status'], ['Redeemed', 'Expired', 'Revoked', 'Reversed'], true)) {
            $db->prepare("UPDATE crm_coupon_invitations SET status = 'Expired' WHERE id = :id")
                ->execute([':id' => (int)$row['id']]);
            $row['status'] = 'Expired';
        }
        return ['valid' => false, 'reason' => 'expired', 'message' => 'This admission offer link expired on ' . date('d M Y, h:i A', strtotime((string)$row['expires_at'])) . '.'];
    }
    if ((string)$row['status'] === 'Expired') {
        return ['valid' => false, 'reason' => 'expired', 'message' => 'This admission offer link has expired.'];
    }
    return ['valid' => true, 'invitation' => $row];
};

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $rawToken = (string)($_GET['token'] ?? '');
    $res = $resolveInvitation($pdo, $rawToken);
    if (empty($res['valid'])) {
        Response::error((string)$res['message'], 403, [
            'reason' => $res['reason'] ?? 'invalid',
            'branding' => Settings::getBranding($pdo),
        ]);
    }

    $inv = $res['invitation'];
    $invId = (int)$inv['id'];
    if (in_array((string)$inv['status'], ['Assigned', 'Link Generated', 'Link Sent'], true)) {
        $pdo->prepare("UPDATE crm_coupon_invitations SET status = 'Viewed', viewed_at = COALESCE(viewed_at, NOW()) WHERE id = :id")
            ->execute([':id' => $invId]);
        $inv['status'] = 'Viewed';
        CouponHelper::logAudit(
            $pdo,
            (int)$inv['coupon_id'],
            null,
            null,
            $inv['enrolment_id'] ? (int)$inv['enrolment_id'] : null,
            'student',
            null,
            'invitation_viewed',
            "Applicant opened secure application link #{$invId}.",
            null,
            null,
            $invId
        );
    }

    $courses = [];
    if (SchemaCompat::hasTable($pdo, 'crm_courses')) {
        $rawCourses = $pdo->query(
            "SELECT id, name, code, training_mode, duration, fee_amount
             FROM crm_courses
             WHERE is_active = 1 AND deleted_at IS NULL
             ORDER BY name ASC"
        )->fetchAll();
        foreach ($rawCourses as $cRow) {
            $cGross = CouponHelper::resolveCourseGrossFee($pdo, (int)$cRow['id']);
            $courses[] = [
                'id' => (int)$cRow['id'],
                'name' => (string)$cRow['name'],
                'code' => $cRow['code'] ?? null,
                'training_mode' => (string)($cRow['training_mode'] ?? 'Hybrid'),
                'duration' => $cRow['duration'] ?? null,
                'fee_amount' => $cRow['fee_amount'] !== null ? (float)$cRow['fee_amount'] : null,
                'gross_fee' => $cGross,
            ];
        }
    }

    $otpVerified = empty($inv['require_otp']) || !empty($inv['otp_verified_at']);
    $isApplied = in_array((string)$inv['status'], CouponHelper::APPLIED_STATUSES, true);
    $showFeePreview = $otpVerified && $isApplied;
    $resolvedOrigFee = (float)$inv['original_fee_snapshot'];
    if ($resolvedOrigFee <= 0 && !empty($inv['course_id'])) {
        $resolvedOrigFee = CouponHelper::resolveCourseGrossFee($pdo, (int)$inv['course_id']);
    }

    $refCtx = CouponHelper::resolveReferralContext(
        $pdo,
        null,
        !empty($inv['coupon_id']) ? (int)$inv['coupon_id'] : null,
        !empty($inv['enquiry_id']) ? (int)$inv['enquiry_id'] : null,
        !empty($inv['enrolment_id']) ? (int)$inv['enrolment_id'] : null
    );

    Response::ok([
        'csrf_token' => Security::getCsrfToken(),
        'branding' => Settings::getBranding($pdo),
        'courses' => $courses,
        'session' => [
            'student_name' => (string)$inv['student_name'],
            'mobile_masked' => CouponHelper::maskMobile((string)$inv['mobile_number']),
            'email_masked' => CouponHelper::maskEmail((string)($inv['email'] ?? $inv['enquiry_email'] ?? '')),
            'course_id' => $inv['course_id'] !== null ? (int)$inv['course_id'] : null,
            'course_name' => (string)($inv['course_name'] ?? ''),
            'city' => (string)($inv['enquiry_city'] ?? ''),
            'preferred_training_mode' => (string)($inv['preferred_training_mode'] ?? 'Online'),
            'status' => (string)$inv['status'],
            'expires_at' => (string)$inv['expires_at'],
            'require_otp' => !empty($inv['require_otp']),
            'otp_verified' => $otpVerified,
            'has_delivery_email' => Validator::isValidEmail((string)($inv['email'] ?? $inv['enquiry_email'] ?? '')),
            'has_assigned_coupon' => !in_array((string)$inv['status'], ['Revoked', 'Reversed', 'Expired', 'Rejected'], true),
            'coupon_applied' => $isApplied,
            'original_fee' => $resolvedOrigFee,
            'assigned_coupon_code_hint' => $otpVerified ? (string)$inv['coupon_code_snapshot'] : null,
            'can_remove_coupon' => $otpVerified && in_array((string)$inv['status'], ['Applied', 'Accepted', 'Pending Enrolment', 'Reserved'], true),
            'referral_code' => $refCtx['referral_code'] ?? null,
            'referral_owner_name' => $refCtx['owner_name'] ?? null,
            'referral_owner_type' => $refCtx['owner_type'] ?? null,
            // Reveal discount breakdown ONLY when the applicant has explicitly applied the coupon
            'offer_preview' => $showFeePreview ? [
                'coupon_code' => (string)$inv['coupon_code_snapshot'],
                'coupon_name' => (string)$inv['coupon_name_snapshot'],
                'category' => (string)$inv['category_snapshot'],
                'original_fee' => $resolvedOrigFee,
                'discount_type' => (string)$inv['discount_type_snapshot'],
                'discount_value' => (float)$inv['discount_value_snapshot'],
                'discount_amount' => (float)$inv['discount_amount_snapshot'],
                'final_payable' => (float)$inv['final_payable_snapshot'],
                'valid_until' => (string)$inv['expires_at'],
                'offer_terms' => (string)($inv['terms_snapshot'] ?? ''),
            ] : null,
        ],
    ]);
}

// POST actions
Security::verifyCsrfToken();
$body = Security::getJsonBody();
$rawToken = (string)($body['token'] ?? '');
$action = Validator::cleanString((string)($body['action'] ?? ''), 40);

$res = $resolveInvitation($pdo, $rawToken);
if (empty($res['valid'])) {
    Response::error((string)$res['message'], 403, ['reason' => $res['reason'] ?? 'invalid']);
}

$inv = $res['invitation'];
$invId = (int)$inv['id'];

// 1. Send 6-digit Mobile Verification OTP
if ($action === 'send_otp') {
    StudentPortalHelper::enforcePublicRateLimit($pdo, 'coupon_otp_send', 12, 10);

    $submittedMobile = Validator::normalizeIndianMobile((string)($body['mobile_number'] ?? ''));
    $expectedMobile = Validator::normalizeIndianMobile((string)$inv['mobile_number']);
    $rawSubDigits = preg_replace('/\D+/', '', (string)($body['mobile_number'] ?? '')) ?? '';
    $rawExpDigits = preg_replace('/\D+/', '', (string)$inv['mobile_number']) ?? '';

    $mobileMatches = ($submittedMobile !== '' && $expectedMobile !== '' && $submittedMobile === $expectedMobile)
        || ($rawSubDigits !== '' && $rawSubDigits === $rawExpDigits);

    if (!$mobileMatches) {
        Response::error('The mobile number entered does not match the mobile number on your admission invitation.', 422);
    }

    if (!empty($inv['otp_last_sent_at'])) {
        $elapsed = time() - strtotime((string)$inv['otp_last_sent_at']);
        if ($elapsed >= 0 && $elapsed < 45) {
            Response::error('Please wait ' . (45 - $elapsed) . ' seconds before requesting another OTP.', 429);
        }
    }

    $deliveryEmail = trim((string)($inv['email'] ?? $inv['enquiry_email'] ?? ''));
    if ($deliveryEmail === '' || !Validator::isValidEmail($deliveryEmail)) {
        Response::error('No verified email address is linked to deliver your verification OTP. Please ask your admissions counsellor to update your email on the enquiry.', 422);
    }

    $otp = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    $otpHash = hash('sha256', $otp . '|' . (string)$inv['token_hash']);
    $otpExp = date('Y-m-d H:i:s', time() + 600);

    $branding = Settings::getBranding($pdo);
    $crmName = (string)($branding['crm_name'] ?: 'Admissions Desk');
    $mailRes = Mailer::sendCustomEmail(
        $pdo,
        $deliveryEmail,
        (string)$inv['student_name'],
        "{$crmName}: Admission Verification OTP ({$otp})",
        "Dear {$inv['student_name']},\n\nYour 6-digit verification OTP to unlock your admission application for mobile number "
        . CouponHelper::maskMobile((string)$inv['mobile_number']) . " is:\n\n{$otp}\n\nThis code is valid for 10 minutes. Do not share it with anyone.\n\nRegards,\n{$crmName}",
        !empty($inv['enquiry_id']) ? (int)$inv['enquiry_id'] : null,
        'coupon_application_otp'
    );

    if (empty($mailRes['sent'])) {
        Response::error((string)($mailRes['error'] ?? 'Unable to deliver OTP via email right now. Please contact the admissions desk.'), 502);
    }

    $pdo->prepare(
        "UPDATE crm_coupon_invitations
         SET otp_hash = :oh,
             otp_expires_at = :oexp,
             otp_attempts = 0,
             otp_last_sent_at = NOW(),
             status = CASE WHEN status IN ('Assigned','Link Generated','Link Sent','Viewed') THEN 'Pending Application' ELSE status END
         WHERE id = :id"
    )->execute([
        ':oh' => $otpHash,
        ':oexp' => $otpExp,
        ':id' => $invId,
    ]);

    CouponHelper::logAudit(
        $pdo,
        (int)$inv['coupon_id'],
        null,
        null,
        null,
        'student',
        null,
        'otp_sent',
        "Sent 6-digit mobile verification OTP to registered email " . CouponHelper::maskEmail($deliveryEmail) . " for invitation #{$invId}.",
        null,
        null,
        $invId
    );

    Response::ok([
        'otp_sent' => true,
        'delivery_hint' => CouponHelper::maskEmail($deliveryEmail),
        'expires_in_seconds' => 600,
    ], 'A 6-digit verification OTP has been sent to ' . CouponHelper::maskEmail($deliveryEmail) . '.');
}

// 2. Verify 6-digit Mobile OTP
if ($action === 'verify_otp') {
    StudentPortalHelper::enforcePublicRateLimit($pdo, 'coupon_otp_verify', 20, 10);
    $otpCode = preg_replace('/\D+/', '', (string)($body['otp_code'] ?? '')) ?? '';
    if (strlen($otpCode) !== 6) {
        Response::error('Please enter the 6-digit OTP code.', 422);
    }
    if (empty($inv['otp_hash']) || empty($inv['otp_expires_at'])) {
        Response::error('Please request a verification OTP first.', 422);
    }
    if ((int)$inv['otp_attempts'] >= 5) {
        Response::error('Too many incorrect OTP attempts. Please request a fresh OTP.', 429);
    }
    if (strtotime((string)$inv['otp_expires_at']) < time()) {
        Response::error('This OTP has expired. Please request a new OTP.', 422);
    }

    $expectedHash = hash('sha256', $otpCode . '|' . (string)$inv['token_hash']);
    if (!hash_equals((string)$inv['otp_hash'], $expectedHash)) {
        $pdo->prepare("UPDATE crm_coupon_invitations SET otp_attempts = otp_attempts + 1 WHERE id = :id")
            ->execute([':id' => $invId]);
        $remaining = max(0, 4 - (int)$inv['otp_attempts']);
        Response::error("Incorrect verification OTP. {$remaining} attempt(s) remaining.", 422);
    }

    $pdo->prepare(
        "UPDATE crm_coupon_invitations
         SET otp_verified_at = COALESCE(otp_verified_at, NOW()),
             otp_hash = NULL,
             status = CASE WHEN status IN ('Assigned','Link Generated','Link Sent','Viewed') THEN 'Pending Application' ELSE status END
         WHERE id = :id"
    )->execute([':id' => $invId]);

    CouponHelper::logAudit(
        $pdo,
        (int)$inv['coupon_id'],
        null,
        null,
        null,
        'student',
        null,
        'otp_verified',
        "Mobile OTP verified cleanly for invitation #{$invId}.",
        null,
        null,
        $invId
    );

    Response::ok(['otp_verified' => true], 'Mobile number verified! You can now enter your coupon code and click Apply Coupon.');
}

// Gate subsequent actions behind mobile OTP verification when required
if (!empty($inv['require_otp']) && empty($inv['otp_verified_at'])) {
    Response::error('Mobile OTP verification is required before applying a coupon or submitting your application.', 403);
}

// 3. Explicit Manual Apply Coupon Action & Revalidation on Course Change (Never Auto-Applied on Load)
if ($action === 'apply_coupon') {
    if (in_array((string)$inv['status'], ['Redeemed', 'Rejected', 'Revoked', 'Reversed'], true)) {
        Response::error("Offer cannot be applied because this application is already marked {$inv['status']}.", 409);
    }

    $enteredCode = CouponHelper::normalizeCode((string)($body['coupon_code'] ?? ''));
    if ($enteredCode === '') {
        Response::error('Please enter the coupon code provided to you.', 422);
    }
    if (!hash_equals(CouponHelper::normalizeCode((string)$inv['coupon_code_snapshot']), $enteredCode)) {
        Response::error('The entered coupon code does not match the coupon assigned to your invitation.', 422);
    }

    $selectedCourseId = isset($body['course_id']) && is_numeric($body['course_id']) && (int)$body['course_id'] > 0
        ? (int)$body['course_id']
        : ($inv['course_id'] !== null ? (int)$inv['course_id'] : null);

    $pdo->beginTransaction();
    try {
        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => (int)$inv['coupon_id']]);
        $coupon = $cStmt->fetch();
        if (!$coupon) {
            $pdo->rollBack();
            Response::error('Coupon offer is no longer available.', 404);
        }

        $courseBd = CouponHelper::resolveCourseFeeBreakdown($pdo, $selectedCourseId);
        $grossFee = (float)$courseBd['gross_fee'];
        $discountBaseFee = (float)$courseBd['sub_total_gross'];
        if ($grossFee <= 0 && (float)$inv['original_fee_snapshot'] > 0) {
            $grossFee = (float)$inv['original_fee_snapshot'];
            $discountBaseFee = $grossFee;
            $courseBd = [
                'course_fee' => $grossFee,
                'registration_fee' => 0.0,
                'admission_fee' => 0.0,
                'additional_charges' => 0.0,
                'sub_total_gross' => $grossFee,
                'tax_percent' => 0.0,
                'tax_amount' => 0.0,
                'gross_fee' => $grossFee,
            ];
        }
        if ($grossFee <= 0) {
            $pdo->rollBack();
            Response::error('Course fee schedule is unavailable for the selected program. Please select a course.', 422);
        }

        $chk = CouponHelper::validateCouponForEnrolment($pdo, $coupon, [
            'course_id' => $selectedCourseId,
            'mobile_number' => (string)$inv['mobile_number'],
            'email' => (string)($inv['email'] ?? ''),
            'enquiry_id' => $inv['enquiry_id'] ? (int)$inv['enquiry_id'] : 0,
            'exclude_invitation_id' => $invId,
            'gross_fee' => $discountBaseFee,
            'manual_discount_amount' => 0.0,
        ]);
        if (empty($chk['ok'])) {
            // If a previously applied coupon is now ineligible after switching course, automatically clear applied discount
            if (in_array((string)$inv['status'], ['Applied', 'Accepted', 'Pending Enrolment', 'Reserved'], true)) {
                $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
                $hasRemAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'removed_at');
                $safeRemSt = CouponHelper::resolveSafeInvitationStatus($pdo, 'Removed');
                $pdo->prepare(
                    "UPDATE crm_coupon_invitations
                     SET course_id = :crsid,
                         original_fee_snapshot = :ofee,
                         discount_amount_snapshot = 0.00,
                         final_payable_snapshot = :fpay,
                         status = :rst,
                         " . ($hasDiscApp ? "discount_applied = 0, " : "") . "
                         " . ($hasRemAt ? "removed_at = NOW(), " : "") . "
                         applied_at = NULL
                     WHERE id = :id"
                )->execute([
                    ':crsid' => $selectedCourseId,
                    ':ofee' => $grossFee,
                    ':fpay' => $grossFee,
                    ':rst' => $safeRemSt,
                    ':id' => $invId,
                ]);
                $pdo->commit();
            } else {
                $pdo->rollBack();
            }
            Response::error((string)($chk['error'] ?? 'This coupon is not eligible for the selected course.'), 422, [
                'coupon_cleared' => true,
                'original_fee' => $grossFee,
            ]);
        }

        $discountAmt = FeeHelper::roundMoney((float)$chk['discount_amount']);
        $afterBd = FeeHelper::computeBreakdown(
            (float)$courseBd['course_fee'],
            (float)$courseBd['registration_fee'],
            (float)$courseBd['admission_fee'],
            (float)$courseBd['additional_charges'],
            $discountAmt,
            (float)$courseBd['tax_percent']
        );
        $finalPayable = (float)$afterBd['final_payable'];
        $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
        $hasRemAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'removed_at');
        $safeAppliedSt = CouponHelper::resolveSafeInvitationStatus($pdo, 'Applied');

        $pdo->prepare(
            "UPDATE crm_coupon_invitations
             SET course_id = :crsid,
                 original_fee_snapshot = :ofee,
                 discount_amount_snapshot = :damt,
                 final_payable_snapshot = :fpay,
                 status = :ast,
                 " . ($hasDiscApp ? "discount_applied = 1, " : "") . "
                 " . ($hasRemAt ? "removed_at = NULL, " : "") . "
                 applied_at = NOW()
             WHERE id = :id"
        )->execute([
            ':crsid' => $selectedCourseId,
            ':ofee' => $grossFee,
            ':damt' => $discountAmt,
            ':fpay' => $finalPayable,
            ':ast' => $safeAppliedSt,
            ':id' => $invId,
        ]);

        CouponHelper::logAudit(
            $pdo,
            (int)$coupon['id'],
            null,
            null,
            null,
            'student',
            null,
            'invitation_coupon_applied',
            "Applicant manually applied coupon {$coupon['coupon_code']} (-₹" . number_format($discountAmt, 2) . ") on application link #{$invId}.",
            ['status' => $inv['status']],
            ['status' => 'Applied', 'original_fee' => $grossFee, 'discount_amount' => $discountAmt, 'final_payable' => $finalPayable],
            $invId
        );

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok([
        'offer_preview' => [
            'coupon_code' => (string)$coupon['coupon_code'],
            'coupon_name' => (string)$coupon['coupon_name'],
            'category' => (string)$coupon['category'],
            'original_fee' => $grossFee,
            'discount_type' => (string)$coupon['discount_type'],
            'discount_value' => (float)$coupon['discount_value'],
            'discount_amount' => $discountAmt,
            'final_payable' => $finalPayable,
            'valid_until' => (string)$inv['expires_at'],
            'offer_terms' => (string)($inv['terms_snapshot'] ?? $coupon['terms_conditions'] ?? ''),
        ],
        'coupon_applied' => true,
        'status' => 'Applied',
        'original_fee' => $grossFee,
        'final_payable' => $finalPayable,
    ], 'Coupon successfully applied. Your final payable amount is ₹' . number_format($finalPayable, 2) . '.');
}

// 3b. Remove Applied Coupon Action (Restores Full Original Fee)
if ($action === 'remove_coupon') {
    if ((string)$inv['status'] === 'Redeemed') {
        Response::error('This coupon has already been redeemed on a confirmed enrolment and cannot be removed.', 409);
    }
    $selectedCourseId = isset($body['course_id']) && is_numeric($body['course_id']) && (int)$body['course_id'] > 0
        ? (int)$body['course_id']
        : ($inv['course_id'] !== null ? (int)$inv['course_id'] : null);
    $originalFee = CouponHelper::resolveCourseGrossFee($pdo, $selectedCourseId);
    if ($originalFee <= 0 && (float)$inv['original_fee_snapshot'] > 0) {
        $originalFee = (float)$inv['original_fee_snapshot'];
    }

    $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
    $hasRemAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'removed_at');
    $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'pending_enrolment_at');
    $safeRemSt = CouponHelper::resolveSafeInvitationStatus($pdo, 'Removed');

    $pdo->prepare(
        "UPDATE crm_coupon_invitations
         SET course_id = :crsid,
             original_fee_snapshot = :ofee,
             discount_amount_snapshot = 0.00,
             final_payable_snapshot = :fpay,
             status = :rst,
             " . ($hasDiscApp ? "discount_applied = 0, " : "") . "
             " . ($hasRemAt ? "removed_at = NOW(), " : "") . "
             " . ($hasPendingAt ? "pending_enrolment_at = NULL, " : "") . "
             applied_at = NULL,
             accepted_at = NULL
         WHERE id = :id"
    )->execute([
        ':crsid' => $selectedCourseId,
        ':ofee' => $originalFee,
        ':fpay' => $originalFee,
        ':rst' => $safeRemSt,
        ':id' => $invId,
    ]);

    CouponHelper::logAudit(
        $pdo,
        (int)$inv['coupon_id'],
        null,
        null,
        null,
        'student',
        null,
        'invitation_coupon_removed',
        "Applicant removed coupon {$inv['coupon_code_snapshot']} and restored original payable ₹" . number_format($originalFee, 2) . ".",
        ['status' => $inv['status'], 'discount_amount' => (float)$inv['discount_amount_snapshot']],
        ['status' => $safeRemSt, 'discount_amount' => 0.00, 'final_payable' => $originalFee],
        $invId
    );

    Response::ok([
        'status' => $safeRemSt,
        'coupon_applied' => false,
        'original_fee' => $originalFee,
        'final_payable' => $originalFee,
        'offer_preview' => null,
    ], 'Coupon removed. Original payable fee (₹' . number_format($originalFee, 2) . ') restored.');
}

// 4. Final Admission Application Submit (With Applied Offer Acceptance OR Standard Original Fee)
if ($action === 'submit_application') {
    if ((string)$inv['status'] === 'Redeemed') {
        Response::error('This enrolment offer has already been confirmed and redeemed.', 409);
    }

    $hasAppliedState = in_array((string)$inv['status'], ['Applied', 'Accepted', 'Pending Enrolment', 'Reserved'], true);
    $rawDecision = strtolower(Validator::cleanString((string)($body['offer_decision'] ?? ($hasAppliedState ? 'accept' : 'none')), 30));
    if ($rawDecision === 'apply_and_accept') {
        $rawDecision = 'accept';
    }
    if (!in_array($rawDecision, ['accept', 'none', 'reject'], true)) {
        Response::error('Invalid application submission decision.', 422);
    }

    $fullName = Validator::cleanString((string)($body['full_name'] ?? $inv['student_name']), 140);
    $emailInput = trim((string)($body['email'] ?? $inv['email'] ?? ''));
    $cityInput = Validator::cleanString((string)($body['city'] ?? ''), 100);
    $modeInput = Validator::cleanString((string)($body['preferred_training_mode'] ?? 'Online'), 30);
    $notesInput = Validator::cleanString((string)($body['remarks'] ?? ''), 1000);
    $courseIdInput = isset($body['course_id']) && is_numeric($body['course_id']) && (int)$body['course_id'] > 0
        ? (int)$body['course_id']
        : ($inv['course_id'] !== null ? (int)$inv['course_id'] : null);
    $consentAccepted = !empty($body['consent_accepted']);
    $rejectionReason = Validator::cleanString((string)($body['rejection_reason'] ?? ''), 500);

    if ($fullName === '') {
        Response::error('Full name is required.', 422);
    }
    if ($emailInput !== '' && !Validator::isValidEmail($emailInput)) {
        Response::error('Please enter a valid email address.', 422);
    }
    if ($rawDecision === 'accept') {
        if (!$hasAppliedState) {
            Response::error('Please enter your coupon code and click Apply Coupon before accepting the discounted fee.', 422);
        }
        if (!$consentAccepted) {
            Response::error('Please check the consent box confirming your final discounted payable amount and terms.', 422);
        }
    }

    $ip = Security::clientIp();
    $ua = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);
    $hasDiscApp = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
    $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'pending_enrolment_at');
    $hasSubAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'application_submitted_at');

    $pdo->beginTransaction();
    try {
        // Update linked enquiry details safely without overwriting unrelated fields
        if (!empty($inv['enquiry_id'])) {
            $eqId = (int)$inv['enquiry_id'];
            $pdo->prepare(
                "UPDATE crm_enquiries
                 SET full_name = :fn,
                     email = COALESCE(NULLIF(:em, ''), email),
                     city = COALESCE(NULLIF(:ct, ''), city),
                     preferred_training_mode = :mode
                 WHERE id = :eid AND deleted_at IS NULL"
            )->execute([
                ':fn' => $fullName,
                ':em' => $emailInput,
                ':ct' => $cityInput,
                ':mode' => in_array($modeInput, ['Online', 'Offline', 'Hybrid'], true) ? $modeInput : 'Online',
                ':eid' => $eqId,
            ]);
        }

        $courseBd = CouponHelper::resolveCourseFeeBreakdown($pdo, $courseIdInput);
        $courseGrossFee = (float)$courseBd['gross_fee'];
        $discountBaseFee = (float)$courseBd['sub_total_gross'];
        if ($courseGrossFee <= 0 && (float)$inv['original_fee_snapshot'] > 0) {
            $courseGrossFee = (float)$inv['original_fee_snapshot'];
            $discountBaseFee = $courseGrossFee;
            $courseBd = [
                'course_fee' => $courseGrossFee,
                'registration_fee' => 0.0,
                'admission_fee' => 0.0,
                'additional_charges' => 0.0,
                'sub_total_gross' => $courseGrossFee,
                'tax_percent' => 0.0,
                'tax_amount' => 0.0,
                'gross_fee' => $courseGrossFee,
            ];
        }

        if ($rawDecision === 'accept') {
            // Revalidate coupon against selected course & fee server-side inside transaction
            $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
            $cStmt->execute([':id' => (int)$inv['coupon_id']]);
            $coupon = $cStmt->fetch();
            if (!$coupon) {
                $pdo->rollBack();
                Response::error('Coupon offer is no longer available.', 404);
            }
            $reval = CouponHelper::validateCouponForEnrolment($pdo, $coupon, [
                'course_id' => $courseIdInput,
                'mobile_number' => (string)$inv['mobile_number'],
                'email' => $emailInput !== '' ? $emailInput : (string)($inv['email'] ?? ''),
                'enquiry_id' => $inv['enquiry_id'] ? (int)$inv['enquiry_id'] : 0,
                'exclude_invitation_id' => $invId,
                'gross_fee' => $discountBaseFee,
                'manual_discount_amount' => 0.0,
            ]);
            if (empty($reval['ok'])) {
                $pdo->rollBack();
                Response::error((string)($reval['error'] ?? 'Selected course is not eligible for this coupon.'), 422);
            }

            $finalDiscAmt = FeeHelper::roundMoney((float)$reval['discount_amount']);
            $afterBd = FeeHelper::computeBreakdown(
                (float)$courseBd['course_fee'],
                (float)$courseBd['registration_fee'],
                (float)$courseBd['admission_fee'],
                (float)$courseBd['additional_charges'],
                $finalDiscAmt,
                (float)$courseBd['tax_percent']
            );
            $finalPayableAmt = (float)$afterBd['final_payable'];
            $nextStatus = CouponHelper::resolveSafeInvitationStatus($pdo, 'Pending Enrolment');

            $extraCols = "";
            if ($hasDiscApp) {
                $extraCols .= ", discount_applied = 1";
            }
            if ($hasPendingAt) {
                $extraCols .= ", pending_enrolment_at = NOW()";
            }
            if ($hasSubAt) {
                $extraCols .= ", application_submitted_at = NOW()";
            }

            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET student_name = :sname,
                     email = COALESCE(NULLIF(:em, ''), email),
                     course_id = :crsid,
                     original_fee_snapshot = :ofee,
                     discount_amount_snapshot = :damt,
                     final_payable_snapshot = :fpay,
                     status = :st,
                     accepted_at = COALESCE(accepted_at, NOW()),
                     reserved_until = expires_at,
                     student_consent_ip = :ip,
                     student_user_agent = :ua
                     {$extraCols}
                 WHERE id = :id"
            )->execute([
                ':sname' => $fullName,
                ':em' => $emailInput,
                ':crsid' => $courseIdInput,
                ':ofee' => $courseGrossFee,
                ':damt' => $finalDiscAmt,
                ':fpay' => $finalPayableAmt,
                ':st' => $nextStatus,
                ':ip' => $ip,
                ':ua' => $ua,
                ':id' => $invId,
            ]);

            CouponHelper::logAudit(
                $pdo,
                (int)$inv['coupon_id'],
                null,
                null,
                null,
                'student',
                null,
                'invitation_pending_enrolment',
                "Student submitted application with applied coupon {$inv['coupon_code_snapshot']} (-₹" . number_format($finalDiscAmt, 2) . ", Final Fee ₹" . number_format($finalPayableAmt, 2) . "). Status: {$nextStatus}.",
                ['status' => $inv['status']],
                ['status' => $nextStatus, 'final_payable' => $finalPayableAmt],
                $invId
            );
            if (!empty($inv['enquiry_id'])) {
                Auth::logActivity(
                    $pdo,
                    (int)$inv['enquiry_id'],
                    null,
                    'application_offer_accepted',
                    "Student submitted admission application with coupon {$inv['coupon_code_snapshot']} (Final Payable: ₹" . number_format($finalPayableAmt, 2) . ", Pending Enrolment)." . ($notesInput !== '' ? " Note: {$notesInput}" : '')
                );
            }
        } elseif ($rawDecision === 'none') {
            // Submit application normally at Original Fee without forcing Rejection
            $nextStatus = ((string)$inv['status'] === 'Removed' || $hasAppliedState)
                ? CouponHelper::resolveSafeInvitationStatus($pdo, 'Removed')
                : 'Pending Application';
            $extraCols = "";
            if ($hasDiscApp) {
                $extraCols .= ", discount_applied = 0";
            }
            if ($hasPendingAt) {
                $extraCols .= ", pending_enrolment_at = NULL";
            }
            if ($hasSubAt) {
                $extraCols .= ", application_submitted_at = NOW()";
            }
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET student_name = :sname,
                     email = COALESCE(NULLIF(:em, ''), email),
                     course_id = :crsid,
                     original_fee_snapshot = :ofee,
                     discount_amount_snapshot = 0.00,
                     final_payable_snapshot = :fpay,
                     status = :st,
                     accepted_at = NULL,
                     student_consent_ip = :ip,
                     student_user_agent = :ua
                     {$extraCols}
                 WHERE id = :id"
            )->execute([
                ':sname' => $fullName,
                ':em' => $emailInput,
                ':crsid' => $courseIdInput,
                ':ofee' => $courseGrossFee,
                ':fpay' => $courseGrossFee,
                ':st' => $nextStatus,
                ':ip' => $ip,
                ':ua' => $ua,
                ':id' => $invId,
            ]);

            CouponHelper::logAudit(
                $pdo,
                (int)$inv['coupon_id'],
                null,
                null,
                null,
                'student',
                null,
                'application_submitted_standard_fee',
                "Student submitted admission application at standard original fee ₹" . number_format($courseGrossFee, 2) . " without an applied coupon.",
                ['status' => $inv['status']],
                ['status' => $nextStatus, 'final_payable' => $courseGrossFee],
                $invId
            );
            if (!empty($inv['enquiry_id'])) {
                Auth::logActivity(
                    $pdo,
                    (int)$inv['enquiry_id'],
                    null,
                    'application_submitted_standard',
                    "Student submitted admission application at original fee ₹" . number_format($courseGrossFee, 2) . " (no coupon applied)." . ($notesInput !== '' ? " Note: {$notesInput}" : '')
                );
            }
        } else {
            $nextStatus = 'Rejected';
            $extraCols = "";
            if ($hasDiscApp) {
                $extraCols .= ", discount_applied = 0";
            }
            if ($hasSubAt) {
                $extraCols .= ", application_submitted_at = NOW()";
            }
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET student_name = :sname,
                     email = COALESCE(NULLIF(:em, ''), email),
                     course_id = :crsid,
                     original_fee_snapshot = :ofee,
                     discount_amount_snapshot = 0.00,
                     final_payable_snapshot = :fpay,
                     status = 'Rejected',
                     rejected_at = NOW(),
                     rejection_reason = :rsn,
                     student_consent_ip = :ip,
                     student_user_agent = :ua
                     {$extraCols}
                 WHERE id = :id"
            )->execute([
                ':sname' => $fullName,
                ':em' => $emailInput,
                ':crsid' => $courseIdInput,
                ':ofee' => $courseGrossFee,
                ':fpay' => $courseGrossFee,
                ':rsn' => $rejectionReason !== '' ? $rejectionReason : 'Declined by student on application link',
                ':ip' => $ip,
                ':ua' => $ua,
                ':id' => $invId,
            ]);

            CouponHelper::logAudit(
                $pdo,
                (int)$inv['coupon_id'],
                null,
                null,
                null,
                'student',
                null,
                'invitation_offer_rejected',
                "Student submitted application and declined offer {$inv['coupon_code_snapshot']}." . ($rejectionReason !== '' ? " Reason: {$rejectionReason}" : ''),
                ['status' => $inv['status']],
                ['status' => 'Rejected'],
                $invId
            );
            if (!empty($inv['enquiry_id'])) {
                Auth::logActivity(
                    $pdo,
                    (int)$inv['enquiry_id'],
                    null,
                    'application_offer_rejected',
                    "Student declined offer {$inv['coupon_code_snapshot']} on admission application."
                );
            }
        }

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    // Best-effort lifecycle emails
    $updatedStmt = $pdo->prepare(
        "SELECT ci.*, crs.name AS course_name
         FROM crm_coupon_invitations ci
         LEFT JOIN crm_courses crs ON crs.id = ci.course_id
         WHERE ci.id = :id LIMIT 1"
    );
    $updatedStmt->execute([':id' => $invId]);
    if ($updatedInv = $updatedStmt->fetch()) {
        CouponHelper::sendInvitationNotification($pdo, 'application_submitted', $updatedInv, $rawToken, null);
        if ($rawDecision === 'accept') {
            CouponHelper::sendInvitationNotification($pdo, 'offer_accepted', $updatedInv, $rawToken, null);
        } elseif ($rawDecision === 'reject') {
            CouponHelper::sendInvitationNotification($pdo, 'offer_rejected', $updatedInv, $rawToken, null);
        }
    }

    Response::ok([
        'status' => $nextStatus,
        'decision' => $rawDecision,
    ], $rawDecision === 'accept'
        ? 'Your admission application and coupon offer have been submitted (Pending Enrolment Confirmation).'
        : 'Your admission application has been submitted cleanly.');
}

Response::error('Unsupported application action.', 422);
