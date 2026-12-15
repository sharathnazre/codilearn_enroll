<?php
declare(strict_types=1);

/**
 * POST /enroll/api/auth/logout.php
 * Ends the active SECRM_SESSID session, expires session cookies on /enroll/,
 * rotates a fresh guest CSRF token, and returns centralized /enroll/login redirect metadata.
 */

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Response;
use App\Security;

Security::requireMethod('POST');
Security::verifyCsrfToken();

// Best-effort audit log; never block logout if DB is temporarily unreachable
if (Database::isPasswordConfigured()) {
    try {
        $pdo = Database::connection();
        $user = Auth::currentUser($pdo);
        if ($user !== null) {
            Auth::logActivity($pdo, null, (int)$user['id'], 'admin_logout', 'Administrator signed out');
        }
    } catch (\Throwable $e) {
        Response::log('LOGOUT_AUDIT_WARNING: ' . $e->getMessage());
    }
}

Auth::logout();
Security::startSession();

Response::ok([
    'authenticated' => false,
    'csrf_token' => Security::getCsrfToken(),
    'redirect_url' => Security::loginUrl(),
    'redirect_path' => Security::loginPath(),
], 'Signed out successfully.');
