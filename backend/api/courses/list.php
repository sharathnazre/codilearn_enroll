<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$includeInactive = !empty($_GET['include_inactive']) && Auth::currentUser($pdo) !== null;

$catWhere = $includeInactive ? '1=1' : 'is_active = 1';
$categories = $pdo->query(
    "SELECT id, slug, name, description, sort_order, is_active FROM crm_course_categories WHERE {$catWhere} ORDER BY sort_order ASC, name ASC"
)->fetchAll();

$courseWhere = $includeInactive ? 'c.deleted_at IS NULL' : 'c.is_active = 1 AND c.deleted_at IS NULL';
$courses = $pdo->query(
    "SELECT c.id, c.category_id, c.code, c.slug, c.name, c.short_description, c.duration,
            c.training_mode, c.fee_amount, c.sort_order, c.is_active, cat.name AS category_name
     FROM crm_courses c
     INNER JOIN crm_course_categories cat ON cat.id = c.category_id
     WHERE {$courseWhere}
     ORDER BY c.sort_order ASC, c.name ASC"
)->fetchAll();

Response::ok([
    'categories' => $categories,
    'courses' => $courses,
]);
