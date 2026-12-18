<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\EnrolmentHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\StudentPortalHelper;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['enrolments.view', 'enrolments.view_assigned']);

SchemaCompat::requireTable($pdo, 'crm_enrolments', 'Student Enrolment', 'v2026_12_16_0008');

$id = isset($_GET['id']) && is_numeric($_GET['id']) ? (int)$_GET['id'] : 0;
if ($id <= 0) {
    Response::error('Valid enrolment ID is required.', 422);
}

try {
$stmt = $pdo->prepare(
    "SELECT en.*,
            eq.enquiry_code, eq.source_name, eq.status_name AS enquiry_status, eq.profile_type,
            c.code AS course_code, c.duration AS course_duration, c.short_description AS course_description,
            cns.full_name AS counsellor_name, cns.email AS counsellor_email,
            trn.full_name AS trainer_name, trn.email AS trainer_email,
            crt.full_name AS created_by_name
     FROM crm_enrolments en
     LEFT JOIN crm_enquiries eq ON eq.id = en.enquiry_id
     LEFT JOIN crm_courses c ON c.id = en.course_id
     LEFT JOIN crm_admins cns ON cns.id = en.counsellor_admin_id
     LEFT JOIN crm_admins trn ON trn.id = en.trainer_admin_id
     LEFT JOIN crm_admins crt ON crt.id = en.created_by_admin_id
     WHERE en.id = :id
     LIMIT 1"
);
$stmt->execute([':id' => $id]);
$enrolment = $stmt->fetch();

if (!$enrolment) {
    Response::error('Student enrolment not found.', 404);
}

if (!EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'view')) {
    Response::error('You are not authorized to view this student profile.', 403);
}

if (!array_key_exists('student_info_status', $enrolment)) {
    $enrolment['student_info_status'] = 'Not Sent';
}

$canViewFees = Auth::hasPermission($user, 'fees.view');
$isTrainer = (($user['role_slug'] ?? '') === 'trainer');

if (!$canViewFees) {
    $enrolment['total_fee'] = null;
    $enrolment['discount_amount'] = null;
    $enrolment['final_fee'] = null;
    $enrolment['payment_status'] = null;
}

// Fee account, installments, payments, adjustments, refunds (strictly gated by fees.view)
$feeAccount = null;
$installments = [];
$payments = [];
$adjustments = [];
$refunds = [];
$studentFeeId = null;

if ($canViewFees && SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
    $sfStmt = $pdo->prepare(
        "SELECT sf.*, a.full_name AS created_by_name
         FROM crm_student_fees sf
         LEFT JOIN crm_admins a ON a.id = sf.created_by_admin_id
         WHERE sf.enrolment_id = :enid
         LIMIT 1"
    );
    $sfStmt->execute([':enid' => $id]);
    $feeAccount = $sfStmt->fetch() ?: null;

    if ($feeAccount) {
        $studentFeeId = (int)$feeAccount['id'];

        $instStmt = $pdo->prepare(
            "SELECT * FROM crm_fee_installments
             WHERE student_fee_id = :sfid
             ORDER BY installment_number ASC, id ASC"
        );
        $instStmt->execute([':sfid' => $studentFeeId]);
        $installments = $instStmt->fetchAll();

        $payStmt = $pdo->prepare(
            "SELECT p.*, a.full_name AS received_by_name
             FROM crm_payments p
             LEFT JOIN crm_admins a ON a.id = p.received_by_admin_id
             WHERE p.student_fee_id = :sfid
             ORDER BY p.payment_date DESC, p.id DESC"
        );
        $payStmt->execute([':sfid' => $studentFeeId]);
        $payments = $payStmt->fetchAll();

        $hasAdjAuditCols = SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'revoked_by_admin_id')
            && SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'updated_by_admin_id')
            && SchemaCompat::hasColumn($pdo, 'crm_fee_adjustments', 'removed_by_admin_id');
        $adjExtraSelect = $hasAdjAuditCols
            ? ", upd.full_name AS updated_by_name, rev.full_name AS revoked_by_name, rem.full_name AS removed_by_name"
            : ", NULL AS updated_by_name, NULL AS revoked_by_name, NULL AS removed_by_name";
        $adjExtraJoins = $hasAdjAuditCols
            ? "\n             LEFT JOIN crm_admins upd ON upd.id = fa.updated_by_admin_id\n             LEFT JOIN crm_admins rev ON rev.id = fa.revoked_by_admin_id\n             LEFT JOIN crm_admins rem ON rem.id = fa.removed_by_admin_id"
            : "";

        $adjStmt = $pdo->prepare(
            "SELECT fa.*, req.full_name AS requested_by_name, app.full_name AS approved_by_name{$adjExtraSelect}
             FROM crm_fee_adjustments fa
             LEFT JOIN crm_admins req ON req.id = fa.requested_by_admin_id
             LEFT JOIN crm_admins app ON app.id = fa.approved_by_admin_id{$adjExtraJoins}
             WHERE fa.student_fee_id = :sfid
             ORDER BY fa.created_at DESC"
        );
        $adjStmt->execute([':sfid' => $studentFeeId]);
        $adjustments = $adjStmt->fetchAll();
        foreach ($adjustments as &$adjItem) {
            $adjItem['source_type'] = $adjItem['source_type'] ?? FeeHelper::classifyAdjustmentSource($adjItem);
            $adjItem['calculation_mode'] = $adjItem['calculation_mode'] ?? (($adjItem['adjustment_type'] ?? '') === 'Percentage Discount' ? 'Percentage' : 'Fixed');
            $adjItem['revoke_reason_clean'] = CouponHelper::formatCleanReason($adjItem['revoke_reason'] ?? null);
        }
        unset($adjItem);

        $refStmt = $pdo->prepare(
            "SELECT r.*, req.full_name AS requested_by_name, app.full_name AS approved_by_name
             FROM crm_refunds r
             LEFT JOIN crm_admins req ON req.id = r.requested_by_admin_id
             LEFT JOIN crm_admins app ON app.id = r.approved_by_admin_id
             WHERE r.student_fee_id = :sfid
             ORDER BY r.created_at DESC"
        );
        $refStmt->execute([':sfid' => $studentFeeId]);
        $refunds = $refStmt->fetchAll();

        // Compute derived summary totals (Advance vs Subsequent, Net Collected, Overdue count)
        $hasPaymentType = SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type');
        $totalAdvancePaid = 0.0;
        foreach ($payments as $pRow) {
            if (($pRow['verification_status'] ?? '') === 'Verified' && empty($pRow['is_reversed'])) {
                if ($hasPaymentType && (($pRow['payment_type'] ?? 'Installment') === 'Advance')) {
                    $totalAdvancePaid = FeeHelper::roundMoney($totalAdvancePaid + (float)$pRow['amount']);
                }
            }
        }
        $totalPaidVal = FeeHelper::roundMoney((float)$feeAccount['total_paid']);
        $totalRefundedVal = FeeHelper::roundMoney((float)$feeAccount['total_refunded']);
        $overdueCount = 0;
        foreach ($installments as $instRow) {
            if (($instRow['status'] ?? '') === 'Overdue') {
                $overdueCount++;
            }
        }
        $feeAccount['total_advance_paid'] = $totalAdvancePaid;
        $feeAccount['subsequent_paid'] = max(0.0, FeeHelper::roundMoney($totalPaidVal - $totalAdvancePaid));
        $feeAccount['net_collected'] = max(0.0, FeeHelper::roundMoney($totalPaidVal - $totalRefundedVal));
        $feeAccount['overdue_installments_count'] = $overdueCount;
    }
}

// Documents metadata (never expose server filesystem path)
$documents = [];
if (SchemaCompat::hasTable($pdo, 'crm_enrolment_documents')) {
    $docStmt = $pdo->prepare(
        "SELECT d.id, d.enrolment_id, d.document_type, d.title, d.original_name,
                d.mime_type, d.file_size, d.uploaded_by_admin_id, d.created_at,
                a.full_name AS uploaded_by_name
         FROM crm_enrolment_documents d
         LEFT JOIN crm_admins a ON a.id = d.uploaded_by_admin_id
         WHERE d.enrolment_id = :enid
         ORDER BY d.created_at DESC"
    );
    $docStmt->execute([':enid' => $id]);
    $documents = $docStmt->fetchAll();
}

// Linked enquiry communications, follow-ups, meetings, notes, and activity logs
$followups = [];
$communications = [];
$meetings = [];
$activityLogs = [];

$enquiryId = !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : 0;
if ($enquiryId > 0) {
    $fuStmt = $pdo->prepare(
        "SELECT f.*, a.full_name AS counsellor_name
         FROM crm_followups f
         LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
         WHERE f.enquiry_id = :eid
         ORDER BY f.scheduled_date DESC, f.scheduled_time DESC
         LIMIT 50"
    );
    $fuStmt->execute([':eid' => $enquiryId]);
    $followups = $fuStmt->fetchAll();

    if (SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
        $cStmt = $pdo->prepare(
            "SELECT cl.*, a.full_name AS admin_name
             FROM crm_communication_logs cl
             LEFT JOIN crm_admins a ON a.id = cl.admin_id
             WHERE cl.enquiry_id = :eid
             ORDER BY cl.created_at DESC
             LIMIT 50"
        );
        $cStmt->execute([':eid' => $enquiryId]);
        $communications = $cStmt->fetchAll();
    }

    if (SchemaCompat::hasTable($pdo, 'crm_meetings')) {
        $mStmt = $pdo->prepare(
            "SELECT m.*, a.full_name AS counsellor_name
             FROM crm_meetings m
             LEFT JOIN crm_admins a ON a.id = m.counsellor_admin_id
             WHERE m.enquiry_id = :eid
             ORDER BY m.meeting_date DESC, m.meeting_time DESC
             LIMIT 50"
        );
        $mStmt->execute([':eid' => $enquiryId]);
        $meetings = $mStmt->fetchAll();
    }

    $alStmt = $pdo->prepare(
        "SELECT al.*, a.full_name AS admin_name
         FROM crm_activity_logs al
         LEFT JOIN crm_admins a ON a.id = al.admin_id
         WHERE al.enquiry_id = :eid
         ORDER BY al.created_at DESC
         LIMIT 60"
    );
    $alStmt->execute([':eid' => $enquiryId]);
    $activityLogs = $alStmt->fetchAll();
}

// Append-only audit logs for this enrolment and fee account
$auditLogs = [];
if (SchemaCompat::hasTable($pdo, 'crm_audit_logs')) {
    $auditConds = ["(module = 'enrolments' AND record_id = :enid)"];
    $auditParams = [':enid' => $id];
    if ($canViewFees && $studentFeeId !== null) {
        $auditConds[] = "(module IN ('fees','discounts','refunds') AND record_id = :sfid)";
        $auditParams[':sfid'] = $studentFeeId;
    }
    $audStmt = $pdo->prepare(
        "SELECT al.*, a.full_name AS user_name
         FROM crm_audit_logs al
         LEFT JOIN crm_admins a ON a.id = al.user_id
         WHERE " . implode(' OR ', $auditConds) . "
         ORDER BY al.created_at DESC, al.id DESC
         LIMIT 100"
    );
    $audStmt->execute($auditParams);
    $auditLogs = $audStmt->fetchAll();
}

$canManageStudentInfo = !Auth::isReadOnlyRole($user) && Auth::hasAnyPermission($user, ['student_info.manage', 'enrolments.edit', 'enrolments.create']);
$canVerifyStudentInfo = !Auth::isReadOnlyRole($user) && Auth::hasAnyPermission($user, ['student_info.verify', 'enrolments.edit']);
$studentInfoBundle = StudentPortalHelper::getAdminStudentInfoBundle($pdo, $id, $enrolment, $canManageStudentInfo);

$canViewCoupons = Auth::hasAnyPermission($user, ['coupons.view', 'coupons.assign', 'coupons.manage', 'coupons.revoke', 'fees.view']);
$canAssignCoupons = Auth::hasPermission($user, 'coupons.assign') && !Auth::isReadOnlyRole($user);
$canCreateCoupons = Auth::hasPermission($user, 'coupons.create') && !Auth::isReadOnlyRole($user);
$canManageCoupons = Auth::hasPermission($user, 'coupons.manage') && !Auth::isReadOnlyRole($user);
$canRevokeOffers = Auth::hasAnyPermission($user, ['coupons.revoke', 'coupons.manage', 'coupons.assign']) && !Auth::isReadOnlyRole($user);
$canReverseRedeemed = Auth::hasAnyPermission($user, ['coupons.revoke', 'coupons.manage', 'fees.discounts']) && !Auth::isReadOnlyRole($user);
$canReverseWithPayments = (Auth::hasAnyPermission($user, ['fees.discounts', 'fees.configure']) || ($user['role_slug'] ?? '') === 'super_admin') && !Auth::isReadOnlyRole($user);

$offerBundle = [
    'assignments' => [],
    'active_assignment' => null,
    'offer_history' => [],
    'referral_attribution' => null,
];
if (CouponHelper::tablesReady($pdo)) {
    CouponHelper::ensureManualWorkflowSchema($pdo);
    $rawBundle = CouponHelper::getEnrolmentOfferBundle($pdo, $id, $enquiryId > 0 ? $enquiryId : null);
    $offerBundle['referral_attribution'] = $rawBundle['referral_attribution'];
    if ($canViewCoupons) {
        $offerBundle['assignments'] = $rawBundle['assignments'];
        $offerBundle['active_assignment'] = $rawBundle['active_assignment'];
        $offerBundle['offer_history'] = $rawBundle['offer_history'] ?? [];
    }
}

Response::ok([
    'enrolment' => $enrolment,
    'fee_account' => $feeAccount,
    'installments' => $installments,
    'payments' => $payments,
    'adjustments' => $adjustments,
    'refunds' => $refunds,
    'documents' => $documents,
    'student_info' => $studentInfoBundle,
    'offer_bundle' => $offerBundle,
    'followups' => $followups,
    'communications' => $communications,
    'meetings' => $meetings,
    'activity_logs' => $activityLogs,
    'audit_logs' => $auditLogs,
    'attendance' => [
        'available' => false,
        'summary' => null,
        'note' => 'Batch attendance tracking is an optional future module and is not enabled yet.',
    ],
    'admission_rules' => FeeHelper::getAdmissionRules($pdo),
    'permissions_context' => [
        'can_edit_profile' => EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'edit') && !$isTrainer,
        'can_edit_status' => EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'edit'),
        'can_manage_documents' => EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'documents'),
        'can_manage_student_info' => $canManageStudentInfo,
        'can_verify_student_info' => $canVerifyStudentInfo,
        'can_view_fees' => $canViewFees,
        'can_collect_fees' => Auth::hasPermission($user, 'fees.collect') && !Auth::isReadOnlyRole($user),
        'can_manage_discounts' => Auth::hasPermission($user, 'fees.discounts') && !Auth::isReadOnlyRole($user),
        'can_manage_refunds' => Auth::hasPermission($user, 'fees.refunds') && !Auth::isReadOnlyRole($user),
        'can_view_coupons' => $canViewCoupons,
        'can_assign_coupons' => $canAssignCoupons,
        'can_create_coupons' => $canCreateCoupons,
        'can_manage_coupons' => $canManageCoupons,
        'can_revoke_offers' => $canRevokeOffers,
        'can_reverse_redeemed' => $canReverseRedeemed,
        'can_reverse_with_payments' => $canReverseWithPayments,
    ],
]);
} catch (\PDOException $e) {
    Response::logException($e, 'ENROLMENTS_VIEW_DB');
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    if (in_array($sqlState, ['42S02', '42S22', 'HY000'], true)) {
        Response::error(
            'Unable to load student profile because the database schema or connection needs attention. Open Database Diagnostics and verify migrations.',
            503
        );
    }
    Response::error('Unable to load student profile due to a database error. Please retry.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'ENROLMENTS_VIEW');
    Response::error('An internal server error occurred while loading the student profile.', 500);
}
