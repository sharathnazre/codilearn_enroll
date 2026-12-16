<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\EnrolmentHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAuth($pdo);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-Only accounts cannot assign or revoke student offers.', 403);
}

SchemaCompat::requireTable($pdo, 'crm_coupons', 'Coupons & Offers', 'v2026_12_16_0012');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'assign', 30);
$enrolmentId = isset($body['enrolment_id']) && is_numeric($body['enrolment_id']) ? (int)$body['enrolment_id'] : 0;

if ($enrolmentId <= 0) {
    Response::error('Valid enrolment_id is required.', 422);
}

$enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
$enStmt->execute([':id' => $enrolmentId]);
$enrolment = $enStmt->fetch();
if (!$enrolment) {
    Response::error('Student enrolment not found.', 404);
}
if (!EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'edit')) {
    Response::error('You are not authorized to manage offers for this enrolment.', 403);
}

// 1. Send email notification for an already assigned offer
if ($action === 'notify_email') {
    Auth::requirePermission($pdo, 'coupons.assign');
    $assignmentId = isset($body['assignment_id']) && is_numeric($body['assignment_id']) ? (int)$body['assignment_id'] : 0;
    $portalLink = Validator::cleanString((string)($body['portal_link'] ?? ''), 500);

    $aStmt = $pdo->prepare(
        "SELECT * FROM crm_coupon_assignments
         WHERE enrolment_id = :enid" . ($assignmentId > 0 ? " AND id = :aid" : " AND status IN ('Assigned','Viewed','Accepted','Redeemed')") . "
         ORDER BY id DESC LIMIT 1"
    );
    $aParams = [':enid' => $enrolmentId];
    if ($assignmentId > 0) {
        $aParams[':aid'] = $assignmentId;
    }
    $aStmt->execute($aParams);
    $assignment = $aStmt->fetch();
    if (!$assignment) {
        Response::error('No active assigned offer found for this student.', 404);
    }

    $sendRes = CouponHelper::notifyStudentOfferEmail($pdo, $enrolment, $assignment, $portalLink !== '' ? $portalLink : null);
    if (empty($sendRes['sent'])) {
        Response::error((string)($sendRes['error'] ?? 'Failed to send offer email notification.'), 422);
    }

    CouponHelper::logAudit(
        $pdo,
        (int)$assignment['coupon_id'],
        (int)$assignment['id'],
        null,
        $enrolmentId,
        'admin',
        (int)$user['id'],
        'offer_email_sent',
        "Sent offer notification email for {$assignment['coupon_code_snapshot']} to {$enrolment['email']}."
    );

    Response::ok(['sent' => true], 'Offer email notification sent to student.');
}

// 2. Log WhatsApp share for an assigned offer
if ($action === 'log_whatsapp') {
    Auth::requirePermission($pdo, 'coupons.assign');
    $assignmentId = isset($body['assignment_id']) && is_numeric($body['assignment_id']) ? (int)$body['assignment_id'] : 0;
    $aStmt = $pdo->prepare(
        "SELECT * FROM crm_coupon_assignments
         WHERE enrolment_id = :enid" . ($assignmentId > 0 ? " AND id = :aid" : " AND status IN ('Assigned','Viewed','Accepted','Redeemed')") . "
         ORDER BY id DESC LIMIT 1"
    );
    $aParams = [':enid' => $enrolmentId];
    if ($assignmentId > 0) {
        $aParams[':aid'] = $assignmentId;
    }
    $aStmt->execute($aParams);
    $assignment = $aStmt->fetch();
    if (!$assignment) {
        Response::error('No active assigned offer found.', 404);
    }

    if (!empty($enrolment['enquiry_id']) && SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
        $pdo->prepare(
            "INSERT INTO crm_communication_logs (enquiry_id, admin_id, channel, direction, recipient, subject, message_body, status)
             VALUES (:eid, :aid, 'WhatsApp', 'Outbound', :rec, :sub, :msg, 'Logged')"
        )->execute([
            ':eid' => (int)$enrolment['enquiry_id'],
            ':aid' => (int)$user['id'],
            ':rec' => (string)$enrolment['mobile_number'],
            ':sub' => "Admission Offer {$assignment['coupon_code_snapshot']}",
            ':msg' => "Shared special admission offer {$assignment['coupon_code_snapshot']} (₹" . number_format((float)$assignment['discount_amount'], 2) . " off) via WhatsApp.",
        ]);
    }
    CouponHelper::logAudit(
        $pdo,
        (int)$assignment['coupon_id'],
        (int)$assignment['id'],
        null,
        $enrolmentId,
        'admin',
        (int)$user['id'],
        'offer_whatsapp_logged',
        "Logged WhatsApp share of offer {$assignment['coupon_code_snapshot']}."
    );
    Response::ok(['logged' => true], 'WhatsApp offer share logged.');
}

// 3. Revoke an unredeemed assigned offer
if ($action === 'revoke') {
    Auth::requireAnyPermission($pdo, ['coupons.manage', 'coupons.assign']);
    $assignmentId = isset($body['assignment_id']) && is_numeric($body['assignment_id']) ? (int)$body['assignment_id'] : 0;
    $reason = Validator::cleanString((string)($body['reason'] ?? 'Revoked by admissions administrator'), 500);
    if ($assignmentId <= 0) {
        Response::error('Valid assignment_id is required.', 422);
    }

    $pdo->beginTransaction();
    try {
        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments WHERE id = :aid AND enrolment_id = :enid LIMIT 1 FOR UPDATE"
        );
        $aStmt->execute([':aid' => $assignmentId, ':enid' => $enrolmentId]);
        $assignment = $aStmt->fetch();
        if (!$assignment) {
            $pdo->rollBack();
            Response::error('Coupon assignment not found for this enrolment.', 404);
        }
        if ((string)$assignment['status'] === 'Redeemed') {
            $pdo->rollBack();
            Response::error('This coupon has already been redeemed on a confirmed enrolment and cannot be revoked directly.', 409);
        }
        if ((string)$assignment['status'] === 'Revoked') {
            $pdo->rollBack();
            Response::ok(['revoked' => true], 'Offer is already revoked.');
        }

        // Revert fee account discount cleanly if it was applied
        if (!empty($assignment['fee_adjustment_applied']) && !empty($assignment['student_fee_id']) && SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
            $sfId = (int)$assignment['student_fee_id'];
            $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :sfid LIMIT 1 FOR UPDATE");
            $sfStmt->execute([':sfid' => $sfId]);
            $sf = $sfStmt->fetch();
            if ($sf) {
                $newDiscount = max(0.0, FeeHelper::roundMoney((float)$sf['discount_amount'] - (float)$assignment['discount_amount']));
                $calc = FeeHelper::computeBreakdown(
                    (float)$sf['course_fee'],
                    (float)$sf['registration_fee'],
                    (float)$sf['admission_fee'],
                    (float)$sf['additional_charges'],
                    $newDiscount,
                    (float)$sf['tax_percent']
                );
                $pdo->prepare("UPDATE crm_student_fees SET discount_amount = :d, tax_amount = :ta, final_payable = :fp WHERE id = :id")
                    ->execute([
                        ':d' => $calc['discount_amount'],
                        ':ta' => $calc['tax_amount'],
                        ':fp' => $calc['final_payable'],
                        ':id' => $sfId,
                    ]);

                if (SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
                    $pdo->prepare(
                        "INSERT INTO crm_fee_adjustments (
                            student_fee_id, enrolment_id, adjustment_type, input_value, calculated_amount,
                            reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
                         ) VALUES (:sfid, :enid, 'Fixed Discount', :iv, :ca, :rsn, 'Rejected', :req, :app, NOW())"
                    )->execute([
                        ':sfid' => $sfId,
                        ':enid' => $enrolmentId,
                        ':iv' => (float)$assignment['discount_amount'],
                        ':ca' => (float)$assignment['discount_amount'],
                        ':rsn' => "[Coupon Revoked: {$assignment['coupon_code_snapshot']}] {$reason}",
                        ':req' => (int)$user['id'],
                        ':app' => (int)$user['id'],
                    ]);
                }

                CouponHelper::syncInstallmentsAfterDiscountChangeInTx($pdo, $sfId);
                FeeHelper::recalculateStudentFee($pdo, $sfId);
            }
        }

        $pdo->prepare(
            "UPDATE crm_coupon_assignments
             SET status = 'Revoked',
                 revoked_by_admin_id = :aid,
                 revoked_at = NOW(),
                 revoke_reason = :rsn,
                 fee_adjustment_applied = 0
             WHERE id = :id"
        )->execute([
            ':aid' => (int)$user['id'],
            ':rsn' => $reason !== '' ? $reason : 'Revoked by administrator',
            ':id' => $assignmentId,
        ]);

        CouponHelper::logAudit(
            $pdo,
            (int)$assignment['coupon_id'],
            $assignmentId,
            null,
            $enrolmentId,
            'admin',
            (int)$user['id'],
            'revoked',
            "Revoked coupon offer {$assignment['coupon_code_snapshot']} from enrolment #{$enrolmentId}. Reason: {$reason}",
            ['status' => $assignment['status']],
            ['status' => 'Revoked']
        );
        Auth::auditLog($pdo, (int)$user['id'], 'coupons', 'offer_revoked', $assignmentId, ['status' => $assignment['status']], ['status' => 'Revoked', 'reason' => $reason]);

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['revoked' => true, 'offer_bundle' => CouponHelper::getEnrolmentOfferBundle($pdo, $enrolmentId, !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null)], 'Assigned coupon offer revoked and fee balance updated.');
}

// 4. Assign an existing coupon OR create + assign an Individual coupon to an existing enrolment
if ($action !== 'assign') {
    Response::error('Unsupported action.', 422);
}

Auth::requirePermission($pdo, 'coupons.assign');
$couponId = isset($body['coupon_id']) && is_numeric($body['coupon_id']) && (int)$body['coupon_id'] > 0
    ? (int)$body['coupon_id']
    : null;
$inlineIndividual = isset($body['inline_individual_coupon']) && is_array($body['inline_individual_coupon'])
    ? $body['inline_individual_coupon']
    : null;
$customTerms = Validator::cleanString((string)($body['offer_terms'] ?? ''), 1500);
$sendEmail = !empty($body['send_offer_email']);
$portalLink = Validator::cleanString((string)($body['portal_link'] ?? ''), 500);

if ($couponId === null && $inlineIndividual === null) {
    Response::error('Please select a coupon or provide custom individual offer details.', 422);
}
if ($inlineIndividual !== null && !Auth::hasPermission($user, 'coupons.create')) {
    Response::error('You do not have permission (coupons.create) to create custom individual student coupons.', 403);
}

$pdo->beginTransaction();
try {
    $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE enrolment_id = :enid LIMIT 1 FOR UPDATE");
    $sfStmt->execute([':enid' => $enrolmentId]);
    $sf = $sfStmt->fetch();
    if (!$sf) {
        $pdo->rollBack();
        Response::error('No fee account exists for this student enrolment.', 404);
    }

    $grossFee = FeeHelper::roundMoney(
        (float)$sf['course_fee']
        + (float)$sf['registration_fee']
        + (float)$sf['admission_fee']
        + (float)$sf['additional_charges']
    );
    $existingManualDiscount = max(0.0, FeeHelper::roundMoney((float)$sf['discount_amount']));

    if ($couponId !== null) {
        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
        $cStmt->execute([':id' => $couponId]);
        $coupon = $cStmt->fetch();
        if (!$coupon) {
            $pdo->rollBack();
            Response::error('Selected coupon not found.', 404);
        }
        $chk = CouponHelper::validateCouponForEnrolment($pdo, $coupon, [
            'enrolment_id' => $enrolmentId,
            'course_id' => !empty($enrolment['course_id']) ? (int)$enrolment['course_id'] : null,
            'mobile_number' => (string)$enrolment['mobile_number'],
            'email' => (string)($enrolment['email'] ?? ''),
            'enquiry_id' => !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : 0,
            'gross_fee' => $grossFee,
            'manual_discount_amount' => $existingManualDiscount,
        ]);
        if (empty($chk['ok'])) {
            $pdo->rollBack();
            Response::error((string)($chk['error'] ?? 'Coupon is not eligible for this student enrolment.'), 422);
        }
        $couponDiscount = (float)$chk['discount_amount'];
    } else {
        $inName = Validator::cleanString((string)($inlineIndividual['coupon_name'] ?? 'Individual Admission Offer'), 140);
        $inType = Validator::cleanString((string)($inlineIndividual['discount_type'] ?? 'Fixed Amount'), 20);
        $inVal = isset($inlineIndividual['discount_value']) && is_numeric($inlineIndividual['discount_value']) ? (float)$inlineIndividual['discount_value'] : 0.0;
        $inMaxCap = isset($inlineIndividual['max_discount_amount']) && is_numeric($inlineIndividual['max_discount_amount']) && (float)$inlineIndividual['max_discount_amount'] > 0
            ? (float)$inlineIndividual['max_discount_amount']
            : null;
        $inValidUntil = Validator::cleanString((string)($inlineIndividual['valid_until'] ?? ''), 20);
        $inValidUntil = preg_match('/^\d{4}-\d{2}-\d{2}$/', $inValidUntil) ? $inValidUntil : null;
        $inComb = !empty($inlineIndividual['combinable_with_other_discounts']) ? 1 : 0;
        $inTerms = Validator::cleanString((string)($inlineIndividual['terms_conditions'] ?? $customTerms), 1500);
        $inCode = CouponHelper::normalizeCode((string)($inlineIndividual['coupon_code'] ?? ''));

        if (!in_array($inType, CouponHelper::DISCOUNT_TYPES, true) || $inVal <= 0) {
            $pdo->rollBack();
            Response::error('Valid discount_type and positive discount_value are required.', 422);
        }
        if ($inType === 'Percentage' && $inVal > 100) {
            $pdo->rollBack();
            Response::error('Percentage discount cannot exceed 100%.', 422);
        }
        if ($existingManualDiscount > 0.009 && $inComb === 0) {
            $pdo->rollBack();
            Response::error('This student already has an existing discount and this coupon is not combinable.', 422);
        }
        if ($inCode === '') {
            $inCode = CouponHelper::generateUniqueCouponCode($pdo, 'IND');
        } else {
            $dup = $pdo->prepare("SELECT COUNT(*) FROM crm_coupons WHERE coupon_code = :c");
            $dup->execute([':c' => $inCode]);
            if ((int)$dup->fetchColumn() > 0) {
                $pdo->rollBack();
                Response::error("Coupon code {$inCode} already exists.", 409);
            }
        }
        $calcTmp = CouponHelper::calculateDiscountForFee([
            'discount_type' => $inType,
            'discount_value' => $inVal,
            'max_discount_amount' => $inMaxCap,
            'min_eligible_fee' => 0,
        ], $grossFee);
        if (empty($calcTmp['ok'])) {
            $pdo->rollBack();
            Response::error((string)($calcTmp['error'] ?? 'Unable to compute discount.'), 422);
        }
        $couponDiscount = (float)$calcTmp['discount_amount'];

        $pdo->prepare(
            "INSERT INTO crm_coupons (
                coupon_code, coupon_name, category, discount_type, discount_value,
                max_discount_amount, min_eligible_fee, applicable_course_ids_json,
                target_enquiry_id, target_student_mobile, target_student_email,
                valid_from, valid_until, usage_limit, used_count,
                combinable_with_other_discounts, status, terms_conditions, created_by_admin_id
             ) VALUES (
                :code, :name, 'Individual', :dtype, :dval,
                :mcap, 0.00, :courses,
                :teid, :tmob, :temail,
                CURDATE(), :vu, 1, 0,
                :comb, 'Active', :terms, :by_id
             )"
        )->execute([
            ':code' => $inCode,
            ':name' => $inName !== '' ? $inName : 'Individual Admission Offer',
            ':dtype' => $inType,
            ':dval' => $inVal,
            ':mcap' => $inMaxCap,
            ':courses' => !empty($enrolment['course_id']) ? json_encode([(int)$enrolment['course_id']]) : null,
            ':teid' => !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null,
            ':tmob' => Validator::normalizeIndianMobile((string)$enrolment['mobile_number']) ?: (string)$enrolment['mobile_number'],
            ':temail' => !empty($enrolment['email']) ? strtolower((string)$enrolment['email']) : null,
            ':vu' => $inValidUntil,
            ':comb' => $inComb,
            ':terms' => $inTerms !== '' ? $inTerms : null,
            ':by_id' => (int)$user['id'],
        ]);
        $couponId = (int)$pdo->lastInsertId();
    }

    $couponDiscount = min(max(0.0, $grossFee - $existingManualDiscount), $couponDiscount);
    if ($couponDiscount <= 0) {
        $pdo->rollBack();
        Response::error('Calculated coupon discount is zero or fee is already fully discounted.', 422);
    }

    $newTotalDiscount = min($grossFee, FeeHelper::roundMoney($existingManualDiscount + $couponDiscount));
    $calc = FeeHelper::computeBreakdown(
        (float)$sf['course_fee'],
        (float)$sf['registration_fee'],
        (float)$sf['admission_fee'],
        (float)$sf['additional_charges'],
        $newTotalDiscount,
        (float)$sf['tax_percent']
    );

    if ((float)$sf['total_paid'] - (float)$sf['total_refunded'] > $calc['final_payable'] + 0.01) {
        $pdo->rollBack();
        Response::error(
            sprintf(
                'Cannot apply ₹%.2f discount because student has already paid ₹%.2f, which exceeds the discounted final fee (₹%.2f).',
                $couponDiscount,
                (float)$sf['total_paid'] - (float)$sf['total_refunded'],
                $calc['final_payable']
            ),
            422
        );
    }

    $pdo->prepare("UPDATE crm_student_fees SET discount_amount = :d, tax_amount = :ta, final_payable = :fp WHERE id = :id")
        ->execute([
            ':d' => $calc['discount_amount'],
            ':ta' => $calc['tax_amount'],
            ':fp' => $calc['final_payable'],
            ':id' => (int)$sf['id'],
        ]);

    $immediatelyRedeem = in_array((string)$enrolment['enrolment_status'], CouponHelper::CONFIRMED_ENROLMENT_STATUSES, true);
    $assignedResult = CouponHelper::assignCouponInTx(
        $pdo,
        $couponId,
        $enrolmentId,
        (int)$sf['id'],
        !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null,
        [
            'course_fee' => (float)$sf['course_fee'],
            'gross_fee' => $grossFee,
            'final_payable' => $calc['final_payable'],
        ],
        $couponDiscount,
        (int)$user['id'],
        $immediatelyRedeem,
        $customTerms !== '' ? $customTerms : null
    );

    if (SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
        $pdo->prepare(
            "INSERT INTO crm_fee_adjustments (
                student_fee_id, enrolment_id, adjustment_type, input_value, calculated_amount,
                reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
             ) VALUES (:sfid, :enid, 'Fixed Discount', :iv, :ca, :rsn, 'Approved', :req, :app, NOW())"
        )->execute([
            ':sfid' => (int)$sf['id'],
            ':enid' => $enrolmentId,
            ':iv' => $couponDiscount,
            ':ca' => $couponDiscount,
            ':rsn' => "[Coupon: {$assignedResult['coupon_code']}] {$assignedResult['coupon_name']}",
            ':req' => (int)$user['id'],
            ':app' => (int)$user['id'],
        ]);
    }

    CouponHelper::syncInstallmentsAfterDiscountChangeInTx($pdo, (int)$sf['id']);
    $summary = FeeHelper::recalculateStudentFee($pdo, (int)$sf['id']);

    if (!empty($enrolment['enquiry_id'])) {
        Auth::logActivity(
            $pdo,
            (int)$enrolment['enquiry_id'],
            (int)$user['id'],
            'coupon_offer_assigned',
            sprintf('Assigned coupon %s (-₹%.2f) to %s', $assignedResult['coupon_code'], $couponDiscount, $enrolment['admission_number'])
        );
    }

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    if ($e instanceof \RuntimeException) {
        Response::error($e->getMessage(), 422);
    }
    throw $e;
}

if ($sendEmail && SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
    try {
        $aRowStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
        $aRowStmt->execute([':id' => (int)$assignedResult['assignment_id']]);
        if ($aRow = $aRowStmt->fetch()) {
            CouponHelper::notifyStudentOfferEmail($pdo, $enrolment, $aRow, $portalLink !== '' ? $portalLink : null);
        }
    } catch (\Throwable $ignored) {
    }
}

Response::ok([
    'assignment' => $assignedResult,
    'fee_summary' => $summary,
    'offer_bundle' => CouponHelper::getEnrolmentOfferBundle($pdo, $enrolmentId, !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null),
], "Coupon {$assignedResult['coupon_code']} assigned and fee ledger updated.");
