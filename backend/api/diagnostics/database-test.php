<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Migrations;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'diagnostics.view');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'run_diagnostics', 48);

if ($action === 'run_migrations') {
    $report = Migrations::runAll($pdo);
    Auth::logActivity($pdo, null, (int)$user['id'], 'migrations_executed', 'Executed idempotent migrations from diagnostics panel');
    Response::ok(['migrations' => $report], 'Migration verification complete.');
}

if ($action === 'create_test_enquiry') {
    // Explicit admin-triggered real enquiry write test (never automatic)
    $code = 'TEST-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
    $stmt = $pdo->prepare(
        "INSERT INTO crm_enquiries (enquiry_code, profile_type, profile_subtype, full_name, mobile_number, email, source_name, status_name, completion_status, completed_at, created_by_admin_id)
         VALUES (:code, 'Student', 'College Student', 'Diagnostic Test Student', '9876500000', 'diagnostic-test@codilearn.com', 'Website', 'New', 'Complete', NOW(), :aid)"
    );
    $stmt->execute([':code' => $code, ':aid' => (int)$user['id']]);
    $newId = (int)$pdo->lastInsertId();
    Auth::logActivity($pdo, $newId, (int)$user['id'], 'diagnostic_test_enquiry', 'Admin created explicit diagnostic test enquiry ' . $code);
    Response::ok([
        'enquiry_id' => $newId,
        'enquiry_code' => $code,
    ], 'Explicit real test enquiry committed to MySQL.');
}

// Default: Non-destructive live transaction Read/Write/Rollback test on crm_database_diagnostics
$checks = [];

// 1. Config check
$meta = Database::getSafeMeta();
$checks[] = [
    'name' => 'Configuration Availability',
    'status' => $meta['password_configured'] ? 'PASS' : 'FAIL',
    'detail' => $meta['password_configured']
        ? "Host {$meta['host']} / DB {$meta['database']} / Source: {$meta['password_source']}"
        : 'Database password missing',
];

// 2. Live PDO Read Test
$readStart = microtime(true);
try {
    $ver = (string)$pdo->query("SELECT VERSION()")->fetchColumn();
    $readMs = round((microtime(true) - $readStart) * 1000, 2);
    $checks[] = ['name' => 'Live PDO Read Permission', 'status' => 'PASS', 'detail' => "Server {$ver} responded in {$readMs} ms"];
} catch (\Throwable $e) {
    $checks[] = ['name' => 'Live PDO Read Permission', 'status' => 'FAIL', 'detail' => $e->getMessage()];
}

// 3. Ensure dedicated diagnostic table exists (never uses crm_enquiries)
try {
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS crm_database_diagnostics (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            test_token VARCHAR(120) NOT NULL UNIQUE,
            payload VARCHAR(255) NOT NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
    );
    $checks[] = ['name' => 'Dedicated Diagnostic Table', 'status' => 'PASS', 'detail' => 'crm_database_diagnostics verified'];
} catch (\Throwable $e) {
    $checks[] = ['name' => 'Dedicated Diagnostic Table', 'status' => 'FAIL', 'detail' => $e->getMessage()];
}

// 4. Transactional Write -> Read -> Verify -> Rollback test
$token = 'diag-' . date('YmdHis') . '-' . bin2hex(random_bytes(8));
$payload = 'verified-payload-' . bin2hex(random_bytes(6));

try {
    $pdo->beginTransaction();
    $ins = $pdo->prepare("INSERT INTO crm_database_diagnostics (test_token, payload) VALUES (:t, :p)");
    $ins->execute([':t' => $token, ':p' => $payload]);

    $sel = $pdo->prepare("SELECT payload FROM crm_database_diagnostics WHERE test_token = :t LIMIT 1");
    $sel->execute([':t' => $token]);
    $stored = (string)$sel->fetchColumn();

    $matched = hash_equals($payload, $stored);
    $pdo->rollBack();

    // Verify rollback removed the temporary diagnostic record
    $verify = $pdo->prepare("SELECT COUNT(*) FROM crm_database_diagnostics WHERE test_token = :t");
    $verify->execute([':t' => $token]);
    $remaining = (int)$verify->fetchColumn();

    $checks[] = [
        'name' => 'Database Write & Readback Permission',
        'status' => $matched ? 'PASS' : 'FAIL',
        'detail' => $matched ? 'Inserted and verified unique token payload inside transaction.' : 'Stored payload mismatch.',
    ];
    $checks[] = [
        'name' => 'Transaction Rollback Support (InnoDB)',
        'status' => $remaining === 0 ? 'PASS' : 'FAIL',
        'detail' => $remaining === 0 ? 'Transaction rolled back cleanly; 0 test rows left behind.' : 'Rollback did not remove test row.',
    ];
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    $checks[] = ['name' => 'Database Write & Transaction Test', 'status' => 'FAIL', 'detail' => $e->getMessage()];
}

Auth::logActivity($pdo, null, (int)$user['id'], 'database_diagnostic_run', 'Executed live database read/write/rollback diagnostics');

$allPassed = true;
foreach ($checks as $c) {
    if ($c['status'] !== 'PASS') {
        $allPassed = false;
    }
}

Response::ok([
    'overall_status' => $allPassed ? 'PASS' : 'FAIL',
    'checks' => $checks,
    'tested_at' => date('Y-m-d H:i:s'),
], $allPassed ? 'All live database diagnostic checks passed.' : 'One or more database checks failed.');
