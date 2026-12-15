<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();
$user = Auth::requireAuth($pdo);

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    Response::ok(['user' => $user, 'csrf_token' => Security::getCsrfToken()]);
}

Security::verifyCsrfToken();
$body = Security::getJsonBody();
$fullName = Validator::cleanString($body['full_name'] ?? $user['full_name'], 120);
$phone = Validator::cleanString($body['phone'] ?? '', 25);
$currentPassword = (string)($body['current_password'] ?? '');
$newPassword = (string)($body['new_password'] ?? '');

if ($fullName === '') {
    Response::error('Full name cannot be empty.', 422);
}

if ($newPassword !== '') {
    if (strlen($newPassword) < 8) {
        Response::error('New password must be at least 8 characters.', 422);
    }
    $check = $pdo->prepare("SELECT password_hash FROM crm_admins WHERE id = :id");
    $check->execute([':id' => (int)$user['id']]);
    $hash = (string)$check->fetchColumn();
    if (!password_verify($currentPassword, $hash)) {
        Response::error('Current password is incorrect.', 422);
    }
    $upd = $pdo->prepare("UPDATE crm_admins SET full_name = :fn, phone = :ph, password_hash = :pw WHERE id = :id");
    $upd->execute([
        ':fn' => $fullName,
        ':ph' => $phone !== '' ? $phone : null,
        ':pw' => password_hash($newPassword, PASSWORD_BCRYPT),
        ':id' => (int)$user['id'],
    ]);
    Auth::logActivity($pdo, null, (int)$user['id'], 'password_changed', 'Administrator updated their password');
} else {
    $upd = $pdo->prepare("UPDATE crm_admins SET full_name = :fn, phone = :ph WHERE id = :id");
    $upd->execute([
        ':fn' => $fullName,
        ':ph' => $phone !== '' ? $phone : null,
        ':id' => (int)$user['id'],
    ]);
}

$fresh = Auth::currentUser($pdo);
Response::ok(['user' => $fresh], 'Profile updated successfully.');
