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

$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
$interactionType = Validator::cleanString($body['interaction_type'] ?? 'Note', 80);
$note = Validator::cleanString($body['note'] ?? '', 2500);

if ($enquiryId <= 0 || $note === '') {
    Response::error('Enquiry ID and communication note text are required.', 422);
}

$check = $pdo->prepare("SELECT id, assigned_counsellor_id FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
$check->execute([':id' => $enquiryId]);
$enq = $check->fetch();
if (!$enq) {
    Response::error('Enquiry not found.', 404);
}

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
if (!$canViewAll && (int)$enq['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You are not authorized to add notes to this enquiry.', 403);
}

$ins = $pdo->prepare(
    "INSERT INTO crm_enquiry_notes (enquiry_id, admin_id, interaction_type, note)
     VALUES (:eid, :aid, :itype, :note)"
);
$ins->execute([
    ':eid' => $enquiryId,
    ':aid' => (int)$user['id'],
    ':itype' => $interactionType,
    ':note' => $note,
]);
$noteId = (int)$pdo->lastInsertId();

Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'interaction_logged', "{$interactionType}: " . mb_substr($note, 0, 140));

Response::ok([
    'id' => $noteId,
    'interaction_type' => $interactionType,
    'note' => $note,
    'admin_name' => $user['full_name'],
    'created_at' => date('Y-m-d H:i:s'),
], 'Communication record saved.', 201);
