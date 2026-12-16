<?php
declare(strict_types=1);

namespace App;

use Throwable;

/**
 * Strict JSON API Response & Error Logger.
 * Guarantees API endpoints never emit raw PHP warnings, HTML error pages, or secrets.
 */
final class Response
{
    private static ?string $requestId = null;
    private static bool $responseSent = false;

    public static function requestId(): string
    {
        if (self::$requestId === null) {
            try {
                self::$requestId = 'CRM-' . strtoupper(bin2hex(random_bytes(5)));
            } catch (Throwable) {
                self::$requestId = 'CRM-' . strtoupper(substr(md5((string)microtime(true)), 0, 10));
            }
        }
        return self::$requestId;
    }

    public static function initErrorHandling(bool $debug = false): void
    {
        self::requestId();

        $logDir = dirname(__DIR__) . '/storage/logs';
        if (!is_dir($logDir)) {
            @mkdir($logDir, 0750, true);
        }
        ini_set('display_errors', '0');
        ini_set('display_startup_errors', '0');
        ini_set('log_errors', '1');
        ini_set('error_log', $logDir . '/php-errors.log');
        error_reporting(E_ALL);

        set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
            if (!(error_reporting() & $severity)) {
                return false;
            }
            self::log(sprintf('[req:%s] PHP_ERROR [%d]: %s in %s:%d', self::requestId(), $severity, $message, $file, $line));
            return true;
        });

        set_exception_handler(static function (Throwable $e) use ($debug): void {
            $reqId = self::logException($e, 'UNCAUGHT_EXCEPTION');
            $safeMessage = $debug
                ? $e->getMessage()
                : 'An internal server error occurred while processing the request.';
            self::error($safeMessage, 500, ['request_id' => $reqId]);
        });

        register_shutdown_function(static function () use ($debug): void {
            if (self::$responseSent) {
                return;
            }
            $last = error_get_last();
            if (!$last) {
                return;
            }
            $fatalTypes = [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR];
            if (!in_array((int)($last['type'] ?? 0), $fatalTypes, true)) {
                return;
            }
            $reqId = self::requestId();
            self::log(sprintf(
                '[req:%s] FATAL_ERROR [%d]: %s in %s:%d',
                $reqId,
                (int)$last['type'],
                (string)($last['message'] ?? 'Unknown fatal error'),
                (string)($last['file'] ?? 'unknown'),
                (int)($last['line'] ?? 0)
            ));
            if (ob_get_level() > 0) {
                @ob_clean();
            }
            if (!headers_sent()) {
                http_response_code(500);
                header('Content-Type: application/json; charset=utf-8');
                header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
                header('X-Content-Type-Options: nosniff');
            }
            $safeMessage = $debug
                ? (string)($last['message'] ?? 'Fatal server error.')
                : 'An internal server error occurred while processing the request.';
            echo json_encode([
                'success' => false,
                'message' => $safeMessage,
                'data' => null,
                'request_id' => $reqId,
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        });
    }

    public static function logException(Throwable $e, string $context = 'API_ERROR'): string
    {
        $reqId = self::requestId();
        $msg = $e->getMessage();

        try {
            if (class_exists(Database::class)) {
                $cfg = Database::getConfig();
                $secrets = [
                    (string)($cfg['db']['password'] ?? ''),
                    (string)($cfg['app']['secret'] ?? ''),
                    (string)($cfg['app']['cron_secret'] ?? ''),
                ];
                foreach ($secrets as $secret) {
                    if ($secret !== '') {
                        $msg = str_replace($secret, '[REDACTED]', $msg);
                    }
                }
            }
        } catch (Throwable) {
            // Ignore config errors while logging exceptions
        }

        $uri = (string)($_SERVER['REQUEST_URI'] ?? '');
        self::log(sprintf(
            '[req:%s] %s [%s]%s: %s in %s:%d',
            $reqId,
            $context,
            get_class($e),
            $uri !== '' ? ' (' . $uri . ')' : '',
            $msg,
            $e->getFile(),
            $e->getLine()
        ));
        return $reqId;
    }

    public static function json(bool $success, string $message, mixed $data = null, int $status = 200, array $extra = []): never
    {
        self::$responseSent = true;
        if (ob_get_level() > 0) {
            @ob_clean();
        }
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        header('X-Content-Type-Options: nosniff');

        $base = [
            'success' => $success,
            'message' => $message,
            'data' => $data,
        ];
        if (!$success && !isset($extra['request_id'])) {
            $base['request_id'] = self::requestId();
        }

        $payload = array_merge($base, $extra);

        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function ok(mixed $data = null, string $message = 'Operation completed successfully', int $status = 200, array $extra = []): never
    {
        self::json(true, $message, $data, $status, $extra);
    }

    public static function error(string $message, int $status = 400, mixed $errors = null): never
    {
        $extra = ['request_id' => self::requestId()];
        if ($errors !== null) {
            $extra['errors'] = $errors;
        }
        self::json(false, $message, null, $status, $extra);
    }

    public static function log(string $entry): void
    {
        $logDir = dirname(__DIR__) . '/storage/logs';
        if (!is_dir($logDir)) {
            @mkdir($logDir, 0750, true);
        }
        $line = sprintf("[%s] %s\n", date('Y-m-d H:i:s'), $entry);
        @file_put_contents($logDir . '/php-errors.log', $line, FILE_APPEND | LOCK_EX);
    }
}
