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
$user = Auth::requireAnyPermission($pdo, ['enquiries.view', 'enquiries.view_assigned']);

$canViewAll = Auth::hasPermission($user, 'enquiries.view');

$page = Validator::clampInt($_GET['page'] ?? 1, 1, 10000, 1);
$perPage = Validator::clampInt($_GET['per_page'] ?? 20, 5, 100, 20);
$offset = ($page - 1) * $perPage;

$search = Validator::cleanString($_GET['search'] ?? '', 120);
$status = Validator::cleanString($_GET['status'] ?? '', 100);
$completion = Validator::cleanString($_GET['completion'] ?? '', 32);
$source = Validator::cleanString($_GET['source'] ?? '', 100);
$profileType = Validator::cleanString($_GET['profile_type'] ?? '', 50);
$course = Validator::cleanString($_GET['course'] ?? '', 160);
$priority = Validator::cleanString($_GET['priority'] ?? '', 20);
$retention = Validator::cleanString($_GET['retention'] ?? '', 20);
$followupBucket = Validator::cleanString($_GET['followup_bucket'] ?? '', 32);
$showDeleted = !empty($_GET['show_deleted']) && ($user['role_slug'] === 'super_admin' || in_array('enquiries.delete', $user['permissions'], true));
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);

$hasAdvancedCols = SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority');
$hasLostTable = SchemaCompat::hasTable($pdo, 'crm_lost_reasons');

$sortWhitelist = [
    'created_at' => 'e.created_at',
    'full_name' => 'e.full_name',
    'enquiry_code' => 'e.enquiry_code',
    'status_name' => 'e.status_name',
    'completion_status' => 'e.completion_status',
    'source_name' => 'e.source_name',
];
if ($hasAdvancedCols) {
    $sortWhitelist['lead_score'] = 'e.lead_score';
    $sortWhitelist['priority'] = "FIELD(e.priority, 'High', 'Medium', 'Low')";
    $sortWhitelist['next_followup_date'] = 'e.next_followup_date';
}
$sortKey = (string)($_GET['sort_by'] ?? 'created_at');
$sortCol = $sortWhitelist[$sortKey] ?? 'e.created_at';
$sortDir = strtoupper((string)($_GET['sort_dir'] ?? 'DESC')) === 'ASC' ? 'ASC' : 'DESC';

$where = [$showDeleted ? 'e.deleted_at IS NOT NULL' : 'e.deleted_at IS NULL'];
$params = [];

if (!$canViewAll) {
    $where[] = 'e.assigned_counsellor_id = :my_uid';
    $params[':my_uid'] = (int)$user['id'];
}
if ($search !== '') {
    $where[] = '(e.enquiry_code LIKE :q1 OR e.full_name LIKE :q2 OR e.mobile_number LIKE :q3 OR e.email LIKE :q4 OR EXISTS (SELECT 1 FROM crm_enquiry_notes n WHERE n.enquiry_id = e.id AND n.note LIKE :q5))';
    $like = '%' . $search . '%';
    $params[':q1'] = $like;
    $params[':q2'] = $like;
    $params[':q3'] = $like;
    $params[':q4'] = $like;
    $params[':q5'] = $like;
}
if ($status !== '') {
    $where[] = 'e.status_name = :st';
    $params[':st'] = $status;
}
if (in_array($completion, ['Partial', 'Complete'], true)) {
    $where[] = 'e.completion_status = :comp';
    $params[':comp'] = $completion;
}
if ($source !== '') {
    $where[] = 'e.source_name = :src';
    $params[':src'] = $source;
}
if (in_array($profileType, ['Student', 'Working Professional'], true)) {
    $where[] = 'e.profile_type = :pt';
    $params[':pt'] = $profileType;
}
if ($hasAdvancedCols && in_array($priority, ['High', 'Medium', 'Low'], true)) {
    $where[] = 'e.priority = :prio';
    $params[':prio'] = $priority;
}
if ($hasAdvancedCols && ($retention === 'on' || $retention === 'off')) {
    $where[] = 'e.retention_keep_active = :ret';
    $params[':ret'] = $retention === 'on' ? 1 : 0;
}
if ($followupBucket === 'overdue') {
    $where[] = "EXISTS (SELECT 1 FROM crm_followups f WHERE f.enquiry_id = e.id AND f.status = 'Pending' AND f.scheduled_date < CURDATE())";
} elseif ($followupBucket === 'today') {
    $where[] = "EXISTS (SELECT 1 FROM crm_followups f WHERE f.enquiry_id = e.id AND f.status = 'Pending' AND f.scheduled_date = CURDATE())";
} elseif ($followupBucket === 'upcoming') {
    $where[] = "EXISTS (SELECT 1 FROM crm_followups f WHERE f.enquiry_id = e.id AND f.status = 'Pending' AND f.scheduled_date > CURDATE())";
}
if ($counsellorId !== null && $canViewAll) {
    $where[] = 'e.assigned_counsellor_id = :cid';
    $params[':cid'] = $counsellorId;
}
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $where[] = 'DATE(e.created_at) >= :df';
    $params[':df'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $where[] = 'DATE(e.created_at) <= :dt';
    $params[':dt'] = $dateTo;
}
if ($course !== '') {
    $where[] = 'EXISTS (SELECT 1 FROM crm_enquiry_interests ei WHERE ei.enquiry_id = e.id AND ei.interest_label LIKE :crs)';
    $params[':crs'] = '%' . $course . '%';
}

$whereSql = implode(' AND ', $where);

$countStmt = $pdo->prepare("SELECT COUNT(*) FROM crm_enquiries e WHERE {$whereSql}");
$countStmt->execute($params);
$total = (int)$countStmt->fetchColumn();

$advSelect = $hasAdvancedCols
    ? "e.priority, e.lead_score, e.retention_keep_active, e.retention_off_at, e.lost_reason_id, e.lost_reason_note, e.next_followup_date, e.next_followup_time,"
    : "'Medium' AS priority, 0 AS lead_score, 1 AS retention_keep_active, NULL AS retention_off_at, NULL AS lost_reason_id, NULL AS lost_reason_note, NULL AS next_followup_date, NULL AS next_followup_time,";

$lostJoin = ($hasAdvancedCols && $hasLostTable)
    ? "LEFT JOIN crm_lost_reasons lr ON lr.id = e.lost_reason_id"
    : "";
$lostSelect = ($hasAdvancedCols && $hasLostTable)
    ? "lr.name AS lost_reason_name,"
    : "NULL AS lost_reason_name,";

$sql = "SELECT e.id, e.enquiry_code, e.profile_type, e.profile_subtype, e.full_name,
               e.mobile_number, e.whatsapp_number, e.email, e.source_name,
               e.status_id, e.status_name, e.completion_status, e.assigned_counsellor_id,
               e.preferred_training_mode, e.preferred_location, e.created_at, e.completed_at, e.deleted_at,
               {$advSelect}
               {$lostSelect}
               a.full_name AS counsellor_name,
               (SELECT COUNT(*) FROM crm_enquiries dup WHERE dup.mobile_number = e.mobile_number AND dup.id <> e.id AND dup.deleted_at IS NULL) AS duplicate_count,
               GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id SEPARATOR ', ') AS course_interests
        FROM crm_enquiries e
        LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
        LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
        {$lostJoin}
        WHERE {$whereSql}
        GROUP BY e.id
        ORDER BY {$sortCol} {$sortDir}
        LIMIT :lim OFFSET :off";

$stmt = $pdo->prepare($sql);
foreach ($params as $k => $v) {
    $stmt->bindValue($k, $v);
}
$stmt->bindValue(':lim', $perPage, PDO::PARAM_INT);
$stmt->bindValue(':off', $offset, PDO::PARAM_INT);
$stmt->execute();
$items = $stmt->fetchAll();

// Stage counts summary for quick-filter tabs (scoped by RBAC)
$scopeSql = $canViewAll ? '1=1' : 'assigned_counsellor_id = :sc_uid';
$scopeParams = $canViewAll ? [] : [':sc_uid' => (int)$user['id']];
$stageStmt = $pdo->prepare(
    "SELECT
        SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS all_active,
        SUM(CASE WHEN deleted_at IS NULL AND status_name = 'Prospect' THEN 1 ELSE 0 END) AS prospect,
        SUM(CASE WHEN deleted_at IS NULL AND status_name = 'Callback' THEN 1 ELSE 0 END) AS callback,
        SUM(CASE WHEN deleted_at IS NULL AND status_name = 'Interested' THEN 1 ELSE 0 END) AS interested,
        SUM(CASE WHEN deleted_at IS NULL AND status_name = 'Follow-up Required' THEN 1 ELSE 0 END) AS followup_required,
        SUM(CASE WHEN deleted_at IS NULL AND status_name = 'Converted' THEN 1 ELSE 0 END) AS converted,
        SUM(CASE WHEN deleted_at IS NULL AND status_name IN ('Lost','Not Interested') THEN 1 ELSE 0 END) AS lost,
        SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS archived
     FROM crm_enquiries
     WHERE {$scopeSql}"
);
$stageStmt->execute($scopeParams);
$stageRow = $stageStmt->fetch() ?: [];

$overdueStmt = $pdo->prepare(
    "SELECT COUNT(DISTINCT e.id)
     FROM crm_enquiries e
     INNER JOIN crm_followups f ON f.enquiry_id = e.id
     WHERE e.deleted_at IS NULL AND f.status = 'Pending' AND f.scheduled_date < CURDATE() AND " . ($canViewAll ? '1=1' : 'e.assigned_counsellor_id = :sc_uid')
);
$overdueStmt->execute($scopeParams);
$overdueLeads = (int)$overdueStmt->fetchColumn();

Response::ok([
    'items' => $items,
    'counts' => [
        'all' => (int)($stageRow['all_active'] ?? 0),
        'prospect' => (int)($stageRow['prospect'] ?? 0),
        'callback' => (int)($stageRow['callback'] ?? 0),
        'interested' => (int)($stageRow['interested'] ?? 0),
        'followup_required' => (int)($stageRow['followup_required'] ?? 0),
        'overdue' => $overdueLeads,
        'converted' => (int)($stageRow['converted'] ?? 0),
        'lost' => (int)($stageRow['lost'] ?? 0),
        'archived' => (int)($stageRow['archived'] ?? 0),
    ],
    'pagination' => [
        'total' => $total,
        'page' => $page,
        'per_page' => $perPage,
        'total_pages' => (int)ceil($total / $perPage),
    ],
]);
