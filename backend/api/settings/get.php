<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Settings;

Security::requireMethod('GET');
$pdo = crm_db();
Auth::requirePermission($pdo, 'settings.manage');

Response::ok([
    'settings' => Settings::getAll($pdo, false),
    'theme' => Settings::getTheme($pdo),
    'menus' => Settings::getMenus($pdo),
    'footer_sections' => Settings::getFooter($pdo),
    'media' => Settings::getMedia($pdo),
]);
