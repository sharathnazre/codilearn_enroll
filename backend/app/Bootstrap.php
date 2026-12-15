<?php
declare(strict_types=1);

/**
 * Centralized API Bootstrap loaded by every endpoint under /api/.
 */

ob_start();

require_once __DIR__ . '/Response.php';
require_once __DIR__ . '/Database.php';
require_once __DIR__ . '/Security.php';
require_once __DIR__ . '/Validator.php';
require_once __DIR__ . '/Auth.php';
require_once __DIR__ . '/Settings.php';
require_once __DIR__ . '/Mailer.php';
require_once __DIR__ . '/Migrations.php';

$appConfig = \App\Database::getConfig();
date_default_timezone_set((string)($appConfig['app']['timezone'] ?? 'Asia/Kolkata'));
\App\Response::initErrorHandling((bool)($appConfig['app']['debug'] ?? false));

// Handle credentialed CORS strictly for the configured Hostinger domain (apex & www variants, never wildcard *)
if (!empty($_SERVER['HTTP_ORIGIN'])) {
    $origin = (string)$_SERVER['HTTP_ORIGIN'];
    $appHost = strtolower((string)(parse_url((string)$appConfig['app']['url'], PHP_URL_HOST) ?? ''));
    $originHost = strtolower((string)(parse_url($origin, PHP_URL_HOST) ?? ''));
    $originScheme = strtolower((string)(parse_url($origin, PHP_URL_SCHEME) ?? ''));
    $appBareHost = preg_replace('/^www\./', '', $appHost) ?? $appHost;
    $originBareHost = preg_replace('/^www\./', '', $originHost) ?? $originHost;

    if ($appBareHost !== '' && $originBareHost === $appBareHost && ($originScheme === 'https' || $originScheme === 'http')) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Vary: Origin');
        header('Access-Control-Allow-Credentials: true');
        header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, X-CSRF-Token, X-Requested-With, Accept');
    }
}

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

\App\Security::startSession();

/**
 * Helper to obtain centralized PDO or return clean JSON configuration error.
 */
function crm_db(): \PDO
{
    try {
        return \App\Database::connection();
    } catch (\Throwable $e) {
        \App\Response::error($e->getMessage(), 503);
    }
}
