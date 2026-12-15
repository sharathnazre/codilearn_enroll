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
$user = Auth::requirePermission($pdo, 'courses.manage');
$body = Security::getJsonBody();

$name = Validator::cleanString($body['name'] ?? '', 160);
$categoryId = isset($body['category_id']) && is_numeric($body['category_id']) ? (int)$body['category_id'] : 0;
if ($name === '' || $categoryId <= 0) {
    Response::error('Course name and category are required.', 422);
}

$slug = Validator::slugify($name);
$mode = in_array($body['training_mode'] ?? 'Hybrid', ['Online', 'Offline', 'Hybrid'], true)
    ? (string)$body['training_mode']
    : 'Hybrid';
$fee = isset($body['fee_amount']) && is_numeric($body['fee_amount']) ? (float)$body['fee_amount'] : null;

$ins = $pdo->prepare(
    "INSERT INTO crm_courses (category_id, code, slug, name, short_description, duration, training_mode, fee_amount, sort_order, is_active)
     VALUES (:cid, :code, :slug, :name, :desc, :dur, :mode, :fee, :ord, :act)"
);
$ins->execute([
    ':cid' => $categoryId,
    ':code' => Validator::cleanString($body['code'] ?? '', 40) ?: null,
    ':slug' => $slug . '-' . substr(bin2hex(random_bytes(2)), 0, 4),
    ':name' => $name,
    ':desc' => Validator::cleanString($body['short_description'] ?? '', 255) ?: null,
    ':dur' => Validator::cleanString($body['duration'] ?? '', 80) ?: null,
    ':mode' => $mode,
    ':fee' => $fee,
    ':ord' => Validator::clampInt($body['sort_order'] ?? 0, 0, 9999, 0),
    ':act' => isset($body['is_active']) ? (!empty($body['is_active']) ? 1 : 0) : 1,
]);
$newId = (int)$pdo->lastInsertId();

if (\App\SchemaCompat::hasColumn($pdo, 'crm_courses', 'curriculum')) {
    $extraLinks = [];
    if (!empty($body['extra_links']) && is_array($body['extra_links'])) {
        foreach ($body['extra_links'] as $lnk) {
            $safe = \App\SchemaCompat::sanitizeHttpUrl((string)($lnk['url'] ?? ''), 500);
            $lbl = Validator::cleanString((string)($lnk['label'] ?? ''), 120);
            if ($safe !== null) {
                $extraLinks[] = ['label' => $lbl !== '' ? $lbl : $safe, 'url' => $safe];
            }
        }
    }
    $pdo->prepare(
        "UPDATE crm_courses
         SET curriculum = :cur, batch_dates = :bd, whatsapp_template = :wt, email_template = :et, extra_links_json = :el
         WHERE id = :id"
    )->execute([
        ':cur' => trim((string)($body['curriculum'] ?? '')) !== '' ? mb_substr(trim((string)$body['curriculum']), 0, 12000) : null,
        ':bd' => Validator::cleanString($body['batch_dates'] ?? '', 255) ?: null,
        ':wt' => trim((string)($body['whatsapp_template'] ?? '')) !== '' ? mb_substr(trim((string)$body['whatsapp_template']), 0, 4000) : null,
        ':et' => trim((string)($body['email_template'] ?? '')) !== '' ? mb_substr(trim((string)$body['email_template']), 0, 6000) : null,
        ':el' => !empty($extraLinks) ? json_encode($extraLinks, JSON_UNESCAPED_UNICODE) : null,
        ':id' => $newId,
    ]);
}

Auth::logActivity($pdo, null, (int)$user['id'], 'course_created', "Created course: {$name}");
Response::ok(['id' => $newId], 'Course created successfully.', 201);
