<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAuth($pdo);

// Counsellor dropdown is accessible to authenticated admins/counsellors; full user list requires users.manage
$counsellorsOnly = !empty($_GET['counsellors_only']);
if (!$counsellorsOnly) {
    Auth::requirePermission($pdo, 'users.manage');
}

$sql = "SELECT a.id, a.full_name, a.username, a.email, a.phone, a.is_active, a.last_login_at, a.created_at,
               r.id AS role_id, r.slug AS role_slug, r.name AS role_name,
               c.specialization, c.max_active_leads, c.is_available
        FROM crm_admins a
        INNER JOIN crm_roles r ON r.id = a.role_id
        LEFT JOIN crm_counsellors c ON c.admin_id = a.id
        WHERE a.deleted_at IS NULL" . ($counsellorsOnly ? " AND a.is_active = 1" : "") . "
        ORDER BY a.id ASC";

$users = $pdo->query($sql)->fetchAll();
$roles = $pdo->query("SELECT id, slug, name, description FROM crm_roles ORDER BY id ASC")->fetchAll();

Response::ok([
    'users' => $users,
    'roles' => $roles,
]);
