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
    Auth::requireRole($pdo, ['super_admin']);
    $confirmed = !empty($body['confirm_schema_mutation']) && $body['confirm_schema_mutation'] === true;
    if (!$confirmed) {
        Response::error(
            'Database connect-only preservation mode is active. Existing Hostinger tables are preserved untouched; schema migrations will not run automatically.',
            403
        );
    }
    $report = Migrations::runAll($pdo);
    Auth::logActivity($pdo, null, (int)$user['id'], 'migrations_executed', 'Executed explicitly confirmed idempotent migrations from diagnostics panel');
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

$checks = [];

// 1. Safe parameter & password configuration check
$meta = Database::getSafeMeta();
$paramCheck = Database::verifyConnectionParameters();
$checks[] = [
    'name' => 'Configuration & DB_PASSWORD Availability',
    'status' => ($paramCheck['pass'] && $meta['password_configured']) ? 'PASS' : 'FAIL',
    'detail' => ($paramCheck['pass'] && $meta['password_configured'])
        ? "{$paramCheck['summary']} | Password Source: {$meta['password_source']}"
        : ($meta['config_error'] ?? 'Database configuration incomplete'),
];

// 2. Read-only Hostinger MariaDB connectivity, version, charset, and table count
$readOnly = Database::runReadOnlyTest();
$checks[] = [
    'name' => 'Read-Only Database & MariaDB Version Test',
    'status' => $readOnly['pass'] ? 'PASS' : 'FAIL',
    'detail' => (string)$readOnly['detail'],
];

// 3. Strictly read-only existing schema & record accessibility audit (zero writes)
$audit = Database::runExistingDatabaseAudit();
$checks[] = [
    'name' => 'Existing Tables, Columns & Record Accessibility (Read-Only)',
    'status' => $audit['pass'] ? 'PASS' : 'FAIL',
    'detail' => $audit['pass']
        ? sprintf(
            'Verified %d existing tables | Admins: %d | Enquiries: %d | Courses: %d | Follow-ups: %d | Missing tables: 0 | Missing columns: 0',
            (int)$audit['total_tables'],
            (int)($audit['record_counts']['crm_admins'] ?? 0),
            (int)($audit['record_counts']['crm_enquiries'] ?? 0),
            (int)($audit['record_counts']['crm_courses'] ?? 0),
            (int)($audit['record_counts']['crm_followups'] ?? 0)
        )
        : (string)($audit['error'] ?? 'Existing database schema or record accessibility check reported issues.'),
];

// 4. Separate rollback-based diagnostic write test (leaves 0 committed rows)
$rollback = Database::runRollbackWriteTest();
$checks[] = [
    'name' => 'Rollback-Only Write Permission Test (Zero Committed Rows)',
    'status' => $rollback['pass'] ? 'PASS' : 'FAIL',
    'detail' => (string)$rollback['detail'],
];

$allPassed = true;
foreach ($checks as $c) {
    if ($c['status'] !== 'PASS') {
        $allPassed = false;
    }
}

Response::ok([
    'overall_status' => $allPassed ? 'PASS' : 'FAIL',
    'connect_only_mode' => true,
    'checks' => $checks,
    'read_only_test' => $readOnly,
    'existing_database_audit' => $audit,
    'rollback_write_test' => $rollback,
    'tested_at' => date('Y-m-d H:i:s'),
], $allPassed ? 'All live database verification checks passed with zero committed changes.' : 'One or more database checks failed.');
