<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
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
    if (in_array($status, ['Pending', 'Approved', 'Rejected'], true)) {
        $where[] = 'fa.status = :st';
        $params[':st'] = $status;
    }

    $stmt = $pdo->prepare(
        "SELECT fa.*, en.admission_number, en.full_name AS student_name, en.course_name,
                req.full_name AS requested_by_name, app.full_name AS approved_by_name
         FROM crm_fee_adjustments fa
         INNER JOIN crm_enrolments en ON en.id = fa.enrolment_id
         LEFT JOIN crm_admins req ON req.id = fa.requested_by_admin_id
         LEFT JOIN crm_admins app ON app.id = fa.approved_by_admin_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY CASE WHEN fa.status = 'Pending' THEN 0 ELSE 1 END ASC, fa.created_at DESC
         LIMIT 200"
    );
    $stmt->execute($params);
    Response::ok(['migration_required' => false, 'items' => $stmt->fetchAll()]);
}

Security::verifyCsrfToken();
$actor = Auth::requirePermission($pdo, 'fees.discounts');
if (Auth::isReadOnlyRole($actor)) {
    Response::error('Read-Only accounts cannot request or approve fee adjustments.', 403);
}
SchemaCompat::requireTable($pdo, 'crm_fee_adjustments', 'Fee Adjustments', 'v2026_12_16_0008');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'request', 30);

// Helper to sync approved discount total onto crm_student_fees
$recomputeWithDiscount = static function (PDO $db, int $studentFeeId, float $newDiscount): array {
    $sfStmt = $db->prepare("SELECT * FROM crm_student_fees WHERE id = :id FOR UPDATE");
    $sfStmt->execute([':id' => $studentFeeId]);
    $sf = $sfStmt->fetch();
    if (!$sf) {
        Response::error('Student fee account not found.', 404);
    }
    $calc = FeeHelper::computeBreakdown(
        (float)$sf['course_fee'],
        (float)$sf['registration_fee'],
        (float)$sf['admission_fee'],
        (float)$sf['additional_charges'],
        $newDiscount,
        (float)$sf['tax_percent']
    );
    $db->prepare(
        "UPDATE crm_student_fees SET discount_amount = :disc, tax_amount = :ta, final_payable = :fp WHERE id = :id"
    )->execute([
        ':disc' => $calc['discount_amount'],
        ':ta' => $calc['tax_amount'],
        ':fp' => $calc['final_payable'],
        ':id' => $studentFeeId,
    ]);
    return FeeHelper::recalculateStudentFee($db, $studentFeeId);
};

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
            $summary = null;
        } else {
            $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :id FOR UPDATE");
            $sfStmt->execute([':id' => (int)$adj['student_fee_id']]);
            $sf = $sfStmt->fetch();
            if (!$sf) {
                $pdo->rollBack();
                Response::error('Student fee account not found.', 404);
            }
            $gross = FeeHelper::roundMoney(
                (float)$sf['course_fee'] + (float)$sf['registration_fee'] + (float)$sf['admission_fee'] + (float)$sf['additional_charges']
            );
            $newDiscount = min($gross, FeeHelper::roundMoney((float)$sf['discount_amount'] + (float)$adj['calculated_amount']));

            $pdo->prepare(
                "UPDATE crm_fee_adjustments SET status = 'Approved', approved_by_admin_id = :aid, approved_at = NOW() WHERE id = :id"
            )->execute([':aid' => (int)$actor['id'], ':id' => $adjId]);
            $summary = $recomputeWithDiscount($pdo, (int)$adj['student_fee_id'], $newDiscount);

            Auth::auditLog($pdo, (int)$actor['id'], 'discounts', 'adjustment_approved', (int)$adj['student_fee_id'], [
                'discount_amount' => $sf['discount_amount'],
                'final_payable' => $sf['final_payable'],
            ], [
                'adjustment_id' => $adjId,
                'added_discount' => $adj['calculated_amount'],
                'new_discount_total' => $newDiscount,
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

// Create new adjustment request (or direct apply if auto_approve=true and role permitted)
$studentFeeId = isset($body['student_fee_id']) && is_numeric($body['student_fee_id']) ? (int)$body['student_fee_id'] : 0;
$type = Validator::cleanString($body['adjustment_type'] ?? 'Fixed Discount', 40);
$inputVal = isset($body['input_value']) && is_numeric($body['input_value']) ? FeeHelper::roundMoney((float)$body['input_value']) : 0.0;
$reason = Validator::cleanString($body['reason'] ?? '', 500);
$autoApprove = !empty($body['auto_approve']);

if ($studentFeeId <= 0 || $inputVal <= 0 || $reason === '') {
    Response::error('student_fee_id, positive value, and reason are required.', 422);
}
if (!in_array($type, ['Fixed Discount', 'Percentage Discount', 'Scholarship', 'Concession'], true)) {
    Response::error('Invalid adjustment type.', 422);
}

$sfStmt = $pdo->prepare(
    "SELECT sf.*, en.course_id, en.enrolment_status
     FROM crm_student_fees sf
     INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
     WHERE sf.id = :id LIMIT 1"
);
$sfStmt->execute([':id' => $studentFeeId]);
$sf = $sfStmt->fetch();
if (!$sf) {
    Response::error('Student fee account not found.', 404);
}
if ($sf['fee_status'] === 'Cancelled') {
    Response::error('Cannot apply discounts to a cancelled fee account.', 422);
}

$gross = FeeHelper::roundMoney(
    (float)$sf['course_fee'] + (float)$sf['registration_fee'] + (float)$sf['admission_fee'] + (float)$sf['additional_charges']
);
$calculated = $type === 'Percentage Discount'
    ? FeeHelper::roundMoney($gross * (min(100.0, $inputVal) / 100.0))
    : $inputVal;

$currentDiscount = (float)$sf['discount_amount'];
$newTotalDiscount = FeeHelper::roundMoney($currentDiscount + $calculated);

if ($newTotalDiscount > $gross) {
    Response::error('Total discount cannot exceed gross fee amount.', 422);
}

$structure = FeeHelper::resolveCourseStructure($pdo, $sf['course_id'] ? (int)$sf['course_id'] : null);
if ($structure && ($actor['role_slug'] ?? '') !== 'super_admin') {
    if ((int)($structure['discount_eligible'] ?? 1) === 0) {
        Response::error('Discounts are disabled for this course fee structure.', 422);
    }
    $maxPct = (float)($structure['max_discount_percent'] ?? 100);
    if ($gross > 0 && ($newTotalDiscount / $gross) * 100 > $maxPct + 0.01) {
        Response::error(sprintf('Total discount exceeds maximum allowed %.1f%% for this course.', $maxPct), 422);
    }
}

$pdo->beginTransaction();
try {
    $status = $autoApprove ? 'Approved' : 'Pending';
    $ins = $pdo->prepare(
        "INSERT INTO crm_fee_adjustments (
            student_fee_id, enrolment_id, adjustment_type, input_value, calculated_amount,
            reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
         ) VALUES (
            :sfid, :enid, :typ, :iv, :ca,
            :rsn, :st, :req, :app, :adat
         )"
    );
    $ins->execute([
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
    ]);
    $adjId = (int)$pdo->lastInsertId();

    $summary = null;
    if ($autoApprove) {
        $summary = $recomputeWithDiscount($pdo, $studentFeeId, $newTotalDiscount);
    }

    Auth::auditLog($pdo, (int)$actor['id'], 'discounts', $autoApprove ? 'adjustment_applied' : 'adjustment_requested', $studentFeeId, [
        'discount_amount' => $currentDiscount,
    ], [
        'adjustment_id' => $adjId,
        'adjustment_type' => $type,
        'calculated_amount' => $calculated,
        'status' => $status,
    ], $reason);

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['id' => $adjId, 'status' => $status, 'summary' => $summary], $autoApprove ? 'Discount applied to student fee.' : 'Discount submitted for approval.', 201);
