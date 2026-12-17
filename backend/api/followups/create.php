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
    Response::error('Read-only accounts cannot create follow-ups.', 403);
}
$body = Security::getJsonBody();

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
$scheduledDate = Validator::cleanString($body['scheduled_date'] ?? '', 20);
$scheduledTime = Validator::cleanString($body['scheduled_time'] ?? '', 20);
$followupType = Validator::cleanString($body['followup_type'] ?? 'Call', 64) ?: 'Call';
$priority = in_array($body['priority'] ?? 'Medium', ['High', 'Medium', 'Low'], true)
    ? (string)$body['priority']
    : 'Medium';
$notes = Validator::cleanString($body['notes'] ?? '', 2000);

if ($enquiryId <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $scheduledDate)) {
    Response::error('Valid enquiry ID and scheduled date (YYYY-MM-DD) are required.', 422);
}

$enqStmt = $pdo->prepare(
    "SELECT id, full_name, assigned_counsellor_id
     FROM crm_enquiries
     WHERE id = :id AND deleted_at IS NULL
     LIMIT 1"
);
$enqStmt->execute([':id' => $enquiryId]);
$enq = $enqStmt->fetch();
if (!$enq) {
    Response::error('Selected enquiry was not found.', 404);
}
if (!$canViewAll && (int)$enq['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You can only schedule follow-ups for your assigned enquiries.', 403);
}

$counsellorId = isset($body['counsellor_admin_id']) && is_numeric($body['counsellor_admin_id']) && (int)$body['counsellor_admin_id'] > 0
    ? (int)$body['counsellor_admin_id']
    : ($enq['assigned_counsellor_id'] ? (int)$enq['assigned_counsellor_id'] : (int)$user['id']);
if (!$canViewAll) {
    $counsellorId = (int)$user['id'];
}

$normTime = null;
if ($scheduledTime !== '' && preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $scheduledTime)) {
    $normTime = strlen($scheduledTime) === 5 ? ($scheduledTime . ':00') : $scheduledTime;
}

if (SchemaCompat::hasColumn($pdo, 'crm_followups', 'priority')) {
    $ins = $pdo->prepare(
        "INSERT INTO crm_followups (enquiry_id, counsellor_admin_id, scheduled_date, scheduled_time, followup_type, priority, notes, status, created_by_admin_id)
         VALUES (:eid, :cid, :dt, :tm, :ft, :prio, :notes, 'Pending', :by)"
    );
    $ins->execute([
        ':eid' => $enquiryId,
        ':cid' => $counsellorId,
        ':dt' => $scheduledDate,
        ':tm' => $normTime,
        ':ft' => $followupType,
        ':prio' => $priority,
        ':notes' => $notes !== '' ? $notes : null,
        ':by' => (int)$user['id'],
    ]);
} else {
    $ins = $pdo->prepare(
        "INSERT INTO crm_followups (enquiry_id, counsellor_admin_id, scheduled_date, scheduled_time, followup_type, notes, status, created_by_admin_id)
         VALUES (:eid, :cid, :dt, :tm, :ft, :notes, 'Pending', :by)"
    );
    $ins->execute([
        ':eid' => $enquiryId,
        ':cid' => $counsellorId,
        ':dt' => $scheduledDate,
        ':tm' => $normTime,
        ':ft' => $followupType,
        ':notes' => $notes !== '' ? $notes : null,
        ':by' => (int)$user['id'],
    ]);
}
$newId = (int)$pdo->lastInsertId();

if (SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'next_followup_date')) {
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
    'followup_scheduled',
    "Scheduled {$followupType} follow-up for {$scheduledDate}" . ($normTime ? ' ' . substr($normTime, 0, 5) : '')
);

Response::ok(['id' => $newId], 'Follow-up scheduled successfully.', 201);
