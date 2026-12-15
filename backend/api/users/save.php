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
$actor = Auth::requirePermission($pdo, 'users.manage');
$body = Security::getJsonBody();

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$fullName = Validator::cleanString($body['full_name'] ?? '', 120);
$username = strtolower(Validator::cleanString($body['username'] ?? '', 80));
$email = strtolower(Validator::cleanString($body['email'] ?? '', 160));
$phone = Validator::cleanString($body['phone'] ?? '', 25);
$roleId = isset($body['role_id']) && is_numeric($body['role_id']) ? (int)$body['role_id'] : 0;
$isActive = isset($body['is_active']) ? (!empty($body['is_active']) ? 1 : 0) : 1;
$password = (string)($body['password'] ?? '');

if ($fullName === '' || $username === '' || $email === '' || !Validator::isValidEmail($email) || $roleId <= 0) {
    Response::error('Full name, username, valid email, and role are required.', 422);
}

if ($id > 0) {
    if ($id === (int)$actor['id'] && $isActive === 0) {
        Response::error('You cannot deactivate your own active administrator account.', 422);
    }

    if ($password !== '') {
        if (strlen($password) < 8) {
            Response::error('Password must be at least 8 characters.', 422);
        }
        $upd = $pdo->prepare(
            "UPDATE crm_admins SET role_id = :rid, full_name = :fn, username = :un, email = :em, phone = :ph, is_active = :act, password_hash = :pw
             WHERE id = :id AND deleted_at IS NULL"
        );
        $upd->execute([
            ':rid' => $roleId, ':fn' => $fullName, ':un' => $username, ':em' => $email,
            ':ph' => $phone ?: null, ':act' => $isActive, ':pw' => password_hash($password, PASSWORD_BCRYPT), ':id' => $id,
        ]);
    } else {
        $upd = $pdo->prepare(
            "UPDATE crm_admins SET role_id = :rid, full_name = :fn, username = :un, email = :em, phone = :ph, is_active = :act
             WHERE id = :id AND deleted_at IS NULL"
        );
        $upd->execute([
            ':rid' => $roleId, ':fn' => $fullName, ':un' => $username, ':em' => $email,
            ':ph' => $phone ?: null, ':act' => $isActive, ':id' => $id,
        ]);
    }

    Auth::logActivity($pdo, null, (int)$actor['id'], 'admin_updated', "Updated admin user: {$username}");
    Response::ok(['id' => $id], 'Administrator account updated.');
}

if (strlen($password) < 8) {
    Response::error('A password of at least 8 characters is required for new users.', 422);
}

$dup = $pdo->prepare("SELECT COUNT(*) FROM crm_admins WHERE LOWER(username) = :u OR LOWER(email) = :e");
$dup->execute([':u' => $username, ':e' => $email]);
if ((int)$dup->fetchColumn() > 0) {
    Response::error('An administrator with that username or email already exists.', 409);
}

$pdo->beginTransaction();
try {
    $ins = $pdo->prepare(
        "INSERT INTO crm_admins (role_id, full_name, username, email, phone, password_hash, is_active)
         VALUES (:rid, :fn, :un, :em, :ph, :pw, :act)"
    );
    $ins->execute([
        ':rid' => $roleId, ':fn' => $fullName, ':un' => $username, ':em' => $email,
        ':ph' => $phone ?: null, ':pw' => password_hash($password, PASSWORD_BCRYPT), ':act' => $isActive,
    ]);
    $newId = (int)$pdo->lastInsertId();

    // Ensure counsellor profile row exists for lead assignment
    $pdo->prepare("INSERT IGNORE INTO crm_counsellors (admin_id, specialization, is_available) VALUES (:aid, :spec, 1)")
        ->execute([':aid' => $newId, ':spec' => Validator::cleanString($body['specialization'] ?? 'Admissions', 160)]);

    Auth::logActivity($pdo, null, (int)$actor['id'], 'admin_created', "Created admin user: {$username}");
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['id' => $newId], 'Administrator created successfully.', 201);
