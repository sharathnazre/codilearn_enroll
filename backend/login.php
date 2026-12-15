<?php
declare(strict_types=1);

/**
 * Hostinger Subdomain Administrator Login Entry Point (https://enroll.codilearn.com/login.php).
 * - Uses centralized config/config.php, PDO, and SECRM_SESSID session handling.
 * - Redirects already-authenticated admins strictly to https://enroll.codilearn.com/dashboard/.
 * - Otherwise renders the compiled React CRM SPA shell so /login.php opens Admin Login directly.
 */

$backendRoot = is_dir(__DIR__ . '/app')
    ? __DIR__
    : (is_dir(__DIR__ . '/backend/app') ? __DIR__ . '/backend' : __DIR__);

require_once $backendRoot . '/app/Response.php';
require_once $backendRoot . '/app/Database.php';
require_once $backendRoot . '/app/Security.php';
require_once $backendRoot . '/app/Auth.php';

use App\Auth;
use App\Database;
use App\Security;

$cfg = Database::getConfig();
date_default_timezone_set((string)($cfg['app']['timezone'] ?? 'Asia/Kolkata'));
\App\Response::initErrorHandling((bool)($cfg['app']['debug'] ?? false));
Security::startSession();

if (Database::isPasswordConfigured()) {
    try {
        $pdo = Database::connection();
        $user = Auth::currentUser($pdo);
        if ($user !== null) {
            Security::redirectTo(Security::dashboardPath(), 302);
        }
    } catch (\Throwable $e) {
        // Fall through to SPA login screen where API diagnostics are displayed cleanly
        \App\Response::log('LOGIN_ENTRYPOINT_CHECK_WARNING: ' . $e->getMessage());
    }
}

require __DIR__ . '/index.php';
