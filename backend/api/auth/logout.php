<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::currentUser($pdo);
if ($user !== null) {
    Auth::logActivity($pdo, null, (int)$user['id'], 'admin_logout', 'Administrator signed out');
}

Auth::logout();
Security::startSession();

Response::ok([
    'authenticated' => false,
    'csrf_token' => Security::getCsrfToken(),
    'redirect_url' => Security::loginUrl(),
    'redirect_path' => Security::loginPath(),
], 'Signed out successfully.');
