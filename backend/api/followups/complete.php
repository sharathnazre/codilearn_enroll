<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'followups.manage');
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot complete follow-ups.', 403);
}
$body = Security::getJsonBody();

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$outcome = Validator::cleanString($body['outcome'] ?? '', 2000);
if ($id <= 0) {
    Response::error('Valid follow-up ID is required.', 422);
}

$existingStmt = $pdo->prepare(
    "SELECT f.id, f.enquiry_id, f.counsellor_admin_id, f.created_by_admin_id,
            e.assigned_counsellor_id
     FROM crm_followups f
     INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
     WHERE f.id = :id AND e.deleted_at IS NULL
     LIMIT 1"
);
$existingStmt->execute([':id' => $id]);
$existing = $existingStmt->fetch();
if (!$existing) {
    Response::error('Follow-up not found.', 404);
}
if (
    !$canViewAll
    && (int)$existing['counsellor_admin_id'] !== (int)$user['id']
    && (int)$existing['assigned_counsellor_id'] !== (int)$user['id']
    && (int)$existing['created_by_admin_id'] !== (int)$user['id']
) {
    Response::error('You are not authorized to complete this follow-up.', 403);
}
$enquiryId = (int)$existing['enquiry_id'];

$upd = $pdo->prepare(
    "UPDATE crm_followups SET status = 'Completed', outcome = :out, completed_at = NOW() WHERE id = :id"
);
$upd->execute([':out' => $outcome !== '' ? $outcome : null, ':id' => $id]);

Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'followup_completed', 'Marked follow-up complete' . ($outcome !== '' ? ": {$outcome}" : ''));

Response::ok(['id' => $id, 'status' => 'Completed'], 'Follow-up marked complete.');
