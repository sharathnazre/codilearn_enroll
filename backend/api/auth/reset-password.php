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
$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'request', 32);

if ($action === 'request') {
    $email = strtolower(Validator::cleanString($body['email'] ?? '', 160));
    if ($email === '' || !Validator::isValidEmail($email)) {
        Response::error('Please enter a valid email address.', 422);
    }

    $stmt = $pdo->prepare("SELECT id, full_name, email FROM crm_admins WHERE LOWER(email) = :e AND is_active = 1 AND deleted_at IS NULL LIMIT 1");
    $stmt->execute([':e' => $email]);
    $admin = $stmt->fetch();

    if ($admin) {
        $plainToken = bin2hex(random_bytes(24));
        $hash = hash('sha256', $plainToken);
        $ins = $pdo->prepare(
            "INSERT INTO crm_password_resets (admin_id, token_hash, expires_at)
             VALUES (:aid, :th, DATE_ADD(NOW(), INTERVAL 1 HOUR))"
        );
        $ins->execute([':aid' => (int)$admin['id'], ':th' => $hash]);
        Auth::logActivity($pdo, null, (int)$admin['id'], 'password_reset_requested', 'Password reset token generated');
    }

    // Always return generic message to prevent account enumeration
    Response::ok(null, 'If an active administrator account matches that email, a password reset instruction has been generated.');
}

if ($action === 'confirm') {
    $token = Validator::cleanString($body['token'] ?? '', 128);
    $newPassword = (string)($body['new_password'] ?? '');
    if ($token === '' || strlen($newPassword) < 8) {
        Response::error('Valid reset token and a new password of at least 8 characters are required.', 422);
    }

    $hash = hash('sha256', $token);
    $stmt = $pdo->prepare(
        "SELECT id, admin_id FROM crm_password_resets
         WHERE token_hash = :th AND used_at IS NULL AND expires_at > NOW()
         LIMIT 1"
    );
    $stmt->execute([':th' => $hash]);
    $reset = $stmt->fetch();

    if (!$reset) {
        Response::error('Reset token is invalid or has expired.', 400);
    }

    $pdo->beginTransaction();
    try {
        $upd = $pdo->prepare("UPDATE crm_admins SET password_hash = :pw WHERE id = :aid");
        $upd->execute([
            ':pw' => password_hash($newPassword, PASSWORD_BCRYPT),
            ':aid' => (int)$reset['admin_id'],
        ]);
        $mark = $pdo->prepare("UPDATE crm_password_resets SET used_at = NOW() WHERE id = :id");
        $mark->execute([':id' => (int)$reset['id']]);
        $pdo->commit();
    } catch (\Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }

    Auth::logActivity($pdo, null, (int)$reset['admin_id'], 'password_reset_completed', 'Password reset completed via token');
    Response::ok([
        'redirect_url' => Security::loginUrl(),
        'redirect_path' => Security::loginPath(),
    ], 'Password updated successfully. You may now sign in.');
}

Response::error('Unsupported password reset action.', 400);
