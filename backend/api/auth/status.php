<?php
declare(strict_types=1);

/**
 * GET /enroll/api/auth/status.php
 * Verifies current SECRM_SESSID administrator session against Hostinger MySQL via centralized PDO
 * and issues the session CSRF token. Never exposes database credentials.
 */

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Response;
use App\Security;

Security::requireMethod('GET');

$installed = is_file((string)Database::getConfig()['paths']['install_lock']);
$passwordConfigured = Database::isPasswordConfigured();

$urlMeta = [
    'app_url' => Security::appUrl(),
    'base_path' => Security::basePath(),
    'api_url' => Security::apiUrl(),
    'login_url' => Security::loginUrl(),
    'login_path' => Security::loginPath(),
    'dashboard_url' => Security::dashboardUrl(),
    'dashboard_path' => Security::dashboardPath(),
];

if (!$passwordConfigured) {
    Response::ok(array_merge($urlMeta, [
        'authenticated' => false,
        'user' => null,
        'csrf_token' => Security::getCsrfToken(),
        'installed' => $installed,
        'db_configured' => false,
        'warning' => Database::getConfigurationError() ?? 'Database password is not configured on the server.',
    ]), 'API ready; database configuration required.');
}

$pdo = crm_db();
$user = null;
try {
    $user = Auth::currentUser($pdo);
} catch (\Throwable $e) {
    Response::log('AUTH_STATUS_CHECK_ERROR: ' . $e->getMessage());
    Response::ok(array_merge($urlMeta, [
        'authenticated' => false,
        'user' => null,
        'csrf_token' => Security::getCsrfToken(),
        'installed' => false,
        'db_configured' => true,
        'warning' => 'CRM database tables are not initialized yet. Run /enroll/install.php to complete setup.',
    ]), 'Database connected; installation required.');
}

Response::ok(array_merge($urlMeta, [
    'authenticated' => $user !== null,
    'user' => $user,
    'csrf_token' => Security::getCsrfToken(),
    'installed' => $installed,
    'db_configured' => true,
]), $user ? 'Authenticated session active.' : 'Not authenticated.');
