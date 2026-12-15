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

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
if ($id <= 0) {
    Response::error('Valid course ID is required.', 422);
}

if (!empty($body['delete'])) {
    $pdo->prepare("UPDATE crm_courses SET deleted_at = NOW(), is_active = 0 WHERE id = :id")->execute([':id' => $id]);
    Auth::logActivity($pdo, null, (int)$user['id'], 'course_deleted', "Archived course #{$id}");
    Response::ok(['id' => $id], 'Course archived successfully.');
}

$name = Validator::cleanString($body['name'] ?? '', 160);
$categoryId = isset($body['category_id']) && is_numeric($body['category_id']) ? (int)$body['category_id'] : 0;
if ($name === '' || $categoryId <= 0) {
    Response::error('Course name and category are required.', 422);
}

$mode = in_array($body['training_mode'] ?? 'Hybrid', ['Online', 'Offline', 'Hybrid'], true)
    ? (string)$body['training_mode']
    : 'Hybrid';
$fee = isset($body['fee_amount']) && is_numeric($body['fee_amount']) ? (float)$body['fee_amount'] : null;

$upd = $pdo->prepare(
    "UPDATE crm_courses SET
        category_id = :cid,
        code = :code,
        name = :name,
        short_description = :desc,
        duration = :dur,
        training_mode = :mode,
        fee_amount = :fee,
        sort_order = :ord,
        is_active = :act
     WHERE id = :id AND deleted_at IS NULL"
);
$upd->execute([
    ':cid' => $categoryId,
    ':code' => Validator::cleanString($body['code'] ?? '', 40) ?: null,
    ':name' => $name,
    ':desc' => Validator::cleanString($body['short_description'] ?? '', 255) ?: null,
    ':dur' => Validator::cleanString($body['duration'] ?? '', 80) ?: null,
    ':mode' => $mode,
    ':fee' => $fee,
    ':ord' => Validator::clampInt($body['sort_order'] ?? 0, 0, 9999, 0),
    ':act' => !empty($body['is_active']) ? 1 : 0,
    ':id' => $id,
]);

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
        ':id' => $id,
    ]);
}

Auth::logActivity($pdo, null, (int)$user['id'], 'course_updated', "Updated course: {$name}");
Response::ok(['id' => $id], 'Course updated successfully.');
