<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Mailer;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'settings.manage');
$body = Security::getJsonBody();

$toEmail = strtolower(Validator::cleanString($body['to_email'] ?? $user['email'], 160));
if ($toEmail === '' || !Validator::isValidEmail($toEmail)) {
    Response::error('Please provide a valid recipient email address for the test.', 422);
}

$result = Mailer::sendTestEmail($pdo, $toEmail);
if (!empty($result['sent'])) {
    Response::ok($result, "Test email delivered successfully to {$toEmail}.");
}

Response::error((string)($result['error'] ?? 'SMTP test email failed.'), 500);
