<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Migrations;
use App\Response;
use App\SchemaInspector;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'diagnostics.view');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'run_diagnostics', 48);

if ($action === 'preview_migration_plan') {
    $plan = SchemaInspector::generateMigrationPlan($pdo);
    Response::ok($plan, 'Read-only additive migration plan generated.');
}

if ($action === 'run_migrations') {
    Auth::requireRole($pdo, ['super_admin']);
    $confirmed = !empty($body['confirm_schema_mutation']) && $body['confirm_schema_mutation'] === true;
    if (!$confirmed) {
        Response::error(
            'Database connect-only preservation mode is active. Existing Hostinger tables are preserved untouched; schema migrations require explicit Super Admin confirmation.',
            403
        );
    }
    $beforeAudit = Database::runExistingDatabaseAudit();
    $report = Migrations::runAll($pdo);
    $afterAudit = Database::runExistingDatabaseAudit();
    Auth::logActivity($pdo, null, (int)$user['id'], 'migrations_executed', 'Executed explicitly confirmed additive migrations from diagnostics panel');
    Response::ok([
        'migrations' => $report,
        'before_summary' => [
            'total_tables' => $beforeAudit['total_tables'],
            'missing_tables' => $beforeAudit['missing_tables'],
            'missing_columns' => $beforeAudit['missing_columns'],
            'missing_indexes' => $beforeAudit['missing_indexes'],
        ],
        'after_summary' => [
            'total_tables' => $afterAudit['total_tables'],
            'missing_tables' => $afterAudit['missing_tables'],
            'missing_columns' => $afterAudit['missing_columns'],
            'missing_indexes' => $afterAudit['missing_indexes'],
        ],
    ], 'Additive migration execution complete.');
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
    ], 'Explicit real test enquiry committed to MariaDB.');
}

// Run full suite of individual non-destructive database diagnostics
$meta = Database::getSafeMeta();
$paramCheck = Database::verifyConnectionParameters();
$readOnly = Database::runReadOnlyTest();
$versionCompat = SchemaInspector::inspectVersionCompatibility($pdo, $readOnly);
$privileges = SchemaInspector::inspectPrivileges($pdo);
$audit = Database::runExistingDatabaseAudit();
$rollback = Database::runRollbackWriteTest();
$migrationPlan = SchemaInspector::generateMigrationPlan($pdo);

$checks = [];

// 1. Database Connection
$connPass = $paramCheck['pass'] && $meta['password_configured'] && $readOnly['pass'];
$checks[] = [
    'key' => 'database_connection',
    'name' => 'Database Connection & Configuration',
    'status' => $connPass ? 'PASS' : 'FAIL',
    'detail' => $connPass
        ? sprintf(
            '%s | Password Source: %s | Connect latency: %s ms',
            $paramCheck['summary'],
            $meta['password_source'],
            $readOnly['connect_ms'] !== null ? number_format((float)$readOnly['connect_ms'], 2) : '0.00'
        )
        : ($meta['config_error'] ?? (string)($readOnly['error'] ?? 'Database connection failed.')),
    'issues' => $connPass ? [] : [[
        'table' => '(connection)',
        'missing' => 'Valid PDO connection',
        'expected' => 'Connected MariaDB/MySQL PDO session using utf8mb4',
        'actual' => $meta['config_error'] ?? (string)($readOnly['error'] ?? 'Connection failed'),
        'recommended_action' => 'Verify DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD in protected backend/config/secrets.local.php.',
    ]],
];

// 2. Database Read Access
$readPass = (bool)$readOnly['pass'] && (bool)$audit['read_permission_verified'];
$checks[] = [
    'key' => 'database_read_access',
    'name' => 'Database Read Access',
    'status' => $readPass ? 'PASS' : 'FAIL',
    'detail' => $readPass
        ? sprintf(
            '%s | Admins: %d | Enquiries: %d | Courses: %d | Follow-ups: %d',
            (string)$readOnly['detail'],
            (int)($audit['record_counts']['crm_admins'] ?? 0),
            (int)($audit['record_counts']['crm_enquiries'] ?? 0),
            (int)($audit['record_counts']['crm_courses'] ?? 0),
            (int)($audit['record_counts']['crm_followups'] ?? 0)
        )
        : (string)($readOnly['error'] ?? 'Unable to execute read-only queries against MariaDB.'),
    'issues' => $readPass ? [] : [[
        'table' => '(database)',
        'missing' => 'SELECT read access',
        'expected' => 'SELECT access on CRM tables and INFORMATION_SCHEMA',
        'actual' => (string)($readOnly['error'] ?? 'Read check failed'),
        'recommended_action' => 'Grant SELECT privilege to the configured database user on the CRM database.',
    ]],
];

// 3. Database Write Access (Rollback-Only)
$checks[] = [
    'key' => 'database_write_access',
    'name' => 'Database Write Access (Rollback-Only Transaction)',
    'status' => $rollback['pass'] ? 'PASS' : 'FAIL',
    'detail' => (string)$rollback['detail'],
    'issues' => $rollback['pass'] ? [] : [[
        'table' => (string)($rollback['table'] ?? 'crm_database_diagnostics'),
        'missing' => 'Transactional INSERT / SELECT / ROLLBACK verification',
        'expected' => 'Parameterized INSERT -> SELECT readback -> ROLLBACK leaving 0 rows',
        'actual' => (string)($rollback['error'] ?? 'Write rollback test failed'),
        'recommended_action' => 'Ensure the database user has INSERT, SELECT, and CREATE TEMPORARY TABLES privileges and InnoDB transactions are enabled.',
    ]],
];

// 4. Runtime Database User Permissions (SELECT, INSERT, UPDATE, DELETE)
$runtimePerm = $privileges['runtime_permissions'] ?? [
    'pass' => false,
    'detail' => 'Runtime permission audit unavailable.',
    'issues' => [],
];
$checks[] = [
    'key' => 'runtime_permissions',
    'name' => 'Runtime Database Permissions (SELECT, INSERT, UPDATE, DELETE)',
    'status' => !empty($runtimePerm['pass']) ? 'PASS' : 'FAIL',
    'detail' => (string)($runtimePerm['detail'] ?? ''),
    'issues' => $runtimePerm['issues'] ?? [],
];

// 5. Migration Database User Permissions (CREATE, ALTER, INDEX)
$migrationPerm = $privileges['migration_permissions'] ?? [
    'pass' => false,
    'detail' => 'Migration permission audit unavailable.',
    'issues' => [],
];
$checks[] = [
    'key' => 'migration_permissions',
    'name' => 'Migration Database Permissions (CREATE, ALTER, INDEX)',
    'status' => !empty($migrationPerm['pass']) ? 'PASS' : 'FAIL',
    'detail' => (string)($migrationPerm['detail'] ?? ''),
    'issues' => $migrationPerm['issues'] ?? [],
];

// 6. Existing Table Validation
$checks[] = [
    'key' => 'existing_table_validation',
    'name' => 'Existing Table Validation',
    'status' => !empty($audit['tables_pass']) ? 'PASS' : 'FAIL',
    'detail' => !empty($audit['tables_pass'])
        ? sprintf(
            'All %d required CRM tables verified (%d total tables in database; %d additional preserved tables).',
            (int)$audit['required_crm_tables_count'],
            (int)$audit['total_tables'],
            count($audit['extra_tables'] ?? [])
        )
        : sprintf(
            'Missing %d required CRM table(s): %s',
            count($audit['missing_tables'] ?? []),
            implode(', ', $audit['missing_tables'] ?? [])
        ),
    'issues' => $audit['table_issues'] ?? [],
];

// 7. Existing Column Validation
$checks[] = [
    'key' => 'existing_column_validation',
    'name' => 'Existing Column Validation',
    'status' => !empty($audit['columns_pass']) ? 'PASS' : 'FAIL',
    'detail' => !empty($audit['columns_pass'])
        ? 'All required core and advanced CRM columns verified across existing tables.'
        : sprintf(
            'Missing %d column(s): %s',
            count($audit['missing_columns'] ?? []),
            implode(', ', $audit['missing_columns'] ?? [])
        ),
    'issues' => $audit['column_issues'] ?? [],
];

// 8. Index Validation
$checks[] = [
    'key' => 'index_validation',
    'name' => 'Index Validation',
    'status' => !empty($audit['indexes_pass']) ? 'PASS' : 'FAIL',
    'detail' => !empty($audit['indexes_pass'])
        ? 'All expected CRM lookup and filtering indexes are present.'
        : sprintf(
            'Missing %d recommended index(es): %s',
            count($audit['missing_indexes'] ?? []),
            implode(', ', $audit['missing_indexes'] ?? [])
        ),
    'issues' => $audit['index_issues'] ?? [],
];

// 9. Foreign Key Validation
$checks[] = [
    'key' => 'foreign_key_validation',
    'name' => 'Foreign Key Validation',
    'status' => !empty($audit['foreign_keys_pass']) ? 'PASS' : 'FAIL',
    'detail' => !empty($audit['foreign_keys_pass'])
        ? 'All expected CRM foreign key relationships verified via INFORMATION_SCHEMA.KEY_COLUMN_USAGE.'
        : sprintf(
            '%d expected foreign key relationship(s) not detected on existing tables.',
            count($audit['missing_foreign_keys'] ?? [])
        ),
    'issues' => $audit['fk_issues'] ?? [],
];

// 10. Migration Status
$migPass = !$migrationPlan['requires_migration'];
$pendingNames = array_column($migrationPlan['pending_migrations'] ?? [], 'version');
$checks[] = [
    'key' => 'migration_status',
    'name' => 'Migration Status',
    'status' => $migPass ? 'PASS' : 'FAIL',
    'detail' => $migPass
        ? sprintf('All %d tracked schema migrations are applied and up to date.', count($migrationPlan['applied_migrations'] ?? []))
        : sprintf(
            '%d pending migration(s): %s',
            count($pendingNames),
            !empty($pendingNames) ? implode(', ', $pendingNames) : 'Schema items pending additive sync'
        ),
    'issues' => $migPass ? [] : array_map(static fn (array $pm): array => [
        'table' => 'crm_migrations',
        'missing' => 'Migration ' . $pm['version'],
        'expected' => $pm['description'],
        'actual' => 'Not recorded in crm_migrations',
        'recommended_action' => 'Preview exact additive SQL, back up database, and run confirmed additive migration.',
    ], $migrationPlan['pending_migrations'] ?? []),
];

// 11. Database Version Compatibility
$checks[] = [
    'key' => 'version_compatibility',
    'name' => 'Database Version Compatibility',
    'status' => $versionCompat['pass'] ? 'PASS' : 'FAIL',
    'detail' => (string)$versionCompat['detail'],
    'issues' => $versionCompat['issues'] ?? [],
];

$allPassed = true;
$failedCount = 0;
foreach ($checks as $c) {
    if ($c['status'] !== 'PASS') {
        $allPassed = false;
        $failedCount++;
    }
}

Response::ok([
    'overall_status' => $allPassed ? 'PASS' : 'FAIL',
    'failed_count' => $failedCount,
    'connect_only_mode' => true,
    'checks' => $checks,
    'read_only_test' => $readOnly,
    'version_compatibility' => $versionCompat,
    'privileges' => $privileges,
    'runtime_permissions' => $runtimePerm,
    'migration_permissions' => $migrationPerm,
    'existing_database_audit' => $audit,
    'rollback_write_test' => $rollback,
    'migration_plan' => $migrationPlan,
    'tested_at' => date('Y-m-d H:i:s'),
], $allPassed
    ? sprintf('All %d live database diagnostic checks passed with zero committed changes.', count($checks))
    : sprintf('%d of %d diagnostic checks require attention. Review exact runtime/migration permission and schema findings below.', $failedCount, count($checks)));
