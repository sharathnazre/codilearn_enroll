<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Authoritative server-side Fee Calculation, Advance Payment Handling,
 * Installment Allocation, Payment Reconciliation, and Student Fee Account Synchronization.
 *
 * Financial totals and statuses are ALWAYS calculated and verified server-side.
 */
final class FeeHelper
{
    public const VALID_FEE_STATUSES = [
        'Unpaid',
        'Partially Paid',
        'Paid',
        'Overdue',
        'Refund Pending',
        'Partially Refunded',
        'Refunded',
        'Cancelled',
    ];

    public const VALID_PAYMENT_METHODS = [
        'Cash',
        'Bank Transfer',
        'UPI',
        'Card',
        'Payment Gateway',
        'Cheque',
        'Other',
    ];

    public const VALID_PAYMENT_TYPES = [
        'Advance',
        'Installment',
        'Full',
        'Other',
    ];

    public const ELECTRONIC_REF_REQUIRED_METHODS = [
        'UPI',
        'Bank Transfer',
        'Card',
        'Cheque',
    ];

    private static array $enumCache = [];

    public static function roundMoney(float $amount): float
    {
        return round($amount, 2);
    }

    /**
     * Reads configurable Admission & Advance Payment rules from crm_settings ('admissions' group).
     */
    public static function getAdmissionRules(PDO $pdo): array
    {
        $defaults = [
            'require_advance_for_enrolment' => false,
            'auto_confirm_on_advance_payment' => true,
            'require_tx_ref_for_non_cash' => true,
        ];

        if (!SchemaCompat::hasTable($pdo, 'crm_settings')) {
            return $defaults;
        }

        $group = Settings::getGroup($pdo, 'admissions');
        return [
            'require_advance_for_enrolment' => array_key_exists('require_advance_for_enrolment', $group)
                ? (bool)$group['require_advance_for_enrolment']
                : $defaults['require_advance_for_enrolment'],
            'auto_confirm_on_advance_payment' => array_key_exists('auto_confirm_on_advance_payment', $group)
                ? (bool)$group['auto_confirm_on_advance_payment']
                : $defaults['auto_confirm_on_advance_payment'],
            'require_tx_ref_for_non_cash' => array_key_exists('require_tx_ref_for_non_cash', $group)
                ? (bool)$group['require_tx_ref_for_non_cash']
                : $defaults['require_tx_ref_for_non_cash'],
        ];
    }

    /**
     * Safely checks whether a DB ENUM column already supports a specific option
     * so production queries never crash with SQLSTATE 1265 prior to running v2026_12_16_0009.
     */
    public static function hasEnumValue(PDO $pdo, string $table, string $column, string $value): bool
    {
        $key = $table . '.' . $column;
        if (!array_key_exists($key, self::$enumCache)) {
            if (!SchemaCompat::hasColumn($pdo, $table, $column)) {
                self::$enumCache[$key] = '';
            } else {
                $stmt = $pdo->prepare(
                    "SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c
                     LIMIT 1"
                );
                $stmt->execute([':t' => $table, ':c' => $column]);
                self::$enumCache[$key] = (string)($stmt->fetchColumn() ?: '');
            }
        }
        $colType = self::$enumCache[$key];
        if ($colType === '') {
            return false;
        }
        return stripos($colType, "'" . $value . "'") !== false;
    }

    public static function normalizePaymentMethodForTable(PDO $pdo, string $table, string $column, string $method): string
    {
        if (self::hasEnumValue($pdo, $table, $column, $method)) {
            return $method;
        }
        return self::hasEnumValue($pdo, $table, $column, 'Other') ? 'Other' : 'Bank Transfer';
    }

    public static function normalizeFeeStatusForTable(PDO $pdo, string $table, string $column, string $status, float $outstanding = 0.0): string
    {
        if (self::hasEnumValue($pdo, $table, $column, $status)) {
            return $status;
        }
        if ($status === 'Partially Refunded') {
            return $outstanding > 0.009 ? 'Partially Paid' : 'Refunded';
        }
        if ($status === 'Refund Pending') {
            return $outstanding > 0.009 ? 'Partially Paid' : 'Paid';
        }
        return 'Partially Paid';
    }

    private static function abortInTx(PDO $pdo, string $message, int $code = 422, array $extra = []): never
    {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        Response::error($message, $code, $extra);
    }

    /**
     * Authoritative breakdown calculation:
     * Final Payable = MAX(0, (course_fee + registration_fee + admission_fee + additional_charges - discount_amount)) + tax
     */
    public static function computeBreakdown(
        float $courseFee,
        float $registrationFee,
        float $admissionFee,
        float $additionalCharges,
        float $discountAmount,
        float $taxPercent
    ): array {
        $courseFee = max(0.0, self::roundMoney($courseFee));
        $registrationFee = max(0.0, self::roundMoney($registrationFee));
        $admissionFee = max(0.0, self::roundMoney($admissionFee));
        $additionalCharges = max(0.0, self::roundMoney($additionalCharges));
        $gross = self::roundMoney($courseFee + $registrationFee + $admissionFee + $additionalCharges);
        $discountAmount = max(0.0, min($gross, self::roundMoney($discountAmount)));
        $taxPercent = max(0.0, min(100.0, self::roundMoney($taxPercent)));

        $taxable = max(0.0, self::roundMoney($gross - $discountAmount));
        $taxAmount = self::roundMoney($taxable * ($taxPercent / 100.0));
        $finalPayable = self::roundMoney($taxable + $taxAmount);

        return [
            'course_fee' => $courseFee,
            'registration_fee' => $registrationFee,
            'admission_fee' => $admissionFee,
            'additional_charges' => $additionalCharges,
            'gross_fee' => $gross,
            'discount_amount' => $discountAmount,
            'taxable_amount' => $taxable,
            'tax_percent' => $taxPercent,
            'tax_amount' => $taxAmount,
            'final_payable' => $finalPayable,
        ];
    }

    /**
     * Resolves course fee structure (or falls back to crm_courses.fee_amount).
     */
    public static function resolveCourseStructure(PDO $pdo, ?int $courseId): ?array
    {
        if ($courseId === null || $courseId <= 0) {
            return null;
        }
        if (SchemaCompat::hasTable($pdo, 'crm_fee_structures')) {
            $stmt = $pdo->prepare(
                "SELECT fs.*, c.name AS course_name, c.fee_amount AS legacy_course_fee
                 FROM crm_fee_structures fs
                 INNER JOIN crm_courses c ON c.id = fs.course_id
                 WHERE fs.course_id = :cid AND fs.is_active = 1
                 LIMIT 1"
            );
            $stmt->execute([':cid' => $courseId]);
            $row = $stmt->fetch();
            if ($row) {
                return $row;
            }
        }
        $cStmt = $pdo->prepare("SELECT id AS course_id, name AS course_name, COALESCE(fee_amount, 0.00) AS standard_fee FROM crm_courses WHERE id = :cid LIMIT 1");
        $cStmt->execute([':cid' => $courseId]);
        $cRow = $cStmt->fetch();
        if (!$cRow) {
            return null;
        }
        return [
            'id' => null,
            'course_id' => (int)$cRow['course_id'],
            'course_name' => (string)$cRow['course_name'],
            'standard_fee' => (float)$cRow['standard_fee'],
            'registration_fee' => 0.0,
            'admission_fee' => 0.0,
            'additional_charges' => 0.0,
            'tax_percent' => 0.0,
            'discount_eligible' => 1,
            'max_discount_percent' => 25.0,
            'installments_allowed' => 1,
            'default_installments' => 2,
        ];
    }

    /**
     * Validates & records a payment inside an open transaction, updates balance/installments,
     * and optionally auto-confirms 'Admission Pending' -> 'Enrolled' upon verified collection.
     */
    public static function recordPaymentInternal(PDO $pdo, array $sf, array $enrolment, array $input, int $actorId): array
    {
        $studentFeeId = (int)$sf['id'];
        $enrolmentId = (int)$sf['enrolment_id'];
        $amount = isset($input['amount']) && is_numeric($input['amount']) ? self::roundMoney((float)$input['amount']) : 0.0;
        $paymentDate = Validator::cleanString($input['payment_date'] ?? date('Y-m-d'), 20);
        $method = Validator::cleanString($input['payment_method'] ?? 'UPI', 40);
        $paymentType = Validator::cleanString($input['payment_type'] ?? 'Installment', 30);
        $txRef = Validator::cleanString($input['transaction_reference'] ?? '', 120);
        $installmentId = isset($input['installment_id']) && is_numeric($input['installment_id']) && (int)$input['installment_id'] > 0
            ? (int)$input['installment_id']
            : null;
        $idempotencyKey = Validator::cleanString($input['idempotency_key'] ?? '', 80);
        $notes = Validator::cleanString($input['notes'] ?? '', 500);
        $gatewayConfirmed = !empty($input['gateway_verified']);

        $receivedById = isset($input['received_by_admin_id']) && is_numeric($input['received_by_admin_id']) && (int)$input['received_by_admin_id'] > 0
            ? (int)$input['received_by_admin_id']
            : $actorId;

        if ($amount <= 0) {
            self::abortInTx($pdo, 'Payment amount must be greater than zero.', 422);
        }
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $paymentDate)) {
            self::abortInTx($pdo, 'Payment date must be in YYYY-MM-DD format.', 422);
        }
        if (!in_array($method, self::VALID_PAYMENT_METHODS, true)) {
            self::abortInTx($pdo, 'Invalid payment method.', 422);
        }
        if (!in_array($paymentType, self::VALID_PAYMENT_TYPES, true)) {
            $paymentType = 'Installment';
        }

        // Verify received_by_admin_id exists in crm_admins
        $recChk = $pdo->prepare("SELECT id FROM crm_admins WHERE id = :id LIMIT 1");
        $recChk->execute([':id' => $receivedById]);
        if (!$recChk->fetchColumn()) {
            $receivedById = $actorId;
        }

        // Enforce transaction reference for electronic/non-cash methods when enabled
        $rules = self::getAdmissionRules($pdo);
        if (!empty($rules['require_tx_ref_for_non_cash']) && in_array($method, self::ELECTRONIC_REF_REQUIRED_METHODS, true) && $txRef === '') {
            self::abortInTx($pdo, "Transaction reference number is required for {$method} payments.", 422);
        }

        // Validate optional targeted installment
        if ($installmentId !== null) {
            $instChk = $pdo->prepare(
                "SELECT id, amount_due, amount_paid, status FROM crm_fee_installments
                 WHERE id = :iid AND student_fee_id = :sfid LIMIT 1"
            );
            $instChk->execute([':iid' => $installmentId, ':sfid' => $studentFeeId]);
            $instRow = $instChk->fetch();
            if (!$instRow) {
                self::abortInTx($pdo, 'Selected installment does not belong to this student fee account.', 422);
            }
            if (in_array((string)$instRow['status'], ['Cancelled', 'Waived'], true)) {
                self::abortInTx($pdo, 'Cannot apply payment to a cancelled or waived installment.', 422);
            }
        }

        // Idempotency guard against duplicate clicks / retries
        if ($idempotencyKey !== '') {
            $idemStmt = $pdo->prepare("SELECT id, receipt_number, verification_status, amount FROM crm_payments WHERE idempotency_key = :ik LIMIT 1");
            $idemStmt->execute([':ik' => $idempotencyKey]);
            $existingIdem = $idemStmt->fetch();
            if ($existingIdem) {
                return [
                    'payment_id' => (int)$existingIdem['id'],
                    'receipt_number' => (string)$existingIdem['receipt_number'],
                    'verification_status' => (string)$existingIdem['verification_status'],
                    'amount' => (float)$existingIdem['amount'],
                    'duplicate_prevented' => true,
                    'auto_confirmed_enrolment' => false,
                    'summary' => self::recalculateStudentFee($pdo, $studentFeeId),
                ];
            }
        }

        // Duplicate transaction reference prevention across active payments
        if ($txRef !== '') {
            $txChk = $pdo->prepare(
                "SELECT id, receipt_number FROM crm_payments
                 WHERE LOWER(transaction_reference) = LOWER(:tx) AND is_reversed = 0 AND verification_status <> 'Failed'
                 LIMIT 1"
            );
            $txChk->execute([':tx' => $txRef]);
            if ($dupTx = $txChk->fetch()) {
                self::abortInTx(
                    $pdo,
                    'A payment with transaction reference "' . $txRef . '" is already recorded (Receipt #' . $dupTx['receipt_number'] . ').',
                    409
                );
            }
        }

        if (($sf['fee_status'] ?? '') === 'Cancelled' || ($enrolment['enrolment_status'] ?? '') === 'Cancelled') {
            self::abortInTx($pdo, 'Cannot record payments on a cancelled enrolment.', 422);
        }

        $outstanding = self::roundMoney((float)$sf['outstanding_balance']);
        if ($outstanding <= 0) {
            self::abortInTx($pdo, 'This student fee account has already been settled in full.', 422);
        }
        if ($amount > $outstanding + 0.01) {
            self::abortInTx(
                $pdo,
                sprintf('Payment amount (%.2f) cannot exceed remaining outstanding balance (%.2f).', $amount, $outstanding),
                422
            );
        }

        // Payment Gateway verification rule: never trust unverified gateway completion without tx reference + confirmation
        $verificationStatus = 'Verified';
        if ($method === 'Payment Gateway' && (!$gatewayConfirmed || $txRef === '')) {
            $verificationStatus = 'Pending Verification';
        }

        $dbMethod = self::normalizePaymentMethodForTable($pdo, 'crm_payments', 'payment_method', $method);
        $finalNotes = $notes;
        if ($dbMethod !== $method) {
            $finalNotes = trim("[Method: {$method}] " . $finalNotes);
        }

        $receiptNumber = EnrolmentHelper::generateReceiptNumber($pdo);
        $hasPaymentTypeCol = SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type');

        if ($hasPaymentTypeCol) {
            $ins = $pdo->prepare(
                "INSERT INTO crm_payments (
                    student_fee_id, enrolment_id, installment_id, payment_type, receipt_number, amount,
                    payment_date, payment_method, transaction_reference, verification_status,
                    idempotency_key, received_by_admin_id, notes
                 ) VALUES (
                    :sfid, :enid, :iid, :ptype, :rcp, :amt,
                    :pdate, :pmeth, :tx, :vstat,
                    :ikey, :aid, :notes
                 )"
            );
            $ins->execute([
                ':sfid' => $studentFeeId,
                ':enid' => $enrolmentId,
                ':iid' => $installmentId,
                ':ptype' => $paymentType,
                ':rcp' => $receiptNumber,
                ':amt' => $amount,
                ':pdate' => $paymentDate,
                ':pmeth' => $dbMethod,
                ':tx' => $txRef !== '' ? $txRef : null,
                ':vstat' => $verificationStatus,
                ':ikey' => $idempotencyKey !== '' ? $idempotencyKey : null,
                ':aid' => $receivedById > 0 ? $receivedById : null,
                ':notes' => $finalNotes !== '' ? $finalNotes : null,
            ]);
        } else {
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
                ':enid' => $enrolmentId,
                ':iid' => $installmentId,
                ':rcp' => $receiptNumber,
                ':amt' => $amount,
                ':pdate' => $paymentDate,
                ':pmeth' => $dbMethod,
                ':tx' => $txRef !== '' ? $txRef : null,
                ':vstat' => $verificationStatus,
                ':ikey' => $idempotencyKey !== '' ? $idempotencyKey : null,
                ':aid' => $receivedById > 0 ? $receivedById : null,
                ':notes' => $finalNotes !== '' ? $finalNotes : null,
            ]);
        }
        $paymentId = (int)$pdo->lastInsertId();

        // Auto-confirm 'Admission Pending' -> 'Enrolled' if verified payment collected & rule enabled
        $autoConfirmed = false;
        if ($verificationStatus === 'Verified' && (string)($enrolment['enrolment_status'] ?? '') === 'Admission Pending' && !empty($rules['auto_confirm_on_advance_payment'])) {
            $pdo->prepare("UPDATE crm_enrolments SET enrolment_status = 'Enrolled' WHERE id = :enid")
                ->execute([':enid' => $enrolmentId]);
            $autoConfirmed = true;
            CouponHelper::onEnrolmentConfirmedInTx($pdo, $enrolmentId, $actorId);

            Auth::auditLog($pdo, $actorId, 'enrolments', 'auto_confirmed_on_payment', $enrolmentId, [
                'enrolment_status' => 'Admission Pending',
            ], [
                'enrolment_status' => 'Enrolled',
                'payment_id' => $paymentId,
                'receipt_number' => $receiptNumber,
            ], 'Auto-confirmed upon verified payment collection.');
        }

        $summary = self::recalculateStudentFee($pdo, $studentFeeId);

        if (!empty($enrolment['enquiry_id'])) {
            Auth::logActivity(
                $pdo,
                (int)$enrolment['enquiry_id'],
                $actorId,
                $paymentType === 'Advance' ? 'advance_payment_recorded' : 'fee_payment_recorded',
                sprintf('Recorded %s (%s) payment of %.2f (Receipt %s)', $method, $paymentType, $amount, $receiptNumber)
            );
        }

        Auth::auditLog($pdo, $actorId, 'fees', 'payment_recorded', $studentFeeId, [
            'outstanding_balance' => $outstanding,
            'fee_status' => $sf['fee_status'] ?? null,
        ], [
            'payment_id' => $paymentId,
            'payment_type' => $paymentType,
            'receipt_number' => $receiptNumber,
            'amount' => $amount,
            'payment_method' => $method,
            'verification_status' => $verificationStatus,
            'received_by_admin_id' => $receivedById,
            'new_outstanding' => $summary['outstanding_balance'] ?? null,
            'new_fee_status' => $summary['fee_status'] ?? null,
        ]);

        return [
            'payment_id' => $paymentId,
            'receipt_number' => $receiptNumber,
            'verification_status' => $verificationStatus,
            'amount' => $amount,
            'payment_type' => $paymentType,
            'duplicate_prevented' => false,
            'auto_confirmed_enrolment' => $autoConfirmed,
            'summary' => $summary,
        ];
    }

    /**
     * Creates a Student Fee Account, optional initial Advance Payment, and remaining-balance installment schedule
     * inside an open transaction. Returns student_fee_id (preserving existing callers like enquiries/convert.php).
     */
    public static function createStudentFeeAccount(PDO $pdo, int $enrolmentId, array $input, int $actorId, ?array &$resultMeta = null): int
    {
        $courseId = isset($input['course_id']) && is_numeric($input['course_id']) ? (int)$input['course_id'] : null;
        $structure = self::resolveCourseStructure($pdo, $courseId);

        $courseFee = isset($input['course_fee']) && is_numeric($input['course_fee'])
            ? (float)$input['course_fee']
            : (float)($structure['standard_fee'] ?? 0.0);
        $regFee = isset($input['registration_fee']) && is_numeric($input['registration_fee'])
            ? (float)$input['registration_fee']
            : (float)($structure['registration_fee'] ?? 0.0);
        $admFee = isset($input['admission_fee']) && is_numeric($input['admission_fee'])
            ? (float)$input['admission_fee']
            : (float)($structure['admission_fee'] ?? 0.0);
        $addFee = isset($input['additional_charges']) && is_numeric($input['additional_charges'])
            ? (float)$input['additional_charges']
            : (float)($structure['additional_charges'] ?? 0.0);
        $discount = isset($input['discount_amount']) && is_numeric($input['discount_amount'])
            ? (float)$input['discount_amount']
            : 0.0;
        $taxPercent = isset($input['tax_percent']) && is_numeric($input['tax_percent'])
            ? (float)$input['tax_percent']
            : (float)($structure['tax_percent'] ?? 0.0);

        $calc = self::computeBreakdown($courseFee, $regFee, $admFee, $addFee, $discount, $taxPercent);
        $plan = Validator::cleanString($input['installment_plan'] ?? 'Full Payment', 40);
        if (!self::isValidInstallmentPlan($plan)) {
            $plan = 'Full Payment';
        }
        $notes = Validator::cleanString($input['fee_notes'] ?? '', 1000);

        // Validate optional Advance Payment BEFORE inserting or generating installments
        $advanceInput = isset($input['advance_payment']) && is_array($input['advance_payment'])
            ? $input['advance_payment']
            : null;
        $advanceAmount = ($advanceInput !== null && isset($advanceInput['amount']) && is_numeric($advanceInput['amount']))
            ? self::roundMoney((float)$advanceInput['amount'])
            : 0.0;

        if ($advanceAmount < 0) {
            self::abortInTx($pdo, 'Advance payment amount cannot be negative.', 422);
        }
        if ($advanceAmount > $calc['final_payable'] + 0.01) {
            self::abortInTx(
                $pdo,
                sprintf('Advance payment (%.2f) cannot exceed Final Payable fee (%.2f).', $advanceAmount, $calc['final_payable']),
                422
            );
        }

        $hasDiscountBreakdownCols = SchemaCompat::hasColumn($pdo, 'crm_student_fees', 'scholarship_discount')
            && SchemaCompat::hasColumn($pdo, 'crm_student_fees', 'coupon_discount')
            && SchemaCompat::hasColumn($pdo, 'crm_student_fees', 'other_discount');

        $couponAdj = isset($input['coupon_adjustment']) && is_array($input['coupon_adjustment'])
            ? $input['coupon_adjustment']
            : null;
        $couponAdjAmt = $couponAdj !== null
            ? min($calc['discount_amount'], max(0.0, self::roundMoney((float)($couponAdj['discount_amount'] ?? 0.0))))
            : 0.0;
        $scholarshipOnlyAmt = isset($input['scholarship_discount']) && is_numeric($input['scholarship_discount'])
            ? min($calc['discount_amount'], max(0.0, self::roundMoney((float)$input['scholarship_discount'])))
            : 0.0;
        $manualOnlyAmt = max(0.0, self::roundMoney($calc['discount_amount'] - $couponAdjAmt - $scholarshipOnlyAmt));

        if ($hasDiscountBreakdownCols) {
            $ins = $pdo->prepare(
                "INSERT INTO crm_student_fees (
                    enrolment_id, fee_structure_id, course_fee, registration_fee, admission_fee,
                    additional_charges, discount_amount, scholarship_discount, coupon_discount, other_discount,
                    tax_percent, tax_amount, final_payable,
                    total_paid, total_refunded, outstanding_balance, fee_status, installment_plan,
                    notes, created_by_admin_id
                 ) VALUES (
                    :enid, :fsid, :cf, :rf, :af,
                    :addf, :disc, :schd, :cpnd, :othd,
                    :tp, :ta, :fp,
                    0.00, 0.00, :ob, :st, :plan,
                    :notes, :aid
                 )"
            );
            $ins->execute([
                ':enid' => $enrolmentId,
                ':fsid' => $structure['id'] ?? null,
                ':cf' => $calc['course_fee'],
                ':rf' => $calc['registration_fee'],
                ':af' => $calc['admission_fee'],
                ':addf' => $calc['additional_charges'],
                ':disc' => $calc['discount_amount'],
                ':schd' => $scholarshipOnlyAmt,
                ':cpnd' => $couponAdjAmt,
                ':othd' => $manualOnlyAmt,
                ':tp' => $calc['tax_percent'],
                ':ta' => $calc['tax_amount'],
                ':fp' => $calc['final_payable'],
                ':ob' => $calc['final_payable'],
                ':st' => $calc['final_payable'] <= 0 ? 'Paid' : 'Unpaid',
                ':plan' => $plan,
                ':notes' => $notes !== '' ? $notes : null,
                ':aid' => $actorId > 0 ? $actorId : null,
            ]);
        } else {
            $ins = $pdo->prepare(
                "INSERT INTO crm_student_fees (
                    enrolment_id, fee_structure_id, course_fee, registration_fee, admission_fee,
                    additional_charges, discount_amount, tax_percent, tax_amount, final_payable,
                    total_paid, total_refunded, outstanding_balance, fee_status, installment_plan,
                    notes, created_by_admin_id
                 ) VALUES (
                    :enid, :fsid, :cf, :rf, :af,
                    :addf, :disc, :tp, :ta, :fp,
                    0.00, 0.00, :ob, :st, :plan,
                    :notes, :aid
                 )"
            );
            $ins->execute([
                ':enid' => $enrolmentId,
                ':fsid' => $structure['id'] ?? null,
                ':cf' => $calc['course_fee'],
                ':rf' => $calc['registration_fee'],
                ':af' => $calc['admission_fee'],
                ':addf' => $calc['additional_charges'],
                ':disc' => $calc['discount_amount'],
                ':tp' => $calc['tax_percent'],
                ':ta' => $calc['tax_amount'],
                ':fp' => $calc['final_payable'],
                ':ob' => $calc['final_payable'],
                ':st' => $calc['final_payable'] <= 0 ? 'Paid' : 'Unpaid',
                ':plan' => $plan,
                ':notes' => $notes !== '' ? $notes : null,
                ':aid' => $actorId > 0 ? $actorId : null,
            ]);
        }
        $studentFeeId = (int)$pdo->lastInsertId();

        // Sync summary columns back onto crm_enrolments
        $updEn = $pdo->prepare(
            "UPDATE crm_enrolments
             SET total_fee = :tot, discount_amount = :disc, final_fee = :fin, payment_status = :pst
             WHERE id = :enid"
        );
        $updEn->execute([
            ':tot' => $calc['gross_fee'],
            ':disc' => $calc['discount_amount'],
            ':fin' => $calc['final_payable'],
            ':pst' => $calc['final_payable'] <= 0 ? 'Paid' : 'Unpaid',
            ':enid' => $enrolmentId,
        ]);

        // Approved adjustment audit entries for manual admission discount and/or coupon discount
        if ($calc['discount_amount'] > 0 && SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
            $hasAdjMetaCols = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'source_type')
                && SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'calculation_mode');

            if ($manualOnlyAmt > 0.009) {
                if ($hasAdjMetaCols) {
                    $adj = $pdo->prepare(
                        "INSERT INTO crm_fee_adjustments (
                            student_fee_id, enrolment_id, adjustment_type, calculation_mode, input_value, calculated_amount,
                            reason, status, source_type, requested_by_admin_id, approved_by_admin_id, approved_at
                         ) VALUES (:sfid, :enid, 'Fixed Discount', 'Fixed', :iv, :ca, 'Admission discount applied at enrolment', 'Approved', 'manual', :req, :app, NOW())"
                    );
                } else {
                    $adj = $pdo->prepare(
                        "INSERT INTO crm_fee_adjustments (
                            student_fee_id, enrolment_id, adjustment_type, input_value, calculated_amount,
                            reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
                         ) VALUES (:sfid, :enid, 'Fixed Discount', :iv, :ca, 'Admission discount applied at enrolment', 'Approved', :req, :app, NOW())"
                    );
                }
                $adj->execute([
                    ':sfid' => $studentFeeId,
                    ':enid' => $enrolmentId,
                    ':iv' => $manualOnlyAmt,
                    ':ca' => $manualOnlyAmt,
                    ':req' => $actorId > 0 ? $actorId : null,
                    ':app' => $actorId > 0 ? $actorId : null,
                ]);
            }

            if ($couponAdjAmt > 0.009 && $couponAdj !== null) {
                $cMode = (($couponAdj['discount_type'] ?? 'Fixed Amount') === 'Percentage') ? 'Percentage' : 'Fixed';
                $cType = $cMode === 'Percentage' ? 'Percentage Discount' : 'Fixed Discount';
                $cInputVal = isset($couponAdj['discount_value']) && is_numeric($couponAdj['discount_value'])
                    ? self::roundMoney((float)$couponAdj['discount_value'])
                    : $couponAdjAmt;
                $cCode = Validator::cleanString((string)($couponAdj['coupon_code'] ?? ''), 40);
                $cName = Validator::cleanString((string)($couponAdj['coupon_name'] ?? ''), 120);
                $cReason = trim(sprintf('[Coupon Applied: %s] %s', $cCode !== '' ? $cCode : 'OFFER', $cName));
                $cRefId = isset($couponAdj['coupon_id']) && is_numeric($couponAdj['coupon_id']) ? (int)$couponAdj['coupon_id'] : null;

                if ($hasAdjMetaCols) {
                    $cAdj = $pdo->prepare(
                        "INSERT INTO crm_fee_adjustments (
                            student_fee_id, enrolment_id, adjustment_type, calculation_mode, input_value, calculated_amount,
                            reason, status, source_type, source_ref_id, requested_by_admin_id, approved_by_admin_id, approved_at
                         ) VALUES (:sfid, :enid, :atype, :cmode, :iv, :ca, :rsn, 'Approved', 'coupon', :sref, :req, :app, NOW())"
                    );
                    $cAdj->execute([
                        ':sfid' => $studentFeeId,
                        ':enid' => $enrolmentId,
                        ':atype' => $cType,
                        ':cmode' => $cMode,
                        ':iv' => $cInputVal,
                        ':ca' => $couponAdjAmt,
                        ':rsn' => substr($cReason, 0, 500),
                        ':sref' => $cRefId,
                        ':req' => $actorId > 0 ? $actorId : null,
                        ':app' => $actorId > 0 ? $actorId : null,
                    ]);
                } else {
                    $cAdj = $pdo->prepare(
                        "INSERT INTO crm_fee_adjustments (
                            student_fee_id, enrolment_id, adjustment_type, input_value, calculated_amount,
                            reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
                         ) VALUES (:sfid, :enid, :atype, :iv, :ca, :rsn, 'Approved', :req, :app, NOW())"
                    );
                    $cAdj->execute([
                        ':sfid' => $studentFeeId,
                        ':enid' => $enrolmentId,
                        ':atype' => $cType,
                        ':iv' => $cInputVal,
                        ':ca' => $couponAdjAmt,
                        ':rsn' => substr($cReason, 0, 500),
                        ':req' => $actorId > 0 ? $actorId : null,
                        ':app' => $actorId > 0 ? $actorId : null,
                    ]);
                }
            }
        }

        // Record Advance Payment if > 0
        $advancePaymentResult = null;
        $verifiedAdvancePaid = 0.0;
        if ($advanceAmount > 0 && $advanceInput !== null) {
            $sfStmt = $pdo->prepare("SELECT * FROM crm_student_fees WHERE id = :id LIMIT 1");
            $sfStmt->execute([':id' => $studentFeeId]);
            $sfRow = $sfStmt->fetch() ?: [];

            $enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
            $enStmt->execute([':id' => $enrolmentId]);
            $enRow = $enStmt->fetch() ?: [];

            $advanceType = ($advanceAmount >= $calc['final_payable'] - 0.01) ? 'Full' : 'Advance';
            $advancePaymentResult = self::recordPaymentInternal($pdo, $sfRow, $enRow, [
                'amount' => $advanceAmount,
                'payment_date' => $advanceInput['payment_date'] ?? ($input['admission_date'] ?? date('Y-m-d')),
                'payment_method' => $advanceInput['payment_method'] ?? 'UPI',
                'payment_type' => $advanceType,
                'transaction_reference' => $advanceInput['transaction_reference'] ?? '',
                'notes' => $advanceInput['notes'] ?? 'Initial advance payment at enrolment',
                'received_by_admin_id' => $advanceInput['received_by_admin_id'] ?? $actorId,
                'gateway_verified' => !empty($advanceInput['gateway_verified']),
                'idempotency_key' => $advanceInput['idempotency_key'] ?? '',
            ], $actorId);

            if (($advancePaymentResult['verification_status'] ?? '') === 'Verified') {
                $verifiedAdvancePaid = self::roundMoney((float)$advancePaymentResult['amount']);
            }
        }

        // Create remaining balance installment schedule (Final Payable - Verified Advance)
        $remainingForSchedule = max(0.0, self::roundMoney($calc['final_payable'] - $verifiedAdvancePaid));
        $customInstallments = isset($input['installments']) && is_array($input['installments'])
            ? $input['installments']
            : [];
        $admissionDate = !empty($input['admission_date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$input['admission_date'])
            ? (string)$input['admission_date']
            : date('Y-m-d');
        $installmentStartDate = !empty($input['installment_start_date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$input['installment_start_date'])
            ? (string)$input['installment_start_date']
            : ($verifiedAdvancePaid > 0 ? self::addMonthsIso($admissionDate, 1) : $admissionDate);
        $intervalDays = isset($input['interval_days']) && is_numeric($input['interval_days'])
            ? max(0, min(365, (int)$input['interval_days']))
            : 0;

        if ($remainingForSchedule > 0.009) {
            if (!empty($customInstallments)) {
                self::saveInstallmentSchedule($pdo, $studentFeeId, $customInstallments, $remainingForSchedule);
            } else {
                $count = self::parseInstallmentPlanCount($plan) ?? 1;
                $generated = self::buildEqualInstallments($remainingForSchedule, $count, $installmentStartDate, $intervalDays);
                self::saveInstallmentSchedule($pdo, $studentFeeId, $generated, $remainingForSchedule);
            }
        } elseif ($calc['final_payable'] > 0 && $verifiedAdvancePaid >= $calc['final_payable'] - 0.01) {
            // Fully settled upfront by advance/full payment
            $pdo->prepare("UPDATE crm_student_fees SET installment_plan = 'Full Payment' WHERE id = :id")
                ->execute([':id' => $studentFeeId]);
        }

        $summary = self::recalculateStudentFee($pdo, $studentFeeId);

        $resultMeta = [
            'student_fee_id' => $studentFeeId,
            'final_payable' => $calc['final_payable'],
            'verified_advance_paid' => $verifiedAdvancePaid,
            'remaining_balance' => $summary['outstanding_balance'] ?? $remainingForSchedule,
            'advance_payment_id' => $advancePaymentResult['payment_id'] ?? null,
            'advance_receipt_number' => $advancePaymentResult['receipt_number'] ?? null,
            'advance_verification_status' => $advancePaymentResult['verification_status'] ?? null,
            'auto_confirmed_enrolment' => $advancePaymentResult['auto_confirmed_enrolment'] ?? false,
            'summary' => $summary,
        ];

        return $studentFeeId;
    }

    public static function isValidInstallmentPlan(string $plan): bool
    {
        if ($plan === 'Full Payment' || $plan === 'Custom') {
            return true;
        }
        return preg_match('/^([2-9]|1[0-2])\s+Installments$/', $plan) === 1;
    }

    public static function parseInstallmentPlanCount(string $plan): ?int
    {
        if ($plan === 'Full Payment') {
            return 1;
        }
        if (preg_match('/^([2-9]|1[0-2])\s+Installments$/', $plan, $m) === 1) {
            return (int)$m[1];
        }
        return null;
    }

    public static function formatInstallmentPlanName(int $count): string
    {
        $clamped = max(1, min(12, $count));
        return $clamped === 1 ? 'Full Payment' : "{$clamped} Installments";
    }

    public static function addMonthsIso(string $isoDate, int $monthsToAdd): string
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $isoDate, $m)) {
            $isoDate = date('Y-m-d');
            preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $isoDate, $m);
        }
        $year = (int)$m[1];
        $month = (int)$m[2];
        $day = (int)$m[3];

        $totalMonths = ($year * 12) + ($month - 1) + $monthsToAdd;
        $targetYear = intdiv($totalMonths, 12);
        $targetMonth = ($totalMonths % 12) + 1;
        $maxDays = cal_days_in_month(CAL_GREGORIAN, $targetMonth, $targetYear);
        $clampedDay = min($day, $maxDays);

        return sprintf('%04d-%02d-%02d', $targetYear, $targetMonth, $clampedDay);
    }

    public static function addDaysIso(string $isoDate, int $daysToAdd): string
    {
        $dt = \DateTimeImmutable::createFromFormat('Y-m-d', $isoDate) ?: new \DateTimeImmutable('today');
        return $dt->modify(($daysToAdd >= 0 ? '+' : '') . $daysToAdd . ' days')->format('Y-m-d');
    }

    public static function buildEqualInstallments(float $total, int $count, string $startDate, int $intervalDays = 0): array
    {
        $count = max(1, min(12, $count));
        $totalCents = (int)round($total * 100);
        $baseCents = intdiv($totalCents, $count);
        $remainder = $totalCents - ($baseCents * $count);

        $rows = [];
        for ($i = 0; $i < $count; $i++) {
            $cents = $baseCents + ($i === $count - 1 ? $remainder : 0);
            $dueDate = $intervalDays > 0
                ? self::addDaysIso($startDate, $i * $intervalDays)
                : self::addMonthsIso($startDate, $i);
            $rows[] = [
                'title' => $count === 1 ? 'Full Payment' : ('Installment ' . ($i + 1)),
                'amount_due' => round($cents / 100, 2),
                'due_date' => $dueDate,
            ];
        }
        return $rows;
    }

    /**
     * Replaces pending/unpaid installment schedule or writes fresh installments summing to $targetBalance.
     */
    public static function saveInstallmentSchedule(PDO $pdo, int $studentFeeId, array $rows, float $targetBalance): void
    {
        if (count($rows) < 1 || count($rows) > 12) {
            self::abortInTx($pdo, 'Installment schedule must contain between 1 and 12 installments.', 422);
        }

        $clean = [];
        $sum = 0.0;
        foreach ($rows as $idx => $r) {
            $amt = isset($r['amount_due']) && is_numeric($r['amount_due']) ? self::roundMoney((float)$r['amount_due']) : 0.0;
            $due = Validator::cleanString($r['due_date'] ?? '', 20);
            if ($amt <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $due)) {
                self::abortInTx($pdo, 'Each installment requires a positive amount_due and valid YYYY-MM-DD due_date.', 422);
            }
            $title = Validator::cleanString($r['title'] ?? ('Installment ' . ($idx + 1)), 100);
            $clean[] = [
                'number' => $idx + 1,
                'title' => $title !== '' ? $title : ('Installment ' . ($idx + 1)),
                'amount_due' => $amt,
                'due_date' => $due,
                'notes' => Validator::cleanString($r['notes'] ?? '', 500),
            ];
            $sum = self::roundMoney($sum + $amt);
        }

        if ($targetBalance > 0 && abs($sum - self::roundMoney($targetBalance)) > 0.02) {
            self::abortInTx(
                $pdo,
                sprintf('Installment total (%.2f) must match Remaining Balance after Advance (%.2f).', $sum, $targetBalance),
                422
            );
        }

        $pdo->prepare("DELETE FROM crm_fee_installments WHERE student_fee_id = :sfid")->execute([':sfid' => $studentFeeId]);
        $ins = $pdo->prepare(
            "INSERT INTO crm_fee_installments (student_fee_id, installment_number, title, amount_due, due_date, amount_paid, status, notes)
             VALUES (:sfid, :num, :title, :amt, :due, 0.00, :st, :notes)"
        );
        $today = date('Y-m-d');
        foreach ($clean as $item) {
            $ins->execute([
                ':sfid' => $studentFeeId,
                ':num' => $item['number'],
                ':title' => $item['title'],
                ':amt' => $item['amount_due'],
                ':due' => $item['due_date'],
                ':st' => $item['due_date'] < $today ? 'Overdue' : 'Pending',
                ':notes' => $item['notes'] !== '' ? $item['notes'] : null,
            ]);
        }

        self::recalculateStudentFee($pdo, $studentFeeId);
    }

    /**
     * Computes authoritative Scholarship, Coupon, and Other approved discounts for a student fee account
     * without double-counting coupon adjustments vs applied coupon assignments, and never allowing
     * revoked/removed/rejected/pending items or negative totals.
     */
    public static function resolveDiscountsBreakdownInTx(PDO $pdo, array $sf): array
    {
        $studentFeeId = (int)$sf['id'];
        $enrolmentId = (int)$sf['enrolment_id'];
        $grossFee = self::roundMoney(
            max(0.0, (float)($sf['course_fee'] ?? 0))
            + max(0.0, (float)($sf['registration_fee'] ?? 0))
            + max(0.0, (float)($sf['admission_fee'] ?? 0))
            + max(0.0, (float)($sf['additional_charges'] ?? 0))
        );

        $rawScholarship = 0.0;
        $rawOther = 0.0;
        $rawAdjCoupon = 0.0;
        $hasAnyAdjRow = false;

        if (SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
            $hasSourceType = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'source_type');
            $adjStmt = $pdo->prepare(
                "SELECT id, adjustment_type, calculated_amount, reason, status"
                . ($hasSourceType ? ", source_type" : "") . "
                 FROM crm_fee_adjustments
                 WHERE student_fee_id = :sfid"
            );
            $adjStmt->execute([':sfid' => $studentFeeId]);
            foreach ($adjStmt->fetchAll() as $row) {
                $hasAnyAdjRow = true;
                if ((string)($row['status'] ?? '') !== 'Approved') {
                    continue;
                }
                $amt = max(0.0, self::roundMoney((float)($row['calculated_amount'] ?? 0)));
                if ($amt <= 0.0) {
                    continue;
                }
                $type = (string)($row['adjustment_type'] ?? '');
                $reason = trim((string)($row['reason'] ?? ''));
                $sourceType = $hasSourceType ? (string)($row['source_type'] ?? '') : '';

                $isCouponRow = $sourceType === 'coupon'
                    || str_starts_with($reason, '[Coupon Applied:')
                    || str_starts_with($reason, '[Coupon Redeemed:')
                    || str_starts_with($reason, '[Coupon Revoked:')
                    || str_starts_with($reason, '[Coupon Reversed:');

                if ($isCouponRow) {
                    $rawAdjCoupon = self::roundMoney($rawAdjCoupon + $amt);
                } elseif ($sourceType === 'scholarship' || $type === 'Scholarship') {
                    $rawScholarship = self::roundMoney($rawScholarship + $amt);
                } else {
                    $rawOther = self::roundMoney($rawOther + $amt);
                }
            }
        }

        $rawAssignmentCoupon = 0.0;
        $hasAnyAssignmentRow = false;
        if (SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
            $caStmt = $pdo->prepare(
                "SELECT id, status, fee_adjustment_applied, discount_amount
                 FROM crm_coupon_assignments
                 WHERE enrolment_id = :enid"
            );
            $caStmt->execute([':enid' => $enrolmentId]);
            foreach ($caStmt->fetchAll() as $ca) {
                $hasAnyAssignmentRow = true;
                $caStatus = (string)($ca['status'] ?? '');
                $isFeeApplied = (int)($ca['fee_adjustment_applied'] ?? 0) === 1;
                if ($isFeeApplied && in_array($caStatus, ['Applied', 'Accepted', 'Pending Enrolment', 'Redeemed'], true)) {
                    $rawAssignmentCoupon = self::roundMoney(
                        $rawAssignmentCoupon + max(0.0, self::roundMoney((float)($ca['discount_amount'] ?? 0)))
                    );
                }
            }
        }

        if ($rawAssignmentCoupon > 0.009) {
            // Authoritative applied coupon assignment takes precedence over adjustment row to avoid double-counting
            $rawCoupon = $rawAssignmentCoupon;
        } elseif ($hasAnyAssignmentRow) {
            // Coupon assignments exist on this enrolment and none are currently applied/redeemed -> zero coupon discount
            $rawCoupon = 0.0;
        } else {
            // No coupon assignment rows yet (e.g. mid-enrolment creation right before assignCouponInTx)
            $rawCoupon = $rawAdjCoupon;
        }

        // Preserve legacy stored discount_amount ONLY when zero ledger or assignment rows exist at all
        if (!$hasAnyAdjRow && !$hasAnyAssignmentRow && $rawScholarship <= 0.0 && $rawCoupon <= 0.0 && $rawOther <= 0.0) {
            $legacyStored = max(0.0, self::roundMoney((float)($sf['discount_amount'] ?? 0)));
            if ($legacyStored > 0.009) {
                $rawOther = $legacyStored;
            }
        }

        // Clamp strictly within grossFee without ever letting total discount exceed gross or go negative
        $rem = $grossFee;
        $scholarship = min($rem, $rawScholarship);
        $rem = max(0.0, self::roundMoney($rem - $scholarship));

        $coupon = min($rem, $rawCoupon);
        $rem = max(0.0, self::roundMoney($rem - $coupon));

        $other = min($rem, $rawOther);
        $totalDiscount = min($grossFee, self::roundMoney($scholarship + $coupon + $other));

        $taxPercent = max(0.0, min(100.0, self::roundMoney((float)($sf['tax_percent'] ?? 0))));
        $taxable = max(0.0, self::roundMoney($grossFee - $totalDiscount));
        $taxAmount = self::roundMoney($taxable * ($taxPercent / 100.0));
        $finalPayable = self::roundMoney($taxable + $taxAmount);

        return [
            'gross_fee' => $grossFee,
            'scholarship_discount' => self::roundMoney($scholarship),
            'coupon_discount' => self::roundMoney($coupon),
            'other_discount' => self::roundMoney($other),
            'discount_amount' => $totalDiscount,
            'taxable_amount' => $taxable,
            'tax_percent' => $taxPercent,
            'tax_amount' => $taxAmount,
            'final_payable' => $finalPayable,
        ];
    }

    /**
     * Synchronizes remaining unpaid installment rows (or creates a balance installment when all prior
     * installments are already paid and balance increased) so sum of active installments equals
     * Remaining Balance cleanly.
     */
    public static function syncInstallmentsToRemainingBalance(PDO $pdo, int $studentFeeId, string $adjustmentNote = 'Updated after fee adjustment'): void
    {
        $sfStmt = $pdo->prepare(
            "SELECT sf.id, sf.final_payable, en.admission_date
             FROM crm_student_fees sf
             INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
             WHERE sf.id = :id
             LIMIT 1"
        );
        $sfStmt->execute([':id' => $studentFeeId]);
        $sf = $sfStmt->fetch();
        if (!$sf) {
            return;
        }

        $finalPayable = self::roundMoney((float)$sf['final_payable']);

        $hasPaymentType = SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type');
        $payStmt = $pdo->prepare(
            "SELECT amount" . ($hasPaymentType ? ", payment_type" : "") . "
             FROM crm_payments
             WHERE student_fee_id = :sfid AND verification_status = 'Verified' AND is_reversed = 0"
        );
        $payStmt->execute([':sfid' => $studentFeeId]);
        $grossPaid = 0.0;
        $advancePaid = 0.0;
        foreach ($payStmt->fetchAll() as $p) {
            $amt = self::roundMoney((float)$p['amount']);
            $grossPaid = self::roundMoney($grossPaid + $amt);
            if ($hasPaymentType && (($p['payment_type'] ?? '') === 'Advance')) {
                $advancePaid = self::roundMoney($advancePaid + $amt);
            }
        }

        $refStmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount), 0) FROM crm_refunds WHERE student_fee_id = :sfid AND status = 'Processed'"
        );
        $refStmt->execute([':sfid' => $studentFeeId]);
        $refunded = self::roundMoney((float)$refStmt->fetchColumn());
        $netPaid = max(0.0, self::roundMoney($grossPaid - $refunded));

        $instStmt = $pdo->prepare(
            "SELECT * FROM crm_fee_installments
             WHERE student_fee_id = :sfid AND status NOT IN ('Cancelled','Waived')
             ORDER BY installment_number ASC, id ASC"
        );
        $instStmt->execute([':sfid' => $studentFeeId]);
        $allInst = $instStmt->fetchAll();
        if (empty($allInst)) {
            return;
        }

        $paidInstTotal = 0.0;
        $unpaidRows = [];
        $maxNum = 0;
        foreach ($allInst as $inst) {
            $maxNum = max($maxNum, (int)$inst['installment_number']);
            if ((string)$inst['status'] === 'Paid') {
                $paidInstTotal = self::roundMoney($paidInstTotal + (float)$inst['amount_due']);
            } else {
                $unpaidRows[] = $inst;
            }
        }

        $subsequentPaid = max(0.0, self::roundMoney($netPaid - $advancePaid));
        $coveredPreSchedule = $advancePaid > 0.0 ? $advancePaid : 0.0;
        if ($paidInstTotal > 0.009) {
            // Paid installments represent portion of netPaid already mapped to Paid rows
            $remainingUnpaidTarget = max(0.0, self::roundMoney($finalPayable - $coveredPreSchedule - max($paidInstTotal, $subsequentPaid)));
            // Fallback exact reconciliation: outstanding_balance minus any unallocated remaining unpaid rows' net
            $exactOutstanding = max(0.0, self::roundMoney($finalPayable - $netPaid));
            $unpaidPaidSoFar = 0.0;
            foreach ($unpaidRows as $ur) {
                $unpaidPaidSoFar = self::roundMoney($unpaidPaidSoFar + (float)$ur['amount_paid']);
            }
            $remainingUnpaidTarget = self::roundMoney($exactOutstanding + $unpaidPaidSoFar);
        } else {
            $exactOutstanding = max(0.0, self::roundMoney($finalPayable - $netPaid));
            $unpaidPaidSoFar = 0.0;
            foreach ($unpaidRows as $ur) {
                $unpaidPaidSoFar = self::roundMoney($unpaidPaidSoFar + (float)$ur['amount_paid']);
            }
            $remainingUnpaidTarget = self::roundMoney($exactOutstanding + $unpaidPaidSoFar);
        }

        if (empty($unpaidRows)) {
            $exactOutstanding = max(0.0, self::roundMoney($finalPayable - $netPaid));
            if ($exactOutstanding > 0.02) {
                $dueDate = date('Y-m-d', strtotime('+7 days'));
                $pdo->prepare(
                    "INSERT INTO crm_fee_installments (
                        student_fee_id, installment_number, title, amount_due, due_date, amount_paid, status, notes
                     ) VALUES (:sfid, :num, 'Balance Adjustment Installment', :amt, :due, 0.00, 'Pending', :notes)"
                )->execute([
                    ':sfid' => $studentFeeId,
                    ':num' => $maxNum + 1,
                    ':amt' => $exactOutstanding,
                    ':due' => $dueDate,
                    ':notes' => substr($adjustmentNote, 0, 500),
                ]);
            }
            return;
        }

        $currentUnpaidDue = 0.0;
        foreach ($unpaidRows as $ur) {
            $currentUnpaidDue = self::roundMoney($currentUnpaidDue + (float)$ur['amount_due']);
        }
        $diff = self::roundMoney($remainingUnpaidTarget - $currentUnpaidDue);
        if (abs($diff) <= 0.02) {
            return;
        }

        $updStmt = $pdo->prepare("UPDATE crm_fee_installments SET amount_due = :amt, status = :st WHERE id = :id");
        if ($diff < 0) {
            // Fee decreased (discount applied/increased) -> reduce from last unpaid installment backwards down to amount_paid
            $toReduce = abs($diff);
            for ($i = count($unpaidRows) - 1; $i >= 0 && $toReduce > 0.009; $i--) {
                $row = $unpaidRows[$i];
                $due = self::roundMoney((float)$row['amount_due']);
                $paid = self::roundMoney((float)$row['amount_paid']);
                $reducible = max(0.0, self::roundMoney($due - $paid));
                if ($reducible <= 0.009) {
                    continue;
                }
                $cut = min($reducible, $toReduce);
                $newDue = max($paid, self::roundMoney($due - $cut));
                $toReduce = max(0.0, self::roundMoney($toReduce - $cut));

                $newStatus = (string)$row['status'];
                if ($newDue <= 0.009 && $paid <= 0.009) {
                    $newStatus = 'Waived';
                } elseif ($paid >= $newDue - 0.009 && $newDue > 0) {
                    $newStatus = 'Paid';
                }
                $updStmt->execute([
                    ':amt' => $newDue,
                    ':st' => $newStatus,
                    ':id' => (int)$row['id'],
                ]);
            }
        } else {
            // Fee increased (coupon/scholarship revoked/removed or edited down) -> add difference to last unpaid installment
            $lastRow = $unpaidRows[count($unpaidRows) - 1];
            $newDue = self::roundMoney((float)$lastRow['amount_due'] + $diff);
            $newStatus = ((string)$lastRow['due_date'] < date('Y-m-d')) ? 'Overdue' : ((float)$lastRow['amount_paid'] > 0 ? 'Partially Paid' : 'Pending');
            $updStmt->execute([
                ':amt' => $newDue,
                ':st' => $newStatus,
                ':id' => (int)$lastRow['id'],
            ]);
        }
    }

    /**
     * Authoritative recalculation of discounts, final_payable, verified advance/subsequent collections,
     * refunds, remaining balance, targeted + sequential installment allocations,
     * and synchronized fee_status + crm_enrolments.payment_status.
     */
    public static function recalculateStudentFee(PDO $pdo, int $studentFeeId): array
    {
        $sfStmt = $pdo->prepare(
            "SELECT sf.*, en.enrolment_status
             FROM crm_student_fees sf
             INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
             WHERE sf.id = :id
             LIMIT 1"
        );
        $sfStmt->execute([':id' => $studentFeeId]);
        $sf = $sfStmt->fetch();
        if (!$sf) {
            return [];
        }

        $discBreakdown = self::resolveDiscountsBreakdownInTx($pdo, $sf);
        $grossFee = $discBreakdown['gross_fee'];
        $scholarshipDiscount = $discBreakdown['scholarship_discount'];
        $couponDiscount = $discBreakdown['coupon_discount'];
        $otherDiscount = $discBreakdown['other_discount'];
        $totalDiscount = $discBreakdown['discount_amount'];
        $taxAmount = $discBreakdown['tax_amount'];
        $finalPayable = $discBreakdown['final_payable'];

        $hasPaymentType = SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type');
        $payStmt = $pdo->prepare(
            "SELECT id, installment_id, amount, payment_date" . ($hasPaymentType ? ", payment_type" : "") . "
             FROM crm_payments
             WHERE student_fee_id = :sfid AND verification_status = 'Verified' AND is_reversed = 0
             ORDER BY payment_date ASC, id ASC"
        );
        $payStmt->execute([':sfid' => $studentFeeId]);
        $verifiedPayments = $payStmt->fetchAll();

        $grossPaid = 0.0;
        $totalAdvancePaid = 0.0;
        foreach ($verifiedPayments as $vp) {
            $pAmt = self::roundMoney((float)$vp['amount']);
            $grossPaid = self::roundMoney($grossPaid + $pAmt);
            if ($hasPaymentType && (($vp['payment_type'] ?? 'Installment') === 'Advance')) {
                $totalAdvancePaid = self::roundMoney($totalAdvancePaid + $pAmt);
            }
        }
        $subsequentPaid = max(0.0, self::roundMoney($grossPaid - $totalAdvancePaid));

        $processedRefundStmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount), 0) FROM crm_refunds
             WHERE student_fee_id = :sfid AND status = 'Processed'"
        );
        $processedRefundStmt->execute([':sfid' => $studentFeeId]);
        $totalRefunded = self::roundMoney((float)$processedRefundStmt->fetchColumn());

        $pendingRefundStmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount), 0) FROM crm_refunds
             WHERE student_fee_id = :sfid AND status IN ('Requested','Approved')"
        );
        $pendingRefundStmt->execute([':sfid' => $studentFeeId]);
        $pendingRefundAmount = self::roundMoney((float)$pendingRefundStmt->fetchColumn());

        $netPaid = max(0.0, self::roundMoney($grossPaid - $totalRefunded));
        $outstanding = max(0.0, self::roundMoney($finalPayable - $netPaid));

        // Fetch active installments
        $instStmt = $pdo->prepare(
            "SELECT * FROM crm_fee_installments
             WHERE student_fee_id = :sfid AND status NOT IN ('Cancelled','Waived')
             ORDER BY installment_number ASC, id ASC"
        );
        $instStmt->execute([':sfid' => $studentFeeId]);
        $installments = $instStmt->fetchAll();

        $installmentsTotal = 0.0;
        $instById = [];
        $allocatedByInstId = [];
        foreach ($installments as $inst) {
            $iid = (int)$inst['id'];
            $installmentsTotal = self::roundMoney($installmentsTotal + (float)$inst['amount_due']);
            $instById[$iid] = $inst;
            $allocatedByInstId[$iid] = 0.0;
        }

        // Determine if schedule was generated on Remaining Balance after Advance vs full Final Payable
        $isPostAdvanceSchedule = $totalAdvancePaid > 0.0
            && !empty($installments)
            && $installmentsTotal <= max(0.0, self::roundMoney($finalPayable - $totalAdvancePaid)) + 0.05;

        $eligiblePayments = [];
        $eligibleGross = 0.0;
        foreach ($verifiedPayments as $vp) {
            if ($isPostAdvanceSchedule && $hasPaymentType && (($vp['payment_type'] ?? 'Installment') === 'Advance')) {
                continue;
            }
            $eligiblePayments[] = $vp;
            $eligibleGross = self::roundMoney($eligibleGross + (float)$vp['amount']);
        }

        $maxInstallmentCredit = $isPostAdvanceSchedule
            ? max(0.0, self::roundMoney($eligibleGross - max(0.0, $totalRefunded - $totalAdvancePaid)))
            : $netPaid;

        // Pass 1: Allocate targeted payments (with explicit installment_id) to their target installment
        $remainingCap = $maxInstallmentCredit;
        $unlinkedPool = 0.0;

        foreach ($eligiblePayments as $ep) {
            if ($remainingCap <= 0.009) {
                break;
            }
            $amt = min($remainingCap, self::roundMoney((float)$ep['amount']));
            $remainingCap = max(0.0, self::roundMoney($remainingCap - $amt));

            $targetIid = isset($ep['installment_id']) && $ep['installment_id'] !== null ? (int)$ep['installment_id'] : 0;
            if ($targetIid > 0 && isset($instById[$targetIid])) {
                $targetDue = self::roundMoney((float)$instById[$targetIid]['amount_due']);
                $room = max(0.0, self::roundMoney($targetDue - $allocatedByInstId[$targetIid]));
                $directApply = min($amt, $room);
                $allocatedByInstId[$targetIid] = self::roundMoney($allocatedByInstId[$targetIid] + $directApply);
                $spill = max(0.0, self::roundMoney($amt - $directApply));
                $unlinkedPool = self::roundMoney($unlinkedPool + $spill);
            } else {
                $unlinkedPool = self::roundMoney($unlinkedPool + $amt);
            }
        }

        // Pass 2: Allocate unlinked payments (and any overpayment spillover) sequentially oldest-first
        $today = date('Y-m-d');
        $hasOverdue = false;
        $overdueCount = 0;
        $instUpd = $pdo->prepare(
            "UPDATE crm_fee_installments
             SET amount_paid = :ap, status = :st, paid_at = :pat
             WHERE id = :id"
        );

        foreach ($installments as $inst) {
            $iid = (int)$inst['id'];
            $dueAmt = self::roundMoney((float)$inst['amount_due']);
            $alreadyTargeted = $allocatedByInstId[$iid];
            $room = max(0.0, self::roundMoney($dueAmt - $alreadyTargeted));
            $seqApply = min($room, max(0.0, $unlinkedPool));
            $allocated = self::roundMoney($alreadyTargeted + $seqApply);
            $unlinkedPool = max(0.0, self::roundMoney($unlinkedPool - $seqApply));

            if ($allocated >= $dueAmt - 0.009 && $dueAmt > 0) {
                $allocated = $dueAmt;
                $iStatus = 'Paid';
                $paidAt = $inst['paid_at'] ?: date('Y-m-d H:i:s');
            } elseif ($allocated > 0.009) {
                if ((string)$inst['due_date'] < $today) {
                    $iStatus = 'Overdue';
                    $hasOverdue = true;
                    $overdueCount++;
                } else {
                    $iStatus = 'Partially Paid';
                }
                $paidAt = $inst['paid_at'] ?: date('Y-m-d H:i:s');
            } else {
                if ((string)$inst['due_date'] < $today) {
                    $iStatus = 'Overdue';
                    $hasOverdue = true;
                    $overdueCount++;
                } else {
                    $iStatus = 'Pending';
                }
                $paidAt = null;
            }

            $instUpd->execute([
                ':ap' => $allocated,
                ':st' => $iStatus,
                ':pat' => $paidAt,
                ':id' => $iid,
            ]);
        }

        // Determine authoritative Fee Status
        $enrolStatus = (string)($sf['enrolment_status'] ?? 'Enrolled');
        if ($enrolStatus === 'Cancelled') {
            if ($totalRefunded > 0 && $grossPaid > 0 && $totalRefunded < $grossPaid - 0.009) {
                $feeStatus = 'Partially Refunded';
            } elseif ($totalRefunded > 0) {
                $feeStatus = 'Refunded';
            } else {
                $feeStatus = 'Cancelled';
            }
        } elseif ($pendingRefundAmount > 0) {
            $feeStatus = 'Refund Pending';
        } elseif ($totalRefunded > 0 && $grossPaid > 0 && $totalRefunded >= $grossPaid - 0.009) {
            $feeStatus = 'Refunded';
        } elseif ($totalRefunded > 0 && $grossPaid > 0) {
            $feeStatus = 'Partially Refunded';
        } elseif ($finalPayable <= 0 || ($grossPaid > 0 && $outstanding <= 0.009)) {
            $feeStatus = 'Paid';
            $outstanding = 0.0;
        } elseif ($hasOverdue) {
            $feeStatus = 'Overdue';
        } elseif ($netPaid > 0) {
            $feeStatus = 'Partially Paid';
        } else {
            $feeStatus = 'Unpaid';
        }

        $dbFeeStatus = self::normalizeFeeStatusForTable($pdo, 'crm_student_fees', 'fee_status', $feeStatus, $outstanding);
        $dbEnrolPayStatus = self::normalizeFeeStatusForTable($pdo, 'crm_enrolments', 'payment_status', $feeStatus, $outstanding);

        $hasBreakdownCols = SchemaCompat::hasColumn($pdo, 'crm_student_fees', 'scholarship_discount')
            && SchemaCompat::hasColumn($pdo, 'crm_student_fees', 'coupon_discount')
            && SchemaCompat::hasColumn($pdo, 'crm_student_fees', 'other_discount');

        if ($hasBreakdownCols) {
            $updSf = $pdo->prepare(
                "UPDATE crm_student_fees
                 SET discount_amount = :disc,
                     scholarship_discount = :schd,
                     coupon_discount = :cpnd,
                     other_discount = :othd,
                     tax_amount = :ta,
                     final_payable = :fp,
                     total_paid = :tp,
                     total_refunded = :tr,
                     outstanding_balance = :ob,
                     fee_status = :fs
                 WHERE id = :id"
            );
            $updSf->execute([
                ':disc' => $totalDiscount,
                ':schd' => $scholarshipDiscount,
                ':cpnd' => $couponDiscount,
                ':othd' => $otherDiscount,
                ':ta' => $taxAmount,
                ':fp' => $finalPayable,
                ':tp' => $grossPaid,
                ':tr' => $totalRefunded,
                ':ob' => $outstanding,
                ':fs' => $dbFeeStatus,
                ':id' => $studentFeeId,
            ]);
        } else {
            $updSf = $pdo->prepare(
                "UPDATE crm_student_fees
                 SET discount_amount = :disc,
                     tax_amount = :ta,
                     final_payable = :fp,
                     total_paid = :tp,
                     total_refunded = :tr,
                     outstanding_balance = :ob,
                     fee_status = :fs
                 WHERE id = :id"
            );
            $updSf->execute([
                ':disc' => $totalDiscount,
                ':ta' => $taxAmount,
                ':fp' => $finalPayable,
                ':tp' => $grossPaid,
                ':tr' => $totalRefunded,
                ':ob' => $outstanding,
                ':fs' => $dbFeeStatus,
                ':id' => $studentFeeId,
            ]);
        }

        $updEn = $pdo->prepare(
            "UPDATE crm_enrolments
             SET total_fee = :tot, discount_amount = :disc, final_fee = :fin, payment_status = :pst
             WHERE id = :enid"
        );
        $updEn->execute([
            ':tot' => $grossFee,
            ':disc' => $totalDiscount,
            ':fin' => $finalPayable,
            ':pst' => $dbEnrolPayStatus,
            ':enid' => (int)$sf['enrolment_id'],
        ]);

        return [
            'student_fee_id' => $studentFeeId,
            'gross_fee' => $grossFee,
            'discount_amount' => $totalDiscount,
            'scholarship_discount' => $scholarshipDiscount,
            'coupon_discount' => $couponDiscount,
            'other_discount' => $otherDiscount,
            'tax_amount' => $taxAmount,
            'total_paid' => $grossPaid,
            'total_advance_paid' => $totalAdvancePaid,
            'subsequent_paid' => $subsequentPaid,
            'total_refunded' => $totalRefunded,
            'pending_refund_amount' => $pendingRefundAmount,
            'net_paid' => $netPaid,
            'final_payable' => $finalPayable,
            'outstanding_balance' => $outstanding,
            'overdue_installments_count' => $overdueCount,
            'fee_status' => $dbFeeStatus,
        ];
    }
}
