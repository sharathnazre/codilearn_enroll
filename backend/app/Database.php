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
     * Separate rollback-based diagnostic write test.
     * Never touches existing business/enquiry tables and leaves zero committed rows behind.
     * - If crm_database_diagnostics exists, tests transactional INSERT -> SELECT -> ROLLBACK on it.
     * - Otherwise uses a session-scoped InnoDB TEMPORARY TABLE so no persistent schema changes occur.
     */
    public static function runRollbackWriteTest(): array
    {
        $started = microtime(true);
        $usedTemporaryTable = false;
        $tmpTable = 'crm_diag_rollback_tmp';

        try {
            $pdo = self::connection();

            $existsStmt = $pdo->prepare("SHOW TABLES LIKE :tbl");
            $existsStmt->execute([':tbl' => 'crm_database_diagnostics']);
            $hasDiagnosticTable = (bool)$existsStmt->fetchColumn();

            if ($hasDiagnosticTable) {
                $targetTable = 'crm_database_diagnostics';
                $mode = 'crm_database_diagnostics (InnoDB rollback)';
            } else {
                $usedTemporaryTable = true;
                $targetTable = $tmpTable;
                $mode = 'session temporary InnoDB table (zero persistent footprint)';
                $pdo->exec(
                    "CREATE TEMPORARY TABLE {$tmpTable} (
                        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                        test_token VARCHAR(120) NOT NULL UNIQUE,
                        payload VARCHAR(255) NOT NULL,
                        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
                );
            }

            $token = 'diag-' . date('YmdHis') . '-' . bin2hex(random_bytes(8));
            $payload = 'rollback-check-' . bin2hex(random_bytes(6));

            $pdo->beginTransaction();
            $ins = $pdo->prepare("INSERT INTO {$targetTable} (test_token, payload) VALUES (:t, :p)");
            $ins->execute([':t' => $token, ':p' => $payload]);

            $sel = $pdo->prepare("SELECT payload FROM {$targetTable} WHERE test_token = :t LIMIT 1");
            $sel->execute([':t' => $token]);
            $stored = (string)$sel->fetchColumn();
            $writeVerified = hash_equals($payload, $stored);

            $pdo->rollBack();

            $verify = $pdo->prepare("SELECT COUNT(*) FROM {$targetTable} WHERE test_token = :t");
            $verify->execute([':t' => $token]);
            $remaining = (int)$verify->fetchColumn();
            $rollbackVerified = ($remaining === 0);

            if ($usedTemporaryTable) {
                $pdo->exec("DROP TEMPORARY TABLE IF EXISTS {$tmpTable}");
            }

            $elapsedMs = round((microtime(true) - $started) * 1000, 2);
            $pass = $writeVerified && $rollbackVerified;

            return [
                'pass' => $pass,
                'mode' => $mode,
                'write_verified' => $writeVerified,
                'rollback_verified' => $rollbackVerified,
                'remaining_rows' => $remaining,
                'latency_ms' => $elapsedMs,
                'detail' => $pass
                    ? sprintf('Write & readback verified and rolled back cleanly (%s; 0 rows left; %s ms).', $mode, number_format($elapsedMs, 2))
                    : sprintf('Diagnostic test mismatch (write=%s, remaining_rows=%d).', $writeVerified ? 'ok' : 'fail', $remaining),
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
                    self::$pdo->exec("DROP TEMPORARY TABLE IF EXISTS {$tmpTable}");
                } catch (Throwable) {
                    // Ignore temporary table cleanup error
                }
            }
            $elapsedMs = round((microtime(true) - $started) * 1000, 2);
            return [
                'pass' => false,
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
