<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Response;
use App\Security;

Security::requireMethod('GET');

$installed = is_file((string)Database::getConfig()['paths']['install_lock']);
$passwordConfigured = Database::isPasswordConfigured();

if (!$passwordConfigured) {
    Response::ok([
        'authenticated' => false,
        'user' => null,
        'csrf_token' => Security::getCsrfToken(),
        'installed' => $installed,
        'db_configured' => false,
        'warning' => 'Database password is not configured on the server.',
    ], 'API ready; database configuration required.');
}

$pdo = crm_db();
$user = Auth::currentUser($pdo);

Response::ok([
    'authenticated' => $user !== null,
    'user' => $user,
    'csrf_token' => Security::getCsrfToken(),
    'installed' => $installed,
    'db_configured' => true,
], $user ? 'Authenticated session active.' : 'Not authenticated.');
