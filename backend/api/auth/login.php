<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$body = Security::getJsonBody();
$identifier = Validator::cleanString($body['identifier'] ?? $body['username'] ?? $body['email'] ?? '', 160);
$password = (string)($body['password'] ?? '');

if ($identifier === '' || $password === '') {
    Response::error('Username/email and password are required.', 422);
}

$pdo = crm_db();
$user = Auth::login($pdo, $identifier, $password);

Response::ok([
    'user' => $user,
    'csrf_token' => Security::getCsrfToken(),
    'redirect_url' => Security::dashboardUrl(),
    'redirect_path' => Security::dashboardPath(),
], 'Signed in successfully.');
