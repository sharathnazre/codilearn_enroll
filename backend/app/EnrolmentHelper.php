<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Student Enrolment helper for record-level RBAC scoping, admission ID generation,
 * and duplicate detection.
 */
final class EnrolmentHelper
{
    public const VALID_STATUSES = [
        'Enquiry',
        'Admission Pending',
        'Enrolled',
        'Active',
        'On Hold',
        'Completed',
        'Cancelled',
        'Dropped Out',
    ];

    public const VALID_DOC_TYPES = [
        'Photo',
        'ID Proof',
        'Educational Certificate',
        'Admission Form',
        'Other',
    ];

    public static function canViewAll(array $user): bool
    {
        return Auth::hasPermission($user, 'enrolments.view');
    }

    public static function isAssignedToUser(array $user, array $enrolment): bool
    {
        $uid = (int)($user['id'] ?? 0);
        if ($uid <= 0) {
            return false;
        }
        return (int)($enrolment['counsellor_admin_id'] ?? 0) === $uid
            || (int)($enrolment['trainer_admin_id'] ?? 0) === $uid
            || (int)($enrolment['created_by_admin_id'] ?? 0) === $uid;
    }

    public static function canAccessEnrolment(array $user, array $enrolment, string $mode = 'view'): bool
    {
        $role = (string)($user['role_slug'] ?? '');
        $isAssigned = self::isAssignedToUser($user, $enrolment);

        if ($mode === 'view') {
            if (Auth::hasPermission($user, 'enrolments.view')) {
                return true;
            }
            if (Auth::hasPermission($user, 'enrolments.view_assigned') && $isAssigned) {
                return true;
            }
            return false;
        }

        if ($mode === 'edit') {
            if ($role === 'management_readonly' || !Auth::hasPermission($user, 'enrolments.edit')) {
                return false;
            }
            if (self::canViewAll($user)) {
                return true;
            }
            return Auth::hasPermission($user, 'enrolments.view_assigned') && $isAssigned;
        }

        if ($mode === 'documents') {
            if ($role === 'management_readonly' || !Auth::hasPermission($user, 'enrolments.documents')) {
                return false;
            }
            if (self::canViewAll($user)) {
                return true;
            }
            return Auth::hasPermission($user, 'enrolments.view_assigned') && $isAssigned;
        }

        if ($mode === 'delete') {
            return $role !== 'management_readonly' && Auth::hasPermission($user, 'enrolments.delete');
        }

        return false;
    }

    public static function generateAdmissionNumber(PDO $pdo): string
    {
        $prefix = 'ADM-' . date('Ymd') . '-';
        for ($attempt = 0; $attempt < 10; $attempt++) {
            $candidate = $prefix . strtoupper(bin2hex(random_bytes(2)));
            $chk = $pdo->prepare("SELECT COUNT(*) FROM crm_enrolments WHERE admission_number = :num");
            $chk->execute([':num' => $candidate]);
            if ((int)$chk->fetchColumn() === 0) {
                return $candidate;
            }
        }
        return $prefix . strtoupper(bin2hex(random_bytes(4)));
    }

    public static function generateReceiptNumber(PDO $pdo): string
    {
        $prefix = 'RCP-' . date('Ymd') . '-';
        for ($attempt = 0; $attempt < 10; $attempt++) {
            $candidate = $prefix . strtoupper(bin2hex(random_bytes(2)));
            $chk = $pdo->prepare("SELECT COUNT(*) FROM crm_payments WHERE receipt_number = :num");
            $chk->execute([':num' => $candidate]);
            if ((int)$chk->fetchColumn() === 0) {
                return $candidate;
            }
        }
        return $prefix . strtoupper(bin2hex(random_bytes(4)));
    }

    public static function findDuplicateStudents(PDO $pdo, string $mobile, string $email = '', int $excludeEnrolmentId = 0): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
            return [];
        }
        $cleanMobile = preg_replace('/\D+/', '', $mobile) ?? '';
        $last10 = strlen($cleanMobile) >= 10 ? substr($cleanMobile, -10) : $cleanMobile;
        $cleanEmail = strtolower(trim($email));

        if ($last10 === '' && $cleanEmail === '') {
            return [];
        }

        $conds = [];
        $params = [':exid' => $excludeEnrolmentId];
        if ($last10 !== '') {
            $conds[] = "REPLACE(REPLACE(REPLACE(mobile_number, ' ', ''), '-', ''), '+', '') LIKE :mob";
            $params[':mob'] = '%' . $last10;
        }
        if ($cleanEmail !== '') {
            $conds[] = 'LOWER(email) = :em';
            $params[':em'] = $cleanEmail;
        }

        $stmt = $pdo->prepare(
            "SELECT id, admission_number, full_name, mobile_number, email, course_name, enrolment_status, admission_date
             FROM crm_enrolments
             WHERE id <> :exid AND (" . implode(' OR ', $conds) . ")
             ORDER BY id DESC
             LIMIT 10"
        );
        $stmt->execute($params);
        return $stmt->fetchAll();
    }
}
