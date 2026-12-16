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
$user = Auth::requireAnyPermission($pdo, ['tasks.manage', 'calendar.manage', 'enquiries.view', 'enquiries.view_assigned']);

if (!SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    Response::ok([
        'migration_required' => true,
        'items' => [],
        'counts' => [
            'all' => 0,
            'today' => 0,
            'overdue' => 0,
            'upcoming' => 0,
            'in_progress' => 0,
            'completed' => 0,
        ],
    ]);
}

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$bucket = Validator::cleanString($_GET['bucket'] ?? 'all', 32);
$priority = Validator::cleanString($_GET['priority'] ?? '', 20);
$taskType = Validator::cleanString($_GET['task_type'] ?? '', 20);
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;
$enquiryId = isset($_GET['enquiry_id']) && is_numeric($_GET['enquiry_id']) ? (int)$_GET['enquiry_id'] : null;

$baseWhere = ['1=1'];
$baseParams = [];

if (!$canViewAll) {
    $baseWhere[] = '(t.counsellor_admin_id = :uid OR t.created_by_admin_id = :uid2)';
    $baseParams[':uid'] = (int)$user['id'];
    $baseParams[':uid2'] = (int)$user['id'];
} elseif ($counsellorId !== null) {
    $baseWhere[] = 't.counsellor_admin_id = :cid';
    $baseParams[':cid'] = $counsellorId;
}

if ($enquiryId !== null) {
    $baseWhere[] = 't.enquiry_id = :eid';
    $baseParams[':eid'] = $enquiryId;
}

$baseSql = implode(' AND ', $baseWhere);
$cntStmt = $pdo->prepare(
    "SELECT
        COUNT(*) AS all_count,
        SUM(CASE WHEN t.status IN ('Pending','In Progress','Rescheduled') AND t.due_date = CURDATE() THEN 1 ELSE 0 END) AS today_count,
        SUM(CASE WHEN t.status IN ('Pending','In Progress','Rescheduled') AND t.due_date < CURDATE() THEN 1 ELSE 0 END) AS overdue_count,
        SUM(CASE WHEN t.status IN ('Pending','In Progress','Rescheduled') AND t.due_date > CURDATE() THEN 1 ELSE 0 END) AS upcoming_count,
        SUM(CASE WHEN t.status = 'In Progress' THEN 1 ELSE 0 END) AS in_progress_count,
        SUM(CASE WHEN t.status = 'Completed' THEN 1 ELSE 0 END) AS completed_count
     FROM crm_tasks t
     WHERE {$baseSql}"
);
$cntStmt->execute($baseParams);
$cntRow = $cntStmt->fetch() ?: [];

$where = $baseWhere;
$params = $baseParams;

if ($bucket === 'today') {
    $where[] = "t.status IN ('Pending','In Progress','Rescheduled') AND t.due_date = CURDATE()";
} elseif ($bucket === 'overdue') {
    $where[] = "t.status IN ('Pending','In Progress','Rescheduled') AND t.due_date < CURDATE()";
} elseif ($bucket === 'upcoming') {
    $where[] = "t.status IN ('Pending','In Progress','Rescheduled') AND t.due_date > CURDATE()";
} elseif ($bucket === 'in_progress') {
    $where[] = "t.status = 'In Progress'";
} elseif ($bucket === 'completed') {
    $where[] = "t.status = 'Completed'";
} elseif ($bucket === 'pending') {
    $where[] = "t.status IN ('Pending','Rescheduled')";
}

if (in_array($priority, ['High', 'Medium', 'Low'], true)) {
    $where[] = 't.priority = :prio';
    $params[':prio'] = $priority;
}
if (in_array($taskType, ['Task', 'Reminder'], true)) {
    $where[] = 't.task_type = :ttype';
    $params[':ttype'] = $taskType;
}

$whereSql = implode(' AND ', $where);
$stmt = $pdo->prepare(
    "SELECT t.*,
            e.enquiry_code, e.full_name AS learner_name, e.mobile_number AS learner_mobile,
            a.full_name AS counsellor_name,
            c.full_name AS creator_name
     FROM crm_tasks t
     LEFT JOIN crm_enquiries e ON e.id = t.enquiry_id
     LEFT JOIN crm_admins a ON a.id = t.counsellor_admin_id
     LEFT JOIN crm_admins c ON c.id = t.created_by_admin_id
     WHERE {$whereSql}
     ORDER BY
        CASE WHEN t.status = 'Completed' THEN 2 WHEN t.due_date < CURDATE() THEN 0 ELSE 1 END ASC,
        t.due_date ASC,
        COALESCE(t.due_time, '23:59:59') ASC
     LIMIT 300"
);
$stmt->execute($params);

Response::ok([
    'migration_required' => false,
    'items' => $stmt->fetchAll(),
    'counts' => [
        'all' => (int)($cntRow['all_count'] ?? 0),
        'today' => (int)($cntRow['today_count'] ?? 0),
        'overdue' => (int)($cntRow['overdue_count'] ?? 0),
        'upcoming' => (int)($cntRow['upcoming_count'] ?? 0),
        'in_progress' => (int)($cntRow['in_progress_count'] ?? 0),
        'completed' => (int)($cntRow['completed_count'] ?? 0),
    ],
]);
