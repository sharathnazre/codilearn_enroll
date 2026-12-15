<?php
declare(strict_types=1);

/**
 * Centralized Hostinger Production Configuration.
 *
 * Database password resolution priority (NEVER hardcode passwords in this file):
 *  1. Protected external secrets file outside public_html (recommended on Hostinger):
 *     - dirname(__DIR__, 2) . '/secrm-config/db.php'   (e.g. /home/u732498060/domains/codilearn.com/secrm-config/db.php)
 *     - dirname(__DIR__, 3) . '/secrm-config/db.php'   (e.g. /home/u732498060/secrm-config/db.php)
 *  2. Server environment variable DB_PASSWORD (from .htaccess SetEnv or Hostinger hPanel).
 *  3. Protected local secrets file (config/secrets.local.php, excluded from git & blocked by .htaccess).
 */

$externalSecrets = [];
$secretPaths = [
    dirname(__DIR__, 2) . '/secrm-config/db.php',
    dirname(__DIR__, 3) . '/secrm-config/db.php',
    __DIR__ . '/secrets.local.php',
];

$passwordSource = 'missing';
foreach ($secretPaths as $secretPath) {
    if (is_file($secretPath) && is_readable($secretPath)) {
        $loaded = require $secretPath;
        if (is_array($loaded)) {
            $externalSecrets = $loaded;
            if (!empty($loaded['db_password'])) {
                $passwordSource = 'protected_file:' . basename($secretPath);
            }
            break;
        }
    }
}

$envPassword = getenv('DB_PASSWORD');
if ($envPassword === false || $envPassword === '') {
    $envPassword = $_SERVER['DB_PASSWORD'] ?? $_ENV['DB_PASSWORD'] ?? '';
}

$resolvedPassword = '';
if (!empty($externalSecrets['db_password']) && is_string($externalSecrets['db_password'])) {
    $resolvedPassword = $externalSecrets['db_password'];
} elseif (is_string($envPassword) && $envPassword !== '') {
    $resolvedPassword = $envPassword;
    $passwordSource = 'environment:DB_PASSWORD';
}

$appSecret = '';
if (!empty($externalSecrets['app_secret']) && is_string($externalSecrets['app_secret'])) {
    $appSecret = $externalSecrets['app_secret'];
} elseif (!empty($_SERVER['APP_SECRET'])) {
    $appSecret = (string)$_SERVER['APP_SECRET'];
} elseif (getenv('APP_SECRET')) {
    $appSecret = (string)getenv('APP_SECRET');
}

return [
    'db' => [
        'host' => (string)($externalSecrets['db_host'] ?? (getenv('DB_HOST') ?: 'srv1408.hstgr.io')),
        'port' => (string)($externalSecrets['db_port'] ?? (getenv('DB_PORT') ?: '3306')),
        'database' => (string)($externalSecrets['db_name'] ?? (getenv('DB_NAME') ?: 'u732498060_enroll')),
        'username' => (string)($externalSecrets['db_user'] ?? (getenv('DB_USER') ?: 'u732498060_enadmin')),
        'password' => $resolvedPassword,
        'charset' => 'utf8mb4',
        'password_source' => $passwordSource,
    ],
    'app' => [
        'name' => 'Student Enquiry CRM',
        'url' => rtrim((string)($externalSecrets['app_url'] ?? (getenv('APP_URL') ?: 'https://codilearn.com/enroll')), '/'),
        'base_path' => '/enroll',
        'timezone' => (string)($externalSecrets['app_timezone'] ?? (getenv('APP_TIMEZONE') ?: 'Asia/Kolkata')),
        'session_name' => (string)($externalSecrets['session_name'] ?? (getenv('APP_SESSION_NAME') ?: 'SECRM_SESSID')),
        'session_lifetime' => 7200,
        'debug' => false,
        'secret' => $appSecret,
        'cron_secret' => (string)($externalSecrets['cron_secret'] ?? (getenv('CRON_SECRET') ?: '')),
    ],
    'paths' => [
        'root' => dirname(__DIR__),
        'storage' => dirname(__DIR__) . '/storage',
        'logs' => dirname(__DIR__) . '/storage/logs',
        'uploads' => dirname(__DIR__) . '/storage/uploads',
        'install_lock' => dirname(__DIR__) . '/storage/install.lock',
    ],
];
