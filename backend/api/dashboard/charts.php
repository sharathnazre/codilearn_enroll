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

// 1. Enquiry growth (daily last 30 days or date range)
$growthStmt = $pdo->prepare(
    "SELECT DATE(e.created_at) AS date,
            COUNT(*) AS total,
            SUM(CASE WHEN e.completion_status = 'Complete' THEN 1 ELSE 0 END) AS complete_count,
            SUM(CASE WHEN e.status_name = 'Converted' THEN 1 ELSE 0 END) AS converted_count
     FROM crm_enquiries e
     WHERE {$whereSql}
     GROUP BY DATE(e.created_at)
     ORDER BY DATE(e.created_at) ASC
     LIMIT 60"
);
$growthStmt->execute($params);
$growth = $growthStmt->fetchAll();

// 2. Course-wise enquiries
$courseStmt = $pdo->prepare(
    "SELECT ei.interest_label AS name, COUNT(DISTINCT ei.enquiry_id) AS count
     FROM crm_enquiry_interests ei
     INNER JOIN crm_enquiries e ON e.id = ei.enquiry_id
     WHERE {$whereSql}
     GROUP BY ei.interest_label
     ORDER BY count DESC
     LIMIT 12"
);
$courseStmt->execute($params);
$byCourse = $courseStmt->fetchAll();

// 3. Source-wise enquiries
$sourceStmt = $pdo->prepare(
    "SELECT e.source_name AS name, COUNT(*) AS count
     FROM crm_enquiries e
     WHERE {$whereSql}
     GROUP BY e.source_name
     ORDER BY count DESC"
);
$sourceStmt->execute($params);
$bySource = $sourceStmt->fetchAll();

// 4. Student vs Working Professional distribution
$profileStmt = $pdo->prepare(
    "SELECT e.profile_type AS name, COUNT(*) AS count
     FROM crm_enquiries e
     WHERE {$whereSql}
     GROUP BY e.profile_type"
);
$profileStmt->execute($params);
$byProfile = $profileStmt->fetchAll();

// 5. Counsellor performance
$counsellorStmt = $pdo->prepare(
    "SELECT COALESCE(a.full_name, 'Unassigned') AS counsellor,
            COUNT(*) AS assigned_count,
            SUM(CASE WHEN e.status_name = 'Converted' THEN 1 ELSE 0 END) AS converted_count
     FROM crm_enquiries e
     LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
     WHERE {$whereSql}
     GROUP BY e.assigned_counsellor_id, a.full_name
     ORDER BY assigned_count DESC
     LIMIT 12"
);
$counsellorStmt->execute($params);
$counsellorPerformance = $counsellorStmt->fetchAll();
foreach ($counsellorPerformance as &$cp) {
    $aCount = (int)$cp['assigned_count'];
    $cCount = (int)$cp['converted_count'];
    $cp['assigned_count'] = $aCount;
    $cp['converted_count'] = $cCount;
    $cp['conversion_rate'] = $aCount > 0 ? round(($cCount / $aCount) * 100, 1) : 0.0;
}

Response::ok([
    'growth' => $growth,
    'by_course' => $byCourse,
    'by_source' => $bySource,
    'by_profile' => $byProfile,
    'counsellor_performance' => $counsellorPerformance,
]);
