<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\StudentPortalHelper;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
StudentPortalHelper::enforcePublicRateLimit($pdo, 'offer_action', 60, 10);

$body = Security::getJsonBody();
$rawToken = (string)($body['token'] ?? '');
$action = strtolower(Validator::cleanString((string)($body['action'] ?? $body['decision'] ?? ''), 20));
$couponCodeInput = Validator::cleanString((string)($body['coupon_code'] ?? ''), 64);
$reason = Validator::cleanString((string)($body['reason'] ?? ''), 500);
$consentAccepted = array_key_exists('consent_accepted', $body) ? !empty($body['consent_accepted']) : true;

if (!in_array($action, ['apply', 'remove', 'accept', 'reject'], true)) {
    Response::error('Invalid coupon action.', 422);
}

try {
    CouponHelper::ensureManualWorkflowSchema($pdo);
    $resolved = StudentPortalHelper::resolveTokenSession($pdo, $rawToken);
    if (empty($resolved['valid'])) {
        Response::error((string)($resolved['message'] ?? 'This registration link is invalid or expired.'), 403, [
            'reason' => $resolved['reason'] ?? 'invalid',
        ]);
    }

    if (!SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
        Response::error('No special offer is currently active for your admission.', 404);
    }

    $tokenRow = $resolved['token'];
    $enrolmentId = (int)$tokenRow['enrolment_id'];
    $ip = Security::clientIp();
    $ua = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);

    if ($action === 'apply') {
        $pdo->beginTransaction();
        try {
            $appliedRes = CouponHelper::applyEnrolmentCouponInTx($pdo, $enrolmentId, $couponCodeInput, $ip, $ua);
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

        $updatedOffer = CouponHelper::getStudentPortalOffer($pdo, $enrolmentId, false);
        if (!$updatedOffer || empty($updatedOffer['coupon_applied'])) {
            Response::error('Coupon validation succeeded, but the applied discount could not be persisted. Please contact admissions or retry.', 500);
        }
        Response::ok([
            'action' => 'apply',
            'applied' => $appliedRes,
            'assigned_offer' => $updatedOffer,
            'fee_summary' => CouponHelper::getSafePortalFeeSummary($pdo, $enrolmentId, $updatedOffer),
        ], 'Coupon successfully applied. Your final payable amount is ₹' . number_format((float)$updatedOffer['final_payable'], 2) . '.');
    }

    if ($action === 'remove') {
        $pdo->beginTransaction();
        try {
            $removedRes = CouponHelper::removeEnrolmentCouponInTx($pdo, $enrolmentId, $ip, $ua);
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

        $updatedOffer = CouponHelper::getStudentPortalOffer($pdo, $enrolmentId, false);
        Response::ok([
            'action' => 'remove',
            'removed' => $removedRes,
            'assigned_offer' => $updatedOffer,
            'fee_summary' => CouponHelper::getSafePortalFeeSummary($pdo, $enrolmentId, $updatedOffer),
        ], 'Coupon removed. Original payable fee (₹' . number_format((float)$removedRes['original_fee'], 2) . ') restored.');
    }

    $assignment = null;
    $pdo->beginTransaction();
    try {
        $allowedForAction = $action === 'accept'
            ? ['Applied']
            : ['Assigned', 'Viewed', 'Applied', 'Removed'];
        $placeholders = [];
        $params = [':enid' => $enrolmentId];
        foreach ($allowedForAction as $idx => $st) {
            $key = ':st' . $idx;
            $placeholders[] = $key;
            $params[$key] = $st;
        }

        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND status IN (" . implode(',', $placeholders) . ")
             ORDER BY id DESC
             LIMIT 1 FOR UPDATE"
        );
        $aStmt->execute($params);
        $assignment = $aStmt->fetch();
        if (!$assignment) {
            $pdo->rollBack();
            Response::error(
                $action === 'accept'
                    ? 'Please enter your coupon code and click Apply Coupon before confirming the final discounted payable amount.'
                    : 'No active offer is available for your registration.',
                422
            );
        }

        $today = date('Y-m-d');
        if (!empty($assignment['expires_at']) && (string)$assignment['expires_at'] < $today) {
            $pdo->prepare("UPDATE crm_coupon_assignments SET status = 'Expired' WHERE id = :id")
                ->execute([':id' => (int)$assignment['id']]);
            $pdo->commit();
            Response::error('This admission offer expired on ' . $assignment['expires_at'] . '.', 422);
        }

        if ($action === 'accept') {
            if (!$consentAccepted) {
                $pdo->rollBack();
                Response::error('Please check the consent box confirming your final payable fee and offer terms.', 422);
            }

            $isAlreadyConfirmedEnrol = in_array((string)$tokenRow['enrolment_status'], CouponHelper::CONFIRMED_ENROLMENT_STATUSES, true);
            $nextStatus = CouponHelper::resolveSafeAssignmentStatus($pdo, $isAlreadyConfirmedEnrol ? 'Accepted' : 'Pending Enrolment');
            $hasPendingAt = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'pending_enrolment_at');
            $hasAccFinal = SchemaCompat::hasColumn($pdo, 'crm_coupon_assignments', 'accepted_final_fee');

            $setSql = "status = :st, accepted_at = COALESCE(accepted_at, NOW()), student_consent_ip = :ip, student_user_agent = :ua";
            if ($hasPendingAt && !$isAlreadyConfirmedEnrol) {
                $setSql .= ", pending_enrolment_at = COALESCE(pending_enrolment_at, NOW())";
            }
            if ($hasAccFinal) {
                $setSql .= ", accepted_final_fee = 1";
            }

            $pdo->prepare("UPDATE crm_coupon_assignments SET {$setSql} WHERE id = :id")
                ->execute([
                    ':st' => $nextStatus,
                    ':ip' => $ip,
                    ':ua' => $ua,
                    ':id' => (int)$assignment['id'],
                ]);

            CouponHelper::logAudit(
                $pdo,
                (int)$assignment['coupon_id'],
                (int)$assignment['id'],
                null,
                $enrolmentId,
                'student',
                null,
                'offer_accepted',
                sprintf(
                    'Student confirmed final discounted fee (₹%.2f with coupon %s) via Student Portal (%s).',
                    (float)$assignment['final_payable_snapshot'],
                    $assignment['coupon_code_snapshot'],
                    $nextStatus
                ),
                ['status' => $assignment['status']],
                ['status' => $nextStatus]
            );
            StudentPortalHelper::logAudit(
                $pdo,
                $enrolmentId,
                'student',
                null,
                'offer_accepted',
                "Confirmed final fee with coupon {$assignment['coupon_code_snapshot']}"
            );

            // If the enrolment itself is already confirmed, finalize redemption atomically now
            if ($isAlreadyConfirmedEnrol) {
                CouponHelper::onEnrolmentConfirmedInTx($pdo, $enrolmentId, null);
            }
        } else {
            $pdo->prepare(
                "UPDATE crm_coupon_assignments
                 SET status = 'Rejected',
                     discount_amount = 0.00,
                     final_payable_snapshot = original_total_fee,
                     rejected_at = NOW(),
                     rejection_reason = :rsn,
                     student_consent_ip = :ip,
                     student_user_agent = :ua
                 WHERE id = :id"
            )->execute([
                ':rsn' => $reason !== '' ? $reason : null,
                ':ip' => $ip,
                ':ua' => $ua,
                ':id' => (int)$assignment['id'],
            ]);

            CouponHelper::logAudit(
                $pdo,
                (int)$assignment['coupon_id'],
                (int)$assignment['id'],
                null,
                $enrolmentId,
                'student',
                null,
                'offer_rejected',
                "Student declined offer {$assignment['coupon_code_snapshot']} via Student Portal." . ($reason !== '' ? " Reason: {$reason}" : ''),
                ['status' => $assignment['status']],
                ['status' => 'Rejected']
            );
            StudentPortalHelper::logAudit(
                $pdo,
                $enrolmentId,
                'student',
                null,
                'offer_rejected',
                "Declined special admission offer {$assignment['coupon_code_snapshot']}"
            );
        }

        if (!empty($tokenRow['enquiry_id'])) {
            Auth::logActivity(
                $pdo,
                (int)$tokenRow['enquiry_id'],
                null,
                $action === 'accept' ? 'student_offer_accepted' : 'student_offer_rejected',
                sprintf(
                    'Student %s coupon offer %s via Student Portal',
                    $action === 'accept' ? 'confirmed final fee with' : 'declined',
                    $assignment['coupon_code_snapshot']
                )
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

    // Best-effort notify admissions team
    $enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
    $enStmt->execute([':id' => $enrolmentId]);
    $enRow = $enStmt->fetch();
    $asStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
    $asStmt->execute([':id' => (int)$assignment['id']]);
    $asRow = $asStmt->fetch();
    if ($enRow && $asRow) {
        CouponHelper::notifyAdminOfferDecision($pdo, $enRow, $asRow, $action);
    }

    $updatedOffer = CouponHelper::getStudentPortalOffer($pdo, $enrolmentId, false);
    Response::ok([
        'action' => $action,
        'decision' => $action,
        'assigned_offer' => $updatedOffer,
        'fee_summary' => CouponHelper::getSafePortalFeeSummary($pdo, $enrolmentId, $updatedOffer),
    ], $action === 'accept'
        ? 'Your final discounted payable fee has been confirmed cleanly.'
        : 'Your offer response has been recorded.');
} catch (\PDOException $e) {
    Response::logException($e, 'STUDENT_PORTAL_OFFER_DB');
    Response::error('Unable to process your offer response right now. Please retry.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'STUDENT_PORTAL_OFFER');
    Response::error('An internal server error occurred while updating your offer response.', 500);
}
