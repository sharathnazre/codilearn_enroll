<?php
declare(strict_types=1);

/**
 * Centralized Hostinger Production Configuration.
 *
 * Secret resolution priority (NEVER hardcode passwords or secrets in this file):
 *  1. getenv('DB_PASSWORD')
 *  2. $_ENV['DB_PASSWORD']
 *  3. Protected config/secrets.php (returning ['DB_PASSWORD' => ..., 'APP_SECRET' => ..., 'CRON_SECRET' => ...])
 *  4. Backward-compatible fallbacks: $_SERVER['DB_PASSWORD'], external secrm-config/db.php, or config/secrets.local.php
 */

$hasValue = static function (mixed $val): bool {
    return is_string($val) && trim($val) !== '';
};

// Load protected config/secrets.php if present
$primarySecretsPath = __DIR__ . '/secrets.php';
$primarySecrets = [];
$secretsFileExists = is_file($primarySecretsPath);
$secretsFileReadable = $secretsFileExists && is_readable($primarySecretsPath);
$secretsFileError = null;

if ($secretsFileExists) {
    if ($secretsFileReadable) {
        $loaded = require $primarySecretsPath;
        if (is_array($loaded)) {
            $primarySecrets = $loaded;
        } else {
            $secretsFileError = 'config/secrets.php must return a PHP array containing DB_PASSWORD, APP_SECRET, and CRON_SECRET.';
        }
    } else {
        $secretsFileError = 'config/secrets.php exists but is not readable by PHP. Verify file permissions (e.g. 0640 or 0600).';
    }
}

// Optional backward-compatible fallback secret files (checked only if primary sources are empty)
$fallbackSecrets = [];
$fallbackSource = 'missing';
$fallbackPaths = [
    dirname(__DIR__, 2) . '/secrm-config/db.php' => 'secrm-config/db.php',
    dirname(__DIR__, 3) . '/secrm-config/db.php' => 'secrm-config/db.php',
    __DIR__ . '/secrets.local.php' => 'config/secrets.local.php',
];

foreach ($fallbackPaths as $path => $label) {
    if (is_file($path) && is_readable($path)) {
        $loaded = require $path;
        if (is_array($loaded)) {
            $fallbackSecrets = $loaded;
            $fallbackSource = $label;
            break;
        }
    }
}

$resolveSecret = static function (string $upperKey, string $lowerKey) use (
    $hasValue,
    $primarySecrets,
    $fallbackSecrets,
    $fallbackSource
): array {
    // Priority 1: getenv()
    $envVal = getenv($upperKey);
    if ($envVal !== false && $hasValue($envVal)) {
        return [(string)$envVal, 'getenv(' . $upperKey . ')'];
    }

    // Priority 2: $_ENV
    if (isset($_ENV[$upperKey]) && $hasValue($_ENV[$upperKey])) {
        return [(string)$_ENV[$upperKey], '$_ENV[' . $upperKey . ']'];
    }

    // Priority 3: Protected config/secrets.php (supports UPPERCASE and lowercase keys)
    if (isset($primarySecrets[$upperKey]) && $hasValue($primarySecrets[$upperKey])) {
        return [(string)$primarySecrets[$upperKey], 'config/secrets.php'];
    }
    if (isset($primarySecrets[$lowerKey]) && $hasValue($primarySecrets[$lowerKey])) {
        return [(string)$primarySecrets[$lowerKey], 'config/secrets.php'];
    }

    // Fallback: $_SERVER (e.g. Apache SetEnv)
    if (isset($_SERVER[$upperKey]) && $hasValue($_SERVER[$upperKey])) {
        return [(string)$_SERVER[$upperKey], '$_SERVER[' . $upperKey . ']'];
    }

    // Fallback: external secrm-config/db.php or config/secrets.local.php
    if (isset($fallbackSecrets[$upperKey]) && $hasValue($fallbackSecrets[$upperKey])) {
        return [(string)$fallbackSecrets[$upperKey], $fallbackSource];
    }
    if (isset($fallbackSecrets[$lowerKey]) && $hasValue($fallbackSecrets[$lowerKey])) {
        return [(string)$fallbackSecrets[$lowerKey], $fallbackSource];
    }

    return ['', 'missing'];
};

$resolveParam = static function (string $upperKey, string $lowerKey, string $default) use ($resolveSecret): string {
    [$val] = $resolveSecret($upperKey, $lowerKey);
    return $val !== '' ? trim($val) : $default;
};

[$resolvedPassword, $passwordSource] = $resolveSecret('DB_PASSWORD', 'db_password');
[$appSecret, $appSecretSource] = $resolveSecret('APP_SECRET', 'app_secret');
[$cronSecret, $cronSecretSource] = $resolveSecret('CRON_SECRET', 'cron_secret');

$dbConfigError = null;
if (!$hasValue($resolvedPassword)) {
    if ($secretsFileError !== null) {
        $dbConfigError = $secretsFileError;
    } elseif ($secretsFileExists) {
        $dbConfigError = 'DB_PASSWORD is missing or empty in getenv(), $_ENV, and config/secrets.php. Ensure config/secrets.php returns [\'DB_PASSWORD\' => \'...\'].';
    } else {
        $dbConfigError = 'DB_PASSWORD is not configured. Provide DB_PASSWORD via environment variable or create protected config/secrets.php returning [\'DB_PASSWORD\' => \'...\'].';
    }
}

$rawAppUrl = rtrim($resolveParam('APP_URL', 'app_url', 'https://enroll.codilearn.com'), '/');
$rawBasePathInput = trim($resolveParam('APP_BASE_PATH', 'app_base_path', '/'), '/');
$parsedAppPath = trim((string)(parse_url($rawAppUrl, PHP_URL_PATH) ?? ''), '/');
$resolvedBasePrefix = $parsedAppPath !== '' ? $parsedAppPath : $rawBasePathInput;
$resolvedBasePath = $resolvedBasePrefix === '' ? '/' : '/' . $resolvedBasePrefix;
$pathPrefix = $resolvedBasePrefix === '' ? '' : '/' . $resolvedBasePrefix;
$defaultApiUrl = preg_replace('#/(backend/)?api$#i', '', $rawAppUrl) . '/backend/api';
$apiBaseUrl = rtrim($resolveParam('APP_API_URL', 'api_url', $defaultApiUrl), '/');
$sessionCookiePath = $resolvedBasePrefix === '' ? '/' : '/' . $resolvedBasePrefix . '/';

return [
    'db' => [
        'host' => $resolveParam('DB_HOST', 'db_host', 'srv1408.hstgr.io'),
        'port' => $resolveParam('DB_PORT', 'db_port', '3306'),
        'database' => $resolveParam('DB_NAME', 'db_name', 'u732498060_enroll'),
        'username' => $resolveParam('DB_USER', 'db_user', 'u732498060_enadmin'),
        'password' => $resolvedPassword,
        'charset' => 'utf8mb4',
        'password_source' => $passwordSource,
        'secrets_file_exists' => $secretsFileExists,
        'secrets_file_readable' => $secretsFileReadable,
        'config_error' => $dbConfigError,
    ],
    'app' => [
        'name' => 'Student Enquiry CRM',
        'url' => $rawAppUrl,
        'base_path' => $resolvedBasePath,
        'api_url' => $apiBaseUrl,
        'login_path' => $pathPrefix . '/login/',
        'dashboard_path' => $pathPrefix . '/dashboard/',
        'timezone' => $resolveParam('APP_TIMEZONE', 'app_timezone', 'Asia/Kolkata'),
        'session_name' => $resolveParam('APP_SESSION_NAME', 'session_name', 'SECRM_SESSID'),
        'session_cookie_path' => $sessionCookiePath,
        'session_lifetime' => 7200,
        'debug' => false,
        'secret' => $appSecret,
        'secret_source' => $appSecretSource,
        'cron_secret' => $cronSecret,
        'cron_secret_source' => $cronSecretSource,
    ],
    'paths' => [
        'root' => dirname(__DIR__),
        'config' => __DIR__,
        'storage' => dirname(__DIR__) . '/storage',
        'logs' => dirname(__DIR__) . '/storage/logs',
        'uploads' => dirname(__DIR__) . '/storage/uploads',
        'install_lock' => dirname(__DIR__) . '/storage/install.lock',
    ],
];
