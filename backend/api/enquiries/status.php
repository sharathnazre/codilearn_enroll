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
$user = Auth::requirePermission($pdo, 'enquiries.edit');
$body = Security::getJsonBody();

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$statusId = isset($body['status_id']) && is_numeric($body['status_id']) ? (int)$body['status_id'] : null;
$statusName = Validator::cleanString($body['status_name'] ?? '', 100);

if ($id <= 0 || ($statusId === null && $statusName === '')) {
    Response::error('Enquiry ID and target status are required.', 422);
}

if ($statusId !== null) {
    $stStmt = $pdo->prepare("SELECT id, name FROM crm_enquiry_statuses WHERE id = :sid LIMIT 1");
    $stStmt->execute([':sid' => $statusId]);
} else {
    $stStmt = $pdo->prepare("SELECT id, name FROM crm_enquiry_statuses WHERE LOWER(name) = LOWER(:sn) LIMIT 1");
    $stStmt->execute([':sn' => $statusName]);
}
$targetStatus = $stStmt->fetch();
if (!$targetStatus) {
    Response::error('Selected enquiry status does not exist.', 422);
}

$curStmt = $pdo->prepare("SELECT id, status_name, assigned_counsellor_id FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
$curStmt->execute([':id' => $id]);
$enquiry = $curStmt->fetch();
if (!$enquiry) {
    Response::error('Enquiry not found.', 404);
}

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
if (!$canViewAll && (int)$enquiry['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You are not authorized to change status for this enquiry.', 403);
}

$upd = $pdo->prepare("UPDATE crm_enquiries SET status_id = :sid, status_name = :sname WHERE id = :id");
$upd->execute([
    ':sid' => (int)$targetStatus['id'],
    ':sname' => (string)$targetStatus['name'],
    ':id' => $id,
]);

if (\App\SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'lost_reason_id')) {
    $isLostOrJunkStage = in_array(strtolower((string)$targetStatus['name']), ['lost', 'not interested', 'junk'], true);
    $lostReasonId = isset($body['lost_reason_id']) && is_numeric($body['lost_reason_id']) && (int)$body['lost_reason_id'] > 0
        ? (int)$body['lost_reason_id']
        : null;
    $lostReasonNote = Validator::cleanString($body['lost_reason_note'] ?? '', 255);

    if ($isLostOrJunkStage && ($lostReasonId !== null || $lostReasonNote !== '')) {
        $pdo->prepare("UPDATE crm_enquiries SET lost_reason_id = :lrid, lost_reason_note = :lrn WHERE id = :id")
            ->execute([
                ':lrid' => $lostReasonId,
                ':lrn' => $lostReasonNote !== '' ? $lostReasonNote : null,
                ':id' => $id,
            ]);
    } elseif (!$isLostOrJunkStage) {
        $pdo->prepare("UPDATE crm_enquiries SET lost_reason_id = NULL, lost_reason_note = NULL WHERE id = :id")
            ->execute([':id' => $id]);
    }
}

$score = \App\SchemaCompat::computeLeadScore($pdo, $id);

Auth::logActivity(
    $pdo,
    $id,
    (int)$user['id'],
    'status_changed',
    "Status changed from '{$enquiry['status_name']}' to '{$targetStatus['name']}'",
    [
        'previous_status' => (string)$enquiry['status_name'],
        'new_status' => (string)$targetStatus['name'],
        'lost_reason_id' => $body['lost_reason_id'] ?? null,
    ]
);

Response::ok([
    'id' => $id,
    'status_id' => (int)$targetStatus['id'],
    'status_name' => (string)$targetStatus['name'],
    'lead_score' => $score,
], 'Enquiry status updated.');
