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
    'connection_status' => $readOnly['pass'] ? 'Connected' : 'Error',
    'server_version' => (string)($readOnly['server_version'] ?? ''),
    'latency_ms' => $readOnly['connect_ms'] ?? Database::getLastConnectMs(),
    'read_latency_ms' => $readOnly['read_ms'],
    'charset' => (string)($readOnly['connection_charset'] ?? 'utf8mb4'),
    'database_charset' => (string)($readOnly['database_charset'] ?? 'utf8mb4'),
    'total_tables_in_database' => count($existingTables),
    'required_tables_count' => count(Migrations::REQUIRED_TABLES),
    'missing_tables' => $missingTables,
    'required_tables' => $tableStatus,
    'migrations_applied' => $appliedMigrations,
    'install_locked' => $installed,
    'php_version' => PHP_VERSION,
    'server_time_ist' => date('Y-m-d H:i:s'),
], 'Database status retrieved.');
