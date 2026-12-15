<?php
declare(strict_types=1);

namespace App;

use PDO;
use PDOException;
use RuntimeException;

/**
 * Centralized Singleton PDO Connection Manager.
 * All application modules and API endpoints reuse this single connection.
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

    public static function connection(): PDO
    {
        if (self::$pdo instanceof PDO) {
            return self::$pdo;
        }

        $cfg = self::getConfig();
        $db = $cfg['db'] ?? [];

        $host = (string)($db['host'] ?? '');
        $port = (string)($db['port'] ?? '3306');
        $database = (string)($db['database'] ?? '');
        $username = (string)($db['username'] ?? '');
        $password = (string)($db['password'] ?? '');
        $charset = (string)($db['charset'] ?? 'utf8mb4');

        if ($host === '' || $database === '' || $username === '') {
            throw new RuntimeException('Database host, name, or username is not configured.');
        }

        // Security rule: Never attempt MySQL authentication using an empty password.
        if (trim($password) === '') {
            throw new RuntimeException(
                'Database password is not configured. Create a protected secrm-config/db.php file outside public_html or set the DB_PASSWORD environment variable.'
            );
        }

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
            // Set Asia/Kolkata timezone (+05:30) safely on MariaDB/MySQL
            $pdo->exec("SET time_zone = '+05:30'");
            self::$pdo = $pdo;
            return self::$pdo;
        } catch (PDOException $e) {
            self::logConnectionError($e);
            throw new RuntimeException(
                'Unable to connect to the configured Hostinger MySQL database. Verify credentials, host accessibility, and server status.'
            );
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
        return [
            'host' => (string)($db['host'] ?? ''),
            'port' => (string)($db['port'] ?? '3306'),
            'database' => (string)($db['database'] ?? ''),
            'username' => (string)($db['username'] ?? ''),
            'charset' => (string)($db['charset'] ?? 'utf8mb4'),
            'password_configured' => self::isPasswordConfigured(),
            'password_source' => (string)($db['password_source'] ?? 'missing'),
        ];
    }

    private static function logConnectionError(PDOException $e): void
    {
        $logDir = dirname(__DIR__) . '/storage/logs';
        if (!is_dir($logDir)) {
            @mkdir($logDir, 0750, true);
        }
        $msg = sprintf(
            "[%s] DB_CONNECTION_ERROR [%s]: %s\n",
            date('Y-m-d H:i:s'),
            (string)$e->getCode(),
            $e->getMessage()
        );
        @file_put_contents($logDir . '/php-errors.log', $msg, FILE_APPEND | LOCK_EX);
    }
}
