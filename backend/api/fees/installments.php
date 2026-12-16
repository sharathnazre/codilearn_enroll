<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$actor = Auth::requireAnyPermission($pdo, ['fees.collect', 'fees.configure']);
if (Auth::isReadOnlyRole($actor)) {
    Response::error('Read-Only accounts cannot modify installment schedules.', 403);
}

SchemaCompat::requireTable($pdo, 'crm_fee_installments', 'Fee Installments', 'v2026_12_16_0008');

$body = Security::getJsonBody();
$studentFeeId = isset($body['student_fee_id']) && is_numeric($body['student_fee_id']) ? (int)$body['student_fee_id'] : 0;
$plan = Validator::cleanString($body['installment_plan'] ?? 'Custom', 40);
$installments = isset($body['installments']) && is_array($body['installments']) ? $body['installments'] : [];
$autoCount = isset($body['count']) && is_numeric($body['count']) ? (int)$body['count'] : 0;
$startDate = Validator::cleanString($body['start_date'] ?? date('Y-m-d'), 20);
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate)) {
    $startDate = date('Y-m-d');
}

if ($studentFeeId <= 0) {
    Response::error('Valid student_fee_id is required.', 422);
}

$sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :id LIMIT 1");
$sfStmt->execute([':id' => $studentFeeId]);
$sf = $sfStmt->fetch();
if (!$sf) {
    Response::error('Student fee account not found.', 404);
}
if ($sf['fee_status'] === 'Cancelled') {
    Response::error('Cannot modify installments for a cancelled fee account.', 422);
}

$finalPayable = (float)$sf['final_payable'];
if ($finalPayable <= 0) {
    Response::error('Final payable amount is 0.00; no installments needed.', 422);
}

$intervalDays = isset($body['interval_days']) && is_numeric($body['interval_days']) ? max(0, min(365, (int)$body['interval_days'])) : 0;

if (empty($installments) && $autoCount >= 1) {
    $installments = FeeHelper::buildEqualInstallments($finalPayable, $autoCount, $startDate, $intervalDays);
    $plan = FeeHelper::formatInstallmentPlanName($autoCount);
}

if (empty($installments)) {
    Response::error('Provide at least one installment entry or an automatic installment count.', 422);
}

if (!FeeHelper::isValidInstallmentPlan($plan)) {
    $plan = 'Custom';
}

$prevInst = $pdo->prepare("SELECT installment_number, title, amount_due, due_date, status FROM crm_fee_installments WHERE student_fee_id = :sfid ORDER BY installment_number ASC");
$prevInst->execute([':sfid' => $studentFeeId]);
$prevRows = $prevInst->fetchAll();

$pdo->beginTransaction();
try {
    $pdo->prepare("UPDATE crm_student_fees SET installment_plan = :pl WHERE id = :id")
        ->execute([':pl' => $plan, ':id' => $studentFeeId]);
    FeeHelper::saveInstallmentSchedule($pdo, $studentFeeId, $installments, $finalPayable);

    Auth::auditLog($pdo, (int)$actor['id'], 'fees', 'installment_schedule_updated', $studentFeeId, $prevRows, [
        'installment_plan' => $plan,
        'installments' => $installments,
    ]);
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

$updatedStmt = $pdo->prepare("SELECT * FROM crm_fee_installments WHERE student_fee_id = :sfid ORDER BY installment_number ASC");
$updatedStmt->execute([':sfid' => $studentFeeId]);

Response::ok([
    'student_fee_id' => $studentFeeId,
    'installment_plan' => $plan,
    'installments' => $updatedStmt->fetchAll(),
], 'Installment schedule updated successfully.');
