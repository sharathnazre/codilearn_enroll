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
$user = Auth::requirePermission($pdo, 'followups.manage');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$bucket = Validator::cleanString($_GET['bucket'] ?? 'all', 32);
$priority = Validator::cleanString($_GET['priority'] ?? '', 20);
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;

$hasFuPriority = SchemaCompat::hasColumn($pdo, 'crm_followups', 'priority');
$hasMissedAt = SchemaCompat::hasColumn($pdo, 'crm_followups', 'missed_at');

$baseWhere = ['e.deleted_at IS NULL'];
$baseParams = [];

if (!$canViewAll) {
    $baseWhere[] = 'f.counsellor_admin_id = :uid';
    $baseParams[':uid'] = (int)$user['id'];
} elseif ($counsellorId !== null) {
    $baseWhere[] = 'f.counsellor_admin_id = :cid';
    $baseParams[':cid'] = $counsellorId;
}

$baseSql = implode(' AND ', $baseWhere);
$missedExpr = $hasMissedAt
    ? "(f.missed_at IS NOT NULL OR (f.status = 'Pending' AND f.scheduled_date < CURDATE()))"
    : "(f.status = 'Pending' AND f.scheduled_date < CURDATE())";

$cntStmt = $pdo->prepare(
    "SELECT
        COUNT(*) AS all_count,
        SUM(CASE WHEN f.status = 'Pending' AND f.scheduled_date = CURDATE() THEN 1 ELSE 0 END) AS today_count,
        SUM(CASE WHEN f.status = 'Pending' AND f.scheduled_date < CURDATE() THEN 1 ELSE 0 END) AS overdue_count,
        SUM(CASE WHEN f.status = 'Pending' AND f.scheduled_date > CURDATE() THEN 1 ELSE 0 END) AS upcoming_count,
        SUM(CASE WHEN f.status = 'Completed' THEN 1 ELSE 0 END) AS completed_count,
        SUM(CASE WHEN {$missedExpr} THEN 1 ELSE 0 END) AS missed_count
     FROM crm_followups f
     INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
     WHERE {$baseSql}"
);
$cntStmt->execute($baseParams);
$cntRow = $cntStmt->fetch() ?: [];

$where = $baseWhere;
$params = $baseParams;

if ($bucket === 'today') {
    $where[] = "f.status = 'Pending' AND f.scheduled_date = CURDATE()";
} elseif ($bucket === 'overdue') {
    $where[] = "f.status = 'Pending' AND f.scheduled_date < CURDATE()";
} elseif ($bucket === 'upcoming') {
    $where[] = "f.status = 'Pending' AND f.scheduled_date > CURDATE()";
} elseif ($bucket === 'completed') {
    $where[] = "f.status = 'Completed'";
} elseif ($bucket === 'missed') {
    $where[] = $missedExpr;
}

if ($hasFuPriority && in_array($priority, ['High', 'Medium', 'Low'], true)) {
    $where[] = 'f.priority = :prio';
    $params[':prio'] = $priority;
}

$whereSql = implode(' AND ', $where);

$stmt = $pdo->prepare(
    "SELECT f.*, e.enquiry_code, e.full_name, e.mobile_number, e.status_name,
            a.full_name AS counsellor_name
     FROM crm_followups f
     INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
     LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
     WHERE {$whereSql}
     ORDER BY f.scheduled_date ASC, f.scheduled_time ASC
     LIMIT 300"
);
$stmt->execute($params);

Response::ok([
    'items' => $stmt->fetchAll(),
    'counts' => [
        'all' => (int)($cntRow['all_count'] ?? 0),
        'today' => (int)($cntRow['today_count'] ?? 0),
        'overdue' => (int)($cntRow['overdue_count'] ?? 0),
        'upcoming' => (int)($cntRow['upcoming_count'] ?? 0),
        'completed' => (int)($cntRow['completed_count'] ?? 0),
        'missed' => (int)($cntRow['missed_count'] ?? 0),
    ],
]);
