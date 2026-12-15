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

$mode = in_array($body['mode'] ?? 'light', ['light', 'dark', 'custom'], true) ? (string)$body['mode'] : 'light';
$preset = Validator::cleanString($body['preset_name'] ?? 'corporate-blue', 64);

$colorFields = [
    'primary_color', 'secondary_color', 'accent_color', 'background_color', 'card_background',
    'heading_color', 'body_text_color', 'button_background', 'button_text_color', 'hover_color',
    'input_border_color', 'link_color', 'success_color', 'warning_color', 'error_color',
];

$current = Settings::getTheme($pdo);
$data = ['mode' => $mode, 'preset_name' => $preset];
foreach ($colorFields as $cf) {
    $val = Validator::cleanString($body[$cf] ?? ($current[$cf] ?? '#1d4ed8'), 20);
    if (!Validator::isValidHexColor($val)) {
        Response::error("Invalid hex color format for {$cf}.", 422);
    }
    $data[$cf] = $val;
}

$existingId = $pdo->query("SELECT id FROM crm_theme_settings ORDER BY id ASC LIMIT 1")->fetchColumn();
if ($existingId) {
    $upd = $pdo->prepare(
        "UPDATE crm_theme_settings SET
            mode = :mode, preset_name = :preset_name,
            primary_color = :primary_color, secondary_color = :secondary_color, accent_color = :accent_color,
            background_color = :background_color, card_background = :card_background, heading_color = :heading_color,
            body_text_color = :body_text_color, button_background = :button_background, button_text_color = :button_text_color,
            hover_color = :hover_color, input_border_color = :input_border_color, link_color = :link_color,
            success_color = :success_color, warning_color = :warning_color, error_color = :error_color
         WHERE id = :id"
    );
    $data['id'] = (int)$existingId;
    $upd->execute($data);
} else {
    $ins = $pdo->prepare(
        "INSERT INTO crm_theme_settings (
            mode, preset_name, primary_color, secondary_color, accent_color, background_color,
            card_background, heading_color, body_text_color, button_background, button_text_color,
            hover_color, input_border_color, link_color, success_color, warning_color, error_color
        ) VALUES (
            :mode, :preset_name, :primary_color, :secondary_color, :accent_color, :background_color,
            :card_background, :heading_color, :body_text_color, :button_background, :button_text_color,
            :hover_color, :input_border_color, :link_color, :success_color, :warning_color, :error_color
        )"
    );
    $ins->execute($data);
}

Auth::logActivity($pdo, null, (int)$user['id'], 'theme_updated', "Updated theme ({$mode} / {$preset})");
Response::ok(['theme' => Settings::getTheme($pdo)], 'Theme saved successfully.');
