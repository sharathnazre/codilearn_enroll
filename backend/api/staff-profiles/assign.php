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
StaffProfileHelper::requireModuleAccess($pdo);
$user = Auth::requirePermission($pdo, 'enquiries.assign');
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot assign or reassign leads.', 403);
}

$body = Security::getJsonBody();
$counsellorId = isset($body['counsellor_id']) && is_numeric($body['counsellor_id']) ? (int)$body['counsellor_id'] : 0;
$remarks = Validator::cleanString($body['remarks'] ?? '', 255);
$assignmentDate = Validator::cleanString($body['assignment_date'] ?? '', 20);
if ($assignmentDate !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $assignmentDate)) {
    Response::error('Assignment date must use YYYY-MM-DD format.', 422);
}

if ($counsellorId <= 0) {
    Response::error('Target staff user ID is required.', 422);
}

$cStmt = $pdo->prepare(
    "SELECT id, full_name, is_active FROM crm_admins WHERE id = :cid AND deleted_at IS NULL LIMIT 1"
);
$cStmt->execute([':cid' => $counsellorId]);
$targetStaff = $cStmt->fetch();
if (!$targetStaff || (int)$targetStaff['is_active'] !== 1) {
    Response::error('Selected staff account is not active.', 422);
}

$enquiryIds = [];
if (isset($body['enquiry_ids']) && is_array($body['enquiry_ids'])) {
    $enquiryIds = array_values(array_unique(array_filter(array_map('intval', $body['enquiry_ids']), static fn (int $v): bool => $v > 0)));
} elseif (isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) && (int)$body['enquiry_id'] > 0) {
    $enquiryIds = [(int)$body['enquiry_id']];
}

if (empty($enquiryIds)) {
    Response::error('Select at least one enquiry to assign or reassign.', 422);
}
if (count($enquiryIds) > 200) {
    Response::error('Maximum 200 leads can be assigned in one batch.', 422);
}

$results = [];
$pdo->beginTransaction();
try {
    foreach ($enquiryIds as $eid) {
        $results[] = StaffProfileHelper::assignOrReassignLead(
            $pdo,
            $eid,
            $counsellorId,
            (int)$user['id'],
            $remarks,
            $assignmentDate !== '' ? $assignmentDate : null
        );
    }
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    Response::error($e->getMessage(), 422);
}

$reassignedCount = count(array_filter($results, static fn (array $r): bool => $r['assignment_type'] === 'reassign'));
$assignedCount = count($results) - $reassignedCount;

$msg = count($results) === 1
    ? ($reassignedCount === 1
        ? "Lead reassigned from {$results[0]['previous_counsellor_name']} to {$targetStaff['full_name']}."
        : "Lead assigned to {$targetStaff['full_name']}.")
    : "Processed " . count($results) . " lead(s) for {$targetStaff['full_name']} ({$assignedCount} assigned, {$reassignedCount} reassigned).";

Response::ok([
    'processed' => count($results),
    'assigned_count' => $assignedCount,
    'reassigned_count' => $reassignedCount,
    'target_staff_id' => $counsellorId,
    'target_staff_name' => (string)$targetStaff['full_name'],
    'items' => $results,
], $msg);
