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
$outcome = Validator::cleanString($body['outcome'] ?? '', 2000);
if ($id <= 0) {
    Response::error('Valid follow-up ID is required.', 422);
}

$existing = $pdo->prepare("SELECT enquiry_id FROM crm_followups WHERE id = :id LIMIT 1");
$existing->execute([':id' => $id]);
$enquiryId = $existing->fetchColumn();
if (!$enquiryId) {
    Response::error('Follow-up not found.', 404);
}

$upd = $pdo->prepare(
    "UPDATE crm_followups SET status = 'Completed', outcome = :out, completed_at = NOW() WHERE id = :id"
);
$upd->execute([':out' => $outcome !== '' ? $outcome : null, ':id' => $id]);

Auth::logActivity($pdo, (int)$enquiryId, (int)$user['id'], 'followup_completed', 'Marked follow-up complete' . ($outcome !== '' ? ": {$outcome}" : ''));

Response::ok(['id' => $id, 'status' => 'Completed'], 'Follow-up marked complete.');
