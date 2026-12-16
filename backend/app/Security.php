<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Security utilities: sessions, CSRF, rate limiting, autosave tokens, upload sanitization, URL helper.
 */
final class Security
{
    public static function startSession(): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return;
        }

        $cfg = Database::getConfig()['app'];
        $appUrl = (string)($cfg['url'] ?? 'https://enroll.codilearn.com');
        $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https')
            || (stripos((string)($_SERVER['HTTP_CF_VISITOR'] ?? ''), '"https"') !== false)
            || ((int)($_SERVER['SERVER_PORT'] ?? 80) === 443)
            || str_starts_with(strtolower($appUrl), 'https://');

        $cookiePath = self::cookiePath();
        $lifetime = (int)($cfg['session_lifetime'] ?? 7200);

        session_name((string)($cfg['session_name'] ?? 'SECRM_SESSID'));
        session_set_cookie_params([
            'lifetime' => $lifetime,
            'path' => $cookiePath,
            'domain' => '',
            'secure' => $isHttps,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        ini_set('session.cookie_path', $cookiePath);
        ini_set('session.cookie_httponly', '1');
        ini_set('session.cookie_secure', $isHttps ? '1' : '0');
        ini_set('session.cookie_samesite', 'Lax');
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        session_start();

        // Enforce session idle timeout
        if (isset($_SESSION['_last_activity']) && (time() - (int)$_SESSION['_last_activity']) > $lifetime) {
            $_SESSION = [];
            session_regenerate_id(true);
        }
        $_SESSION['_last_activity'] = time();

        if (empty($_SESSION['_csrf_token'])) {
            $_SESSION['_csrf_token'] = bin2hex(random_bytes(32));
        }
    }

    public static function getCsrfToken(): string
    {
        self::startSession();
        return (string)$_SESSION['_csrf_token'];
    }

    public static function verifyCsrfToken(?string $token = null): void
    {
        self::startSession();
        $provided = $token
            ?? ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? null)
            ?? ($_POST['_csrf_token'] ?? null);

        if (!is_string($provided) || $provided === '' || !hash_equals((string)$_SESSION['_csrf_token'], $provided)) {
            Response::error('Invalid or missing CSRF security token. Please refresh and try again.', 403);
        }
    }

    public static function requireMethod(string|array $methods): void
    {
        $allowed = is_array($methods) ? $methods : [$methods];
        $current = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
        if (!in_array($current, $allowed, true)) {
            header('Allow: ' . implode(', ', $allowed));
            Response::error('HTTP method not allowed for this endpoint.', 405);
        }
    }

    public static function getJsonBody(): array
    {
        $raw = file_get_contents('php://input');
        if ($raw === false || trim($raw) === '') {
            return $_POST ?: [];
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            Response::error('Invalid JSON request payload.', 400);
        }
        return $decoded;
    }

    public static function clientIp(): string
    {
        $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
        return substr((string)$ip, 0, 45);
    }

    public static function generateAutosaveToken(): array
    {
        $plain = bin2hex(random_bytes(32));
        $hash = self::hashAutosaveToken($plain);
        return ['token' => $plain, 'hash' => $hash];
    }

    public static function hashAutosaveToken(string $plain): string
    {
        $secret = (string)(Database::getConfig()['app']['secret'] ?? '');
        if ($secret !== '') {
            return hash_hmac('sha256', $plain, $secret);
        }
        return hash('sha256', $plain);
    }

    public static function verifyAutosaveToken(string $plain, ?string $storedHash): bool
    {
        if ($plain === '' || $storedHash === null || $storedHash === '') {
            return false;
        }
        return hash_equals($storedHash, self::hashAutosaveToken($plain));
    }

    public static function checkLoginRateLimit(PDO $pdo, string $identifier, int $maxAttempts = 8, int $windowMinutes = 15): void
    {
        $ip = self::clientIp();
        $stmt = $pdo->prepare(
            "SELECT COUNT(*) FROM crm_login_attempts
             WHERE (identifier = :ident OR ip_address = :ip)
               AND attempted_at >= DATE_SUB(NOW(), INTERVAL :mins MINUTE)"
        );
        $stmt->bindValue(':ident', strtolower(trim($identifier)), PDO::PARAM_STR);
        $stmt->bindValue(':ip', $ip, PDO::PARAM_STR);
        $stmt->bindValue(':mins', $windowMinutes, PDO::PARAM_INT);
        $stmt->execute();
        $count = (int)$stmt->fetchColumn();

        if ($count >= $maxAttempts) {
            Response::error(
                'Too many failed login attempts. Please wait 15 minutes before trying again.',
                429
            );
        }
    }

    public static function recordFailedLogin(PDO $pdo, string $identifier): void
    {
        $stmt = $pdo->prepare(
            "INSERT INTO crm_login_attempts (identifier, ip_address) VALUES (:ident, :ip)"
        );
        $stmt->execute([
            ':ident' => strtolower(trim($identifier)),
            ':ip' => self::clientIp(),
        ]);
    }

    public static function clearLoginAttempts(PDO $pdo, string $identifier): void
    {
        $stmt = $pdo->prepare(
            "DELETE FROM crm_login_attempts WHERE identifier = :ident AND ip_address = :ip"
        );
        $stmt->execute([
            ':ident' => strtolower(trim($identifier)),
            ':ip' => self::clientIp(),
        ]);
    }

    public static function sanitizeSvg(string $svgContent): string
    {
        // Strip XML DOCTYPE/ENTITY declarations and dangerous active SVG/HTML elements
        $clean = preg_replace('/<!(?:DOCTYPE|ENTITY)\b[^>]*>/is', '', $svgContent) ?? '';
        $dangerousTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'applet', 'handler', 'listener'];
        foreach ($dangerousTags as $tag) {
            $clean = preg_replace('/<' . $tag . '\b[^>]*>.*?<\/' . $tag . '>/is', '', $clean) ?? '';
            $clean = preg_replace('/<' . $tag . '\b[^>]*\/?>/is', '', $clean) ?? '';
        }
        // Strip inline event handlers and unsafe href / xlink:href targets (javascript:, vbscript:, data:text/html, external URLs)
        $clean = preg_replace('/\son[a-z]+\s*=\s*(?:"[^"]*"|\'[^\']*\'|[^\s>]+)/is', '', $clean) ?? '';
        $clean = preg_replace('/\s(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html|https?:|\/\/)[^"]*"|\'\s*(?:javascript|vbscript|data:text\/html|https?:|\/\/)[^\']*\'|(?:javascript|vbscript|data:text\/html)[^\s>]*)/is', '', $clean) ?? '';
        return trim($clean);
    }

    public static function basePath(): string
    {
        $cfg = Database::getConfig()['app'] ?? [];
        $configured = trim((string)($cfg['base_path'] ?? ''), '/');
        if ($configured !== '') {
            return '/' . $configured;
        }
        $parsed = trim((string)(parse_url((string)($cfg['url'] ?? 'https://enroll.codilearn.com'), PHP_URL_PATH) ?? ''), '/');
        return $parsed !== '' ? '/' . $parsed : '/';
    }

    public static function cookiePath(): string
    {
        $cfg = Database::getConfig()['app'] ?? [];
        $raw = trim((string)($cfg['session_cookie_path'] ?? ''), '/');
        if ($raw !== '') {
            return '/' . $raw . '/';
        }
        $base = trim(self::basePath(), '/');
        return $base === '' ? '/' : '/' . $base . '/';
    }

    public static function appUrl(string $path = ''): string
    {
        $base = rtrim((string)(Database::getConfig()['app']['url'] ?? 'https://enroll.codilearn.com'), '/');
        if ($path === '') {
            return $base;
        }
        if ($path === '/') {
            return $base . '/';
        }
        $hadTrailingSlash = str_ends_with($path, '/');
        $clean = trim($path, '/');
        $basePrefix = trim(self::basePath(), '/');
        if ($basePrefix !== '' && (strcasecmp($clean, $basePrefix) === 0 || str_starts_with(strtolower($clean), strtolower($basePrefix) . '/'))) {
            $clean = ltrim(substr($clean, strlen($basePrefix)), '/');
        }
        if ($clean === '') {
            return $base . '/';
        }
        return $base . '/' . $clean . ($hadTrailingSlash ? '/' : '');
    }

    public static function apiUrl(string $endpoint = ''): string
    {
        $cfg = Database::getConfig()['app'] ?? [];
        $apiBase = rtrim((string)($cfg['api_url'] ?? (self::appUrl() . '/backend/api')), '/');
        $apiBase = preg_replace('#(/api)+$#i', '/api', $apiBase) ?? $apiBase;
        if ($endpoint === '' || $endpoint === '/') {
            return $apiBase;
        }
        $clean = ltrim($endpoint, '/');
        if (str_starts_with(strtolower($clean), 'api/')) {
            $clean = ltrim(substr($clean, 4), '/');
        }
        return $clean === '' ? $apiBase : $apiBase . '/' . $clean;
    }

    private static function scopedPath(string $rawPath, string $defaultSegment): string
    {
        $basePrefix = trim(self::basePath(), '/');
        $trimmed = trim($rawPath, '/');
        if ($trimmed === '') {
            $trimmed = trim($defaultSegment, '/');
        }
        if (
            $basePrefix !== '' &&
            (strcasecmp($trimmed, $basePrefix) === 0 || str_starts_with(strtolower($trimmed), strtolower($basePrefix) . '/'))
        ) {
            $trimmed = ltrim(substr($trimmed, strlen($basePrefix)), '/');
        }
        if ($trimmed === '') {
            $trimmed = trim($defaultSegment, '/');
        }
        $suffix = str_ends_with(strtolower($trimmed), '.php') ? '/' . $trimmed : '/' . $trimmed . '/';
        return ($basePrefix !== '' ? '/' . $basePrefix : '') . $suffix;
    }

    public static function loginPath(): string
    {
        $cfg = Database::getConfig()['app'] ?? [];
        return self::scopedPath((string)($cfg['login_path'] ?? '/login/'), 'login');
    }

    public static function dashboardPath(): string
    {
        $cfg = Database::getConfig()['app'] ?? [];
        return self::scopedPath((string)($cfg['dashboard_path'] ?? '/dashboard/'), 'dashboard');
    }

    public static function loginUrl(): string
    {
        return self::appUrl(self::loginPath());
    }

    public static function dashboardUrl(): string
    {
        return self::appUrl(self::dashboardPath());
    }

    public static function redirectTo(string $path = '', int $status = 302): never
    {
        $target = self::appUrl($path);
        header('Location: ' . $target, true, $status);
        exit;
    }

    public static function e(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
