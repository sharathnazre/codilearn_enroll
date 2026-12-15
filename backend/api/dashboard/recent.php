<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'dashboard.view');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$scopeSql = $canViewAll ? '1=1' : 'e.assigned_counsellor_id = :uid';
$scopeParams = $canViewAll ? [] : [':uid' => (int)$user['id']];

$recentStmt = $pdo->prepare(
    "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.profile_type,
            e.source_name, e.status_name, e.completion_status, e.created_at,
            GROUP_CONCAT(DISTINCT ei.interest_label SEPARATOR ', ') AS course_interests
     FROM crm_enquiries e
     LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
     WHERE e.deleted_at IS NULL AND {$scopeSql}
     GROUP BY e.id
     ORDER BY e.created_at DESC
     LIMIT 8"
);
$recentStmt->execute($scopeParams);
$recentEnquiries = $recentStmt->fetchAll();

$fuScope = $canViewAll ? '1=1' : 'f.counsellor_admin_id = :fuid';
$fuParams = $canViewAll ? [] : [':fuid' => (int)$user['id']];

$fuBase = "SELECT f.id, f.enquiry_id, f.scheduled_date, f.scheduled_time, f.followup_type, f.notes, f.status,
                  e.enquiry_code, e.full_name, e.mobile_number, a.full_name AS counsellor_name
           FROM crm_followups f
           INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
           LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
           WHERE e.deleted_at IS NULL AND {$fuScope}";

$todayStmt = $pdo->prepare($fuBase . " AND f.status = 'Pending' AND f.scheduled_date = CURDATE() ORDER BY f.scheduled_time ASC LIMIT 10");
$todayStmt->execute($fuParams);

$overdueStmt = $pdo->prepare($fuBase . " AND f.status = 'Pending' AND f.scheduled_date < CURDATE() ORDER BY f.scheduled_date ASC LIMIT 10");
$overdueStmt->execute($fuParams);

$upcomingStmt = $pdo->prepare($fuBase . " AND f.status = 'Pending' AND f.scheduled_date > CURDATE() ORDER BY f.scheduled_date ASC LIMIT 10");
$upcomingStmt->execute($fuParams);

$actStmt = $pdo->prepare(
    "SELECT al.id, al.enquiry_id, al.action, al.description, al.created_at,
            a.full_name AS admin_name, e.enquiry_code
     FROM crm_activity_logs al
     LEFT JOIN crm_admins a ON a.id = al.admin_id
     LEFT JOIN crm_enquiries e ON e.id = al.enquiry_id
     ORDER BY al.created_at DESC
     LIMIT 12"
);
$actStmt->execute();

Response::ok([
    'recent_enquiries' => $recentEnquiries,
    'followups_today' => $todayStmt->fetchAll(),
    'followups_overdue' => $overdueStmt->fetchAll(),
    'followups_upcoming' => $upcomingStmt->fetchAll(),
    'recent_activity' => $actStmt->fetchAll(),
]);
