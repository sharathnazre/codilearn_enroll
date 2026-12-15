<?php
declare(strict_types=1);

/**
 * GET /enroll/backend/api/health.php
 * Verifies the live Hostinger PHP 8.2+ REST API runtime and centralized PDO MariaDB connection.
 * - Strictly read-only: never modifies tables or records.
 * - Never attempts MySQL authentication if DB_PASSWORD is missing or empty.
 * - Never exposes database passwords or secret tokens in JSON responses.
 */

require_once dirname(__DIR__) . '/app/Bootstrap.php';

use App\Database;
use App\Response;
use App\Security;

Security::requireMethod('GET');

$cfg = Database::getConfig();
$installed = is_file((string)$cfg['paths']['install_lock']);
$baseMeta = [
    'environment' => 'production',
    'api_reachable' => true,
    'php_version' => PHP_VERSION,
    'timezone' => (string)($cfg['app']['timezone'] ?? 'Asia/Kolkata'),
    'installed' => $installed,
    'app_url' => Security::appUrl(),
    'base_path' => Security::basePath(),
    'api_url' => Security::apiUrl(),
    'login_url' => Security::loginUrl(),
    'login_path' => Security::loginPath(),
    'dashboard_url' => Security::dashboardUrl(),
    'dashboard_path' => Security::dashboardPath(),
    'checked_at' => date('c'),
];

$paramCheck = Database::verifyConnectionParameters();
if (!$paramCheck['pass']) {
    Response::json(
        false,
        'Database configuration invalid: ' . $paramCheck['summary'] . '.',
        array_merge($baseMeta, [
            'database_connected' => false,
            'db_configured' => false,
        ]),
        503
    );
}

if (!Database::isPasswordConfigured()) {
    Response::json(
        false,
        Database::getConfigurationError() ?? 'DB_PASSWORD is not configured on the server.',
        array_merge($baseMeta, [
            'database_connected' => false,
            'db_configured' => false,
        ]),
        503
    );
}

$readCheck = Database::runReadOnlyTest();
if (!$readCheck['pass']) {
    Response::json(
        false,
        (string)($readCheck['error'] ?? 'Unable to verify live Hostinger MariaDB connection.'),
        array_merge($baseMeta, [
            'database_connected' => false,
            'db_configured' => true,
            'connect_ms' => $readCheck['connect_ms'],
        ]),
        503
    );
}

Response::ok(
    array_merge($baseMeta, [
        'database_connected' => true,
        'db_configured' => true,
        'server_version' => $readCheck['server_version'],
        'active_database' => $readCheck['active_database'],
        'charset' => $readCheck['connection_charset'],
        'table_count' => $readCheck['table_count'],
        'connect_ms' => $readCheck['connect_ms'],
        'read_ms' => $readCheck['read_ms'],
    ]),
    'Hostinger PHP API and MariaDB connection verified.'
);
