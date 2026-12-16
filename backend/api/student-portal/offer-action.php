<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\FeeHelper;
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
$decision = strtolower(Validator::cleanString((string)($body['decision'] ?? ''), 20));
$reason = Validator::cleanString((string)($body['reason'] ?? ''), 500);

if (!in_array($decision, ['accept', 'reject'], true)) {
    Response::error('Invalid offer response action.', 422);
}

try {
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

    $pdo->beginTransaction();
    try {
        $aStmt = $pdo->prepare(
            "SELECT * FROM crm_coupon_assignments
             WHERE enrolment_id = :enid AND status IN ('Assigned','Viewed')
             ORDER BY id DESC
             LIMIT 1 FOR UPDATE"
        );
        $aStmt->execute([':enid' => $enrolmentId]);
        $assignment = $aStmt->fetch();
        if (!$assignment) {
            $pdo->rollBack();
            Response::error('No pending offer is available to respond to for this registration.', 404);
        }

        $today = date('Y-m-d');
        if (!empty($assignment['expires_at']) && (string)$assignment['expires_at'] < $today) {
            $pdo->prepare("UPDATE crm_coupon_assignments SET status = 'Expired' WHERE id = :id")
                ->execute([':id' => (int)$assignment['id']]);
            $pdo->commit();
            Response::error('This admission offer expired on ' . $assignment['expires_at'] . '.', 422);
        }

        $ip = Security::clientIp();
        $ua = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);

        if ($decision === 'accept') {
            // IMPORTANT: Student acceptance marks 'Accepted' (NOT 'Redeemed').
            // Final 'Redeemed' status and usage_count increment occur ONLY upon confirmed enrolment.
            $pdo->prepare(
                "UPDATE crm_coupon_assignments
                 SET status = 'Accepted',
                     accepted_at = COALESCE(accepted_at, NOW()),
                     student_response_ip = :ip,
                     student_response_ua = :ua
                 WHERE id = :id"
            )->execute([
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
                "Student accepted assigned offer {$assignment['coupon_code_snapshot']} (₹" . number_format((float)$assignment['discount_amount'], 2) . " off) via Student Portal.",
                ['status' => $assignment['status']],
                ['status' => 'Accepted']
            );
            StudentPortalHelper::logAudit(
                $pdo,
                $enrolmentId,
                'student',
                null,
                'offer_accepted',
                "Accepted special admission offer {$assignment['coupon_code_snapshot']}"
            );
        } else {
            $feeReverted = false;
            if (!empty($assignment['fee_adjustment_applied']) && !empty($assignment['student_fee_id']) && SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
                $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :sfid LIMIT 1 FOR UPDATE");
                $sfStmt->execute([':sfid' => (int)$assignment['student_fee_id']]);
                $sf = $sfStmt->fetch();
                $isUnconfirmedAndUnpaid = $sf
                    && ((float)$sf['total_paid'] <= 0.009)
                    && !in_array((string)$tokenRow['enrolment_status'], CouponHelper::CONFIRMED_ENROLMENT_STATUSES, true);

                if ($isUnconfirmedAndUnpaid) {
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
                            ':id' => (int)$sf['id'],
                        ]);
                    CouponHelper::syncInstallmentsAfterDiscountChangeInTx($pdo, (int)$sf['id']);
                    FeeHelper::recalculateStudentFee($pdo, (int)$sf['id']);
                    $feeReverted = true;
                }
            }

            $pdo->prepare(
                "UPDATE crm_coupon_assignments
                 SET status = 'Rejected',
                     rejected_at = NOW(),
                     rejection_reason = :rsn,
                     student_response_ip = :ip,
                     student_response_ua = :ua,
                     fee_adjustment_applied = :faa
                 WHERE id = :id"
            )->execute([
                ':rsn' => $reason !== '' ? $reason : null,
                ':ip' => $ip,
                ':ua' => $ua,
                ':faa' => $feeReverted ? 0 : (int)$assignment['fee_adjustment_applied'],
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
                ['status' => 'Rejected', 'fee_reverted' => $feeReverted]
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
                $decision === 'accept' ? 'student_offer_accepted' : 'student_offer_rejected',
                sprintf(
                    'Student %s special offer %s via Student Portal',
                    $decision === 'accept' ? 'accepted' : 'declined',
                    $assignment['coupon_code_snapshot']
                )
            );
        }

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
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
        CouponHelper::notifyAdminOfferDecision($pdo, $enRow, $asRow, $decision);
    }

    Response::ok([
        'decision' => $decision,
        'assigned_offer' => CouponHelper::getStudentPortalOffer($pdo, $enrolmentId, false),
    ], $decision === 'accept'
        ? 'Thank you! Your admission offer has been accepted and locked.'
        : 'Your response has been recorded. Admissions staff has been notified.');
} catch (\PDOException $e) {
    Response::logException($e, 'STUDENT_PORTAL_OFFER_DB');
    Response::error('Unable to process your offer response right now. Please retry.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'STUDENT_PORTAL_OFFER');
    Response::error('An internal server error occurred while updating your offer response.', 500);
}
