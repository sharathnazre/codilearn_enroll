<?php
declare(strict_types=1);

namespace App;

use PDO;
use PDOException;
use RuntimeException;
use Throwable;

/**
 * Centralized Singleton PDO Connection Manager & Diagnostic Runner.
 * All application modules, installer checks, and API endpoints reuse this single connection.
 */
final class Database
{
    private static ?PDO $pdo = null;
    private static ?array $config = null;
    private static ?float $lastConnectMs = null;

    public static function getConfig(): array
    {
        if (self::$config === null) {
            $configFile = dirname(__DIR__) . '/config/config.php';
            if (!is_file($configFile)) {
                throw new RuntimeException('Central configuration file config/config.php is missing.');
            }
            self::$config = require $configFile;
        }
        return self::$config;
    }

    public static function isPasswordConfigured(): bool
    {
        $cfg = self::getConfig();
        $pwd = $cfg['db']['password'] ?? '';
        return is_string($pwd) && trim($pwd) !== '';
    }

    public static function verifyConnectionParameters(): array
    {
        $cfg = self::getConfig();
        $db = $cfg['db'] ?? [];

        $host = trim((string)($db['host'] ?? ''));
        $port = trim((string)($db['port'] ?? ''));
        $database = trim((string)($db['database'] ?? ''));
        $username = trim((string)($db['username'] ?? ''));
        $charset = strtolower(trim((string)($db['charset'] ?? '')));

        $issues = [];
        if ($host === '') {
            $issues[] = 'DB_HOST is missing';
        }
        if ($port === '' || !ctype_digit($port) || (int)$port < 1 || (int)$port > 65535) {
            $issues[] = 'DB_PORT must be a valid TCP port (e.g. 3306)';
        }
        if ($database === '') {
            $issues[] = 'DB_NAME is missing';
        }
        if ($username === '') {
            $issues[] = 'DB_USER is missing';
        }
        if ($charset !== 'utf8mb4') {
            $issues[] = 'Charset must be utf8mb4';
        }

        return [
            'pass' => empty($issues),
            'issues' => $issues,
            'summary' => empty($issues)
                ? sprintf('%s:%s / %s (user: %s, charset: %s)', $host, $port, $database, $username, $charset)
                : implode('; ', $issues),
        ];
    }

    public static function getConfigurationError(): ?string
    {
        $params = self::verifyConnectionParameters();
        if (!$params['pass']) {
            return 'Database configuration invalid: ' . $params['summary'] . '.';
        }

        if (!self::isPasswordConfigured()) {
            $cfg = self::getConfig();
            $specific = $cfg['db']['config_error'] ?? null;
            if (is_string($specific) && $specific !== '') {
                return $specific;
            }
            return 'DB_PASSWORD is not configured. Provide DB_PASSWORD via getenv(), $_ENV, or protected config/secrets.php.';
        }

        return null;
    }

    public static function connection(): PDO
    {
        if (self::$pdo instanceof PDO) {
            return self::$pdo;
        }

        $configErr = self::getConfigurationError();
        if ($configErr !== null) {
            // Security rule: Never attempt MySQL authentication if parameters or password are missing/empty.
            throw new RuntimeException($configErr);
        }

        $cfg = self::getConfig();
        $db = $cfg['db'] ?? [];

        $host = trim((string)$db['host']);
        $port = trim((string)$db['port']);
        $database = trim((string)$db['database']);
        $username = trim((string)$db['username']);
        $password = (string)$db['password'];
        $charset = 'utf8mb4';

        $dsn = sprintf(
            'mysql:host=%s;port=%s;dbname=%s;charset=%s',
            $host,
            $port,
            $database,
            $charset
        );

        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 8,
            PDO::MYSQL_ATTR_INIT_COMMAND => "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci",
        ];

        $started = microtime(true);
        try {
            $pdo = new PDO($dsn, $username, $password, $options);
            self::$lastConnectMs = round((microtime(true) - $started) * 1000, 2);
            // Enforce utf8mb4 and Asia/Kolkata timezone (+05:30)
            $pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");
            $pdo->exec("SET time_zone = '+05:30'");
            self::$pdo = $pdo;
            return self::$pdo;
        } catch (PDOException $e) {
            self::logConnectionError($e, $cfg);
            throw new RuntimeException(self::safeConnectionFailureMessage($e));
        }
    }

    /**
     * Read-only database connectivity, MariaDB version, charset, and table inventory test.
     * Never writes, modifies, or deletes any database objects or records.
     */
    public static function runReadOnlyTest(): array
    {
        $meta = self::getSafeMeta();
        if (!$meta['password_configured']) {
            return [
                'pass' => false,
                'server_version' => null,
                'active_database' => null,
                'connection_charset' => null,
                'database_charset' => null,
                'connection_collation' => null,
                'server_time' => null,
                'table_count' => 0,
                'tables' => [],
                'connect_ms' => null,
                'read_ms' => null,
                'detail' => self::getConfigurationError() ?? 'Database password is not configured.',
                'error' => self::getConfigurationError() ?? 'Database password is not configured.',
            ];
        }

        try {
            $pdo = self::connection();
            $readStart = microtime(true);

            $info = $pdo->query(
                "SELECT
                    VERSION() AS server_version,
                    DATABASE() AS active_database,
                    @@character_set_connection AS connection_charset,
                    @@character_set_database AS database_charset,
                    @@collation_connection AS connection_collation,
                    NOW() AS server_time"
            )->fetch();

            $tablesStmt = $pdo->query("SHOW TABLES");
            $tables = $tablesStmt ? $tablesStmt->fetchAll(PDO::FETCH_COLUMN) : [];
            $readMs = round((microtime(true) - $readStart) * 1000, 2);

            $serverVersion = (string)($info['server_version'] ?? '');
            $activeDb = (string)($info['active_database'] ?? '');
            $connCharset = (string)($info['connection_charset'] ?? '');
            $dbCharset = (string)($info['database_charset'] ?? '');
            $connCollation = (string)($info['connection_collation'] ?? '');
            $serverTime = (string)($info['server_time'] ?? '');

            $dbMatches = strcasecmp($activeDb, $meta['database']) === 0;
            $charsetOk = str_starts_with(strtolower($connCharset), 'utf8mb4');
            $pass = $serverVersion !== '' && $dbMatches && $charsetOk;

            $detail = sprintf(
                'Version: %s | DB: %s | Charset: %s | Existing tables: %d | Read: %s ms',
                $serverVersion !== '' ? $serverVersion : 'unknown',
                $activeDb !== '' ? $activeDb : 'none',
                $connCharset !== '' ? $connCharset : 'unknown',
                count($tables),
                number_format($readMs, 2)
            );

            return [
                'pass' => $pass,
                'server_version' => $serverVersion,
                'active_database' => $activeDb,
                'connection_charset' => $connCharset,
                'database_charset' => $dbCharset,
                'connection_collation' => $connCollation,
                'server_time' => $serverTime,
                'table_count' => count($tables),
                'tables' => $tables,
                'connect_ms' => self::$lastConnectMs,
                'read_ms' => $readMs,
                'detail' => $detail,
                'error' => $pass ? null : 'Connected, but active database or utf8mb4 connection charset verification failed.',
            ];
        } catch (Throwable $e) {
            return [
                'pass' => false,
                'server_version' => null,
                'active_database' => null,
                'connection_charset' => null,
                'database_charset' => null,
                'connection_collation' => null,
                'server_time' => null,
                'table_count' => 0,
                'tables' => [],
                'connect_ms' => self::$lastConnectMs,
                'read_ms' => null,
                'detail' => $e->getMessage(),
                'error' => $e->getMessage(),
            ];
        }
    }

    /**
     * Strictly read-only audit of an existing Hostinger MariaDB database.
     * - Connects via centralized PDO and lists all existing tables (preserving all tables/records).
     * - Verifies expected CRM tables and core columns without altering schema.
     * - Verifies administrator accounts, enquiries, courses, follow-ups, settings, and payment tables are readable.
     * - Never creates, drops, truncates, renames, or inserts any records.
     */
    public static function runExistingDatabaseAudit(): array
    {
        if (!class_exists(Migrations::class) && is_file(__DIR__ . '/Migrations.php')) {
            require_once __DIR__ . '/Migrations.php';
        }
        if (!class_exists(SchemaInspector::class) && is_file(__DIR__ . '/SchemaInspector.php')) {
            require_once __DIR__ . '/SchemaInspector.php';
        }

        $readOnly = self::runReadOnlyTest();
        if (!$readOnly['pass']) {
            return [
                'pass' => false,
                'read_only_mode' => true,
                'read_permission_verified' => false,
                'total_tables' => 0,
                'existing_tables' => [],
                'extra_tables' => [],
                'table_inventory' => [],
                'missing_tables' => SchemaInspector::getAllRequiredTables(),
                'missing_core_tables' => SchemaInspector::CORE_TABLES,
                'missing_advanced_tables' => SchemaInspector::ADVANCED_TABLES,
                'missing_columns' => [],
                'missing_indexes' => [],
                'missing_foreign_keys' => [],
                'table_issues' => [],
                'column_issues' => [],
                'index_issues' => [],
                'fk_issues' => [],
                'tables_pass' => false,
                'columns_pass' => false,
                'indexes_pass' => false,
                'foreign_keys_pass' => false,
                'record_counts' => [],
                'payment_tables' => [],
                'admin_accounts_exist' => false,
                'enquiries_accessible' => false,
                'error' => (string)($readOnly['error'] ?? 'Unable to connect to Hostinger MariaDB.'),
            ];
        }

        try {
            $pdo = self::connection();
            $schema = SchemaInspector::inspectFullSchema($pdo);
            $existingTables = $schema['existing_tables'];
            $tableLookup = array_flip($existingTables);

            // Strictly read-only record accessibility checks (counts only; no PII exposed, zero writes)
            $safeCount = static function (PDO $db, string $tableName) use ($tableLookup): ?int {
                if (!isset($tableLookup[$tableName])) {
                    return null;
                }
                if (!preg_match('/^[a-zA-Z0-9_]+$/', $tableName)) {
                    return null;
                }
                return (int)$db->query("SELECT COUNT(*) FROM `{$tableName}`")->fetchColumn();
            };

            $adminsTotal = $safeCount($pdo, 'crm_admins');
            $adminsActive = null;
            if (isset($tableLookup['crm_admins'])) {
                $colCheck = $pdo->prepare(
                    "SELECT COUNT(*) FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_admins' AND COLUMN_NAME = :c"
                );
                $colCheck->execute([':c' => 'is_active']);
                $hasIsActive = (int)$colCheck->fetchColumn() > 0;
                $colCheck->execute([':c' => 'deleted_at']);
                $hasDeletedAt = (int)$colCheck->fetchColumn() > 0;

                if ($hasIsActive && $hasDeletedAt) {
                    $adminsActive = (int)$pdo->query("SELECT COUNT(*) FROM `crm_admins` WHERE is_active = 1 AND deleted_at IS NULL")->fetchColumn();
                } elseif ($hasIsActive) {
                    $adminsActive = (int)$pdo->query("SELECT COUNT(*) FROM `crm_admins` WHERE is_active = 1")->fetchColumn();
                } else {
                    $adminsActive = $adminsTotal;
                }
            }

            $recordCounts = [
                'crm_admins' => $adminsTotal,
                'crm_admins_active' => $adminsActive,
                'crm_roles' => $safeCount($pdo, 'crm_roles'),
                'crm_counsellors' => $safeCount($pdo, 'crm_counsellors'),
                'crm_courses' => $safeCount($pdo, 'crm_courses'),
                'crm_enquiries' => $safeCount($pdo, 'crm_enquiries'),
                'crm_followups' => $safeCount($pdo, 'crm_followups'),
                'crm_admissions' => $safeCount($pdo, 'crm_admissions'),
                'crm_meetings' => $safeCount($pdo, 'crm_meetings'),
                'crm_sessions' => $safeCount($pdo, 'crm_sessions'),
                'crm_tasks' => $safeCount($pdo, 'crm_tasks'),
                'crm_message_templates' => $safeCount($pdo, 'crm_message_templates'),
                'crm_settings' => $safeCount($pdo, 'crm_settings'),
            ];

            // Also report read-only accessibility for any additional payment tables present in the existing DB
            $paymentTables = [];
            foreach ($existingTables as $tbl) {
                if (stripos($tbl, 'payment') !== false) {
                    $paymentTables[$tbl] = $safeCount($pdo, $tbl);
                }
            }

            $adminAccountsExist = ($adminsActive !== null && $adminsActive > 0) || ($adminsTotal !== null && $adminsTotal > 0);
            $enquiriesAccessible = $recordCounts['crm_enquiries'] !== null;
            $schemaComplete = $schema['tables_pass'] && $schema['columns_pass'];

            $errorParts = [];
            if (!empty($schema['missing_tables'])) {
                $errorParts[] = 'Missing tables: ' . implode(', ', $schema['missing_tables']);
            }
            if (!empty($schema['missing_columns'])) {
                $errorParts[] = 'Missing columns: ' . implode(', ', $schema['missing_columns']);
            }
            if (!$adminAccountsExist) {
                $errorParts[] = 'No active administrator accounts found in crm_admins';
            }

            return [
                'pass' => $schemaComplete && $adminAccountsExist && $enquiriesAccessible,
                'read_only_mode' => true,
                'read_permission_verified' => true,
                'active_database' => $readOnly['active_database'],
                'server_version' => $readOnly['server_version'],
                'connection_charset' => $readOnly['connection_charset'],
                'total_tables' => $schema['total_tables'],
                'existing_tables' => $existingTables,
                'extra_tables' => $schema['extra_tables'],
                'table_inventory' => $schema['table_inventory'],
                'required_crm_tables_count' => count(SchemaInspector::getAllRequiredTables()),
                'missing_tables' => $schema['missing_tables'],
                'missing_core_tables' => $schema['missing_core_tables'],
                'missing_advanced_tables' => $schema['missing_advanced_tables'],
                'missing_columns' => $schema['missing_columns'],
                'missing_indexes' => $schema['missing_indexes'],
                'missing_foreign_keys' => $schema['missing_foreign_keys'],
                'matched_aliases' => $schema['matched_aliases'],
                'table_issues' => $schema['table_issues'],
                'column_issues' => $schema['column_issues'],
                'index_issues' => $schema['index_issues'],
                'fk_issues' => $schema['fk_issues'],
                'tables_pass' => $schema['tables_pass'],
                'columns_pass' => $schema['columns_pass'],
                'indexes_pass' => $schema['indexes_pass'],
                'foreign_keys_pass' => $schema['foreign_keys_pass'],
                'record_counts' => $recordCounts,
                'payment_tables' => $paymentTables,
                'admin_accounts_exist' => $adminAccountsExist,
                'enquiries_accessible' => $enquiriesAccessible,
                'error' => empty($errorParts) ? null : implode(' | ', $errorParts),
            ];
        } catch (Throwable $e) {
            return [
                'pass' => false,
                'read_only_mode' => true,
                'read_permission_verified' => false,
                'total_tables' => count($readOnly['tables'] ?? []),
                'existing_tables' => is_array($readOnly['tables'] ?? null) ? $readOnly['tables'] : [],
                'extra_tables' => [],
                'table_inventory' => [],
                'missing_tables' => [],
                'missing_core_tables' => [],
                'missing_advanced_tables' => [],
                'missing_columns' => [],
                'missing_indexes' => [],
                'missing_foreign_keys' => [],
                'table_issues' => [],
                'column_issues' => [],
                'index_issues' => [],
                'fk_issues' => [],
                'tables_pass' => false,
                'columns_pass' => false,
                'indexes_pass' => false,
                'foreign_keys_pass' => false,
                'record_counts' => [],
                'payment_tables' => [],
                'admin_accounts_exist' => false,
                'enquiries_accessible' => false,
                'error' => $e->getMessage(),
            ];
        }
    }

    /**
     * Separate rollback-based diagnostic write test.
     * Never touches existing business/enquiry/payment tables and leaves zero committed rows behind.
     * - Uses parameterized INFORMATION_SCHEMA lookup (never SHOW TABLES LIKE ?, avoiding MariaDB Error 1064).
     * - If crm_database_diagnostics exists with expected columns, runs BEGIN -> INSERT -> SELECT -> ROLLBACK -> VERIFY on it.
     * - Otherwise uses a session-scoped InnoDB TEMPORARY TABLE so zero persistent schema changes occur.
     */
    public static function runRollbackWriteTest(): array
    {
        $started = microtime(true);
        $usedTemporaryTable = false;
        $tmpTable = 'crm_diag_rollback_tmp';

        try {
            $pdo = self::connection();

            // Parameterized INFORMATION_SCHEMA check works cleanly under native prepares (MariaDB 10.4–12.x & MySQL 8)
            $existsStmt = $pdo->prepare(
                "SELECT COUNT(*)
                 FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl"
            );
            $existsStmt->execute([':tbl' => 'crm_database_diagnostics']);
            $hasDiagnosticTable = (int)$existsStmt->fetchColumn() > 0;

            $diagTableUsable = false;
            if ($hasDiagnosticTable) {
                $colStmt = $pdo->prepare(
                    "SELECT COUNT(*)
                     FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE()
                       AND TABLE_NAME = :tbl
                       AND COLUMN_NAME IN ('test_token', 'payload')"
                );
                $colStmt->execute([':tbl' => 'crm_database_diagnostics']);
                $diagTableUsable = (int)$colStmt->fetchColumn() === 2;
            }

            if ($diagTableUsable) {
                $targetTable = 'crm_database_diagnostics';
                $mode = 'crm_database_diagnostics (InnoDB transaction rollback)';
            } else {
                $usedTemporaryTable = true;
                $targetTable = $tmpTable;
                $mode = 'session temporary InnoDB table (zero persistent footprint)';
                $pdo->exec(
                    "CREATE TEMPORARY TABLE `{$tmpTable}` (
                        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                        test_token VARCHAR(120) NOT NULL UNIQUE,
                        payload VARCHAR(255) NOT NULL,
                        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
                );
            }

            $token = 'diag-' . date('YmdHis') . '-' . bin2hex(random_bytes(8));
            $payload = 'CRM_DIAGNOSTIC_' . bin2hex(random_bytes(6));

            $pdo->beginTransaction();

            $ins = $pdo->prepare(
                "INSERT INTO `{$targetTable}` (test_token, payload) VALUES (:token, :payload)"
            );
            $ins->execute([
                ':token' => $token,
                ':payload' => $payload,
            ]);

            $sel = $pdo->prepare(
                "SELECT payload FROM `{$targetTable}` WHERE test_token = :token LIMIT 1"
            );
            $sel->execute([':token' => $token]);
            $stored = (string)$sel->fetchColumn();
            $writeVerified = hash_equals($payload, $stored);

            $pdo->rollBack();

            $verify = $pdo->prepare(
                "SELECT COUNT(*) FROM `{$targetTable}` WHERE test_token = :token"
            );
            $verify->execute([':token' => $token]);
            $remaining = (int)$verify->fetchColumn();
            $rollbackVerified = ($remaining === 0);

            if ($usedTemporaryTable) {
                $pdo->exec("DROP TEMPORARY TABLE IF EXISTS `{$tmpTable}`");
            }

            $elapsedMs = round((microtime(true) - $started) * 1000, 2);
            $pass = $writeVerified && $rollbackVerified;

            return [
                'pass' => $pass,
                'table' => $targetTable,
                'mode' => $mode,
                'write_verified' => $writeVerified,
                'rollback_verified' => $rollbackVerified,
                'remaining_rows' => $remaining,
                'latency_ms' => $elapsedMs,
                'detail' => $pass
                    ? sprintf('Transactional INSERT -> SELECT -> ROLLBACK verified on %s (%s; 0 rows remaining; %s ms).', $targetTable, $mode, number_format($elapsedMs, 2))
                    : sprintf('Diagnostic test mismatch on %s (write=%s, remaining_rows=%d).', $targetTable, $writeVerified ? 'ok' : 'fail', $remaining),
                'error' => $pass ? null : 'Rollback-based diagnostic write test did not verify cleanly.',
            ];
        } catch (Throwable $e) {
            if (self::$pdo instanceof PDO && self::$pdo->inTransaction()) {
                try {
                    self::$pdo->rollBack();
                } catch (Throwable) {
                    // Ignore rollback secondary error
                }
            }
            if ($usedTemporaryTable && self::$pdo instanceof PDO) {
                try {
                    self::$pdo->exec("DROP TEMPORARY TABLE IF EXISTS `{$tmpTable}`");
                } catch (Throwable) {
                    // Ignore temporary table cleanup error
                }
            }
            $elapsedMs = round((microtime(true) - $started) * 1000, 2);
            return [
                'pass' => false,
                'table' => $usedTemporaryTable ? $tmpTable : 'crm_database_diagnostics',
                'mode' => $usedTemporaryTable ? 'session temporary InnoDB table' : 'crm_database_diagnostics',
                'write_verified' => false,
                'rollback_verified' => false,
                'remaining_rows' => -1,
                'latency_ms' => $elapsedMs,
                'detail' => 'Rollback-based diagnostic write test failed: ' . $e->getMessage(),
                'error' => $e->getMessage(),
            ];
        }
    }

    public static function getLastConnectMs(): ?float
    {
        return self::$lastConnectMs;
    }

    public static function getSafeMeta(): array
    {
        $cfg = self::getConfig();
        $db = $cfg['db'] ?? [];
        $app = $cfg['app'] ?? [];

        return [
            'host' => (string)($db['host'] ?? ''),
            'port' => (string)($db['port'] ?? '3306'),
            'database' => (string)($db['database'] ?? ''),
            'username' => (string)($db['username'] ?? ''),
            'charset' => (string)($db['charset'] ?? 'utf8mb4'),
            'password_configured' => self::isPasswordConfigured(),
            'password_source' => (string)($db['password_source'] ?? 'missing'),
            'secrets_file_exists' => (bool)($db['secrets_file_exists'] ?? false),
            'secrets_file_readable' => (bool)($db['secrets_file_readable'] ?? false),
            'app_secret_configured' => is_string($app['secret'] ?? null) && trim((string)$app['secret']) !== '',
            'cron_secret_configured' => is_string($app['cron_secret'] ?? null) && trim((string)$app['cron_secret']) !== '',
            'config_error' => self::getConfigurationError(),
        ];
    }

    private static function safeConnectionFailureMessage(PDOException $e): string
    {
        $driverCode = (int)($e->errorInfo[1] ?? 0);
        if ($driverCode === 1045) {
            return 'MySQL authentication rejected for the configured database user (error 1045). Verify DB_PASSWORD in config/secrets.php or environment variables.';
        }
        if ($driverCode === 1044 || $driverCode === 1049) {
            return 'Database user does not have access to the configured database or the database name is invalid (error ' . $driverCode . ').';
        }
        if ($driverCode === 2002 || $driverCode === 2003 || $driverCode === 2006) {
            return 'Unable to reach the configured Hostinger MySQL host/port (error ' . $driverCode . '). Verify DB_HOST and DB_PORT.';
        }
        return 'Unable to connect to the configured Hostinger MySQL database. Verify credentials, host accessibility, and server status.';
    }

    private static function logConnectionError(PDOException $e, array $cfg): void
    {
        $logDir = dirname(__DIR__) . '/storage/logs';
        if (!is_dir($logDir)) {
            @mkdir($logDir, 0750, true);
        }

        // Redact any configured secrets from error messages before logging
        $rawMessage = $e->getMessage();
        $secretsToScrub = [
            (string)($cfg['db']['password'] ?? ''),
            (string)($cfg['app']['secret'] ?? ''),
            (string)($cfg['app']['cron_secret'] ?? ''),
        ];
        foreach ($secretsToScrub as $secret) {
            if ($secret !== '') {
                $rawMessage = str_replace($secret, '[REDACTED]', $rawMessage);
            }
        }

        $msg = sprintf(
            "[%s] DB_CONNECTION_ERROR [%s]: %s\n",
            date('Y-m-d H:i:s'),
            (string)$e->getCode(),
            $rawMessage
        );
        @file_put_contents($logDir . '/php-errors.log', $msg, FILE_APPEND | LOCK_EX);
    }
}
