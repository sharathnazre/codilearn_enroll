<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $rows = $pdo->query("SELECT * FROM crm_course_categories ORDER BY sort_order ASC, name ASC")->fetchAll();
    Response::ok(['categories' => $rows]);
}

Security::verifyCsrfToken();
$user = Auth::requirePermission($pdo, 'courses.manage');
$body = Security::getJsonBody();

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$name = Validator::cleanString($body['name'] ?? '', 120);
$desc = Validator::cleanString($body['description'] ?? '', 500);
$order = Validator::clampInt($body['sort_order'] ?? 0, 0, 9999, 0);
$active = isset($body['is_active']) ? (!empty($body['is_active']) ? 1 : 0) : 1;

if ($name === '') {
    Response::error('Category name is required.', 422);
}

if ($id > 0) {
    $upd = $pdo->prepare(
        "UPDATE crm_course_categories SET name = :n, description = :d, sort_order = :o, is_active = :a WHERE id = :id"
    );
    $upd->execute([':n' => $name, ':d' => $desc ?: null, ':o' => $order, ':a' => $active, ':id' => $id]);
    Auth::logActivity($pdo, null, (int)$user['id'], 'category_updated', "Updated course category: {$name}");
    Response::ok(['id' => $id], 'Category updated successfully.');
}

$ins = $pdo->prepare(
    "INSERT INTO crm_course_categories (slug, name, description, sort_order, is_active) VALUES (:s, :n, :d, :o, :a)"
);
$ins->execute([
    ':s' => Validator::slugify($name) . '-' . substr(bin2hex(random_bytes(2)), 0, 4),
    ':n' => $name,
    ':d' => $desc ?: null,
    ':o' => $order,
    ':a' => $active,
]);
$newId = (int)$pdo->lastInsertId();
Auth::logActivity($pdo, null, (int)$user['id'], 'category_created', "Created course category: {$name}");
Response::ok(['id' => $newId], 'Category created successfully.', 201);
