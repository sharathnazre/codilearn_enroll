<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Settings;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['settings.manage', 'branding.manage']);

$settings = Settings::getAll($pdo, false);
if (!Auth::hasPermission($user, 'settings.manage')) {
    unset($settings['email']);
}

$courses = $pdo->query(
    "SELECT id, code, name FROM crm_courses WHERE deleted_at IS NULL AND is_active = 1 ORDER BY sort_order ASC, name ASC"
)->fetchAll();

Response::ok([
    'settings' => $settings,
    'theme' => Settings::getTheme($pdo),
    'menus' => Settings::getMenus($pdo),
    'footer_sections' => Settings::getFooter($pdo),
    'media' => Settings::getMedia($pdo),
    'courses' => $courses,
]);
