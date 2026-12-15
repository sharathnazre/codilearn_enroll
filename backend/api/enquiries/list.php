<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAuth($pdo);

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

$page = Validator::clampInt($_GET['page'] ?? 1, 1, 10000, 1);
$perPage = Validator::clampInt($_GET['per_page'] ?? 20, 5, 100, 20);
$offset = ($page - 1) * $perPage;

$search = Validator::cleanString($_GET['search'] ?? '', 120);
$status = Validator::cleanString($_GET['status'] ?? '', 100);
$completion = Validator::cleanString($_GET['completion'] ?? '', 32);
$source = Validator::cleanString($_GET['source'] ?? '', 100);
$profileType = Validator::cleanString($_GET['profile_type'] ?? '', 50);
$course = Validator::cleanString($_GET['course'] ?? '', 160);
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);

$sortWhitelist = [
    'created_at' => 'e.created_at',
    'full_name' => 'e.full_name',
    'enquiry_code' => 'e.enquiry_code',
    'status_name' => 'e.status_name',
    'completion_status' => 'e.completion_status',
    'source_name' => 'e.source_name',
];
$sortKey = (string)($_GET['sort_by'] ?? 'created_at');
$sortCol = $sortWhitelist[$sortKey] ?? 'e.created_at';
$sortDir = strtoupper((string)($_GET['sort_dir'] ?? 'DESC')) === 'ASC' ? 'ASC' : 'DESC';

$where = ['e.deleted_at IS NULL'];
$params = [];

if (!$canViewAll) {
    $where[] = 'e.assigned_counsellor_id = :my_uid';
    $params[':my_uid'] = (int)$user['id'];
}
if ($search !== '') {
    $where[] = '(e.enquiry_code LIKE :q1 OR e.full_name LIKE :q2 OR e.mobile_number LIKE :q3 OR e.email LIKE :q4)';
    $like = '%' . $search . '%';
    $params[':q1'] = $like;
    $params[':q2'] = $like;
    $params[':q3'] = $like;
    $params[':q4'] = $like;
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

$sql = "SELECT e.id, e.enquiry_code, e.profile_type, e.profile_subtype, e.full_name,
               e.mobile_number, e.whatsapp_number, e.email, e.source_name,
               e.status_id, e.status_name, e.completion_status, e.assigned_counsellor_id,
               e.preferred_training_mode, e.preferred_location, e.created_at, e.completed_at,
               a.full_name AS counsellor_name,
               GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id SEPARATOR ', ') AS course_interests
        FROM crm_enquiries e
        LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
        LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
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

Response::ok([
    'items' => $items,
    'pagination' => [
        'total' => $total,
        'page' => $page,
        'per_page' => $perPage,
        'total_pages' => (int)ceil($total / $perPage),
    ],
]);
