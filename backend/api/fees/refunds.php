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
    Auth::requireAnyPermission($pdo, ['fees.view', 'fees.refunds', 'fees.reports']);
    if (!SchemaCompat::hasTable($pdo, 'crm_refunds')) {
        Response::ok(['migration_required' => true, 'items' => []]);
    }

    $sfId = isset($_GET['student_fee_id']) && is_numeric($_GET['student_fee_id']) ? (int)$_GET['student_fee_id'] : 0;
    $status = Validator::cleanString($_GET['status'] ?? '', 30);

    $where = ['1=1'];
    $params = [];
    if ($sfId > 0) {
        $where[] = 'r.student_fee_id = :sfid';
        $params[':sfid'] = $sfId;
    }
    if (in_array($status, ['Requested', 'Approved', 'Processed', 'Rejected'], true)) {
        $where[] = 'r.status = :st';
        $params[':st'] = $status;
    }

    $stmt = $pdo->prepare(
        "SELECT r.*, en.admission_number, en.full_name AS student_name, en.course_name,
                req.full_name AS requested_by_name, app.full_name AS approved_by_name
         FROM crm_refunds r
         INNER JOIN crm_enrolments en ON en.id = r.enrolment_id
         LEFT JOIN crm_admins req ON req.id = r.requested_by_admin_id
         LEFT JOIN crm_admins app ON app.id = r.approved_by_admin_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY CASE WHEN r.status IN ('Requested','Approved') THEN 0 ELSE 1 END ASC, r.created_at DESC
         LIMIT 200"
    );
    $stmt->execute($params);
    Response::ok(['migration_required' => false, 'items' => $stmt->fetchAll()]);
}

Security::verifyCsrfToken();
$actor = Auth::requirePermission($pdo, 'fees.refunds');
if (Auth::isReadOnlyRole($actor)) {
    Response::error('Read-Only accounts cannot request or process refunds.', 403);
}
SchemaCompat::requireTable($pdo, 'crm_refunds', 'Fee Refunds', 'v2026_12_16_0008');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'request', 30);

if (in_array($action, ['approve', 'process', 'reject'], true)) {
    $refundId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($refundId <= 0) {
        Response::error('Valid refund id is required.', 422);
    }

    $pdo->beginTransaction();
    try {
        $rStmt = $pdo->prepare("SELECT * FROM crm_refunds WHERE id = :id FOR UPDATE");
        $rStmt->execute([':id' => $refundId]);
        $refund = $rStmt->fetch();
        if (!$refund) {
            $pdo->rollBack();
            Response::error('Refund record not found.', 404);
        }

        $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :id FOR UPDATE");
        $sfStmt->execute([':id' => (int)$refund['student_fee_id']]);
        $sf = $sfStmt->fetch();
        if (!$sf) {
            $pdo->rollBack();
            Response::error('Student fee account not found.', 404);
        }

        if ($action === 'reject') {
            $pdo->prepare(
                "UPDATE crm_refunds SET status = 'Rejected', approved_by_admin_id = :aid, approved_at = NOW() WHERE id = :id"
            )->execute([':aid' => (int)$actor['id'], ':id' => $refundId]);
            $summary = FeeHelper::recalculateStudentFee($pdo, (int)$refund['student_fee_id']);
            Auth::auditLog($pdo, (int)$actor['id'], 'refunds', 'refund_rejected', (int)$refund['student_fee_id'], $refund, ['status' => 'Rejected']);
        } else {
            $newStatus = $action === 'process' ? 'Processed' : 'Approved';
            // Verify cumulative refunds do not exceed total verified paid
            $otherActiveRefunds = (float)$pdo->query(
                "SELECT COALESCE(SUM(amount), 0) FROM crm_refunds WHERE student_fee_id = " . (int)$refund['student_fee_id'] . " AND id <> {$refundId} AND status IN ('Approved','Processed')"
            )->fetchColumn();
            if ($otherActiveRefunds + (float)$refund['amount'] > (float)$sf['total_paid'] + 0.01) {
                $pdo->rollBack();
                Response::error('Total approved/processed refunds cannot exceed total verified paid amount.', 422);
            }

            $txRef = Validator::cleanString($body['transaction_reference'] ?? (string)($refund['transaction_reference'] ?? ''), 120);
            $pdo->prepare(
                "UPDATE crm_refunds
                 SET status = :st, transaction_reference = :tx, approved_by_admin_id = :aid, approved_at = COALESCE(approved_at, NOW())
                 WHERE id = :id"
            )->execute([
                ':st' => $newStatus,
                ':tx' => $txRef !== '' ? $txRef : null,
                ':aid' => (int)$actor['id'],
                ':id' => $refundId,
            ]);
            $summary = FeeHelper::recalculateStudentFee($pdo, (int)$refund['student_fee_id']);
            Auth::auditLog($pdo, (int)$actor['id'], 'refunds', 'refund_' . strtolower($newStatus), (int)$refund['student_fee_id'], $refund, [
                'refund_id' => $refundId,
                'status' => $newStatus,
                'summary' => $summary,
            ], (string)$refund['reason']);
        }

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['id' => $refundId, 'summary' => $summary], 'Refund status updated.');
}

// Create Refund Request (or direct processed refund if auto_process=true)
$studentFeeId = isset($body['student_fee_id']) && is_numeric($body['student_fee_id']) ? (int)$body['student_fee_id'] : 0;
$paymentId = isset($body['payment_id']) && is_numeric($body['payment_id']) && (int)$body['payment_id'] > 0 ? (int)$body['payment_id'] : null;
$amount = isset($body['amount']) && is_numeric($body['amount']) ? FeeHelper::roundMoney((float)$body['amount']) : 0.0;
$method = Validator::cleanString($body['refund_method'] ?? 'Bank Transfer', 40);
$txRef = Validator::cleanString($body['transaction_reference'] ?? '', 120);
$reason = Validator::cleanString($body['reason'] ?? '', 500);
$autoProcess = !empty($body['auto_process']);

if ($studentFeeId <= 0 || $amount <= 0 || $reason === '') {
    Response::error('student_fee_id, positive refund amount, and reason are required.', 422);
}
if (!in_array($method, FeeHelper::VALID_PAYMENT_METHODS, true)) {
    $method = 'Bank Transfer';
}

$pdo->beginTransaction();
try {
    $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :id FOR UPDATE");
    $sfStmt->execute([':id' => $studentFeeId]);
    $sf = $sfStmt->fetch();
    if (!$sf) {
        $pdo->rollBack();
        Response::error('Student fee account not found.', 404);
    }

    $pendingStmt = $pdo->prepare(
        "SELECT COALESCE(SUM(amount), 0) FROM crm_refunds WHERE student_fee_id = :sfid AND status IN ('Requested','Approved')"
    );
    $pendingStmt->execute([':sfid' => $studentFeeId]);
    $pendingRefunds = (float)$pendingStmt->fetchColumn();

    $refundableBalance = FeeHelper::roundMoney((float)$sf['total_paid'] - (float)$sf['total_refunded'] - $pendingRefunds);
    if ($refundableBalance <= 0 || $amount > $refundableBalance + 0.01) {
        $pdo->rollBack();
        Response::error(sprintf('Refund amount (%.2f) exceeds available refundable paid balance (%.2f).', $amount, max(0.0, $refundableBalance)), 422);
    }

    $dbRefundMethod = FeeHelper::normalizePaymentMethodForTable($pdo, 'crm_refunds', 'refund_method', $method);
    $status = $autoProcess ? 'Processed' : 'Requested';
    $ins = $pdo->prepare(
        "INSERT INTO crm_refunds (
            student_fee_id, enrolment_id, payment_id, amount, refund_method,
            transaction_reference, reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
         ) VALUES (
            :sfid, :enid, :pid, :amt, :rm,
            :tx, :rsn, :st, :req, :app, :adat
         )"
    );
    $ins->execute([
        ':sfid' => $studentFeeId,
        ':enid' => (int)$sf['enrolment_id'],
        ':pid' => $paymentId,
        ':amt' => $amount,
        ':rm' => $dbRefundMethod,
        ':tx' => $txRef !== '' ? $txRef : null,
        ':rsn' => $reason,
        ':st' => $status,
        ':req' => (int)$actor['id'],
        ':app' => $autoProcess ? (int)$actor['id'] : null,
        ':adat' => $autoProcess ? date('Y-m-d H:i:s') : null,
    ]);
    $refundId = (int)$pdo->lastInsertId();

    $summary = FeeHelper::recalculateStudentFee($pdo, $studentFeeId);

    Auth::auditLog($pdo, (int)$actor['id'], 'refunds', $autoProcess ? 'refund_processed' : 'refund_requested', $studentFeeId, [
        'total_paid' => $sf['total_paid'],
        'total_refunded' => $sf['total_refunded'],
    ], [
        'refund_id' => $refundId,
        'amount' => $amount,
        'status' => $status,
        'refund_method' => $method,
    ], $reason);

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['id' => $refundId, 'status' => $status, 'summary' => $summary], $autoProcess ? 'Refund processed and fee balance updated.' : 'Refund request submitted for approval.', 201);
