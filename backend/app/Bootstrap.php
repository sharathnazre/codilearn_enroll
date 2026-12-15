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

// Handle CORS strictly for same-origin requests (never wildcard * on authenticated routes)
if (!empty($_SERVER['HTTP_ORIGIN'])) {
    $appHost = parse_url((string)$appConfig['app']['url'], PHP_URL_HOST);
    $originHost = parse_url((string)$_SERVER['HTTP_ORIGIN'], PHP_URL_HOST);
    if ($appHost && $originHost && strcasecmp($appHost, $originHost) === 0) {
        header('Access-Control-Allow-Origin: ' . $_SERVER['HTTP_ORIGIN']);
        header('Access-Control-Allow-Credentials: true');
        header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, X-CSRF-Token, X-Requested-With');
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
