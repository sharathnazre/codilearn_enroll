<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\EnrolmentHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$actor = Auth::requirePermission($pdo, 'fees.collect');
if (Auth::isReadOnlyRole($actor)) {
    Response::error('Read-Only accounts cannot record or modify payments.', 403);
}

SchemaCompat::requireTable($pdo, 'crm_payments', 'Fee Payments', 'v2026_12_16_0008');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'record', 30);

// 1. Verify or Reverse an existing payment
if ($action === 'verify' || $action === 'reverse') {
    $paymentId = isset($body['payment_id']) && is_numeric($body['payment_id']) ? (int)$body['payment_id'] : 0;
    if ($paymentId <= 0) {
        Response::error('Valid payment_id is required.', 422);
    }

    $pStmt = $pdo->prepare("SELECT * FROM crm_payments WHERE id = :id LIMIT 1");
    $pStmt->execute([':id' => $paymentId]);
    $payment = $pStmt->fetch();
    if (!$payment) {
        Response::error('Payment record not found.', 404);
    }

    $reason = Validator::cleanString($body['reason'] ?? '', 500);
    if ($action === 'reverse' && $reason === '') {
        Response::error('A reason is required when reversing a payment.', 422);
    }

    $pdo->beginTransaction();
    try {
        if ($action === 'verify') {
            $gatewayProof = Validator::cleanString($body['transaction_reference'] ?? (string)($payment['transaction_reference'] ?? ''), 120);
            if ($gatewayProof === '') {
                $pdo->rollBack();
                Response::error('A verified gateway transaction reference is required to mark a gateway payment Verified.', 422);
            }
            $pdo->prepare("UPDATE crm_payments SET verification_status = 'Verified', transaction_reference = :tx WHERE id = :id")
                ->execute([':tx' => $gatewayProof, ':id' => $paymentId]);
            $summary = FeeHelper::recalculateStudentFee($pdo, (int)$payment['student_fee_id']);
            Auth::auditLog($pdo, (int)$actor['id'], 'fees', 'payment_verified', (int)$payment['student_fee_id'], $payment, [
                'payment_id' => $paymentId,
                'verification_status' => 'Verified',
                'transaction_reference' => $gatewayProof,
            ]);
        } else {
            $pdo->prepare("UPDATE crm_payments SET is_reversed = 1, verification_status = 'Reversed' WHERE id = :id")
                ->execute([':id' => $paymentId]);
            $summary = FeeHelper::recalculateStudentFee($pdo, (int)$payment['student_fee_id']);
            Auth::auditLog($pdo, (int)$actor['id'], 'fees', 'payment_reversed', (int)$payment['student_fee_id'], $payment, [
                'payment_id' => $paymentId,
                'is_reversed' => 1,
            ], $reason);
        }
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['payment_id' => $paymentId, 'summary' => $summary], $action === 'verify' ? 'Payment verified and balance updated.' : 'Payment reversed and balance recalculated.');
}

// 2. Record a new payment
if ($action !== 'record') {
    Response::error('Unsupported payment action.', 422);
}

$studentFeeId = isset($body['student_fee_id']) && is_numeric($body['student_fee_id']) ? (int)$body['student_fee_id'] : 0;
$amount = isset($body['amount']) && is_numeric($body['amount']) ? FeeHelper::roundMoney((float)$body['amount']) : 0.0;
$paymentDate = Validator::cleanString($body['payment_date'] ?? date('Y-m-d'), 20);
$method = Validator::cleanString($body['payment_method'] ?? 'UPI', 40);
$txRef = Validator::cleanString($body['transaction_reference'] ?? '', 120);
$installmentId = isset($body['installment_id']) && is_numeric($body['installment_id']) && (int)$body['installment_id'] > 0
    ? (int)$body['installment_id']
    : null;
$idempotencyKey = Validator::cleanString($body['idempotency_key'] ?? '', 80);
$notes = Validator::cleanString($body['notes'] ?? '', 500);
$gatewayConfirmed = !empty($body['gateway_verified']);

if ($studentFeeId <= 0 || $amount <= 0) {
    Response::error('Valid student_fee_id and positive payment amount are required.', 422);
}
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $paymentDate)) {
    Response::error('Payment date must be in YYYY-MM-DD format.', 422);
}
if (!in_array($method, FeeHelper::VALID_PAYMENT_METHODS, true)) {
    Response::error('Invalid payment method.', 422);
}

// Idempotency guard against duplicate clicks / retries
if ($idempotencyKey !== '') {
    $idemStmt = $pdo->prepare("SELECT id, receipt_number FROM crm_payments WHERE idempotency_key = :ik LIMIT 1");
    $idemStmt->execute([':ik' => $idempotencyKey]);
    $existingIdem = $idemStmt->fetch();
    if ($existingIdem) {
        Response::ok([
            'payment_id' => (int)$existingIdem['id'],
            'receipt_number' => $existingIdem['receipt_number'],
            'duplicate_prevented' => true,
        ], 'Payment already recorded.');
    }
}

// Duplicate transaction reference prevention across non-reversed payments
if ($txRef !== '') {
    $txChk = $pdo->prepare(
        "SELECT id, receipt_number FROM crm_payments
         WHERE LOWER(transaction_reference) = LOWER(:tx) AND is_reversed = 0 AND verification_status <> 'Failed'
         LIMIT 1"
    );
    $txChk->execute([':tx' => $txRef]);
    if ($dupTx = $txChk->fetch()) {
        Response::error(
            'A payment with transaction reference "' . $txRef . '" is already recorded (Receipt #' . $dupTx['receipt_number'] . ').',
            409
        );
    }
}

$pdo->beginTransaction();
try {
    // Lock student fee row for concurrency-safe balance check
    $sfStmt = $pdo->prepare(
        "SELECT sf.*, en.enquiry_id, en.admission_number, en.full_name, en.enrolment_status
         FROM crm_student_fees sf
         INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
         WHERE sf.id = :id
         FOR UPDATE"
    );
    $sfStmt->execute([':id' => $studentFeeId]);
    $sf = $sfStmt->fetch();
    if (!$sf) {
        $pdo->rollBack();
        Response::error('Student fee account not found.', 404);
    }
    if ($sf['fee_status'] === 'Cancelled' || $sf['enrolment_status'] === 'Cancelled') {
        $pdo->rollBack();
        Response::error('Cannot record payments on a cancelled enrolment.', 422);
    }

    $outstanding = FeeHelper::roundMoney((float)$sf['outstanding_balance']);
    if ($outstanding <= 0) {
        $pdo->rollBack();
        Response::error('This student fee account has already been settled in full.', 422);
    }
    if ($amount > $outstanding + 0.01) {
        $pdo->rollBack();
        Response::error(
            sprintf('Payment amount (%.2f) cannot exceed remaining outstanding balance (%.2f).', $amount, $outstanding),
            422
        );
    }

    // Payment Gateway verification rule: never trust unverified gateway completion without tx reference + confirmation
    $verificationStatus = 'Verified';
    if ($method === 'Payment Gateway' && (!$gatewayConfirmed || $txRef === '')) {
        $verificationStatus = 'Pending Verification';
    }

    $receiptNumber = EnrolmentHelper::generateReceiptNumber($pdo);

    $ins = $pdo->prepare(
        "INSERT INTO crm_payments (
            student_fee_id, enrolment_id, installment_id, receipt_number, amount,
            payment_date, payment_method, transaction_reference, verification_status,
            idempotency_key, received_by_admin_id, notes
         ) VALUES (
            :sfid, :enid, :iid, :rcp, :amt,
            :pdate, :pmeth, :tx, :vstat,
            :ikey, :aid, :notes
         )"
    );
    $ins->execute([
        ':sfid' => $studentFeeId,
        ':enid' => (int)$sf['enrolment_id'],
        ':iid' => $installmentId,
        ':rcp' => $receiptNumber,
        ':amt' => $amount,
        ':pdate' => $paymentDate,
        ':pmeth' => $method,
        ':tx' => $txRef !== '' ? $txRef : null,
        ':vstat' => $verificationStatus,
        ':ikey' => $idempotencyKey !== '' ? $idempotencyKey : null,
        ':aid' => (int)$actor['id'],
        ':notes' => $notes !== '' ? $notes : null,
    ]);
    $paymentId = (int)$pdo->lastInsertId();

    $summary = FeeHelper::recalculateStudentFee($pdo, $studentFeeId);

    if (!empty($sf['enquiry_id'])) {
        Auth::logActivity(
            $pdo,
            (int)$sf['enquiry_id'],
            (int)$actor['id'],
            'fee_payment_recorded',
            sprintf('Recorded %s payment of %.2f (Receipt %s)', $method, $amount, $receiptNumber)
        );
    }
    Auth::auditLog($pdo, (int)$actor['id'], 'fees', 'payment_recorded', $studentFeeId, [
        'outstanding_balance' => $outstanding,
        'fee_status' => $sf['fee_status'],
    ], [
        'payment_id' => $paymentId,
        'receipt_number' => $receiptNumber,
        'amount' => $amount,
        'payment_method' => $method,
        'verification_status' => $verificationStatus,
        'new_outstanding' => $summary['outstanding_balance'] ?? null,
        'new_fee_status' => $summary['fee_status'] ?? null,
    ]);

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok([
    'payment_id' => $paymentId,
    'receipt_number' => $receiptNumber,
    'verification_status' => $verificationStatus,
    'summary' => $summary,
], $verificationStatus === 'Pending Verification'
    ? 'Gateway payment logged as Pending Verification until gateway reference is confirmed.'
    : "Payment recorded successfully (Receipt #{$receiptNumber}).", 201);
