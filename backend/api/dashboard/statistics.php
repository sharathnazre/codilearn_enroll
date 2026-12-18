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
$user = Auth::requirePermission($pdo, 'dashboard.view');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);

$where = ['deleted_at IS NULL'];
$params = [];
if (!$canViewAll) {
    $where[] = 'assigned_counsellor_id = :uid';
    $params[':uid'] = (int)$user['id'];
}
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $where[] = 'DATE(created_at) >= :df';
    $params[':df'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $where[] = 'DATE(created_at) <= :dt';
    $params[':dt'] = $dateTo;
}
$whereSql = implode(' AND ', $where);

$sql = "SELECT
    COUNT(*) AS total,
    SUM(CASE WHEN DATE(created_at) = CURDATE() THEN 1 ELSE 0 END) AS today,
    SUM(CASE WHEN created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS this_week,
    SUM(CASE WHEN YEAR(created_at) = YEAR(CURDATE()) AND MONTH(created_at) = MONTH(CURDATE()) THEN 1 ELSE 0 END) AS this_month,
    SUM(CASE WHEN status_name = 'New' THEN 1 ELSE 0 END) AS status_new,
    SUM(CASE WHEN status_name = 'Prospect' THEN 1 ELSE 0 END) AS status_prospect,
    SUM(CASE WHEN status_name = 'Callback' THEN 1 ELSE 0 END) AS status_callback,
    SUM(CASE WHEN status_name = 'Contacted' THEN 1 ELSE 0 END) AS status_contacted,
    SUM(CASE WHEN status_name = 'Interested' THEN 1 ELSE 0 END) AS status_interested,
    SUM(CASE WHEN status_name = 'Follow-up Required' THEN 1 ELSE 0 END) AS status_followup_required,
    SUM(CASE WHEN status_name = 'Counselling Scheduled' THEN 1 ELSE 0 END) AS status_counselling_scheduled,
    SUM(CASE WHEN status_name = 'Converted' THEN 1 ELSE 0 END) AS status_converted,
    SUM(CASE WHEN status_name = 'Not Interested' THEN 1 ELSE 0 END) AS status_not_interested,
    SUM(CASE WHEN status_name = 'Lost' THEN 1 ELSE 0 END) AS status_lost,
    SUM(CASE WHEN completion_status = 'Complete' THEN 1 ELSE 0 END) AS complete_count,
    SUM(CASE WHEN completion_status = 'Partial' THEN 1 ELSE 0 END) AS incomplete_count
FROM crm_enquiries
WHERE {$whereSql}";

$stmt = $pdo->prepare($sql);
$stmt->execute($params);
$row = $stmt->fetch() ?: [];

$stats = [];
foreach ($row as $k => $v) {
    $stats[$k] = (int)($v ?? 0);
}
$stats['conversion_rate'] = $stats['total'] > 0
    ? round(($stats['status_converted'] / $stats['total']) * 100, 1)
    : 0.0;

// Follow-up summary counts
$fuWhere = $canViewAll ? '1=1' : 'counsellor_admin_id = :fuid';
$fuStmt = $pdo->prepare(
    "SELECT
        SUM(CASE WHEN status = 'Pending' AND scheduled_date = CURDATE() THEN 1 ELSE 0 END) AS followups_today,
        SUM(CASE WHEN status = 'Pending' AND scheduled_date < CURDATE() THEN 1 ELSE 0 END) AS followups_overdue,
        SUM(CASE WHEN status = 'Pending' AND scheduled_date > CURDATE() THEN 1 ELSE 0 END) AS followups_upcoming
     FROM crm_followups
     WHERE {$fuWhere}"
);
$fuStmt->execute($canViewAll ? [] : [':fuid' => (int)$user['id']]);
$fuRow = $fuStmt->fetch() ?: [];
$stats['followups_today'] = (int)($fuRow['followups_today'] ?? 0);
$stats['followups_overdue'] = (int)($fuRow['followups_overdue'] ?? 0);
$stats['followups_upcoming'] = (int)($fuRow['followups_upcoming'] ?? 0);

// Tasks, Meetings, Sessions, and Retention watch (migration-safe)
$stats['pending_tasks'] = 0;
$stats['overdue_tasks'] = 0;
if (SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    $tWhere = $canViewAll ? '1=1' : '(counsellor_admin_id = :tuid OR created_by_admin_id = :tuid2)';
    $tStmt = $pdo->prepare(
        "SELECT
            SUM(CASE WHEN status IN ('Pending','In Progress','Rescheduled') THEN 1 ELSE 0 END) AS pending_tasks,
            SUM(CASE WHEN status IN ('Pending','In Progress','Rescheduled') AND due_date < CURDATE() THEN 1 ELSE 0 END) AS overdue_tasks
         FROM crm_tasks WHERE {$tWhere}"
    );
    $tStmt->execute($canViewAll ? [] : [':tuid' => (int)$user['id'], ':tuid2' => (int)$user['id']]);
    $tRow = $tStmt->fetch() ?: [];
    $stats['pending_tasks'] = (int)($tRow['pending_tasks'] ?? 0);
    $stats['overdue_tasks'] = (int)($tRow['overdue_tasks'] ?? 0);
}

$stats['upcoming_meetings'] = 0;
$stats['completed_meetings'] = 0;
if (SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    $mWhere = $canViewAll ? '1=1' : 'counsellor_admin_id = :muid';
    $mStmt = $pdo->prepare(
        "SELECT
            SUM(CASE WHEN status IN ('Scheduled','Rescheduled') AND meeting_date >= CURDATE() THEN 1 ELSE 0 END) AS upcoming_meetings,
            SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed_meetings
         FROM crm_meetings WHERE {$mWhere}"
    );
    $mStmt->execute($canViewAll ? [] : [':muid' => (int)$user['id']]);
    $mRow = $mStmt->fetch() ?: [];
    $stats['upcoming_meetings'] = (int)($mRow['upcoming_meetings'] ?? 0);
    $stats['completed_meetings'] = (int)($mRow['completed_meetings'] ?? 0);
}

$stats['sessions_count'] = 0;
$stats['sessions_total_minutes'] = 0;
if (SchemaCompat::hasTable($pdo, 'crm_sessions')) {
    $sWhere = $canViewAll ? "status = 'Completed'" : "status = 'Completed' AND counsellor_admin_id = :suid";
    $sStmt = $pdo->prepare(
        "SELECT COUNT(*) AS sessions_count, COALESCE(SUM(duration_minutes), 0) AS sessions_total_minutes
         FROM crm_sessions WHERE {$sWhere}"
    );
    $sStmt->execute($canViewAll ? [] : [':suid' => (int)$user['id']]);
    $sRow = $sStmt->fetch() ?: [];
    $stats['sessions_count'] = (int)($sRow['sessions_count'] ?? 0);
    $stats['sessions_total_minutes'] = (int)($sRow['sessions_total_minutes'] ?? 0);
}

$stats['approaching_retention_count'] = 0;
if (SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'retention_keep_active')) {
    $rWhere = $canViewAll ? '1=1' : 'assigned_counsellor_id = :ruid';
    $rStmt = $pdo->prepare(
        "SELECT COUNT(*) FROM crm_enquiries
         WHERE deleted_at IS NULL
           AND status_name NOT IN ('Converted','Lost','Not Interested')
           AND retention_keep_active = 0
           AND {$rWhere}"
    );
    $rStmt->execute($canViewAll ? [] : [':ruid' => (int)$user['id']]);
    $stats['approaching_retention_count'] = (int)$rStmt->fetchColumn();
}

// Student Enrolments summary (migration-safe & RBAC-scoped)
$canViewEnrolAll = ($user['role_slug'] === 'super_admin') || Auth::hasPermission($user, 'enrolments.view');
$canViewEnrolScoped = $canViewEnrolAll || Auth::hasPermission($user, 'enrolments.view_assigned');
$stats['enrolments_total'] = null;
$stats['enrolments_active'] = null;
$stats['enrolments_completed'] = null;
if ($canViewEnrolScoped && SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
    $enWhere = $canViewEnrolAll
        ? '1=1'
        : '(counsellor_admin_id = :euid1 OR trainer_admin_id = :euid2 OR created_by_admin_id = :euid3)';
    $enStmt = $pdo->prepare(
        "SELECT
            COUNT(*) AS total_cnt,
            SUM(CASE WHEN enrolment_status IN ('Enrolled','Active') THEN 1 ELSE 0 END) AS active_cnt,
            SUM(CASE WHEN enrolment_status = 'Completed' THEN 1 ELSE 0 END) AS completed_cnt
         FROM crm_enrolments
         WHERE {$enWhere}"
    );
    $enStmt->execute($canViewEnrolAll ? [] : [
        ':euid1' => (int)$user['id'],
        ':euid2' => (int)$user['id'],
        ':euid3' => (int)$user['id'],
    ]);
    $enRow = $enStmt->fetch() ?: [];
    $stats['enrolments_total'] = (int)($enRow['total_cnt'] ?? 0);
    $stats['enrolments_active'] = (int)($enRow['active_cnt'] ?? 0);
    $stats['enrolments_completed'] = (int)($enRow['completed_cnt'] ?? 0);
}

// Student Fee metrics (strictly gated by fees.view)
$canViewFees = ($user['role_slug'] === 'super_admin') || Auth::hasPermission($user, 'fees.view');
$stats['fees_collected_month'] = null;
$stats['fees_outstanding'] = null;
$stats['fees_overdue_accounts'] = null;
if ($canViewFees && SchemaCompat::hasTable($pdo, 'crm_student_fees') && SchemaCompat::hasTable($pdo, 'crm_payments')) {
    $feeScopeWhere = ($canViewEnrolAll || Auth::hasPermission($user, 'fees.reports'))
        ? '1=1'
        : '(en.counsellor_admin_id = :fuid1 OR en.created_by_admin_id = :fuid2)';
    $feeScopeParams = ($canViewEnrolAll || Auth::hasPermission($user, 'fees.reports'))
        ? []
        : [':fuid1' => (int)$user['id'], ':fuid2' => (int)$user['id']];

    $fStmt = $pdo->prepare(
        "SELECT
            COALESCE(SUM(CASE WHEN sf.fee_status <> 'Cancelled' THEN sf.outstanding_balance ELSE 0 END), 0) AS outstanding_total,
            SUM(CASE WHEN sf.fee_status = 'Overdue' THEN 1 ELSE 0 END) AS overdue_cnt
         FROM crm_student_fees sf
         INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
         WHERE {$feeScopeWhere}"
    );
    $fStmt->execute($feeScopeParams);
    $fRow = $fStmt->fetch() ?: [];

    $pStmt = $pdo->prepare(
        "SELECT COALESCE(SUM(p.amount), 0)
         FROM crm_payments p
         INNER JOIN crm_enrolments en ON en.id = p.enrolment_id
         WHERE p.verification_status = 'Verified'
           AND p.is_reversed = 0
           AND YEAR(p.payment_date) = YEAR(CURDATE())
           AND MONTH(p.payment_date) = MONTH(CURDATE())
           AND {$feeScopeWhere}"
    );
    $pStmt->execute($feeScopeParams);

    $stats['fees_collected_month'] = round((float)$pStmt->fetchColumn(), 2);
    $stats['fees_outstanding'] = round((float)($fRow['outstanding_total'] ?? 0), 2);
    $stats['fees_overdue_accounts'] = (int)($fRow['overdue_cnt'] ?? 0);
}

// Coupon & Referral summary metrics (migration-safe & RBAC-gated)
$stats['coupons_active'] = null;
$stats['offers_redeemed'] = null;
$stats['offers_pending_acceptance'] = null;
$stats['coupon_discount_total'] = null;
if (Auth::hasAnyPermission($user, ['coupons.view', 'coupons.reports']) && CouponHelper::tablesReady($pdo)) {
    $cRow = $pdo->query(
        "SELECT SUM(CASE WHEN status = 'Active' AND (valid_until IS NULL OR valid_until >= CURDATE()) THEN 1 ELSE 0 END) AS active_cnt
         FROM crm_coupons"
    )->fetch() ?: [];
    $aRow = $pdo->query(
        "SELECT
            SUM(CASE WHEN status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_cnt,
            SUM(CASE WHEN status IN ('Assigned','Viewed','Applied','Accepted','Pending Enrolment') THEN 1 ELSE 0 END) AS pending_cnt,
            COALESCE(SUM(CASE WHEN status = 'Redeemed' THEN discount_amount ELSE 0 END), 0) AS discount_tot
         FROM crm_coupon_assignments"
    )->fetch() ?: [];
    $stats['coupons_active'] = (int)($cRow['active_cnt'] ?? 0);
    $stats['offers_redeemed'] = (int)($aRow['redeemed_cnt'] ?? 0);
    $stats['offers_pending_acceptance'] = (int)($aRow['pending_cnt'] ?? 0);
    $stats['coupon_discount_total'] = round((float)($aRow['discount_tot'] ?? 0), 2);
}

$stats['referral_enquiries_total'] = null;
$stats['referral_confirmed_total'] = null;
if (Auth::hasAnyPermission($user, ['referrals.view', 'referrals.reports']) && SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
    $canSeeAllRefs = ($user['role_slug'] === 'super_admin') || Auth::hasAnyPermission($user, ['referrals.manage', 'referrals.reports']);
    $rScopeWhere = $canSeeAllRefs ? '1=1' : 'rp.owner_admin_id = :refuid';
    $rStmt = $pdo->prepare(
        "SELECT
            COUNT(ra.id) AS total_refs,
            SUM(CASE WHEN ra.status = 'Confirmed' THEN 1 ELSE 0 END) AS confirmed_refs
         FROM crm_referral_attributions ra
         INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
         WHERE {$rScopeWhere}"
    );
    $rStmt->execute($canSeeAllRefs ? [] : [':refuid' => (int)$user['id']]);
    $rRow = $rStmt->fetch() ?: [];
    $stats['referral_enquiries_total'] = (int)($rRow['total_refs'] ?? 0);
    $stats['referral_confirmed_total'] = (int)($rRow['confirmed_refs'] ?? 0);
}

Response::ok($stats);

