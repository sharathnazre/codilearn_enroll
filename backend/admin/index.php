<?php
declare(strict_types=1);

/**
 * Hostinger Subdirectory Admin Directory Entry Point (/enroll/admin/index.php).
 * - Replaces any legacy admin/index.php that redirected to WordPress root (/).
 * - Uses centralized config/config.php, PDO, and SECRM_SESSID session handling.
 * - Redirects unauthenticated visitors strictly to https://codilearn.com/enroll/login.php.
 * - Serves the compiled CRM React SPA shell for authenticated administrators.
 */

require_once dirname(__DIR__) . '/app/Response.php';
require_once dirname(__DIR__) . '/app/Database.php';
require_once dirname(__DIR__) . '/app/Security.php';
require_once dirname(__DIR__) . '/app/Auth.php';

use App\Auth;
use App\Database;
use App\Security;

$cfg = Database::getConfig();
date_default_timezone_set((string)($cfg['app']['timezone'] ?? 'Asia/Kolkata'));
\App\Response::initErrorHandling((bool)($cfg['app']['debug'] ?? false));
Security::startSession();

$user = null;
if (Database::isPasswordConfigured()) {
    try {
        $pdo = Database::connection();
        $user = Auth::currentUser($pdo);
    } catch (\Throwable $e) {
        \App\Response::log('ADMIN_ENTRYPOINT_AUTH_ERROR: ' . $e->getMessage());
        Security::redirectTo(Security::loginPath(), 302);
    }
}

if ($user === null) {
    Security::redirectTo(Security::loginPath(), 302);
}

require dirname(__DIR__) . '/index.php';
