<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();
$actor = Auth::requirePermission($pdo, 'users.manage');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $roles = $pdo->query("SELECT * FROM crm_roles ORDER BY id ASC")->fetchAll();
    $perms = $pdo->query("SELECT * FROM crm_permissions ORDER BY module ASC, id ASC")->fetchAll();
    $links = $pdo->query("SELECT role_id, permission_id FROM crm_role_permissions")->fetchAll();
    $byRole = [];
    foreach ($links as $l) {
        $byRole[(int)$l['role_id']][] = (int)$l['permission_id'];
    }
    foreach ($roles as &$r) {
        $r['permission_ids'] = $byRole[(int)$r['id']] ?? [];
    }
    Response::ok(['roles' => $roles, 'permissions' => $perms]);
}

Security::verifyCsrfToken();
$body = Security::getJsonBody();
$roleId = isset($body['role_id']) && is_numeric($body['role_id']) ? (int)$body['role_id'] : 0;
$permIds = isset($body['permission_ids']) && is_array($body['permission_ids']) ? $body['permission_ids'] : [];

if ($roleId <= 0) {
    Response::error('Valid role_id is required.', 422);
}

$roleCheck = $pdo->prepare("SELECT slug FROM crm_roles WHERE id = :id LIMIT 1");
$roleCheck->execute([':id' => $roleId]);
$slug = $roleCheck->fetchColumn();
if (!$slug) {
    Response::error('Role not found.', 404);
}
if ($slug === 'super_admin') {
    Response::error('Super Admin always retains full system permissions.', 422);
}

$pdo->beginTransaction();
try {
    $pdo->prepare("DELETE FROM crm_role_permissions WHERE role_id = :rid")->execute([':rid' => $roleId]);
    $ins = $pdo->prepare("INSERT IGNORE INTO crm_role_permissions (role_id, permission_id) VALUES (:rid, :pid)");
    foreach ($permIds as $pid) {
        if (is_numeric($pid) && (int)$pid > 0) {
            $ins->execute([':rid' => $roleId, ':pid' => (int)$pid]);
        }
    }
    Auth::logActivity($pdo, null, (int)$actor['id'], 'role_permissions_updated', "Updated permissions for role {$slug}");
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['role_id' => $roleId], 'Role permissions updated successfully.');
