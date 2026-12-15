<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'enquiries.delete');
$body = Security::getJsonBody();

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
if ($id <= 0) {
    Response::error('Valid enquiry ID is required.', 422);
}

$stmt = $pdo->prepare("SELECT enquiry_code FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
$stmt->execute([':id' => $id]);
$code = $stmt->fetchColumn();
if (!$code) {
    Response::error('Enquiry not found.', 404);
}

// Soft delete to preserve audit integrity
$del = $pdo->prepare("UPDATE crm_enquiries SET deleted_at = NOW() WHERE id = :id");
$del->execute([':id' => $id]);
Auth::logActivity($pdo, $id, (int)$user['id'], 'enquiry_deleted', "Enquiry {$code} archived (soft-deleted)");

Response::ok(['id' => $id], 'Enquiry deleted successfully.');
