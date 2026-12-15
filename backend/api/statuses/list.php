<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
Auth::requireAuth($pdo);

$statuses = $pdo->query("SELECT * FROM crm_enquiry_statuses ORDER BY sort_order ASC, id ASC")->fetchAll();
$sources = $pdo->query("SELECT * FROM crm_enquiry_sources ORDER BY sort_order ASC, id ASC")->fetchAll();
$lostReasons = SchemaCompat::hasTable($pdo, 'crm_lost_reasons')
    ? $pdo->query("SELECT * FROM crm_lost_reasons WHERE is_active = 1 ORDER BY sort_order ASC, id ASC")->fetchAll()
    : [];

Response::ok([
    'statuses' => $statuses,
    'sources' => $sources,
    'lost_reasons' => $lostReasons,
]);
