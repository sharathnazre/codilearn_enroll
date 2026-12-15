<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Migrations;
use App\Response;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
Auth::requirePermission($pdo, 'diagnostics.view');

$meta = Database::getSafeMeta();
$readOnly = Database::runReadOnlyTest();
$audit = Database::runExistingDatabaseAudit();
$existingTables = is_array($readOnly['tables']) ? $readOnly['tables'] : Migrations::getExistingTables($pdo);
$appliedMigrations = Migrations::getAppliedVersions($pdo);

$tableStatus = [];
$missingTables = [];
foreach (Migrations::REQUIRED_TABLES as $tbl) {
    $exists = in_array($tbl, $existingTables, true);
    $tableStatus[] = ['table' => $tbl, 'exists' => $exists];
    if (!$exists) {
        $missingTables[] = $tbl;
    }
}

$installed = is_file((string)Database::getConfig()['paths']['install_lock']);

Response::ok([
    'configuration' => $meta,
    'connect_only_mode' => true,
    'connection_status' => $readOnly['pass'] ? 'Connected' : 'Error',
    'server_version' => (string)($readOnly['server_version'] ?? ''),
    'latency_ms' => $readOnly['connect_ms'] ?? Database::getLastConnectMs(),
    'read_latency_ms' => $readOnly['read_ms'],
    'charset' => (string)($readOnly['connection_charset'] ?? 'utf8mb4'),
    'database_charset' => (string)($readOnly['database_charset'] ?? 'utf8mb4'),
    'total_tables_in_database' => count($existingTables),
    'existing_tables' => $audit['existing_tables'] ?? $existingTables,
    'required_tables_count' => count(Migrations::REQUIRED_TABLES),
    'missing_tables' => $missingTables,
    'missing_columns' => $audit['missing_columns'] ?? [],
    'required_tables' => $tableStatus,
    'record_counts' => $audit['record_counts'] ?? [],
    'payment_tables' => $audit['payment_tables'] ?? [],
    'admin_accounts_exist' => (bool)($audit['admin_accounts_exist'] ?? false),
    'enquiries_accessible' => (bool)($audit['enquiries_accessible'] ?? false),
    'read_permission_verified' => (bool)($audit['read_permission_verified'] ?? false),
    'migrations_applied' => $appliedMigrations,
    'install_locked' => $installed,
    'php_version' => PHP_VERSION,
    'server_time_ist' => date('Y-m-d H:i:s'),
], 'Read-only database verification status retrieved.');
