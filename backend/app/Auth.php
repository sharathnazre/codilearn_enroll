<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Administrator Authentication, Session Persistence, and RBAC Authorization.
 */
final class Auth
{
    public static function currentUser(PDO $pdo): ?array
    {
        Security::startSession();
        $adminId = $_SESSION['admin_id'] ?? null;
        if (!is_numeric($adminId)) {
            return null;
        }

        $stmt = $pdo->prepare(
            "SELECT a.id, a.full_name, a.username, a.email, a.phone, a.is_active,
                    a.last_login_at, r.id AS role_id, r.slug AS role_slug, r.name AS role_name
             FROM crm_admins a
             INNER JOIN crm_roles r ON r.id = a.role_id
             WHERE a.id = :id AND a.deleted_at IS NULL
             LIMIT 1"
        );
        $stmt->execute([':id' => (int)$adminId]);
        $user = $stmt->fetch();

        if (!$user || (int)$user['is_active'] !== 1) {
            self::logout();
            return null;
        }

        $user['permissions'] = self::getUserEffectivePermissions($pdo, (int)$user['id'], (int)$user['role_id'], (string)$user['role_slug']);
        return $user;
    }

    public static function getRolePermissions(PDO $pdo, int $roleId): array
    {
        $stmt = $pdo->prepare(
            "SELECT p.slug
             FROM crm_permissions p
             INNER JOIN crm_role_permissions rp ON rp.permission_id = p.id
             WHERE rp.role_id = :role_id"
        );
        $stmt->execute([':role_id' => $roleId]);
        return array_column($stmt->fetchAll(), 'slug');
    }

    public static function getUserEffectivePermissions(PDO $pdo, int $adminId, int $roleId, string $roleSlug = ''): array
    {
        if ($roleSlug === 'super_admin') {
            $all = $pdo->query("SELECT slug FROM crm_permissions ORDER BY id ASC")->fetchAll(PDO::FETCH_COLUMN);
            return array_values(array_unique(array_map('strval', $all ?: [])));
        }

        $effective = [];
        foreach (self::getRolePermissions($pdo, $roleId) as $slug) {
            $effective[(string)$slug] = true;
        }

        if (SchemaCompat::hasTable($pdo, 'crm_user_permissions')) {
            $ovStmt = $pdo->prepare(
                "SELECT p.slug, up.effect
                 FROM crm_user_permissions up
                 INNER JOIN crm_permissions p ON p.id = up.permission_id
                 WHERE up.admin_id = :aid"
            );
            $ovStmt->execute([':aid' => $adminId]);
            foreach ($ovStmt->fetchAll() as $ov) {
                $slug = (string)$ov['slug'];
                if ($ov['effect'] === 'allow') {
                    $effective[$slug] = true;
                } elseif ($ov['effect'] === 'deny') {
                    unset($effective[$slug]);
                }
            }
        }

        return array_keys($effective);
    }

    public static function hasPermission(array $user, string $permission): bool
    {
        if (($user['role_slug'] ?? '') === 'super_admin') {
            return true;
        }
        return in_array($permission, $user['permissions'] ?? [], true);
    }

    public static function hasAnyPermission(array $user, array $permissions): bool
    {
        if (($user['role_slug'] ?? '') === 'super_admin') {
            return true;
        }
        foreach ($permissions as $permission) {
            if (self::hasPermission($user, (string)$permission)) {
                return true;
            }
        }
        return false;
    }

    public static function isReadOnlyRole(array $user): bool
    {
        return ($user['role_slug'] ?? '') === 'management_readonly';
    }

    public static function requireAuth(PDO $pdo): array
    {
        $user = self::currentUser($pdo);
        if ($user === null) {
            Response::json(
                false,
                'Authentication required. Please sign in to continue.',
                [
                    'redirect_url' => Security::loginUrl(),
                    'redirect_path' => Security::loginPath(),
                ],
                401
            );
        }
        return $user;
    }

    public static function requirePermission(PDO $pdo, string $permission): array
    {
        $user = self::requireAuth($pdo);
        if (!self::hasPermission($user, $permission)) {
            Response::error('You do not have permission to perform this action.', 403);
        }
        return $user;
    }

    public static function requireAnyPermission(PDO $pdo, array $permissions): array
    {
        $user = self::requireAuth($pdo);
        foreach ($permissions as $perm) {
            if (self::hasPermission($user, (string)$perm)) {
                return $user;
            }
        }
        Response::error('You do not have permission to access this resource.', 403);
    }

    public static function requireRole(PDO $pdo, array $roles): array
    {
        $user = self::requireAuth($pdo);
        if (!in_array($user['role_slug'], $roles, true)) {
            Response::error('Insufficient role privileges for this operation.', 403);
        }
        return $user;
    }

    public static function login(PDO $pdo, string $identifier, string $password): array
    {
        Security::startSession();
        Security::checkLoginRateLimit($pdo, $identifier);

        $cleanIdent = strtolower(trim($identifier));
        $stmt = $pdo->prepare(
            "SELECT a.id, a.full_name, a.username, a.email, a.phone, a.password_hash,
                    a.is_active, r.id AS role_id, r.slug AS role_slug, r.name AS role_name
             FROM crm_admins a
             INNER JOIN crm_roles r ON r.id = a.role_id
             WHERE (LOWER(a.username) = :u OR LOWER(a.email) = :e)
               AND a.deleted_at IS NULL
             LIMIT 1"
        );
        $stmt->execute([':u' => $cleanIdent, ':e' => $cleanIdent]);
        $admin = $stmt->fetch();

        if (!$admin || !password_verify($password, (string)$admin['password_hash'])) {
            Security::recordFailedLogin($pdo, $identifier);
            Response::error('Invalid username/email or password.', 401);
        }

        if ((int)$admin['is_active'] !== 1) {
            Response::error('This administrator account is deactivated. Contact the Super Admin.', 403);
        }

        Security::clearLoginAttempts($pdo, $identifier);
        session_regenerate_id(true);
        $_SESSION['admin_id'] = (int)$admin['id'];
        $_SESSION['role_slug'] = (string)$admin['role_slug'];
        $_SESSION['_csrf_token'] = bin2hex(random_bytes(32));
        $_SESSION['_last_activity'] = time();

        $upd = $pdo->prepare(
            "UPDATE crm_admins SET last_login_at = NOW(), last_login_ip = :ip WHERE id = :id"
        );
        $upd->execute([':ip' => Security::clientIp(), ':id' => (int)$admin['id']]);

        self::logActivity($pdo, null, (int)$admin['id'], 'admin_login', 'Administrator signed in');

        unset($admin['password_hash']);
        $admin['permissions'] = self::getUserEffectivePermissions($pdo, (int)$admin['id'], (int)$admin['role_id'], (string)$admin['role_slug']);
        return $admin;
    }

    public static function logout(): void
    {
        Security::startSession();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            $samesite = !empty($params['samesite']) ? (string)$params['samesite'] : 'Lax';
            $cookiePath = $params['path'] ?: Security::cookiePath();
            setcookie(session_name(), '', [
                'expires' => time() - 42000,
                'path' => $cookiePath,
                'domain' => (string)$params['domain'],
                'secure' => (bool)$params['secure'],
                'httponly' => (bool)$params['httponly'],
                'samesite' => $samesite,
            ]);
            // Also clear any legacy root-path cookie from earlier deployments
            if ($cookiePath !== '/') {
                setcookie(session_name(), '', [
                    'expires' => time() - 42000,
                    'path' => '/',
                    'domain' => (string)$params['domain'],
                    'secure' => (bool)$params['secure'],
                    'httponly' => (bool)$params['httponly'],
                    'samesite' => $samesite,
                ]);
            }
        }
        session_destroy();
    }

    public static function logActivity(
        PDO $pdo,
        ?int $enquiryId,
        ?int $adminId,
        string $action,
        string $description,
        ?array $metadata = null
    ): void {
        try {
            $stmt = $pdo->prepare(
                "INSERT INTO crm_activity_logs (enquiry_id, admin_id, action, description, metadata_json, ip_address)
                 VALUES (:eid, :aid, :act, :desc, :meta, :ip)"
            );
            $stmt->execute([
                ':eid' => $enquiryId,
                ':aid' => $adminId,
                ':act' => $action,
                ':desc' => $description,
                ':meta' => $metadata ? json_encode($metadata, JSON_UNESCAPED_UNICODE) : null,
                ':ip' => Security::clientIp(),
            ]);
        } catch (\Throwable $e) {
            Response::log('ACTIVITY_LOG_ERROR: ' . $e->getMessage());
        }
    }

    /**
     * Append-only audit log for sensitive RBAC, Student Enrolment, Fee, Discount, and Refund actions.
     */
    public static function auditLog(
        PDO $pdo,
        ?int $userId,
        string $module,
        string $action,
        ?int $recordId = null,
        mixed $previousValue = null,
        mixed $newValue = null,
        ?string $reason = null
    ): void {
        try {
            if (!SchemaCompat::hasTable($pdo, 'crm_audit_logs')) {
                return;
            }
            $prevJson = $previousValue !== null ? json_encode($previousValue, JSON_UNESCAPED_UNICODE) : null;
            $newJson = $newValue !== null ? json_encode($newValue, JSON_UNESCAPED_UNICODE) : null;
            $stmt = $pdo->prepare(
                "INSERT INTO crm_audit_logs (user_id, module, action, record_id, previous_value_json, new_value_json, reason, ip_address)
                 VALUES (:uid, :mod, :act, :rid, :prev, :next, :rsn, :ip)"
            );
            $stmt->execute([
                ':uid' => $userId,
                ':mod' => substr($module, 0, 64),
                ':act' => substr($action, 0, 100),
                ':rid' => $recordId,
                ':prev' => $prevJson !== false ? $prevJson : null,
                ':next' => $newJson !== false ? $newJson : null,
                ':rsn' => $reason !== null && $reason !== '' ? substr($reason, 0, 500) : null,
                ':ip' => Security::clientIp(),
            ]);
        } catch (\Throwable $e) {
            Response::log('AUDIT_LOG_ERROR: ' . $e->getMessage());
        }
    }
}
