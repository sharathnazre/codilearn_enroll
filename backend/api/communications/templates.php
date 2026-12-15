<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\Validator;

$pdo = crm_db();
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

if ($method === 'GET') {
    Auth::requireAuth($pdo);
    $allSettings = Settings::getAll($pdo, false);
    $commSettings = $allSettings['communication'] ?? [
        'whatsapp_greeting' => 'Hi {Learner Name},',
        'default_meet_url' => '',
        'default_meet_message' => "Hi {Learner Name}, kindly join the Google Meet link for {Course Name} on {Date} at {Time}:\n{Meeting Link}",
    ];

    if (!SchemaCompat::hasTable($pdo, 'crm_message_templates')) {
        Response::ok([
            'migration_required' => true,
            'templates' => [],
            'communication_settings' => $commSettings,
        ]);
    }

    $channel = Validator::cleanString($_GET['channel'] ?? '', 20);
    $where = ['1=1'];
    $params = [];
    if (in_array($channel, ['WhatsApp', 'Email'], true)) {
        $where[] = 't.channel = :ch';
        $params[':ch'] = $channel;
    }

    $stmt = $pdo->prepare(
        "SELECT t.*, c.name AS course_name
         FROM crm_message_templates t
         LEFT JOIN crm_courses c ON c.id = t.course_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY t.channel ASC, t.sort_order ASC, t.id ASC"
    );
    $stmt->execute($params);

    Response::ok([
        'migration_required' => false,
        'templates' => $stmt->fetchAll(),
        'communication_settings' => $commSettings,
    ]);
}

Security::requireMethod('POST');
Security::verifyCsrfToken();
$user = Auth::requireAuth($pdo);
$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'save', 32);

$canManage = ($user['role_slug'] === 'super_admin')
    || in_array('templates.manage', $user['permissions'], true)
    || in_array('settings.manage', $user['permissions'], true)
    || in_array('courses.manage', $user['permissions'], true);

if (!$canManage) {
    Response::error('You do not have permission to modify communication templates or defaults.', 403);
}

if ($action === 'save_settings') {
    $greeting = Validator::cleanString($body['whatsapp_greeting'] ?? 'Hi {Learner Name},', 200);
    $rawMeet = Validator::cleanString($body['default_meet_url'] ?? '', 500);
    $meetUrl = '';
    if ($rawMeet !== '') {
        $safeUrl = SchemaCompat::sanitizeHttpUrl($rawMeet, 500);
        if ($safeUrl === null) {
            Response::error('Default Meet URL must be a valid https:// or http:// link.', 422);
        }
        $meetUrl = $safeUrl;
    }
    $meetMsg = Validator::cleanString($body['default_meet_message'] ?? '', 2000);

    $upsert = $pdo->prepare(
        "INSERT INTO crm_settings (setting_group, setting_key, setting_value, value_type)
         VALUES ('communication', :k, :v, 'string')
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)"
    );
    $upsert->execute([':k' => 'whatsapp_greeting', ':v' => $greeting]);
    $upsert->execute([':k' => 'default_meet_url', ':v' => $meetUrl]);
    $upsert->execute([':k' => 'default_meet_message', ':v' => $meetMsg]);

    Auth::logActivity($pdo, null, (int)$user['id'], 'communication_settings_updated', 'Updated default WhatsApp greeting and Google Meet link/message');
    Response::ok([
        'whatsapp_greeting' => $greeting,
        'default_meet_url' => $meetUrl,
        'default_meet_message' => $meetMsg,
    ], 'Communication defaults saved.');
}

SchemaCompat::requireTable($pdo, 'crm_message_templates', 'WhatsApp & Email Templates');

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;

if ($action === 'delete') {
    if ($id <= 0) {
        Response::error('Valid template ID is required.', 422);
    }
    $pdo->prepare("DELETE FROM crm_message_templates WHERE id = :id")->execute([':id' => $id]);
    Auth::logActivity($pdo, null, (int)$user['id'], 'template_deleted', "Deleted message template #{$id}");
    Response::ok(['id' => $id], 'Template deleted.');
}

$channel = ($body['channel'] ?? 'WhatsApp') === 'Email' ? 'Email' : 'WhatsApp';
$category = Validator::cleanString($body['category'] ?? 'General', 64) ?: 'General';
$name = Validator::cleanString($body['name'] ?? '', 140);
$subject = Validator::cleanString($body['subject'] ?? '', 255);
$tplBody = trim((string)($body['body'] ?? ''));
$courseId = isset($body['course_id']) && is_numeric($body['course_id']) && (int)$body['course_id'] > 0
    ? (int)$body['course_id']
    : null;
$isActive = isset($body['is_active']) ? (!empty($body['is_active']) ? 1 : 0) : 1;
$sortOrder = Validator::clampInt($body['sort_order'] ?? 0, 0, 9999, 0);

if (mb_strlen($name) < 2 || mb_strlen($tplBody) < 4) {
    Response::error('Template name and message body are required.', 422);
}
if ($channel === 'Email' && $subject === '') {
    Response::error('Email templates require a subject line.', 422);
}

if ($id > 0) {
    $upd = $pdo->prepare(
        "UPDATE crm_message_templates SET
            channel = :ch,
            category = :cat,
            course_id = :cid,
            name = :name,
            subject = :subj,
            body = :body,
            is_active = :act,
            sort_order = :ord
         WHERE id = :id"
    );
    $upd->execute([
        ':ch' => $channel,
        ':cat' => $category,
        ':cid' => $courseId,
        ':name' => $name,
        ':subj' => $subject !== '' ? $subject : null,
        ':body' => mb_substr($tplBody, 0, 12000),
        ':act' => $isActive,
        ':ord' => $sortOrder,
        ':id' => $id,
    ]);
    Auth::logActivity($pdo, null, (int)$user['id'], 'template_updated', "Updated {$channel} template: {$name}");
    Response::ok(['id' => $id], 'Template updated successfully.');
}

$ins = $pdo->prepare(
    "INSERT INTO crm_message_templates (channel, category, course_id, name, subject, body, is_active, sort_order, created_by_admin_id)
     VALUES (:ch, :cat, :cid, :name, :subj, :body, :act, :ord, :creator)"
);
$ins->execute([
    ':ch' => $channel,
    ':cat' => $category,
    ':cid' => $courseId,
    ':name' => $name,
    ':subj' => $subject !== '' ? $subject : null,
    ':body' => mb_substr($tplBody, 0, 12000),
    ':act' => $isActive,
    ':ord' => $sortOrder,
    ':creator' => (int)$user['id'],
]);
$newId = (int)$pdo->lastInsertId();

Auth::logActivity($pdo, null, (int)$user['id'], 'template_created', "Created {$channel} template: {$name}");
Response::ok(['id' => $newId], 'Template created successfully.', 201);
