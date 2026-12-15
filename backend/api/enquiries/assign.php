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
$user = Auth::requirePermission($pdo, 'enquiries.assign');
$body = Security::getJsonBody();

$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
$counsellorId = isset($body['counsellor_id']) && is_numeric($body['counsellor_id']) ? (int)$body['counsellor_id'] : 0;
$remarks = Validator::cleanString($body['remarks'] ?? '', 255);

if ($enquiryId <= 0 || $counsellorId <= 0) {
    Response::error('Enquiry ID and counsellor ID are required.', 422);
}

$cStmt = $pdo->prepare("SELECT id, full_name FROM crm_admins WHERE id = :cid AND is_active = 1 AND deleted_at IS NULL LIMIT 1");
$cStmt->execute([':cid' => $counsellorId]);
$counsellor = $cStmt->fetch();
if (!$counsellor) {
    Response::error('Selected counsellor account is not active.', 422);
}

$pdo->beginTransaction();
try {
    $upd = $pdo->prepare("UPDATE crm_enquiries SET assigned_counsellor_id = :cid WHERE id = :eid AND deleted_at IS NULL");
    $upd->execute([':cid' => $counsellorId, ':eid' => $enquiryId]);
    if ($upd->rowCount() === 0) {
        $pdo->rollBack();
        Response::error('Enquiry not found.', 404);
    }

    $ins = $pdo->prepare(
        "INSERT INTO crm_enquiry_assignments (enquiry_id, counsellor_admin_id, assigned_by_admin_id, remarks)
         VALUES (:eid, :cid, :byid, :rem)"
    );
    $ins->execute([
        ':eid' => $enquiryId,
        ':cid' => $counsellorId,
        ':byid' => (int)$user['id'],
        ':rem' => $remarks !== '' ? $remarks : null,
    ]);

    Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'counsellor_assigned', "Assigned to {$counsellor['full_name']}");
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok([
    'enquiry_id' => $enquiryId,
    'counsellor_id' => $counsellorId,
    'counsellor_name' => $counsellor['full_name'],
], 'Counsellor assigned successfully.');
