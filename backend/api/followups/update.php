<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'followups.manage');
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot modify follow-ups.', 403);
}
$body = Security::getJsonBody();

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$scheduledDate = Validator::cleanString($body['scheduled_date'] ?? '', 20);
$scheduledTime = Validator::cleanString($body['scheduled_time'] ?? '', 20);
$notes = Validator::cleanString($body['notes'] ?? '', 2000);
$status = Validator::cleanString($body['status'] ?? 'Pending', 32);

if ($id <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $scheduledDate)) {
    Response::error('Valid follow-up ID and scheduled date are required.', 422);
}
if (!in_array($status, ['Pending', 'Completed', 'Rescheduled', 'Cancelled'], true)) {
    $status = 'Pending';
}

$existingStmt = $pdo->prepare(
    "SELECT f.id, f.enquiry_id, f.counsellor_admin_id, f.created_by_admin_id, f.followup_type,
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
    Response::error('You are not authorized to update this follow-up.', 403);
}

$enquiryId = (int)$existing['enquiry_id'];
$normTime = null;
if ($scheduledTime !== '' && preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $scheduledTime)) {
    $normTime = strlen($scheduledTime) === 5 ? ($scheduledTime . ':00') : $scheduledTime;
}
$followupType = array_key_exists('followup_type', $body)
    ? (Validator::cleanString($body['followup_type'] ?? '', 64) ?: (string)$existing['followup_type'])
    : (string)$existing['followup_type'];

$sets = [
    'scheduled_date = :dt',
    'scheduled_time = :tm',
    'followup_type = :ft',
    'notes = :notes',
    'status = :st',
    'reminder_sent_at = NULL',
    "completed_at = CASE WHEN :st2 = 'Completed' THEN COALESCE(completed_at, NOW()) ELSE NULL END",
];
$params = [
    ':dt' => $scheduledDate,
    ':tm' => $normTime,
    ':ft' => $followupType,
    ':notes' => $notes !== '' ? $notes : null,
    ':st' => $status,
    ':st2' => $status,
    ':id' => $id,
];

if (SchemaCompat::hasColumn($pdo, 'crm_followups', 'priority') && array_key_exists('priority', $body)) {
    if (in_array($body['priority'], ['High', 'Medium', 'Low'], true)) {
        $sets[] = 'priority = :prio';
        $params[':prio'] = (string)$body['priority'];
    }
}

$upd = $pdo->prepare(
    "UPDATE crm_followups SET " . implode(', ', $sets) . " WHERE id = :id"
);
$upd->execute($params);

if (
    in_array($status, ['Pending', 'Rescheduled'], true)
    && SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'next_followup_date')
) {
    $pdo->prepare(
        "UPDATE crm_enquiries SET next_followup_date = :nfd, next_followup_time = :nft WHERE id = :id"
    )->execute([
        ':nfd' => $scheduledDate,
        ':nft' => $normTime,
        ':id' => $enquiryId,
    ]);
}

Auth::logActivity(
    $pdo,
    $enquiryId,
    (int)$user['id'],
    'followup_rescheduled',
    "Updated/rescheduled follow-up to {$scheduledDate}" . ($normTime ? ' ' . substr($normTime, 0, 5) : '') . " ({$status})"
);

Response::ok(['id' => $id, 'status' => $status], 'Follow-up updated successfully.');
