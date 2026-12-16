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

    $reason = Validator::cleanString($body['reason'] ?? '', 500);
    if ($action === 'reverse' && $reason === '') {
        Response::error('A reason is required when reversing a payment.', 422);
    }

    $pdo->beginTransaction();
    try {
        $pStmt = $pdo->prepare(
            "SELECT p.*, en.enrolment_status, en.enquiry_id
             FROM crm_payments p
             INNER JOIN crm_enrolments en ON en.id = p.enrolment_id
             WHERE p.id = :id
             FOR UPDATE"
        );
        $pStmt->execute([':id' => $paymentId]);
        $payment = $pStmt->fetch();
        if (!$payment) {
            $pdo->rollBack();
            Response::error('Payment record not found.', 404);
        }

        $autoConfirmed = false;
        if ($action === 'verify') {
            $gatewayProof = Validator::cleanString($body['transaction_reference'] ?? (string)($payment['transaction_reference'] ?? ''), 120);
            if ($gatewayProof === '') {
                $pdo->rollBack();
                Response::error('A verified gateway transaction reference is required to mark a gateway payment Verified.', 422);
            }

            $dupChk = $pdo->prepare(
                "SELECT id, receipt_number FROM crm_payments
                 WHERE LOWER(transaction_reference) = LOWER(:tx) AND id <> :pid AND is_reversed = 0 AND verification_status <> 'Failed'
                 LIMIT 1"
            );
            $dupChk->execute([':tx' => $gatewayProof, ':pid' => $paymentId]);
            if ($dupTx = $dupChk->fetch()) {
                $pdo->rollBack();
                Response::error(
                    'Transaction reference "' . $gatewayProof . '" is already linked to Receipt #' . $dupTx['receipt_number'] . '.',
                    409
                );
            }

            $pdo->prepare("UPDATE crm_payments SET verification_status = 'Verified', transaction_reference = :tx WHERE id = :id")
                ->execute([':tx' => $gatewayProof, ':id' => $paymentId]);

            $rules = FeeHelper::getAdmissionRules($pdo);
            if ((string)($payment['enrolment_status'] ?? '') === 'Admission Pending' && !empty($rules['auto_confirm_on_advance_payment'])) {
                $pdo->prepare("UPDATE crm_enrolments SET enrolment_status = 'Enrolled' WHERE id = :enid")
                    ->execute([':enid' => (int)$payment['enrolment_id']]);
                $autoConfirmed = true;
                \App\CouponHelper::onEnrolmentConfirmedInTx($pdo, (int)$payment['enrolment_id'], (int)$actor['id']);
                Auth::auditLog($pdo, (int)$actor['id'], 'enrolments', 'auto_confirmed_on_payment', (int)$payment['enrolment_id'], [
                    'enrolment_status' => 'Admission Pending',
                ], [
                    'enrolment_status' => 'Enrolled',
                    'payment_id' => $paymentId,
                ], 'Auto-confirmed upon gateway payment verification.');
            }

            $summary = FeeHelper::recalculateStudentFee($pdo, (int)$payment['student_fee_id']);
            Auth::auditLog($pdo, (int)$actor['id'], 'fees', 'payment_verified', (int)$payment['student_fee_id'], $payment, [
                'payment_id' => $paymentId,
                'verification_status' => 'Verified',
                'transaction_reference' => $gatewayProof,
                'auto_confirmed_enrolment' => $autoConfirmed,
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

    Response::ok([
        'payment_id' => $paymentId,
        'auto_confirmed_enrolment' => $autoConfirmed,
        'summary' => $summary,
    ], $action === 'verify' ? 'Payment verified and balance updated.' : 'Payment reversed and balance recalculated.');
}

// 2. Record a new payment (Advance / Installment / Full / Other)
if ($action !== 'record') {
    Response::error('Unsupported payment action.', 422);
}

$studentFeeId = isset($body['student_fee_id']) && is_numeric($body['student_fee_id']) ? (int)$body['student_fee_id'] : 0;
$amount = isset($body['amount']) && is_numeric($body['amount']) ? FeeHelper::roundMoney((float)$body['amount']) : 0.0;
if ($studentFeeId <= 0 || $amount <= 0) {
    Response::error('Valid student_fee_id and positive payment amount are required.', 422);
}

$pdo->beginTransaction();
try {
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

    $result = FeeHelper::recordPaymentInternal($pdo, $sf, $sf, $body, (int)$actor['id']);
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

if (!empty($result['duplicate_prevented'])) {
    Response::ok($result, 'Payment already recorded.');
}

$msg = ($result['verification_status'] ?? '') === 'Pending Verification'
    ? 'Gateway payment logged as Pending Verification until gateway reference is confirmed.'
    : (!empty($result['auto_confirmed_enrolment'])
        ? sprintf('Payment recorded (Receipt #%s) and admission confirmed.', $result['receipt_number'])
        : sprintf('Payment recorded successfully (Receipt #%s).', $result['receipt_number']));

Response::ok($result, $msg, 201);
