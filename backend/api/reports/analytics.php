<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'reports.view');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);

$where = ['e.deleted_at IS NULL'];
$params = [];
if (!$canViewAll) {
    $where[] = 'e.assigned_counsellor_id = :uid';
    $params[':uid'] = (int)$user['id'];
}
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $where[] = 'DATE(e.created_at) >= :df';
    $params[':df'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $where[] = 'DATE(e.created_at) <= :dt';
    $params[':dt'] = $dateTo;
}
$whereSql = implode(' AND ', $where);

// 1. Pipeline & Conversion summary
$pipeStmt = $pdo->prepare(
    "SELECT e.status_name AS stage, COUNT(*) AS count
     FROM crm_enquiries e
     WHERE {$whereSql}
     GROUP BY e.status_name
     ORDER BY count DESC"
);
$pipeStmt->execute($params);
$pipeline = $pipeStmt->fetchAll();

// 2. Priority breakdown (if column exists)
$priorityBreakdown = [];
if (SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority')) {
    $prioStmt = $pdo->prepare(
        "SELECT COALESCE(e.priority, 'Medium') AS priority, COUNT(*) AS count
         FROM crm_enquiries e
         WHERE {$whereSql}
         GROUP BY e.priority"
    );
    $prioStmt->execute($params);
    $priorityBreakdown = $prioStmt->fetchAll();
}

// 3. Course-wise demand & conversion
$courseStmt = $pdo->prepare(
    "SELECT ei.interest_label AS course,
            COUNT(DISTINCT e.id) AS total,
            SUM(CASE WHEN e.status_name = 'Converted' THEN 1 ELSE 0 END) AS converted,
            SUM(CASE WHEN e.status_name IN ('Lost','Not Interested') THEN 1 ELSE 0 END) AS lost
     FROM crm_enquiry_interests ei
     INNER JOIN crm_enquiries e ON e.id = ei.enquiry_id
     WHERE {$whereSql}
     GROUP BY ei.interest_label
     ORDER BY total DESC
     LIMIT 15"
);
$courseStmt->execute($params);
$byCourse = $courseStmt->fetchAll();

// 4. Source performance & conversion
$srcStmt = $pdo->prepare(
    "SELECT e.source_name AS source,
            COUNT(*) AS total,
            SUM(CASE WHEN e.status_name = 'Converted' THEN 1 ELSE 0 END) AS converted,
            SUM(CASE WHEN e.status_name IN ('Lost','Not Interested') THEN 1 ELSE 0 END) AS lost
     FROM crm_enquiries e
     WHERE {$whereSql}
     GROUP BY e.source_name
     ORDER BY total DESC"
);
$srcStmt->execute($params);
$bySource = $srcStmt->fetchAll();

// 5. Counsellor performance & workload
$cnsStmt = $pdo->prepare(
    "SELECT COALESCE(a.id, 0) AS counsellor_id,
            COALESCE(a.full_name, 'Unassigned') AS counsellor,
            COUNT(e.id) AS total_assigned,
            SUM(CASE WHEN e.status_name = 'Converted' THEN 1 ELSE 0 END) AS converted,
            SUM(CASE WHEN e.status_name IN ('Lost','Not Interested') THEN 1 ELSE 0 END) AS lost,
            SUM(CASE WHEN e.status_name NOT IN ('Converted','Lost','Not Interested') THEN 1 ELSE 0 END) AS active_pipeline
     FROM crm_enquiries e
     LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
     WHERE {$whereSql}
     GROUP BY a.id, a.full_name
     ORDER BY total_assigned DESC"
);
$cnsStmt->execute($params);
$byCounsellor = $cnsStmt->fetchAll();

// 6. Lost reasons analysis
$lostReasons = [];
if (SchemaCompat::hasTable($pdo, 'crm_lost_reasons') && SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'lost_reason_id')) {
    $lrStmt = $pdo->prepare(
        "SELECT COALESCE(lr.name, 'Unspecified') AS reason, COUNT(*) AS count
         FROM crm_enquiries e
         LEFT JOIN crm_lost_reasons lr ON lr.id = e.lost_reason_id
         WHERE {$whereSql} AND e.status_name IN ('Lost','Not Interested')
         GROUP BY lr.name
         ORDER BY count DESC"
    );
    $lrStmt->execute($params);
    $lostReasons = $lrStmt->fetchAll();
}

// 7. Follow-up performance & overdue
$fuWhere = ['e.deleted_at IS NULL'];
$fuParams = [];
if (!$canViewAll) {
    $fuWhere[] = 'f.counsellor_admin_id = :fuid';
    $fuParams[':fuid'] = (int)$user['id'];
}
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $fuWhere[] = 'f.scheduled_date >= :fdf';
    $fuParams[':fdf'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $fuWhere[] = 'f.scheduled_date <= :fdt';
    $fuParams[':fdt'] = $dateTo;
}
$fuSql = implode(' AND ', $fuWhere);
$fuStmt = $pdo->prepare(
    "SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN f.status = 'Completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN f.status = 'Pending' AND f.scheduled_date < CURDATE() THEN 1 ELSE 0 END) AS overdue,
        SUM(CASE WHEN f.status = 'Pending' AND f.scheduled_date = CURDATE() THEN 1 ELSE 0 END) AS due_today,
        SUM(CASE WHEN f.status = 'Pending' AND f.scheduled_date > CURDATE() THEN 1 ELSE 0 END) AS upcoming,
        SUM(CASE WHEN f.status = 'Rescheduled' THEN 1 ELSE 0 END) AS rescheduled,
        SUM(CASE WHEN f.status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled
     FROM crm_followups f
     INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
     WHERE {$fuSql}"
);
$fuStmt->execute($fuParams);
$followupStats = $fuStmt->fetch() ?: [];

// 8. Meetings & live session duration analytics
$meetingsSummary = [
    'total' => 0,
    'scheduled' => 0,
    'completed' => 0,
    'cancelled' => 0,
    'confirmed' => 0,
];
$sessionsSummary = [
    'total_sessions' => 0,
    'total_minutes' => 0,
    'avg_minutes' => 0,
    'by_counsellor' => [],
];
if (SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    $mWhere = ['1=1'];
    $mParams = [];
    if (!$canViewAll) {
        $mWhere[] = 'counsellor_admin_id = :muid';
        $mParams[':muid'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $mWhere[] = 'meeting_date >= :mdf';
        $mParams[':mdf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $mWhere[] = 'meeting_date <= :mdt';
        $mParams[':mdt'] = $dateTo;
    }
    $mStmt = $pdo->prepare(
        "SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN status IN ('Scheduled','Rescheduled') THEN 1 ELSE 0 END) AS scheduled,
            SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed,
            SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled,
            SUM(CASE WHEN confirmed_at IS NOT NULL THEN 1 ELSE 0 END) AS confirmed
         FROM crm_meetings
         WHERE " . implode(' AND ', $mWhere)
    );
    $mStmt->execute($mParams);
    $mRow = $mStmt->fetch() ?: [];
    foreach ($meetingsSummary as $k => $_) {
        $meetingsSummary[$k] = (int)($mRow[$k] ?? 0);
    }
}
if (SchemaCompat::hasTable($pdo, 'crm_sessions')) {
    $sWhere = ["s.status = 'Completed'"];
    $sParams = [];
    if (!$canViewAll) {
        $sWhere[] = 's.counsellor_admin_id = :suid';
        $sParams[':suid'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $sWhere[] = 'DATE(s.started_at) >= :sdf';
        $sParams[':sdf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $sWhere[] = 'DATE(s.started_at) <= :sdt';
        $sParams[':sdt'] = $dateTo;
    }
    $sSql = implode(' AND ', $sWhere);
    $sStmt = $pdo->prepare(
        "SELECT COUNT(*) AS total_sessions, COALESCE(SUM(s.duration_minutes), 0) AS total_minutes, ROUND(COALESCE(AVG(s.duration_minutes), 0), 1) AS avg_minutes
         FROM crm_sessions s WHERE {$sSql}"
    );
    $sStmt->execute($sParams);
    $sRow = $sStmt->fetch() ?: [];
    $sessionsSummary['total_sessions'] = (int)($sRow['total_sessions'] ?? 0);
    $sessionsSummary['total_minutes'] = (int)($sRow['total_minutes'] ?? 0);
    $sessionsSummary['avg_minutes'] = (float)($sRow['avg_minutes'] ?? 0);

    $scStmt = $pdo->prepare(
        "SELECT COALESCE(a.full_name, 'Unassigned') AS counsellor,
                COUNT(*) AS session_count,
                COALESCE(SUM(s.duration_minutes), 0) AS total_minutes,
                ROUND(COALESCE(AVG(s.duration_minutes), 0), 1) AS avg_minutes
         FROM crm_sessions s
         LEFT JOIN crm_admins a ON a.id = s.counsellor_admin_id
         WHERE {$sSql}
         GROUP BY a.id, a.full_name
         ORDER BY total_minutes DESC"
    );
    $scStmt->execute($sParams);
    $sessionsSummary['by_counsellor'] = $scStmt->fetchAll();
}

// 9. Task completion report
$taskSummary = ['total' => 0, 'pending' => 0, 'in_progress' => 0, 'completed' => 0, 'overdue' => 0];
if (SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    $tWhere = ['1=1'];
    $tParams = [];
    if (!$canViewAll) {
        $tWhere[] = '(counsellor_admin_id = :tuid OR created_by_admin_id = :tuid2)';
        $tParams[':tuid'] = (int)$user['id'];
        $tParams[':tuid2'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $tWhere[] = 'due_date >= :tdf';
        $tParams[':tdf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $tWhere[] = 'due_date <= :tdt';
        $tParams[':tdt'] = $dateTo;
    }
    $tStmt = $pdo->prepare(
        "SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN status IN ('Pending','Rescheduled') THEN 1 ELSE 0 END) AS pending,
            SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END) AS in_progress,
            SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed,
            SUM(CASE WHEN status IN ('Pending','In Progress','Rescheduled') AND due_date < CURDATE() THEN 1 ELSE 0 END) AS overdue
         FROM crm_tasks WHERE " . implode(' AND ', $tWhere)
    );
    $tStmt->execute($tParams);
    $tRow = $tStmt->fetch() ?: [];
    foreach ($taskSummary as $k => $_) {
        $taskSummary[$k] = (int)($tRow[$k] ?? 0);
    }
}

// 10. Admissions & Fee Quoted (from existing crm_admissions table)
$admWhere = ['1=1'];
$admParams = [];
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $admWhere[] = 'adm.admission_date >= :adf';
    $admParams[':adf'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $admWhere[] = 'adm.admission_date <= :adt';
    $admParams[':adt'] = $dateTo;
}
if (!$canViewAll) {
    $admWhere[] = 'e.assigned_counsellor_id = :auid';
    $admParams[':auid'] = (int)$user['id'];
}
$admStmt = $pdo->prepare(
    "SELECT COUNT(*) AS total_admissions, COALESCE(SUM(adm.fee_quoted), 0) AS total_fee_quoted
     FROM crm_admissions adm
     INNER JOIN crm_enquiries e ON e.id = adm.enquiry_id
     WHERE " . implode(' AND ', $admWhere)
);
$admStmt->execute($admParams);
$admRow = $admStmt->fetch() ?: [];

// 11. Recent Import History
$impStmt = $pdo->query(
    "SELECT b.id, b.filename, b.duplicate_strategy, b.total_rows, b.imported_rows, b.skipped_rows, b.failed_rows, b.created_at,
            a.full_name AS imported_by_name
     FROM crm_import_batches b
     LEFT JOIN crm_admins a ON a.id = b.imported_by_admin_id
     ORDER BY b.created_at DESC
     LIMIT 20"
);
$importHistory = $impStmt->fetchAll();

// 12. Student Enrolments analytics (migration-safe & RBAC-scoped)
$enrolmentsReport = null;
$canViewEnrolAll = ($user['role_slug'] === 'super_admin') || Auth::hasPermission($user, 'enrolments.view');
$canViewEnrolScoped = $canViewEnrolAll || Auth::hasPermission($user, 'enrolments.view_assigned');
if ($canViewEnrolScoped && SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
    $eWhere = ['1=1'];
    $eParams = [];
    if (!$canViewEnrolAll) {
        $eWhere[] = '(en.counsellor_admin_id = :eu1 OR en.trainer_admin_id = :eu2 OR en.created_by_admin_id = :eu3)';
        $eParams[':eu1'] = (int)$user['id'];
        $eParams[':eu2'] = (int)$user['id'];
        $eParams[':eu3'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $eWhere[] = 'en.admission_date >= :edf';
        $eParams[':edf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $eWhere[] = 'en.admission_date <= :edt';
        $eParams[':edt'] = $dateTo;
    }
    $eSql = implode(' AND ', $eWhere);

    $enSumStmt = $pdo->prepare(
        "SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active') THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN en.enrolment_status = 'Completed' THEN 1 ELSE 0 END) AS completed,
            SUM(CASE WHEN en.enrolment_status IN ('Cancelled','Dropped Out') THEN 1 ELSE 0 END) AS cancelled
         FROM crm_enrolments en
         WHERE {$eSql}"
    );
    $enSumStmt->execute($eParams);
    $enSum = $enSumStmt->fetch() ?: [];

    $enCourseStmt = $pdo->prepare(
        "SELECT en.course_name AS course,
                COUNT(*) AS total,
                SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active') THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN en.enrolment_status = 'Completed' THEN 1 ELSE 0 END) AS completed
         FROM crm_enrolments en
         WHERE {$eSql}
         GROUP BY en.course_name
         ORDER BY total DESC
         LIMIT 15"
    );
    $enCourseStmt->execute($eParams);

    $enrolmentsReport = [
        'total' => (int)($enSum['total'] ?? 0),
        'active' => (int)($enSum['active'] ?? 0),
        'completed' => (int)($enSum['completed'] ?? 0),
        'cancelled' => (int)($enSum['cancelled'] ?? 0),
        'by_course' => $enCourseStmt->fetchAll(),
    ];
}

// 13. Student Fee analytics (strictly gated by fees.view or fees.reports)
$feesReport = null;
$canViewFees = ($user['role_slug'] === 'super_admin') || Auth::hasPermission($user, 'fees.view') || Auth::hasPermission($user, 'fees.reports');
if ($canViewFees && SchemaCompat::hasTable($pdo, 'crm_student_fees') && SchemaCompat::hasTable($pdo, 'crm_payments')) {
    $fWhere = ['1=1'];
    $fParams = [];
    if (!$canViewEnrolAll && !Auth::hasPermission($user, 'fees.reports')) {
        $fWhere[] = '(en.counsellor_admin_id = :fu1 OR en.created_by_admin_id = :fu2)';
        $fParams[':fu1'] = (int)$user['id'];
        $fParams[':fu2'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $fWhere[] = 'en.admission_date >= :fdf';
        $fParams[':fdf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $fWhere[] = 'en.admission_date <= :fdt';
        $fParams[':fdt'] = $dateTo;
    }
    $fSql = implode(' AND ', $fWhere);

    $fStmt = $pdo->prepare(
        "SELECT
            COALESCE(SUM(CASE WHEN sf.fee_status <> 'Cancelled' THEN sf.final_payable ELSE 0 END), 0) AS total_expected,
            COALESCE(SUM(sf.total_paid), 0) AS total_collected,
            COALESCE(SUM(sf.total_refunded), 0) AS total_refunded,
            COALESCE(SUM(CASE WHEN sf.fee_status <> 'Cancelled' THEN sf.outstanding_balance ELSE 0 END), 0) AS total_outstanding,
            COALESCE(SUM(CASE WHEN sf.fee_status = 'Overdue' THEN sf.outstanding_balance ELSE 0 END), 0) AS overdue_amount
         FROM crm_student_fees sf
         INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
         WHERE {$fSql}"
    );
    $fStmt->execute($fParams);
    $fRow = $fStmt->fetch() ?: [];

    $fcStmt = $pdo->prepare(
        "SELECT en.course_name AS course,
                COUNT(*) AS accounts,
                COALESCE(SUM(CASE WHEN sf.fee_status <> 'Cancelled' THEN sf.final_payable ELSE 0 END), 0) AS expected_total,
                COALESCE(SUM(sf.total_paid - sf.total_refunded), 0) AS net_collected,
                COALESCE(SUM(CASE WHEN sf.fee_status <> 'Cancelled' THEN sf.outstanding_balance ELSE 0 END), 0) AS outstanding_total
         FROM crm_student_fees sf
         INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
         WHERE {$fSql}
         GROUP BY en.course_name
         ORDER BY net_collected DESC, expected_total DESC
         LIMIT 15"
    );
    $fcStmt->execute($fParams);

    $monthCol = (float)$pdo->query(
        "SELECT COALESCE(SUM(amount), 0) FROM crm_payments WHERE verification_status = 'Verified' AND is_reversed = 0 AND YEAR(payment_date) = YEAR(CURDATE()) AND MONTH(payment_date) = MONTH(CURDATE())"
    )->fetchColumn();

    $totCol = (float)($fRow['total_collected'] ?? 0);
    $totRef = (float)($fRow['total_refunded'] ?? 0);
    $feesReport = [
        'total_expected' => round((float)($fRow['total_expected'] ?? 0), 2),
        'net_collected' => round(max(0.0, $totCol - $totRef), 2),
        'total_refunded' => round($totRef, 2),
        'total_outstanding' => round((float)($fRow['total_outstanding'] ?? 0), 2),
        'overdue_amount' => round((float)($fRow['overdue_amount'] ?? 0), 2),
        'month_collections' => round($monthCol, 2),
        'course_collections' => $fcStmt->fetchAll(),
    ];
}

// 14. Coupon & Referral analytics (migration-safe & RBAC-gated)
$couponsSummary = null;
if (Auth::hasAnyPermission($user, ['coupons.reports', 'coupons.view']) && CouponHelper::tablesReady($pdo)) {
    $caWhere = ['1=1'];
    $caParams = [];
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $caWhere[] = 'DATE(ca.assigned_at) >= :cdf';
        $caParams[':cdf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $caWhere[] = 'DATE(ca.assigned_at) <= :cdt';
        $caParams[':cdt'] = $dateTo;
    }
    $caSql = implode(' AND ', $caWhere);

    $cTotStmt = $pdo->prepare(
        "SELECT
            COUNT(*) AS total_assigned,
            SUM(CASE WHEN ca.status IN ('Applied','Accepted','Pending Enrolment','Redeemed') THEN 1 ELSE 0 END) AS applied_count,
            SUM(CASE WHEN ca.status IN ('Accepted','Pending Enrolment','Redeemed') THEN 1 ELSE 0 END) AS accepted_or_redeemed,
            SUM(CASE WHEN ca.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed,
            SUM(CASE WHEN ca.status = 'Rejected' THEN 1 ELSE 0 END) AS rejected,
            COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.discount_amount ELSE 0 END), 0) AS redeemed_discount_value,
            COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.final_payable_snapshot ELSE 0 END), 0) AS revenue_with_coupons
         FROM crm_coupon_assignments ca
         WHERE {$caSql}"
    );
    $cTotStmt->execute($caParams);
    $cTotRow = $cTotStmt->fetch() ?: [];

    $couponsSummary = [
        'total_assigned' => (int)($cTotRow['total_assigned'] ?? 0),
        'applied_count' => (int)($cTotRow['applied_count'] ?? 0),
        'accepted_or_redeemed' => (int)($cTotRow['accepted_or_redeemed'] ?? 0),
        'redeemed' => (int)($cTotRow['redeemed'] ?? 0),
        'rejected' => (int)($cTotRow['rejected'] ?? 0),
        'redeemed_discount_value' => round((float)($cTotRow['redeemed_discount_value'] ?? 0), 2),
        'revenue_with_coupons' => round((float)($cTotRow['revenue_with_coupons'] ?? 0), 2),
    ];
}

$referralsSummary = null;
if (Auth::hasAnyPermission($user, ['referrals.reports', 'referrals.view']) && SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
    $canSeeAllRefs = ($user['role_slug'] === 'super_admin') || Auth::hasAnyPermission($user, ['referrals.manage', 'referrals.reports']);
    $rWhere = $canSeeAllRefs ? ['1=1'] : ['rp.owner_admin_id = :ruid'];
    $rParams = $canSeeAllRefs ? [] : [':ruid' => (int)$user['id']];
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $rWhere[] = 'DATE(ra.attributed_at) >= :rdf';
        $rParams[':rdf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $rWhere[] = 'DATE(ra.attributed_at) <= :rdt';
        $rParams[':rdt'] = $dateTo;
    }
    $rSql = implode(' AND ', $rWhere);
    $rStmt = $pdo->prepare(
        "SELECT
            COUNT(ra.id) AS total_attributed,
            SUM(CASE WHEN ra.status = 'Enrolled' THEN 1 ELSE 0 END) AS pending_enrolments,
            SUM(CASE WHEN ra.status = 'Confirmed' THEN 1 ELSE 0 END) AS confirmed_enrolments,
            SUM(CASE WHEN ra.status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled
         FROM crm_referral_attributions ra
         INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
         WHERE {$rSql}"
    );
    $rStmt->execute($rParams);
    $rRow = $rStmt->fetch() ?: [];
    $referralsSummary = [
        'total_attributed' => (int)($rRow['total_attributed'] ?? 0),
        'pending_enrolments' => (int)($rRow['pending_enrolments'] ?? 0),
        'confirmed_enrolments' => (int)($rRow['confirmed_enrolments'] ?? 0),
        'cancelled' => (int)($rRow['cancelled'] ?? 0),
    ];
}

Response::ok([
    'pipeline' => $pipeline,
    'priority_breakdown' => $priorityBreakdown,
    'by_course' => $byCourse,
    'by_source' => $bySource,
    'by_counsellor' => $byCounsellor,
    'lost_reasons' => $lostReasons,
    'followups' => [
        'total' => (int)($followupStats['total'] ?? 0),
        'completed' => (int)($followupStats['completed'] ?? 0),
        'overdue' => (int)($followupStats['overdue'] ?? 0),
        'due_today' => (int)($followupStats['due_today'] ?? 0),
        'upcoming' => (int)($followupStats['upcoming'] ?? 0),
        'rescheduled' => (int)($followupStats['rescheduled'] ?? 0),
        'cancelled' => (int)($followupStats['cancelled'] ?? 0),
    ],
    'meetings' => $meetingsSummary,
    'sessions' => $sessionsSummary,
    'tasks' => $taskSummary,
    'admissions' => [
        'total_admissions' => (int)($admRow['total_admissions'] ?? 0),
        'total_fee_quoted' => (float)($admRow['total_fee_quoted'] ?? 0),
    ],
    'enrolments' => $enrolmentsReport,
    'fees' => $feesReport,
    'coupons' => $couponsSummary,
    'referrals' => $referralsSummary,
    'import_history' => $importHistory,
]);

