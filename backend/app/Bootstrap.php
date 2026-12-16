<?php
declare(strict_types=1);

/**
 * Centralized API Bootstrap loaded by every endpoint under /api/.
 */

ob_start();

require_once __DIR__ . '/Response.php';
require_once __DIR__ . '/Database.php';
require_once __DIR__ . '/Security.php';
require_once __DIR__ . '/Validator.php';
require_once __DIR__ . '/Auth.php';
require_once __DIR__ . '/Settings.php';
require_once __DIR__ . '/Mailer.php';
require_once __DIR__ . '/Migrations.php';
require_once __DIR__ . '/SchemaCompat.php';
require_once __DIR__ . '/SchemaInspector.php';
require_once __DIR__ . '/EnrolmentHelper.php';
require_once __DIR__ . '/FeeHelper.php';
require_once __DIR__ . '/StudentPortalHelper.php';
require_once __DIR__ . '/CouponHelper.php';

$appConfig = \App\Database::getConfig();
date_default_timezone_set((string)($appConfig['app']['timezone'] ?? 'Asia/Kolkata'));
\App\Response::initErrorHandling((bool)($appConfig['app']['debug'] ?? false));

// Frontend and backend share the exact same origin (https://enroll.codilearn.com);
// no cross-origin CORS headers are required.
\App\Security::startSession();

/**
 * Helper to obtain centralized PDO or return clean JSON configuration error.
 */
function crm_db(): \PDO
{
    try {
        return \App\Database::connection();
    } catch (\Throwable $e) {
        \App\Response::error($e->getMessage(), 503);
    }
}
