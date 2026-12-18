<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/StaffProfileHelper.php';

use App\Auth;
use App\Response;
use App\Security;
use App\StaffProfileHelper;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'enquiries.assign');
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot assign or reassign leads.', 403);
}
$body = Security::getJsonBody();

$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
$counsellorId = isset($body['counsellor_id']) && is_numeric($body['counsellor_id']) ? (int)$body['counsellor_id'] : 0;
$remarks = Validator::cleanString($body['remarks'] ?? '', 255);
$assignmentDate = Validator::cleanString($body['assignment_date'] ?? '', 20);
if ($assignmentDate !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $assignmentDate)) {
    Response::error('Invalid assignment date format (expected YYYY-MM-DD).', 422);
}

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
    $res = StaffProfileHelper::assignOrReassignLead(
        $pdo,
        $enquiryId,
        $counsellorId,
        (int)$user['id'],
        $remarks,
        $assignmentDate !== '' ? $assignmentDate : null
    );
    $pdo->commit();
} catch (\RuntimeException $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    Response::error($e->getMessage(), 404);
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
    'previous_counsellor_id' => $res['previous_counsellor_id'],
    'assignment_type' => $res['assignment_type'],
], $res['assignment_type'] === 'reassign' ? 'Lead reassigned successfully.' : 'Counsellor assigned successfully.');
