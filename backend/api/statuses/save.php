<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'statuses.manage');
$body = Security::getJsonBody();

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$name = Validator::cleanString($body['name'] ?? '', 100);
$color = Validator::cleanString($body['color_hex'] ?? '#1d4ed8', 16);
$order = Validator::clampInt($body['sort_order'] ?? 0, 0, 999, 0);
$active = isset($body['is_active']) ? (!empty($body['is_active']) ? 1 : 0) : 1;

if ($name === '' || !Validator::isValidHexColor($color)) {
    Response::error('Valid status name and hex color are required.', 422);
}

if ($id > 0) {
    $upd = $pdo->prepare(
        "UPDATE crm_enquiry_statuses SET name = :n, color_hex = :c, sort_order = :o, is_active = :a WHERE id = :id"
    );
    $upd->execute([':n' => $name, ':c' => $color, ':o' => $order, ':a' => $active, ':id' => $id]);
    Auth::logActivity($pdo, null, (int)$user['id'], 'status_config_updated', "Updated enquiry status: {$name}");
    Response::ok(['id' => $id], 'Status updated successfully.');
}

$ins = $pdo->prepare(
    "INSERT INTO crm_enquiry_statuses (slug, name, color_hex, sort_order, is_active) VALUES (:s, :n, :c, :o, :a)"
);
$ins->execute([
    ':s' => Validator::slugify($name),
    ':n' => $name,
    ':c' => $color,
    ':o' => $order,
    ':a' => $active,
]);

Response::ok(['id' => (int)$pdo->lastInsertId()], 'Status created successfully.', 201);
