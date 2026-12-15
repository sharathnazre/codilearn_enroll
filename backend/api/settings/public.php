<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Database;
use App\Response;
use App\Security;
use App\Settings;

Security::requireMethod('GET');

if (!Database::isPasswordConfigured()) {
    Response::error('Database password is not configured on the server.', 503);
}

$pdo = crm_db();
$bundle = Settings::getPublicBundle($pdo);

Response::ok($bundle);
