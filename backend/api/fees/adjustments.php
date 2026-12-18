<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    Auth::requireAnyPermission($pdo, ['fees.view', 'fees.discounts', 'fees.reports']);
    if (!SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
        Response::ok(['migration_required' => true, 'items' => []]);
    }

    $sfId = isset($_GET['student_fee_id']) && is_numeric($_GET['student_fee_id']) ? (int)$_GET['student_fee_id'] : 0;
    $status = Validator::cleanString($_GET['status'] ?? '', 30);

    $where = ['1=1'];
    $params = [];
    if ($sfId > 0) {
        $where[] = 'fa.student_fee_id = :sfid';
        $params[':sfid'] = $sfId;
    }
    if (in_array($status, ['Pending', 'Approved', 'Rejected', 'Removed', 'Revoked'], true)) {
        $where[] = 'fa.status = :st';
        $params[':st'] = $status;
    }

    $hasAuditCols = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'revoked_by_admin_id')
        && SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'updated_by_admin_id')
        && SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'removed_by_admin_id');

    $extraSelect = $hasAuditCols
        ? ", upd.full_name AS updated_by_name, rev.full_name AS revoked_by_name, rem.full_name AS removed_by_name"
        : ", NULL AS updated_by_name, NULL AS revoked_by_name, NULL AS removed_by_name";
    $extraJoins = $hasAuditCols
        ? "\n         LEFT JOIN crm_admins upd ON upd.id = fa.updated_by_admin_id\n         LEFT JOIN crm_admins rev ON rev.id = fa.revoked_by_admin_id\n         LEFT JOIN crm_admins rem ON rem.id = fa.removed_by_admin_id"
        : "";

    $stmt = $pdo->prepare(
        "SELECT fa.*, en.admission_number, en.full_name AS student_name, en.course_name,
                req.full_name AS requested_by_name, app.full_name AS approved_by_name{$extraSelect}
         FROM crm_fee_adjustments fa
         INNER JOIN crm_enrolments en ON en.id = fa.enrolment_id
         LEFT JOIN crm_admins req ON req.id = fa.requested_by_admin_id
         LEFT JOIN crm_admins app ON app.id = fa.approved_by_admin_id{$extraJoins}
         WHERE " . implode(' AND ', $where) . "
         ORDER BY CASE WHEN fa.status = 'Pending' THEN 0 WHEN fa.status = 'Approved' THEN 1 ELSE 2 END ASC, fa.created_at DESC
         LIMIT 200"
    );
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$r) {
        $r['source_type'] = $r['source_type'] ?? FeeHelper::classifyAdjustmentSource($r);
        $r['calculation_mode'] = $r['calculation_mode'] ?? (($r['adjustment_type'] ?? '') === 'Percentage Discount' ? 'Percentage' : 'Fixed');
        $r['revoke_reason_clean'] = CouponHelper::formatCleanReason($r['revoke_reason'] ?? null);
    }
    unset($r);

    Response::ok(['migration_required' => false, 'items' => $rows]);
}

Security::verifyCsrfToken();
$actor = Auth::requirePermission($pdo, 'fees.discounts');
if (Auth::isReadOnlyRole($actor)) {
    Response::error('Read-Only accounts cannot request, edit, or revoke fee adjustments.', 403);
}
SchemaCompat::requireTable($pdo, 'crm_fee_adjustments', 'Fee Adjustments', 'v2026_12_16_0008');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'request', 30);

$hasModeCol = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'calculation_mode');
$hasSrcCol = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'source_type');
$hasUpdCols = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'updated_by_admin_id');
$hasRemCols = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'removed_by_admin_id');
$hasRevCols = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'revoked_by_admin_id');

// Helper: verify paid floor & course discount cap for a pending/new discount change
$assertAdjustmentConstraints = static function (PDO $db, array $sf, array $actorUser, float $projectedTotalDiscount, float $projectedFinalPayable): void {
    $gross = FeeHelper::roundMoney(
        (float)$sf['course_fee'] + (float)$sf['registration_fee'] + (float)$sf['admission_fee'] + (float)$sf['additional_charges']
    );
    if ($projectedTotalDiscount > $gross + 0.01) {
        Response::error('Combined scholarship, coupon, and manual discounts cannot exceed gross fee amount.', 422);
    }

    $structure = FeeHelper::resolveCourseStructure($db, !empty($sf['course_id']) ? (int)$sf['course_id'] : null);
    if ($structure && ($actorUser['role_slug'] ?? '') !== 'super_admin') {
        if ((int)($structure['discount_eligible'] ?? 1) === 0) {
            Response::error('Discounts are disabled for this course fee structure.', 422);
        }
        $maxPct = (float)($structure['max_discount_percent'] ?? 100);
        if ($gross > 0 && ($projectedTotalDiscount / $gross) * 100 > $maxPct + 0.01) {
            Response::error(sprintf('Total discount exceeds maximum allowed %.1f%% for this course.', $maxPct), 422);
        }
    }

    $paidStmt = $db->prepare(
        "SELECT COALESCE(SUM(amount), 0) FROM crm_payments WHERE student_fee_id = :sfid AND verification_status = 'Verified' AND is_reversed = 0"
    );
    $paidStmt->execute([':sfid' => (int)$sf['id']]);
    $grossPaid = FeeHelper::roundMoney((float)$paidStmt->fetchColumn());
    $refStmt = $db->prepare("SELECT COALESCE(SUM(amount), 0) FROM crm_refunds WHERE student_fee_id = :sfid AND status = 'Processed'");
    $refStmt->execute([':sfid' => (int)$sf['id']]);
    $refunded = FeeHelper::roundMoney((float)$refStmt->fetchColumn());
    $netPaid = max(0.0, FeeHelper::roundMoney($grossPaid - $refunded));

    if ($projectedFinalPayable + 0.01 < $netPaid) {
        Response::error(
            sprintf(
                'Adjusted Final Payable (₹%.2f) cannot be lower than net verified payments already collected (₹%.2f). Process a refund first if needed.',
                $projectedFinalPayable,
                $netPaid
            ),
            422
        );
    }
};

$syncAndRecalculate = static function (PDO $db, int $studentFeeId, string $note): array {
    $summary = FeeHelper::recalculateStudentFee($db, $studentFeeId);
    FeeHelper::syncInstallmentsToRemainingBalance($db, $studentFeeId, $note);
    return FeeHelper::recalculateStudentFee($db, $studentFeeId);
};

// 1. Approve or Reject a Pending adjustment
if ($action === 'approve' || $action === 'reject') {
    $adjId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($adjId <= 0) {
        Response::error('Valid adjustment id is required.', 422);
    }

    $stmt = $pdo->prepare("SELECT * FROM crm_fee_adjustments WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $adjId]);
    $adj = $stmt->fetch();
    if (!$adj) {
        Response::error('Adjustment request not found.', 404);
    }
    if ($adj['status'] !== 'Pending') {
        Response::error('This adjustment request has already been processed.', 409);
    }

    $pdo->beginTransaction();
    try {
        if ($action === 'reject') {
            $pdo->prepare(
                "UPDATE crm_fee_adjustments SET status = 'Rejected', approved_by_admin_id = :aid, approved_at = NOW() WHERE id = :id"
            )->execute([':aid' => (int)$actor['id'], ':id' => $adjId]);
            Auth::auditLog($pdo, (int)$actor['id'], 'discounts', 'adjustment_rejected', (int)$adj['student_fee_id'], $adj, ['status' => 'Rejected']);
            $summary = FeeHelper::recalculateStudentFee($pdo, (int)$adj['student_fee_id']);
        } else {
            $sfStmt = $pdo->prepare(
                "SELECT sf.*, en.course_id, en.enrolment_status
                 FROM crm_student_fees sf
                 INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
                 WHERE sf.id = :id LIMIT 1 FOR UPDATE"
            );
            $sfStmt->execute([':id' => (int)$adj['student_fee_id']]);
            $sf = $sfStmt->fetch();
            if (!$sf) {
                $pdo->rollBack();
                Response::error('Student fee account not found.', 404);
            }

            $curBreakdown = FeeHelper::resolveDiscountsBreakdownInTx($pdo, $sf);
            $projectedTotalDisc = FeeHelper::roundMoney((float)$curBreakdown['discount_amount'] + (float)$adj['calculated_amount']);
            $projCalc = FeeHelper::computeBreakdown(
                (float)$sf['course_fee'],
                (float)$sf['registration_fee'],
                (float)$sf['admission_fee'],
                (float)$sf['additional_charges'],
                $projectedTotalDisc,
                (float)$sf['tax_percent']
            );
            $assertAdjustmentConstraints($pdo, $sf, $actor, $projectedTotalDisc, (float)$projCalc['final_payable']);

            $pdo->prepare(
                "UPDATE crm_fee_adjustments SET status = 'Approved', approved_by_admin_id = :aid, approved_at = NOW() WHERE id = :id"
            )->execute([':aid' => (int)$actor['id'], ':id' => $adjId]);
            $summary = $syncAndRecalculate($pdo, (int)$adj['student_fee_id'], 'Approved fee adjustment #' . $adjId);

            Auth::auditLog($pdo, (int)$actor['id'], 'discounts', 'adjustment_approved', (int)$adj['student_fee_id'], [
                'discount_amount' => $curBreakdown['discount_amount'],
                'final_payable' => $curBreakdown['final_payable'],
            ], [
                'adjustment_id' => $adjId,
                'added_discount' => $adj['calculated_amount'],
                'new_discount_total' => $summary['discount_amount'] ?? $projectedTotalDisc,
                'summary' => $summary,
            ], (string)$adj['reason']);
        }
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['id' => $adjId, 'summary' => $summary], $action === 'approve' ? 'Discount approved and fee updated.' : 'Discount request rejected.');
}

// 2. Edit a Pending or Approved non-coupon adjustment (e.g. Scholarship Fixed or %)
if ($action === 'edit') {
    $adjId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($adjId <= 0) {
        Response::error('Valid adjustment id is required.', 422);
    }

    $stmt = $pdo->prepare("SELECT * FROM crm_fee_adjustments WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $adjId]);
    $adj = $stmt->fetch();
    if (!$adj) {
        Response::error('Discount/scholarship adjustment not found.', 404);
    }
    if (!in_array((string)$adj['status'], ['Pending', 'Approved'], true)) {
        Response::error("Only Pending or Approved adjustments can be edited (current status: {$adj['status']}).", 409);
    }
    if (FeeHelper::classifyAdjustmentSource($adj) === 'coupon') {
        Response::error('Coupon discounts are controlled from the Coupons / Offers tab and cannot be edited here.', 422);
    }

    $newType = Validator::cleanString((string)($body['adjustment_type'] ?? $adj['adjustment_type']), 40);
    if (!in_array($newType, ['Fixed Discount', 'Percentage Discount', 'Scholarship', 'Concession'], true)) {
        Response::error('Invalid adjustment type.', 422);
    }
    $newMode = Validator::cleanString(
        (string)($body['calculation_mode'] ?? ($newType === 'Percentage Discount' ? 'Percentage' : ($adj['calculation_mode'] ?? 'Fixed'))),
        20
    );
    if (!in_array($newMode, ['Fixed', 'Percentage'], true)) {
        $newMode = $newType === 'Percentage Discount' ? 'Percentage' : 'Fixed';
    }
    if ($newType === 'Percentage Discount') {
        $newMode = 'Percentage';
    }

    $newInputVal = isset($body['input_value']) && is_numeric($body['input_value'])
        ? FeeHelper::roundMoney((float)$body['input_value'])
        : FeeHelper::roundMoney((float)$adj['input_value']);
    $newReason = array_key_exists('reason', $body)
        ? Validator::cleanString((string)$body['reason'], 500)
        : (string)$adj['reason'];

    if ($newInputVal <= 0 || $newReason === '') {
        Response::error('Positive discount/scholarship value and reason are required.', 422);
    }
    if ($newMode === 'Percentage' && $newInputVal > 100) {
        Response::error('Percentage value cannot exceed 100%.', 422);
    }

    $pdo->beginTransaction();
    try {
        $sfStmt = $pdo->prepare(
            "SELECT sf.*, en.course_id, en.enrolment_status
             FROM crm_student_fees sf
             INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
             WHERE sf.id = :id LIMIT 1 FOR UPDATE"
        );
        $sfStmt->execute([':id' => (int)$adj['student_fee_id']]);
        $sf = $sfStmt->fetch();
        if (!$sf) {
            $pdo->rollBack();
            Response::error('Student fee account not found.', 404);
        }

        $gross = FeeHelper::roundMoney(
            (float)$sf['course_fee'] + (float)$sf['registration_fee'] + (float)$sf['admission_fee'] + (float)$sf['additional_charges']
        );
        $newCalculated = $newMode === 'Percentage'
            ? FeeHelper::roundMoney($gross * (min(100.0, $newInputVal) / 100.0))
            : $newInputVal;

        $curBreakdown = FeeHelper::resolveDiscountsBreakdownInTx($pdo, $sf);
        $baseWithoutSelf = (string)$adj['status'] === 'Approved'
            ? max(0.0, FeeHelper::roundMoney((float)$curBreakdown['discount_amount'] - (float)$adj['calculated_amount']))
            : (float)$curBreakdown['discount_amount'];
        $projectedTotalDisc = FeeHelper::roundMoney($baseWithoutSelf + $newCalculated);
        $projCalc = FeeHelper::computeBreakdown(
            (float)$sf['course_fee'],
            (float)$sf['registration_fee'],
            (float)$sf['admission_fee'],
            (float)$sf['additional_charges'],
            $projectedTotalDisc,
            (float)$sf['tax_percent']
        );
        $assertAdjustmentConstraints($pdo, $sf, $actor, $projectedTotalDisc, (float)$projCalc['final_payable']);

        $newSrcType = $newType === 'Scholarship' ? 'scholarship' : 'manual';
        $sets = ['adjustment_type = :typ', 'input_value = :iv', 'calculated_amount = :ca', 'reason = :rsn'];
        $params = [
            ':typ' => $newType,
            ':iv' => $newInputVal,
            ':ca' => $newCalculated,
            ':rsn' => $newReason,
            ':id' => $adjId,
        ];
        if ($hasModeCol) {
            $sets[] = 'calculation_mode = :cmode';
            $params[':cmode'] = $newMode;
        }
        if ($hasSrcCol) {
            $sets[] = 'source_type = :stype';
            $params[':stype'] = $newSrcType;
        }
        if ($hasUpdCols) {
            $sets[] = 'updated_by_admin_id = :uaid';
            $sets[] = 'updated_at = NOW()';
            $params[':uaid'] = (int)$actor['id'];
        }

        $pdo->prepare("UPDATE crm_fee_adjustments SET " . implode(', ', $sets) . " WHERE id = :id")
            ->execute($params);

        $summary = (string)$adj['status'] === 'Approved'
            ? $syncAndRecalculate($pdo, (int)$sf['id'], 'Updated discount/scholarship adjustment #' . $adjId)
            : FeeHelper::recalculateStudentFee($pdo, (int)$sf['id']);

        Auth::auditLog($pdo, (int)$actor['id'], 'discounts', 'adjustment_edited', (int)$sf['id'], [
            'adjustment_id' => $adjId,
            'input_value' => $adj['input_value'],
            'calculated_amount' => $adj['calculated_amount'],
            'reason' => $adj['reason'],
        ], [
            'adjustment_id' => $adjId,
            'adjustment_type' => $newType,
            'calculation_mode' => $newMode,
            'input_value' => $newInputVal,
            'calculated_amount' => $newCalculated,
            'summary' => $summary,
        ], $newReason);

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['id' => $adjId, 'summary' => $summary], 'Discount / scholarship updated and student fee recalculated.');
}

// 3. Remove Pending (unapplied) adjustment -> status = 'Removed'
if ($action === 'remove') {
    $adjId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($adjId <= 0) {
        Response::error('Valid adjustment id is required.', 422);
    }

    $stmt = $pdo->prepare("SELECT * FROM crm_fee_adjustments WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $adjId]);
    $adj = $stmt->fetch();
    if (!$adj) {
        Response::error('Adjustment record not found.', 404);
    }
    if (FeeHelper::classifyAdjustmentSource($adj) === 'coupon') {
        Response::error('Coupon discounts must be removed from the Student Offers tab.', 422);
    }
    if ((string)$adj['status'] !== 'Pending') {
        Response::error('Only Pending (unapplied) adjustments can be removed. Use Revoke for an already Approved adjustment.', 409);
    }

    $safeRemSt = FeeHelper::hasEnumValue($pdo, 'crm_fee_adjustments', 'status', 'Removed') ? 'Removed' : 'Rejected';
    $pdo->beginTransaction();
    try {
        $sets = ['status = :st'];
        $params = [':st' => $safeRemSt, ':id' => $adjId];
        if ($hasRemCols) {
            $sets[] = 'removed_by_admin_id = :raid';
            $sets[] = 'removed_at = NOW()';
            $params[':raid'] = (int)$actor['id'];
        }
        $pdo->prepare("UPDATE crm_fee_adjustments SET " . implode(', ', $sets) . " WHERE id = :id")
            ->execute($params);

        $summary = FeeHelper::recalculateStudentFee($pdo, (int)$adj['student_fee_id']);
        Auth::auditLog($pdo, (int)$actor['id'], 'discounts', 'adjustment_removed', (int)$adj['student_fee_id'], [
            'adjustment_id' => $adjId,
            'status' => $adj['status'],
        ], ['adjustment_id' => $adjId, 'status' => $safeRemSt, 'summary' => $summary]);

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['id' => $adjId, 'status' => $safeRemSt, 'summary' => $summary], 'Pending adjustment removed cleanly.');
}

// 4. Revoke an Approved scholarship/manual discount -> status = 'Revoked' (preserves valid applied coupons!)
if ($action === 'revoke') {
    $adjId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($adjId <= 0) {
        Response::error('Valid adjustment id is required.', 422);
    }
    try {
        $reason = CouponHelper::validateMeaningfulReason((string)($body['reason'] ?? ''), 'revocation');
    } catch (\RuntimeException $re) {
        Response::error($re->getMessage(), 422);
    }

    $stmt = $pdo->prepare("SELECT * FROM crm_fee_adjustments WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $adjId]);
    $adj = $stmt->fetch();
    if (!$adj) {
        Response::error('Adjustment record not found.', 404);
    }
    if (FeeHelper::classifyAdjustmentSource($adj) === 'coupon') {
        Response::error('Coupon discounts must be revoked or reversed from the Coupons / Student Offers section.', 422);
    }
    if ((string)$adj['status'] !== 'Approved') {
        Response::error('Only Approved adjustments can be revoked.', 409);
    }

    $safeRevSt = FeeHelper::hasEnumValue($pdo, 'crm_fee_adjustments', 'status', 'Revoked') ? 'Revoked' : 'Rejected';
    $pdo->beginTransaction();
    try {
        $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :sfid LIMIT 1 FOR UPDATE");
        $sfStmt->execute([':sfid' => (int)$adj['student_fee_id']]);
        $sf = $sfStmt->fetch();
        if (!$sf) {
            $pdo->rollBack();
            Response::error('Student fee account not found.', 404);
        }

        $sets = ['status = :st'];
        $params = [':st' => $safeRevSt, ':id' => $adjId];
        if ($hasRevCols) {
            $sets[] = 'revoked_by_admin_id = :raid';
            $sets[] = 'revoked_at = NOW()';
            $sets[] = 'revoke_reason = :rrsn';
            $params[':raid'] = (int)$actor['id'];
            $params[':rrsn'] = $reason;
        }
        $pdo->prepare("UPDATE crm_fee_adjustments SET " . implode(', ', $sets) . " WHERE id = :id")
            ->execute($params);

        $summary = $syncAndRecalculate($pdo, (int)$sf['id'], "Revoked {$adj['adjustment_type']} #{$adjId}: {$reason}");

        Auth::auditLog($pdo, (int)$actor['id'], 'discounts', 'adjustment_revoked', (int)$sf['id'], [
            'adjustment_id' => $adjId,
            'status' => $adj['status'],
            'calculated_amount' => $adj['calculated_amount'],
            'final_payable' => $sf['final_payable'],
        ], [
            'adjustment_id' => $adjId,
            'status' => $safeRevSt,
            'summary' => $summary,
        ], $reason);

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['id' => $adjId, 'status' => $safeRevSt, 'summary' => $summary], "{$adj['adjustment_type']} revoked and student fee balance updated.");
}

if ($action !== 'request') {
    Response::error('Unsupported fee adjustment action.', 422);
}

// 5. Create new adjustment request (or direct apply if auto_approve=true and role permitted)
$studentFeeId = isset($body['student_fee_id']) && is_numeric($body['student_fee_id']) ? (int)$body['student_fee_id'] : 0;
$type = Validator::cleanString($body['adjustment_type'] ?? 'Fixed Discount', 40);
$calcMode = Validator::cleanString((string)($body['calculation_mode'] ?? ($type === 'Percentage Discount' ? 'Percentage' : 'Fixed')), 20);
$inputVal = isset($body['input_value']) && is_numeric($body['input_value']) ? FeeHelper::roundMoney((float)$body['input_value']) : 0.0;
$reason = Validator::cleanString($body['reason'] ?? '', 500);
$autoApprove = !empty($body['auto_approve']);

if (!in_array($calcMode, ['Fixed', 'Percentage'], true)) {
    $calcMode = $type === 'Percentage Discount' ? 'Percentage' : 'Fixed';
}
if ($type === 'Percentage Discount') {
    $calcMode = 'Percentage';
}

if ($studentFeeId <= 0 || $inputVal <= 0 || $reason === '') {
    Response::error('student_fee_id, positive value, and reason are required.', 422);
}
if (!in_array($type, ['Fixed Discount', 'Percentage Discount', 'Scholarship', 'Concession'], true)) {
    Response::error('Invalid adjustment type.', 422);
}
if ($calcMode === 'Percentage' && $inputVal > 100) {
    Response::error('Percentage discount cannot exceed 100%.', 422);
}

$pdo->beginTransaction();
try {
    $sfStmt = $pdo->prepare(
        "SELECT sf.*, en.course_id, en.enrolment_status
         FROM crm_student_fees sf
         INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
         WHERE sf.id = :id LIMIT 1 FOR UPDATE"
    );
    $sfStmt->execute([':id' => $studentFeeId]);
    $sf = $sfStmt->fetch();
    if (!$sf) {
        $pdo->rollBack();
        Response::error('Student fee account not found.', 404);
    }
    if ($sf['fee_status'] === 'Cancelled') {
        $pdo->rollBack();
        Response::error('Cannot apply discounts to a cancelled fee account.', 422);
    }

    $gross = FeeHelper::roundMoney(
        (float)$sf['course_fee'] + (float)$sf['registration_fee'] + (float)$sf['admission_fee'] + (float)$sf['additional_charges']
    );
    $calculated = $calcMode === 'Percentage'
        ? FeeHelper::roundMoney($gross * (min(100.0, $inputVal) / 100.0))
        : $inputVal;

    $curBreakdown = FeeHelper::resolveDiscountsBreakdownInTx($pdo, $sf);
    $currentDiscount = (float)$curBreakdown['discount_amount'];
    $newTotalDiscount = FeeHelper::roundMoney($currentDiscount + $calculated);
    $projCalc = FeeHelper::computeBreakdown(
        (float)$sf['course_fee'],
        (float)$sf['registration_fee'],
        (float)$sf['admission_fee'],
        (float)$sf['additional_charges'],
        $newTotalDiscount,
        (float)$sf['tax_percent']
    );
    $assertAdjustmentConstraints($pdo, $sf, $actor, $newTotalDiscount, (float)$projCalc['final_payable']);

    $status = $autoApprove ? 'Approved' : 'Pending';
    $sourceType = $type === 'Scholarship' ? 'scholarship' : 'manual';

    $cols = [
        'student_fee_id', 'enrolment_id', 'adjustment_type', 'input_value', 'calculated_amount',
        'reason', 'status', 'requested_by_admin_id', 'approved_by_admin_id', 'approved_at'
    ];
    $vals = [
        ':sfid', ':enid', ':typ', ':iv', ':ca',
        ':rsn', ':st', ':req', ':app', ':adat'
    ];
    $execParams = [
        ':sfid' => $studentFeeId,
        ':enid' => (int)$sf['enrolment_id'],
        ':typ' => $type,
        ':iv' => $inputVal,
        ':ca' => $calculated,
        ':rsn' => $reason,
        ':st' => $status,
        ':req' => (int)$actor['id'],
        ':app' => $autoApprove ? (int)$actor['id'] : null,
        ':adat' => $autoApprove ? date('Y-m-d H:i:s') : null,
    ];
    if ($hasModeCol) {
        $cols[] = 'calculation_mode';
        $vals[] = ':cmode';
        $execParams[':cmode'] = $calcMode;
    }
    if ($hasSrcCol) {
        $cols[] = 'source_type';
        $vals[] = ':stype';
        $execParams[':stype'] = $sourceType;
    }

    $ins = $pdo->prepare(
        "INSERT INTO crm_fee_adjustments (" . implode(', ', $cols) . ") VALUES (" . implode(', ', $vals) . ")"
    );
    $ins->execute($execParams);
    $adjId = (int)$pdo->lastInsertId();

    $summary = $autoApprove
        ? $syncAndRecalculate($pdo, $studentFeeId, "Applied {$type} #{$adjId}")
        : FeeHelper::recalculateStudentFee($pdo, $studentFeeId);

    Auth::auditLog($pdo, (int)$actor['id'], 'discounts', $autoApprove ? 'adjustment_applied' : 'adjustment_requested', $studentFeeId, [
        'discount_amount' => $currentDiscount,
    ], [
        'adjustment_id' => $adjId,
        'adjustment_type' => $type,
        'calculation_mode' => $calcMode,
        'calculated_amount' => $calculated,
        'status' => $status,
        'summary' => $summary,
    ], $reason);

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['id' => $adjId, 'status' => $status, 'summary' => $summary], $autoApprove ? 'Discount applied to student fee.' : 'Discount submitted for approval.', 201);
