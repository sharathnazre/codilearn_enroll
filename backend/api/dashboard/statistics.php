<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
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

Response::ok($stats);
