<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/StaffProfileHelper.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\StaffProfileHelper;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
StaffProfileHelper::requireModuleAccess($pdo);

$scope = Validator::cleanString($_GET['scope'] ?? 'unassigned', 32);
$search = Validator::cleanString($_GET['search'] ?? '', 120);
$limit = Validator::clampInt($_GET['limit'] ?? 100, 10, 250, 100);

$hasPrio = SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority');
$prioCol = $hasPrio ? 'e.priority' : "'Medium' AS priority";

$where = ['e.deleted_at IS NULL'];
$params = [];

if ($scope === 'unassigned') {
    $where[] = 'e.assigned_counsellor_id IS NULL';
} elseif ($scope === 'active_pipeline') {
    $where[] = "LOWER(e.status_name) NOT IN ('converted','lost','not interested','junk')";
} elseif ($scope === 'all') {
    // all active enquiries
}

if ($search !== '') {
    $where[] = '(e.enquiry_code LIKE :q1 OR e.full_name LIKE :q2 OR e.mobile_number LIKE :q3 OR COALESCE(e.email,\'\') LIKE :q4)';
    $like = '%' . $search . '%';
    $params[':q1'] = $like;
    $params[':q2'] = $like;
    $params[':q3'] = $like;
    $params[':q4'] = $like;
}

$sql = "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.email,
               e.source_name, e.status_name, {$prioCol}, e.assigned_counsellor_id,
               a.full_name AS assigned_counsellor_name, e.created_at,
               COALESCE(GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id SEPARATOR ', '), '') AS course_interests
        FROM crm_enquiries e
        LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
        LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
        WHERE " . implode(' AND ', $where) . "
        GROUP BY e.id
        ORDER BY e.created_at DESC
        LIMIT {$limit}";

$stmt = $pdo->prepare($sql);
$stmt->execute($params);

Response::ok([
    'items' => $stmt->fetchAll(),
]);
