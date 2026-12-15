<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'followups.manage');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$bucket = Validator::cleanString($_GET['bucket'] ?? 'all', 32);
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;

$where = ['e.deleted_at IS NULL'];
$params = [];

if (!$canViewAll) {
    $where[] = 'f.counsellor_admin_id = :uid';
    $params[':uid'] = (int)$user['id'];
} elseif ($counsellorId !== null) {
    $where[] = 'f.counsellor_admin_id = :cid';
    $params[':cid'] = $counsellorId;
}

if ($bucket === 'today') {
    $where[] = "f.status = 'Pending' AND f.scheduled_date = CURDATE()";
} elseif ($bucket === 'overdue') {
    $where[] = "f.status = 'Pending' AND f.scheduled_date < CURDATE()";
} elseif ($bucket === 'upcoming') {
    $where[] = "f.status = 'Pending' AND f.scheduled_date > CURDATE()";
} elseif ($bucket === 'completed') {
    $where[] = "f.status = 'Completed'";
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
     LIMIT 200"
);
$stmt->execute($params);

Response::ok(['items' => $stmt->fetchAll()]);
