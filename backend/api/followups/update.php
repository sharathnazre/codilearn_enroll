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

$existing = $pdo->prepare("SELECT enquiry_id FROM crm_followups WHERE id = :id LIMIT 1");
$existing->execute([':id' => $id]);
$enquiryId = $existing->fetchColumn();
if (!$enquiryId) {
    Response::error('Follow-up not found.', 404);
}

$upd = $pdo->prepare(
    "UPDATE crm_followups
     SET scheduled_date = :dt, scheduled_time = :tm, notes = :notes, status = :st, reminder_sent_at = NULL
     WHERE id = :id"
);
$upd->execute([
    ':dt' => $scheduledDate,
    ':tm' => preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $scheduledTime) ? $scheduledTime : null,
    ':notes' => $notes !== '' ? $notes : null,
    ':st' => $status,
    ':id' => $id,
]);

Auth::logActivity($pdo, (int)$enquiryId, (int)$user['id'], 'followup_rescheduled', "Updated/rescheduled follow-up to {$scheduledDate} {$scheduledTime}");

Response::ok(['id' => $id], 'Follow-up updated successfully.');
