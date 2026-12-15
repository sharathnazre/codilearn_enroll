<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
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

Response::ok($stats);
