<?php
declare(strict_types=1);

/**
 * Hostinger Subdirectory Entry Point (/enroll/index.php).
 * Serves the compiled React SPA shell with subdirectory-aware runtime configuration
 * and prevents blank-page errors when database configuration is pending.
 */

require_once __DIR__ . '/app/Response.php';
require_once __DIR__ . '/app/Database.php';
require_once __DIR__ . '/app/Security.php';

$cfg = \App\Database::getConfig();
date_default_timezone_set((string)($cfg['app']['timezone'] ?? 'Asia/Kolkata'));
\App\Response::initErrorHandling((bool)($cfg['app']['debug'] ?? false));

$appUrl = rtrim((string)($cfg['app']['url'] ?? 'https://codilearn.com/enroll'), '/');
$basePath = rtrim((string)parse_url($appUrl, PHP_URL_PATH), '/');
$apiBase = $appUrl . '/api';
$installed = is_file((string)$cfg['paths']['install_lock']);

$runtimeConfig = [
    'appUrl' => $appUrl,
    'basePath' => $basePath,
    'apiBase' => $apiBase,
    'installed' => $installed,
    'dbPasswordConfigured' => \App\Database::isPasswordConfigured(),
];

$spaHtmlFile = __DIR__ . '/index.html';
if (is_file($spaHtmlFile) && is_readable($spaHtmlFile)) {
    $html = (string)file_get_contents($spaHtmlFile);
    $inject = '<script>window.__CRM_CONFIG__=' . json_encode($runtimeConfig, JSON_UNESCAPED_SLASHES) . ';</script>';
    // Inject base href and runtime config cleanly inside <head>
    $baseTag = '<base href="' . htmlspecialchars($basePath . '/', ENT_QUOTES, 'UTF-8') . '" />';
    $html = preg_replace('/<head>/i', "<head>\n    {$baseTag}\n    {$inject}", $html, 1) ?? $html;
    header('Content-Type: text/html; charset=utf-8');
    echo $html;
    exit;
}

header('Content-Type: text/html; charset=utf-8');
http_response_code(503);
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Student Enquiry CRM — Deployment Pending</title>
    <style>
        body { font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; padding: 48px 20px; }
        .card { max-width: 620px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 32px; }
        a { color: #1d4ed8; font-weight: 600; }
    </style>
</head>
<body>
    <div class="card">
        <h1>Student Enquiry CRM</h1>
        <p>The PHP backend is active at <code><?= htmlspecialchars($appUrl, ENT_QUOTES, 'UTF-8') ?></code>, but the compiled frontend bundle (<code>index.html</code> &amp; <code>assets/</code>) has not been deployed into this folder yet.</p>
        <p>Run the Hostinger deployment package extraction or run <code>npm run build</code> and upload the compiled files. To initialize the database, open <a href="<?= htmlspecialchars($basePath . '/install.php', ENT_QUOTES, 'UTF-8') ?>">install.php</a>.</p>
    </div>
</body>
</html>
