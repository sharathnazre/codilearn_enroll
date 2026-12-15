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
    public static function initErrorHandling(bool $debug = false): void
    {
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
            self::log(sprintf('PHP_ERROR [%d]: %s in %s:%d', $severity, $message, $file, $line));
            return true;
        });

        set_exception_handler(static function (Throwable $e) use ($debug): void {
            self::log(sprintf(
                'UNCAUGHT_EXCEPTION [%s]: %s in %s:%d',
                get_class($e),
                $e->getMessage(),
                $e->getFile(),
                $e->getLine()
            ));
            $safeMessage = $debug
                ? $e->getMessage()
                : 'An internal server error occurred while processing the request.';
            self::error($safeMessage, 500);
        });
    }

    public static function json(bool $success, string $message, mixed $data = null, int $status = 200, array $extra = []): never
    {
        if (ob_get_level() > 0) {
            @ob_clean();
        }
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        header('X-Content-Type-Options: nosniff');

        $payload = array_merge([
            'success' => $success,
            'message' => $message,
            'data' => $data,
        ], $extra);

        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function ok(mixed $data = null, string $message = 'Operation completed successfully', int $status = 200, array $extra = []): never
    {
        self::json(true, $message, $data, $status, $extra);
    }

    public static function error(string $message, int $status = 400, mixed $errors = null): never
    {
        $extra = [];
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
