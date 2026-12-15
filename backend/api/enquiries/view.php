<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAuth($pdo);

$id = isset($_GET['id']) && is_numeric($_GET['id']) ? (int)$_GET['id'] : 0;
if ($id <= 0) {
    Response::error('Valid enquiry ID is required.', 422);
}

$stmt = $pdo->prepare(
    "SELECT e.*, a.full_name AS counsellor_name, a.email AS counsellor_email
     FROM crm_enquiries e
     LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
     WHERE e.id = :id AND e.deleted_at IS NULL
     LIMIT 1"
);
$stmt->execute([':id' => $id]);
$enquiry = $stmt->fetch();

if (!$enquiry) {
    Response::error('Enquiry not found.', 404);
}

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
if (!$canViewAll && (int)$enquiry['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You are not authorized to view this enquiry.', 403);
}

unset($enquiry['autosave_token_hash']);

$interestsStmt = $pdo->prepare("SELECT id, course_id, category_id, interest_label FROM crm_enquiry_interests WHERE enquiry_id = :id ORDER BY id ASC");
$interestsStmt->execute([':id' => $id]);
$enquiry['interests'] = $interestsStmt->fetchAll();

$notesStmt = $pdo->prepare(
    "SELECT n.*, a.full_name AS admin_name
     FROM crm_enquiry_notes n
     LEFT JOIN crm_admins a ON a.id = n.admin_id
     WHERE n.enquiry_id = :id
     ORDER BY n.created_at DESC"
);
$notesStmt->execute([':id' => $id]);
$enquiry['notes'] = $notesStmt->fetchAll();

$fuStmt = $pdo->prepare(
    "SELECT f.*, a.full_name AS counsellor_name
     FROM crm_followups f
     LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
     WHERE f.enquiry_id = :id
     ORDER BY f.scheduled_date DESC, f.scheduled_time DESC"
);
$fuStmt->execute([':id' => $id]);
$enquiry['followups'] = $fuStmt->fetchAll();

$actStmt = $pdo->prepare(
    "SELECT al.*, a.full_name AS admin_name
     FROM crm_activity_logs al
     LEFT JOIN crm_admins a ON a.id = al.admin_id
     WHERE al.enquiry_id = :id
     ORDER BY al.created_at DESC
     LIMIT 100"
);
$actStmt->execute([':id' => $id]);
$enquiry['activity_logs'] = $actStmt->fetchAll();

$admStmt = $pdo->prepare(
    "SELECT adm.*, a.full_name AS converted_by_name
     FROM crm_admissions adm
     LEFT JOIN crm_admins a ON a.id = adm.converted_by_admin_id
     WHERE adm.enquiry_id = :id LIMIT 1"
);
$admStmt->execute([':id' => $id]);
$enquiry['admission'] = $admStmt->fetch() ?: null;

Response::ok($enquiry);
