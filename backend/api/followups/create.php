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
$body = Security::getJsonBody();

$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
$scheduledDate = Validator::cleanString($body['scheduled_date'] ?? '', 20);
$scheduledTime = Validator::cleanString($body['scheduled_time'] ?? '', 20);
$followupType = Validator::cleanString($body['followup_type'] ?? 'Call', 64);
$notes = Validator::cleanString($body['notes'] ?? '', 2000);
$counsellorId = isset($body['counsellor_admin_id']) && is_numeric($body['counsellor_admin_id'])
    ? (int)$body['counsellor_admin_id']
    : (int)$user['id'];

if ($enquiryId <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $scheduledDate)) {
    Response::error('Valid enquiry ID and scheduled date (YYYY-MM-DD) are required.', 422);
}

$ins = $pdo->prepare(
    "INSERT INTO crm_followups (enquiry_id, counsellor_admin_id, scheduled_date, scheduled_time, followup_type, notes, status, created_by_admin_id)
     VALUES (:eid, :cid, :dt, :tm, :ft, :notes, 'Pending', :by)"
);
$ins->execute([
    ':eid' => $enquiryId,
    ':cid' => $counsellorId,
    ':dt' => $scheduledDate,
    ':tm' => preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $scheduledTime) ? $scheduledTime : null,
    ':ft' => $followupType,
    ':notes' => $notes !== '' ? $notes : null,
    ':by' => (int)$user['id'],
]);
$newId = (int)$pdo->lastInsertId();

Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'followup_scheduled', "Scheduled {$followupType} follow-up for {$scheduledDate} {$scheduledTime}");

Response::ok(['id' => $newId], 'Follow-up scheduled successfully.', 201);
