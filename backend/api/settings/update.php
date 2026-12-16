<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Settings;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'settings.manage');
$body = Security::getJsonBody();

$group = Validator::cleanString($body['group'] ?? '', 64);
$values = isset($body['values']) && is_array($body['values']) ? $body['values'] : null;

$allowedGroups = ['general', 'header', 'footer', 'enquiry_form', 'autosave', 'email', 'social', 'admissions'];
if (!in_array($group, $allowedGroups, true) || $values === null) {
    Response::error('Valid settings group and values object are required.', 422);
}

// Validate URL fields cleanly
foreach (['website_url', 'privacy_policy_url', 'terms_url', 'instagram_url', 'facebook_url', 'linkedin_url', 'youtube_url'] as $urlKey) {
    if (isset($values[$urlKey]) && is_string($values[$urlKey]) && $values[$urlKey] !== '' && !Validator::isSafeUrl($values[$urlKey])) {
        Response::error("Invalid URL provided for {$urlKey}.", 422);
    }
}

Settings::upsertMany($pdo, $group, $values, (int)$user['id']);
Auth::logActivity($pdo, null, (int)$user['id'], 'settings_updated', "Updated {$group} settings");

Response::ok([
    'settings' => Settings::getAll($pdo, false),
], 'Settings saved successfully.');
