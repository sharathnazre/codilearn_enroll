<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Migrations;
use App\Response;
use App\SchemaInspector;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
Auth::requirePermission($pdo, 'diagnostics.view');

$meta = Database::getSafeMeta();
$readOnly = Database::runReadOnlyTest();
$versionCompat = SchemaInspector::inspectVersionCompatibility($pdo, $readOnly);
$privileges = SchemaInspector::inspectPrivileges($pdo);
$audit = Database::runExistingDatabaseAudit();
$migrationPlan = SchemaInspector::generateMigrationPlan($pdo);

$existingTables = $audit['existing_tables'] ?? [];
$installed = is_file((string)Database::getConfig()['paths']['install_lock']);

Response::ok([
    'configuration' => $meta,
    'connect_only_mode' => true,
    'connection_status' => $readOnly['pass'] ? 'Connected' : 'Error',
    'server_version' => (string)($readOnly['server_version'] ?? ''),
    'version_compatibility' => $versionCompat,
    'privileges' => $privileges,
    'runtime_permissions' => $privileges['runtime_permissions'] ?? null,
    'migration_permissions' => $privileges['migration_permissions'] ?? null,
    'latency_ms' => $readOnly['connect_ms'] ?? Database::getLastConnectMs(),
    'read_latency_ms' => $readOnly['read_ms'],
    'charset' => (string)($readOnly['connection_charset'] ?? 'utf8mb4'),
    'database_charset' => (string)($readOnly['database_charset'] ?? 'utf8mb4'),
    'total_tables_in_database' => count($existingTables),
    'existing_tables' => $existingTables,
    'extra_tables' => $audit['extra_tables'] ?? [],
    'required_tables_count' => count(SchemaInspector::getAllRequiredTables()),
    'missing_tables' => $audit['missing_tables'] ?? [],
    'missing_columns' => $audit['missing_columns'] ?? [],
    'missing_indexes' => $audit['missing_indexes'] ?? [],
    'missing_foreign_keys' => $audit['missing_foreign_keys'] ?? [],
    'matched_aliases' => $audit['matched_aliases'] ?? [],
    'required_tables' => $audit['table_inventory'] ?? [],
    'record_counts' => $audit['record_counts'] ?? [],
    'payment_tables' => $audit['payment_tables'] ?? [],
    'admin_accounts_exist' => (bool)($audit['admin_accounts_exist'] ?? false),
    'enquiries_accessible' => (bool)($audit['enquiries_accessible'] ?? false),
    'read_permission_verified' => (bool)($audit['read_permission_verified'] ?? false),
    'migrations_applied' => $migrationPlan['applied_migrations'] ?? Migrations::getAppliedVersions($pdo),
    'migration_plan' => $migrationPlan,
    'install_locked' => $installed,
    'php_version' => PHP_VERSION,
    'server_time_ist' => date('Y-m-d H:i:s'),
], 'Read-only database verification status retrieved.');
