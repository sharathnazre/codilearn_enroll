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

        $user['permissions'] = self::getRolePermissions($pdo, (int)$user['role_id']);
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
        if ($user['role_slug'] === 'super_admin') {
            return $user;
        }
        if (!in_array($permission, $user['permissions'], true)) {
            Response::error('You do not have permission to perform this action.', 403);
        }
        return $user;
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
        $admin['permissions'] = self::getRolePermissions($pdo, (int)$admin['role_id']);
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
}
