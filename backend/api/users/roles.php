<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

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

    $userOverrides = [];
    if (SchemaCompat::hasTable($pdo, 'crm_user_permissions')) {
        $adminFilter = isset($_GET['admin_id']) && is_numeric($_GET['admin_id']) ? (int)$_GET['admin_id'] : 0;
        if ($adminFilter > 0) {
            $ovStmt = $pdo->prepare(
                "SELECT up.admin_id, up.permission_id, up.effect, p.slug
                 FROM crm_user_permissions up
                 INNER JOIN crm_permissions p ON p.id = up.permission_id
                 WHERE up.admin_id = :aid"
            );
            $ovStmt->execute([':aid' => $adminFilter]);
            $userOverrides = $ovStmt->fetchAll();
        } else {
            $userOverrides = $pdo->query(
                "SELECT up.admin_id, up.permission_id, up.effect, p.slug
                 FROM crm_user_permissions up
                 INNER JOIN crm_permissions p ON p.id = up.permission_id"
            )->fetchAll();
        }
    }

    Response::ok([
        'roles' => $roles,
        'permissions' => $perms,
        'user_overrides' => $userOverrides,
    ]);
}

Security::verifyCsrfToken();
$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'save_role_permissions', 50);

// Create Custom Role
if ($action === 'create_role') {
    $name = Validator::cleanString($body['name'] ?? '', 100);
    $rawSlug = Validator::cleanString($body['slug'] ?? $name, 64);
    $slug = str_replace('-', '_', Validator::slugify($rawSlug));
    $description = Validator::cleanString($body['description'] ?? '', 255);
    $permIds = isset($body['permission_ids']) && is_array($body['permission_ids']) ? $body['permission_ids'] : [];

    if ($name === '' || $slug === '') {
        Response::error('Role name is required.', 422);
    }

    $chk = $pdo->prepare("SELECT COUNT(*) FROM crm_roles WHERE slug = :s OR LOWER(name) = LOWER(:n)");
    $chk->execute([':s' => $slug, ':n' => $name]);
    if ((int)$chk->fetchColumn() > 0) {
        Response::error('A role with this name or slug already exists.', 409);
    }

    $pdo->beginTransaction();
    try {
        $ins = $pdo->prepare("INSERT INTO crm_roles (slug, name, description, is_system) VALUES (:s, :n, :d, 0)");
        $ins->execute([':s' => $slug, ':n' => $name, ':d' => $description !== '' ? $description : null]);
        $newRoleId = (int)$pdo->lastInsertId();

        if (!empty($permIds)) {
            $rpIns = $pdo->prepare("INSERT IGNORE INTO crm_role_permissions (role_id, permission_id) VALUES (:rid, :pid)");
            foreach ($permIds as $pid) {
                if (is_numeric($pid) && (int)$pid > 0) {
                    $rpIns->execute([':rid' => $newRoleId, ':pid' => (int)$pid]);
                }
            }
        }

        Auth::logActivity($pdo, null, (int)$actor['id'], 'role_created', "Created custom role {$name} ({$slug})");
        Auth::auditLog($pdo, (int)$actor['id'], 'rbac', 'role_created', $newRoleId, null, [
            'name' => $name,
            'slug' => $slug,
            'permission_ids' => array_values(array_filter(array_map('intval', $permIds))),
        ]);
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['role_id' => $newRoleId, 'slug' => $slug, 'name' => $name], 'Custom role created successfully.', 201);
}

// Save Per-User Permission Overrides (Allow / Deny / Inherit)
if ($action === 'save_user_permissions') {
    SchemaCompat::requireTable($pdo, 'crm_user_permissions', 'Per-user permission overrides', 'v2026_12_16_0008');
    $adminId = isset($body['admin_id']) && is_numeric($body['admin_id']) ? (int)$body['admin_id'] : 0;
    $overrides = isset($body['overrides']) && is_array($body['overrides']) ? $body['overrides'] : [];
    if ($adminId <= 0) {
        Response::error('Valid admin_id is required.', 422);
    }

    $admStmt = $pdo->prepare(
        "SELECT a.id, a.full_name, r.slug AS role_slug
         FROM crm_admins a
         INNER JOIN crm_roles r ON r.id = a.role_id
         WHERE a.id = :id AND a.deleted_at IS NULL
         LIMIT 1"
    );
    $admStmt->execute([':id' => $adminId]);
    $targetAdmin = $admStmt->fetch();
    if (!$targetAdmin) {
        Response::error('User account not found.', 404);
    }
    if ($targetAdmin['role_slug'] === 'super_admin') {
        Response::error('Super Admin always retains full system permissions.', 422);
    }

    $prevStmt = $pdo->prepare("SELECT permission_id, effect FROM crm_user_permissions WHERE admin_id = :aid");
    $prevStmt->execute([':aid' => $adminId]);
    $prevOverrides = $prevStmt->fetchAll();

    $pdo->beginTransaction();
    try {
        $pdo->prepare("DELETE FROM crm_user_permissions WHERE admin_id = :aid")->execute([':aid' => $adminId]);
        $ins = $pdo->prepare(
            "INSERT INTO crm_user_permissions (admin_id, permission_id, effect, updated_by_admin_id)
             VALUES (:aid, :pid, :eff, :uid)"
        );
        $saved = [];
        foreach ($overrides as $ov) {
            $pid = isset($ov['permission_id']) && is_numeric($ov['permission_id']) ? (int)$ov['permission_id'] : 0;
            $eff = (string)($ov['effect'] ?? 'inherit');
            if ($pid > 0 && in_array($eff, ['allow', 'deny'], true)) {
                $ins->execute([
                    ':aid' => $adminId,
                    ':pid' => $pid,
                    ':eff' => $eff,
                    ':uid' => (int)$actor['id'],
                ]);
                $saved[] = ['permission_id' => $pid, 'effect' => $eff];
            }
        }

        Auth::logActivity($pdo, null, (int)$actor['id'], 'user_permissions_updated', "Updated permission overrides for {$targetAdmin['full_name']}");
        Auth::auditLog($pdo, (int)$actor['id'], 'rbac', 'user_permissions_updated', $adminId, $prevOverrides, $saved);
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['admin_id' => $adminId, 'saved_count' => count($saved)], 'User permission overrides updated.');
}

// Default: Update Role Permissions Matrix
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

$prevPermStmt = $pdo->prepare("SELECT permission_id FROM crm_role_permissions WHERE role_id = :rid");
$prevPermStmt->execute([':rid' => $roleId]);
$prevPerms = array_map('intval', $prevPermStmt->fetchAll(PDO::FETCH_COLUMN) ?: []);

$pdo->beginTransaction();
try {
    $pdo->prepare("DELETE FROM crm_role_permissions WHERE role_id = :rid")->execute([':rid' => $roleId]);
    $ins = $pdo->prepare("INSERT IGNORE INTO crm_role_permissions (role_id, permission_id) VALUES (:rid, :pid)");
    $nextPerms = [];
    foreach ($permIds as $pid) {
        if (is_numeric($pid) && (int)$pid > 0) {
            $intPid = (int)$pid;
            $ins->execute([':rid' => $roleId, ':pid' => $intPid]);
            $nextPerms[] = $intPid;
        }
    }
    Auth::logActivity($pdo, null, (int)$actor['id'], 'role_permissions_updated', "Updated permissions for role {$slug}");
    Auth::auditLog($pdo, (int)$actor['id'], 'rbac', 'role_permissions_updated', $roleId, $prevPerms, $nextPerms);
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['role_id' => $roleId], 'Role permissions updated successfully.');
