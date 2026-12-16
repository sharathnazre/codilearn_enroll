<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Authoritative server-side Fee Calculation, Installment Allocation, Payment Reconciliation,
 * and Student Fee Account Synchronization.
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
        'Refunded',
        'Cancelled',
    ];

    public const VALID_PAYMENT_METHODS = [
        'Cash',
        'Bank Transfer',
        'UPI',
        'Card',
        'Payment Gateway',
        'Other',
    ];

    public static function roundMoney(float $amount): float
    {
        return round($amount, 2);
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
     * Creates a Student Fee Account (and initial installment schedule) inside an open transaction.
     */
    public static function createStudentFeeAccount(PDO $pdo, int $enrolmentId, array $input, int $actorId): int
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

        // Optional approved adjustment audit entry if initial discount > 0
        if ($calc['discount_amount'] > 0 && SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
            $adj = $pdo->prepare(
                "INSERT INTO crm_fee_adjustments (
                    student_fee_id, enrolment_id, adjustment_type, input_value, calculated_amount,
                    reason, status, requested_by_admin_id, approved_by_admin_id, approved_at
                 ) VALUES (:sfid, :enid, 'Fixed Discount', :iv, :ca, 'Admission discount applied at enrolment', 'Approved', :req, :app, NOW())"
            );
            $adj->execute([
                ':sfid' => $studentFeeId,
                ':enid' => $enrolmentId,
                ':iv' => $calc['discount_amount'],
                ':ca' => $calc['discount_amount'],
                ':req' => $actorId > 0 ? $actorId : null,
                ':app' => $actorId > 0 ? $actorId : null,
            ]);
        }

        // Create initial installment schedule if requested
        $customInstallments = isset($input['installments']) && is_array($input['installments'])
            ? $input['installments']
            : [];
        $admissionDate = !empty($input['admission_date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$input['admission_date'])
            ? (string)$input['admission_date']
            : date('Y-m-d');
        $installmentStartDate = !empty($input['installment_start_date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$input['installment_start_date'])
            ? (string)$input['installment_start_date']
            : $admissionDate;
        $intervalDays = isset($input['interval_days']) && is_numeric($input['interval_days'])
            ? max(0, min(365, (int)$input['interval_days']))
            : 0;

        if ($calc['final_payable'] > 0) {
            if (!empty($customInstallments)) {
                self::saveInstallmentSchedule($pdo, $studentFeeId, $customInstallments, $calc['final_payable']);
            } else {
                $count = self::parseInstallmentPlanCount($plan) ?? 1;
                $generated = self::buildEqualInstallments($calc['final_payable'], $count, $installmentStartDate, $intervalDays);
                self::saveInstallmentSchedule($pdo, $studentFeeId, $generated, $calc['final_payable']);
            }
        }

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
     * Replaces pending/unpaid installment schedule or writes fresh installments summing to $finalPayable.
     */
    public static function saveInstallmentSchedule(PDO $pdo, int $studentFeeId, array $rows, float $finalPayable): void
    {
        if (count($rows) < 1 || count($rows) > 12) {
            Response::error('Installment schedule must contain between 1 and 12 installments.', 422);
        }

        $clean = [];
        $sum = 0.0;
        foreach ($rows as $idx => $r) {
            $amt = isset($r['amount_due']) && is_numeric($r['amount_due']) ? self::roundMoney((float)$r['amount_due']) : 0.0;
            $due = Validator::cleanString($r['due_date'] ?? '', 20);
            if ($amt <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $due)) {
                Response::error('Each installment requires a positive amount_due and valid YYYY-MM-DD due_date.', 422);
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

        if ($finalPayable > 0 && abs($sum - self::roundMoney($finalPayable)) > 0.01) {
            Response::error(
                sprintf('Installment total (%.2f) must match Final Payable (%.2f).', $sum, $finalPayable),
                422
            );
        }

        // Preserve any already-paid payments by re-allocating after rebuilding schedule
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
     * Authoritative recalculation of net paid, refunded, outstanding balance, installment allocations,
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

        // Recalculate discount total from approved adjustments if present, without clobbering manual admission discount unless adjustments exist
        $verifiedPaidStmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount), 0) FROM crm_payments
             WHERE student_fee_id = :sfid AND verification_status = 'Verified' AND is_reversed = 0"
        );
        $verifiedPaidStmt->execute([':sfid' => $studentFeeId]);
        $grossPaid = self::roundMoney((float)$verifiedPaidStmt->fetchColumn());

        $refundStmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount), 0) FROM crm_refunds
             WHERE student_fee_id = :sfid AND status IN ('Approved','Processed')"
        );
        $refundStmt->execute([':sfid' => $studentFeeId]);
        $totalRefunded = self::roundMoney((float)$refundStmt->fetchColumn());

        $finalPayable = self::roundMoney((float)$sf['final_payable']);
        $netPaid = max(0.0, self::roundMoney($grossPaid - $totalRefunded));
        $outstanding = max(0.0, self::roundMoney($finalPayable - $netPaid));

        // Allocate netPaid sequentially across active installments
        $instStmt = $pdo->prepare(
            "SELECT * FROM crm_fee_installments
             WHERE student_fee_id = :sfid AND status NOT IN ('Cancelled','Waived')
             ORDER BY installment_number ASC, id ASC"
        );
        $instStmt->execute([':sfid' => $studentFeeId]);
        $installments = $instStmt->fetchAll();

        $remainingCredit = $netPaid;
        $today = date('Y-m-d');
        $hasOverdue = false;
        $instUpd = $pdo->prepare(
            "UPDATE crm_fee_installments
             SET amount_paid = :ap, status = :st, paid_at = :pat
             WHERE id = :id"
        );

        foreach ($installments as $inst) {
            $dueAmt = self::roundMoney((float)$inst['amount_due']);
            $allocated = min($dueAmt, max(0.0, $remainingCredit));
            $allocated = self::roundMoney($allocated);
            $remainingCredit = max(0.0, self::roundMoney($remainingCredit - $allocated));

            if ($allocated >= $dueAmt && $dueAmt > 0) {
                $iStatus = 'Paid';
                $paidAt = $inst['paid_at'] ?: date('Y-m-d H:i:s');
            } elseif ($allocated > 0) {
                if ((string)$inst['due_date'] < $today) {
                    $iStatus = 'Overdue';
                    $hasOverdue = true;
                } else {
                    $iStatus = 'Partially Paid';
                }
                $paidAt = $inst['paid_at'] ?: date('Y-m-d H:i:s');
            } else {
                if ((string)$inst['due_date'] < $today) {
                    $iStatus = 'Overdue';
                    $hasOverdue = true;
                } else {
                    $iStatus = 'Pending';
                }
                $paidAt = null;
            }

            $instUpd->execute([
                ':ap' => $allocated,
                ':st' => $iStatus,
                ':pat' => $paidAt,
                ':id' => (int)$inst['id'],
            ]);
        }

        // Determine authoritative Fee Status
        $enrolStatus = (string)($sf['enrolment_status'] ?? 'Enrolled');
        if ($enrolStatus === 'Cancelled') {
            $feeStatus = $totalRefunded > 0 ? 'Refunded' : 'Cancelled';
        } elseif ($totalRefunded > 0 && $grossPaid > 0 && $totalRefunded >= $grossPaid) {
            $feeStatus = 'Refunded';
        } elseif ($finalPayable <= 0 || $outstanding <= 0.009) {
            $feeStatus = 'Paid';
            $outstanding = 0.0;
        } elseif ($hasOverdue) {
            $feeStatus = 'Overdue';
        } elseif ($netPaid > 0) {
            $feeStatus = 'Partially Paid';
        } else {
            $feeStatus = 'Unpaid';
        }

        $updSf = $pdo->prepare(
            "UPDATE crm_student_fees
             SET total_paid = :tp, total_refunded = :tr, outstanding_balance = :ob, fee_status = :fs
             WHERE id = :id"
        );
        $updSf->execute([
            ':tp' => $grossPaid,
            ':tr' => $totalRefunded,
            ':ob' => $outstanding,
            ':fs' => $feeStatus,
            ':id' => $studentFeeId,
        ]);

        $grossFee = self::roundMoney(
            (float)$sf['course_fee']
            + (float)$sf['registration_fee']
            + (float)$sf['admission_fee']
            + (float)$sf['additional_charges']
        );

        $updEn = $pdo->prepare(
            "UPDATE crm_enrolments
             SET total_fee = :tot, discount_amount = :disc, final_fee = :fin, payment_status = :pst
             WHERE id = :enid"
        );
        $updEn->execute([
            ':tot' => $grossFee,
            ':disc' => (float)$sf['discount_amount'],
            ':fin' => $finalPayable,
            ':pst' => $feeStatus,
            ':enid' => (int)$sf['enrolment_id'],
        ]);

        return [
            'student_fee_id' => $studentFeeId,
            'total_paid' => $grossPaid,
            'total_refunded' => $totalRefunded,
            'net_paid' => $netPaid,
            'final_payable' => $finalPayable,
            'outstanding_balance' => $outstanding,
            'fee_status' => $feeStatus,
        ];
    }
}
