<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
Auth::requirePermission($pdo, 'settings.manage');

$rows = $pdo->query(
    "SELECT l.*, e.enquiry_code
     FROM crm_email_logs l
     LEFT JOIN crm_enquiries e ON e.id = l.enquiry_id
     ORDER BY l.created_at DESC
     LIMIT 100"
)->fetchAll();

Response::ok(['logs' => $rows]);
