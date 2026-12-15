<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$isAdmin = Auth::currentUser($pdo) !== null;
$includeInactive = !empty($_GET['include_inactive']) && $isAdmin;

$catWhere = $includeInactive ? '1=1' : 'is_active = 1';
$categories = $pdo->query(
    "SELECT id, slug, name, description, sort_order, is_active FROM crm_course_categories WHERE {$catWhere} ORDER BY sort_order ASC, name ASC"
)->fetchAll();

$hasCourseExtras = SchemaCompat::hasColumn($pdo, 'crm_courses', 'curriculum');
$extraCols = $hasCourseExtras
    ? ', c.curriculum, c.batch_dates, c.whatsapp_template, c.email_template, c.extra_links_json'
    : ', NULL AS curriculum, NULL AS batch_dates, NULL AS whatsapp_template, NULL AS email_template, NULL AS extra_links_json';

$courseWhere = $includeInactive ? 'c.deleted_at IS NULL' : 'c.is_active = 1 AND c.deleted_at IS NULL';
$courses = $pdo->query(
    "SELECT c.id, c.category_id, c.code, c.slug, c.name, c.short_description, c.duration,
            c.training_mode, c.fee_amount, c.sort_order, c.is_active, cat.name AS category_name{$extraCols}
     FROM crm_courses c
     INNER JOIN crm_course_categories cat ON cat.id = c.category_id
     WHERE {$courseWhere}
     ORDER BY c.sort_order ASC, c.name ASC"
)->fetchAll();

$attachmentsByCourse = [];
if ($isAdmin && SchemaCompat::hasTable($pdo, 'crm_attachments')) {
    $attRows = $pdo->query(
        "SELECT id, course_id, title, original_name, stored_path, external_url, mime_type, file_type, file_size, created_at
         FROM crm_attachments
         ORDER BY sort_order ASC, id DESC"
    )->fetchAll();
    foreach ($attRows as $att) {
        $attachmentsByCourse[(int)$att['course_id']][] = $att;
    }
}

foreach ($courses as &$course) {
    $cid = (int)$course['id'];
    $course['attachments'] = $attachmentsByCourse[$cid] ?? [];
}
unset($course);

Response::ok([
    'categories' => $categories,
    'courses' => $courses,
]);
